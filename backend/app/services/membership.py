"""Сервисный слой членства в проекте (5–7 человек) и единой авторизации доступа."""

import copy
from collections import Counter
from collections.abc import Sequence
from typing import Literal, cast

from sqlalchemy import case, delete, func, or_, select, update
from sqlalchemy.engine import CursorResult
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.errors import AppError
from app.schemas.membership import ProjectMemberAddRequest, ProjectMemberOut
from app.storage.database import begin_immediate
from app.storage.models import (
    BacklogItem,
    Project,
    ProjectMember,
    ProjectWorkspace,
    Sprint,
    TeamReview,
    User,
    utc_now,
)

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


def collect_new_member_references(
    new_pairs: Sequence[tuple[str, str | None]],
    old_pairs: Sequence[tuple[str, str | None]],
) -> set[str]:
    """Возвращает user_id новых назначений, не присутствовавших в прежних элементах."""
    matched_old_indices: set[int] = set()
    unmatched_new: list[tuple[str, str]] = []
    for idx, (label, uid) in enumerate(new_pairs):
        if uid is None:
            continue
        if idx < len(old_pairs) and old_pairs[idx][1] == uid:
            matched_old_indices.add(idx)
        else:
            unmatched_new.append((label, uid))
    remaining_old: Counter[tuple[str, str]] = Counter(
        (label, uid)
        for idx, (label, uid) in enumerate(old_pairs)
        if idx not in matched_old_indices and uid is not None
    )
    candidates: set[str] = set()
    for label, uid in unmatched_new:
        key = (label, uid)
        if remaining_old[key] > 0:
            remaining_old[key] -= 1
        else:
            candidates.add(uid)
    return candidates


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

        sprints = list(
            (
                await session.scalars(
                    select(Sprint).where(
                        Sprint.project_id == project_id,
                        Sprint.status != "completed",
                    )
                )
            ).all()
        )
        for sprint in sprints:
            sprint_changed = False
            avail = copy.deepcopy(sprint.team_availability_json or {})
            raw_members = avail.get("members")
            if isinstance(raw_members, list):
                filtered_members = [
                    entry
                    for entry in raw_members
                    if not (isinstance(entry, dict) and entry.get("user_id") == target_user_id)
                ]
                if len(filtered_members) != len(raw_members):
                    avail["members"] = filtered_members
                    sprint.team_availability_json = avail
                    sprint_changed = True

            plan = copy.deepcopy(sprint.implementation_plan_json or [])
            if isinstance(plan, list):
                plan_changed = False
                for step in plan:
                    if isinstance(step, dict) and step.get("assignee_user_id") == target_user_id:
                        step["assignee_user_id"] = None
                        plan_changed = True
                if plan_changed:
                    sprint.implementation_plan_json = plan
                    sprint_changed = True

            if sprint_changed:
                sprint.version += 1
                sprint.updated_at = now

        reviews = list(
            (
                await session.scalars(
                    select(TeamReview)
                    .outerjoin(Sprint, Sprint.id == TeamReview.sprint_id)
                    .where(
                        TeamReview.project_id == project_id,
                        or_(
                            TeamReview.sprint_id.is_(None),
                            Sprint.id.is_(None),
                            Sprint.status != "completed",
                        ),
                    )
                )
            ).all()
        )
        for review in reviews:
            data = copy.deepcopy(review.data_json or {})
            items_obj = data.get("items")
            improvements = items_obj.get("improvements") if isinstance(items_obj, dict) else None
            if not isinstance(improvements, list):
                continue
            review_changed = False
            for imp in improvements:
                if isinstance(imp, dict) and imp.get("owner_user_id") == target_user_id:
                    imp["owner_user_id"] = None
                    review_changed = True
            if review_changed:
                review.data_json = data
                review.version += 1
                review.updated_at = now
