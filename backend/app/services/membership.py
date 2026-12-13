"""Сервисный слой членства в проекте (5–7 человек) и единой авторизации доступа."""

from typing import Literal, cast

from sqlalchemy import case, delete, func, select, update
from sqlalchemy.engine import CursorResult
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.errors import AppError
from app.schemas.membership import ProjectMemberAddRequest, ProjectMemberOut
from app.storage.database import begin_immediate
from app.storage.models import BacklogItem, Project, ProjectMember, ProjectWorkspace, User, utc_now

MAX_PROJECT_MEMBERS = 7


def _to_member_out(member: ProjectMember, user: User) -> ProjectMemberOut:
    role: Literal["owner", "member"] = "owner" if member.role == "owner" else "member"
    return ProjectMemberOut(
        user_id=user.id,
        name=user.name,
        email=user.email,
        role=role,
        joined_at=member.joined_at,
    )


async def get_accessible_project(
    session: AsyncSession,
    project_id: str,
    user_id: str,
) -> tuple[Project, ProjectMember]:
    """Возвращает проект и запись членства либо 404 NOT_FOUND без раскрытия чужих ID."""
    stmt = (
        select(Project, ProjectMember)
        .join(ProjectMember, ProjectMember.project_id == Project.id)
        .where(Project.id == project_id, ProjectMember.user_id == user_id)
    )
    row = (await session.execute(stmt)).first()
    if row is None:
        raise AppError(code="NOT_FOUND", message="Проект не найден", status_code=404)
    return cast(tuple[Project, ProjectMember], tuple(row))


async def require_project_owner(
    session: AsyncSession,
    project_id: str,
    user_id: str,
) -> tuple[Project, ProjectMember]:
    """Проверяет доступ к проекту и роль owner (404 для чужого, 403 для member)."""
    project, member = await get_accessible_project(session, project_id, user_id)
    if member.role != "owner":
        raise AppError(
            code="FORBIDDEN",
            message="Управлять составом команды может только владелец проекта",
            status_code=403,
        )
    return project, member


async def is_project_member(session: AsyncSession, project_id: str, user_id: str) -> bool:
    """Быстрая проверка, остаётся ли пользователь участником проекта."""
    member_id = await session.scalar(
        select(ProjectMember.id).where(
            ProjectMember.project_id == project_id,
            ProjectMember.user_id == user_id,
        )
    )
    return member_id is not None


async def list_project_members(
    session: AsyncSession,
    project_id: str,
    user_id: str,
) -> list[ProjectMemberOut]:
    """Возвращает список участников проекта для любого его участника."""
    await get_accessible_project(session, project_id, user_id)
    owner_first = case((ProjectMember.role == "owner", 0), else_=1)
    stmt = (
        select(ProjectMember, User)
        .join(User, User.id == ProjectMember.user_id)
        .where(ProjectMember.project_id == project_id)
        .order_by(owner_first.asc(), ProjectMember.joined_at.asc(), User.id.asc())
    )
    rows = (await session.execute(stmt)).all()
    return [_to_member_out(member, user) for member, user in rows]


async def add_project_member(
    session_factory: async_sessionmaker[AsyncSession],
    project_id: str,
    actor_user_id: str,
    payload: ProjectMemberAddRequest,
) -> tuple[ProjectMemberOut, bool]:
    """Добавляет участника по email (owner only, макс. 7 участников атомарно)."""
    normalized_email = payload.email.strip().lower()
    async with begin_immediate(session_factory) as session:
        await require_project_owner(session, project_id, actor_user_id)

        target_user = await session.scalar(select(User).where(User.email == normalized_email))
        if target_user is None:
            raise AppError(
                code="NOT_FOUND",
                message="Пользователь с таким email не найден",
                status_code=404,
            )
        return await join_project(session, project_id, target_user)


async def join_project(
    session: AsyncSession, project_id: str, target_user: User
) -> tuple[ProjectMemberOut, bool]:
    """Добавляет участника после проверки права на вступление в транзакции записи."""
    existing = await session.scalar(
        select(ProjectMember).where(
            ProjectMember.project_id == project_id,
            ProjectMember.user_id == target_user.id,
        )
    )
    if existing is not None:
        return _to_member_out(existing, target_user), False

    current_count = await session.scalar(
        select(func.count(ProjectMember.id)).where(ProjectMember.project_id == project_id)
    )
    if (current_count or 0) >= MAX_PROJECT_MEMBERS:
        raise AppError(
            code="PROJECT_MEMBER_LIMIT_EXCEEDED",
            message="В проекте не может быть более 7 участников",
            status_code=409,
            details={"limit": MAX_PROJECT_MEMBERS},
        )

    member = ProjectMember(
        project_id=project_id,
        user_id=target_user.id,
        role="member",
    )
    session.add(member)
    await session.flush()
    return _to_member_out(member, target_user), True


async def remove_project_member(
    session_factory: async_sessionmaker[AsyncSession],
    project_id: str,
    actor_user_id: str,
    target_user_id: str,
) -> None:
    """Удаляет участника (owner любого member, member только себя) и очищает его привязки."""
    async with begin_immediate(session_factory) as session:
        project, actor = await get_accessible_project(session, project_id, actor_user_id)
        if actor.role != "owner" and target_user_id != actor_user_id:
            raise AppError(
                code="FORBIDDEN",
                message="Удалять других участников может только владелец проекта",
                status_code=403,
            )

        target_member = await session.scalar(
            select(ProjectMember).where(
                ProjectMember.project_id == project_id,
                ProjectMember.user_id == target_user_id,
            )
        )
        if target_member is None:
            raise AppError(code="NOT_FOUND", message="Участник проекта не найден", status_code=404)

        if target_member.role == "owner":
            raise AppError(
                code="OWNER_CANNOT_LEAVE",
                message="Владелец проекта не может покинуть проект",
                status_code=409,
            )

        await session.delete(target_member)
        await session.execute(
            delete(ProjectWorkspace).where(
                ProjectWorkspace.project_id == project_id,
                ProjectWorkspace.user_id == target_user_id,
            )
        )
        now = utc_now()
        unassign_result = await session.execute(
            update(BacklogItem)
            .where(
                BacklogItem.project_id == project_id,
                BacklogItem.assignee_user_id == target_user_id,
            )
            .values(
                assignee_user_id=None,
                version=BacklogItem.version + 1,
                updated_at=now,
            )
        )
        affected_items = (
            int(unassign_result.rowcount or 0) if isinstance(unassign_result, CursorResult) else 0
        )
        if affected_items > 0:
            project.backlog_version += 1
            project.updated_at = now
