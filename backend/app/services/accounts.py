"""Изменение профиля и удаление аккаунта с сохранением общих проектов."""

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.config import Settings
from app.core.concurrency import RuntimeLocks
from app.core.errors import AppError
from app.core.security import check_account_ban, hash_password, verify_password
from app.schemas.auth import AuthTokenResponse, ProfileUpdate
from app.services.auth import account_session, check_email_domain
from app.storage.database import begin_immediate
from app.storage.models import BacklogItem, Message, Project, ProjectMember, Sprint, User, utc_now


async def confirm_password(
    user: User, password: str | None, settings: Settings, locks: RuntimeLocks
) -> None:
    if password is None or not await verify_password(
        password, user.password_hash, locks=locks, timeout_s=settings.auth_argon2_wait_timeout_s
    ):
        raise AppError("CURRENT_PASSWORD_INVALID", "Проверьте текущий пароль", 403)


async def _reload_account(session: AsyncSession, user: User) -> User:
    fresh = await session.get(User, user.id)
    if fresh is None or fresh.auth_version != user.auth_version:
        raise AppError("AUTH_TOKEN_EXPIRED", "Сессия завершена. Войдите повторно.", 401)
    check_account_ban(fresh)
    return fresh


async def update_profile(
    factory: async_sessionmaker[AsyncSession],
    user: User,
    payload: ProfileUpdate,
    settings: Settings,
    locks: RuntimeLocks,
) -> AuthTokenResponse:
    fields = payload.model_fields_set
    identity_changed = (payload.email is not None and payload.email != user.email) or (
        "username" in fields and payload.username != user.username
    )
    if identity_changed:
        await confirm_password(user, payload.current_password, settings, locks)
    async with begin_immediate(factory) as session:
        fresh = await _reload_account(session, user)
        if payload.email and payload.email != fresh.email:
            if settings.email_codes_enabled:
                raise AppError(
                    "EMAIL_VERIFICATION_REQUIRED", "Подтвердите новый адрес кодом из письма", 409
                )
            check_email_domain(payload.email, settings)
            if await session.scalar(select(User.id).where(User.email == payload.email)):
                raise AppError(
                    "EMAIL_ALREADY_EXISTS", "Пользователь с таким email уже зарегистрирован", 409
                )
            fresh.email = payload.email
            fresh.email_verified_at = None
        if "username" in fields and payload.username != fresh.username:
            if payload.username and await session.scalar(
                select(User.id).where(User.username == payload.username)
            ):
                raise AppError("USERNAME_ALREADY_EXISTS", "Этот логин уже занят", 409)
            fresh.username = payload.username
        if "avatar_url" in fields:
            fresh.avatar_url = payload.avatar_url
        fresh.name = payload.name
        fresh.auth_version += int(identity_changed)
        return account_session(fresh, settings)


async def change_password(
    factory: async_sessionmaker[AsyncSession],
    user: User,
    current: str,
    new: str,
    settings: Settings,
    locks: RuntimeLocks,
) -> AuthTokenResponse:
    await confirm_password(user, current, settings, locks)
    password_hash = await hash_password(
        new, locks=locks, timeout_s=settings.auth_argon2_wait_timeout_s
    )
    async with begin_immediate(factory) as session:
        fresh = await _reload_account(session, user)
        fresh.password_hash = password_hash
        fresh.auth_version += 1
        return account_session(fresh, settings)


async def _preserve_team_projects(session: AsyncSession, user_id: str) -> None:
    projects = (await session.scalars(select(Project).where(Project.owner_id == user_id))).all()
    for project in projects:
        successor = await session.scalar(
            select(ProjectMember)
            .where(ProjectMember.project_id == project.id, ProjectMember.user_id != user_id)
            .order_by(ProjectMember.joined_at, ProjectMember.user_id)
            .limit(1)
        )
        if successor is not None:
            project.owner_id = successor.user_id
            successor.role = "owner"
    await session.flush()


async def _remove_project_references(session: AsyncSession, user_id: str) -> None:
    await session.execute(
        update(Message)
        .where(Message.author_user_id == user_id)
        .values(author_user_id=None, author_erased=True)
    )
    items = (
        await session.scalars(select(BacklogItem).where(BacklogItem.assignee_user_id == user_id))
    ).all()
    for item in items:
        item.assignee_user_id = None
        item.version += 1
    await session.execute(
        update(Project)
        .where(Project.id.in_({item.project_id for item in items}))
        .values(backlog_version=Project.backlog_version + 1, updated_at=utc_now())
    )
    affected = select(ProjectMember.project_id).where(ProjectMember.user_id == user_id)
    for sprint in (
        await session.scalars(select(Sprint).where(Sprint.project_id.in_(affected)))
    ).all():
        availability = sprint.team_availability_json
        members = availability.get("members", [])
        remaining = [row for row in members if row.get("user_id") != user_id]
        if len(remaining) != len(members):
            sprint.team_availability_json = {**availability, "members": remaining}
            sprint.version += 1


async def erase_account(session: AsyncSession, target: User, settings: Settings) -> None:
    if target.id in settings.admin_user_id_set:
        raise AppError("ADMIN_ACCOUNT_PROTECTED", "Сначала снимите роль администратора", 409)
    await _preserve_team_projects(session, target.id)
    await _remove_project_references(session, target.id)
    await session.delete(target)


async def delete_own_account(
    factory: async_sessionmaker[AsyncSession],
    user: User,
    password: str,
    settings: Settings,
    locks: RuntimeLocks,
) -> None:
    await confirm_password(user, password, settings, locks)
    async with begin_immediate(factory) as session:
        await erase_account(session, await _reload_account(session, user), settings)
