"""Сервисный слой планирования спринтов, контроля ёмкости и переходов состояний."""

from collections.abc import Sequence
from datetime import date
from typing import Any, cast

from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.config import Settings
from app.core.errors import AppError
from app.schemas.backlog import BacklogItemOut
from app.schemas.sprint import (
    CapacityUnit,
    ImplementationPlanItem,
    SprintCapacitySummary,
    SprintCreate,
    SprintDetailOut,
    SprintItemCapacityInput,
    SprintItemsReplaceRequest,
    SprintOut,
    SprintStatus,
    SprintUpdate,
    TeamAvailability,
    compute_sprint_capacity,
)
from app.services.membership import collect_new_member_references, get_accessible_project
from app.storage.database import begin_immediate, begin_read_snapshot
from app.storage.models import BacklogItem, ProjectMember, Sprint, SprintItem, utc_now

_AUTO_CAPACITY_EPSILON = 1e-9


def _parse_team_availability(raw: dict[str, Any] | None) -> TeamAvailability:
    """Десериализует JSON-снимок доступности команды в Pydantic-модель."""
    return TeamAvailability.model_validate(raw or {})


def _parse_implementation_plan(raw: list[dict[str, Any]] | None) -> list[ImplementationPlanItem]:
    """Десериализует JSON-снимок плана реализации спринта."""
    return [ImplementationPlanItem.model_validate(step) for step in (raw or [])]


def _build_capacity_summary(
    *,
    capacity_unit: CapacityUnit,
    capacity_limit: float | None,
    team_availability: TeamAvailability,
    items: Sequence[BacklogItem],
) -> SprintCapacitySummary:
    """Рассчитывает детерминированную сводку ёмкости для текущего состава задач спринта."""
    capacity_inputs = [
        SprintItemCapacityInput(
            id=item.id,
            estimate_hours=item.estimate_hours,
            story_points=item.story_points,
        )
        for item in items
    ]
    return compute_sprint_capacity(
        capacity_unit=capacity_unit,
        capacity_limit=capacity_limit,
        team_availability=team_availability,
        items=capacity_inputs,
    )


def _to_sprint_out(sprint: Sprint, items: Sequence[BacklogItem]) -> SprintOut:
    """Собирает краткую схему спринта с актуальной сводкой ёмкости."""
    team_availability = _parse_team_availability(sprint.team_availability_json)
    implementation_plan = _parse_implementation_plan(sprint.implementation_plan_json)
    unit = cast(CapacityUnit, sprint.capacity_unit)
    summary = _build_capacity_summary(
        capacity_unit=unit,
        capacity_limit=sprint.capacity_limit,
        team_availability=team_availability,
        items=items,
    )
    return SprintOut(
        id=sprint.id,
        project_id=sprint.project_id,
        number=sprint.number,
        title=sprint.title,
        status=cast(SprintStatus, sprint.status),
        goal=sprint.goal,
        start_date=sprint.start_date,
        end_date=sprint.end_date,
        team_availability=team_availability,
        capacity_unit=unit,
        capacity_limit=sprint.capacity_limit,
        implementation_plan=implementation_plan,
        definition_of_done=sprint.definition_of_done,
        version=sprint.version,
        capacity_summary=summary,
        created_at=sprint.created_at,
        updated_at=sprint.updated_at,
    )


def _to_sprint_detail_out(sprint: Sprint, items: Sequence[BacklogItem]) -> SprintDetailOut:
    """Собирает детальную схему спринта со списком включённых задач бэклога."""
    base = _to_sprint_out(sprint, items)
    return SprintDetailOut(
        **base.model_dump(),
        items=[BacklogItemOut.model_validate(item) for item in items],
    )


async def _load_project_sprint(
    session: AsyncSession,
    project_id: str,
    sprint_id: str,
) -> Sprint:
    """Загружает спринт в границах проекта или возвращает 404 NOT_FOUND."""
    sprint = await session.scalar(
        select(Sprint).where(Sprint.id == sprint_id, Sprint.project_id == project_id)
    )
    if sprint is None:
        raise AppError(code="NOT_FOUND", message="Спринт не найден", status_code=404)
    return sprint


async def _load_sprint_items(session: AsyncSession, sprint_id: str) -> list[BacklogItem]:
    """Возвращает задачи бэклога, включённые в спринт, в зафиксированном порядке."""
    stmt = (
        select(BacklogItem)
        .join(SprintItem, SprintItem.backlog_item_id == BacklogItem.id)
        .where(SprintItem.sprint_id == sprint_id)
        .order_by(SprintItem.position.asc(), SprintItem.id.asc())
    )
    return list((await session.scalars(stmt)).all())


async def _load_ordered_backlog_items(
    session: AsyncSession,
    project_id: str,
    backlog_item_ids: Sequence[str],
) -> list[BacklogItem]:
    """Проверяет принадлежность всех задач проекту и возвращает их в исходном порядке id."""
    if not backlog_item_ids:
        return []
    rows = (
        await session.scalars(
            select(BacklogItem).where(
                BacklogItem.project_id == project_id,
                BacklogItem.id.in_(backlog_item_ids),
            )
        )
    ).all()
    by_id = {item.id: item for item in rows}
    missing = [item_id for item_id in backlog_item_ids if item_id not in by_id]
    if missing:
        raise AppError(
            code="NOT_FOUND",
            message="Задача бэклога не найдена в проекте",
            status_code=404,
            details={"missing_backlog_item_ids": missing},
        )
    return [by_id[item_id] for item_id in backlog_item_ids]


def _collect_candidate_member_ids(
    team_availability: TeamAvailability | None,
    implementation_plan: Sequence[ImplementationPlanItem] | None,
) -> set[str]:
    """Собирает user_id из переданных структур доступности команды и плана реализации."""
    candidate_ids: set[str] = set()
    if team_availability is not None:
        candidate_ids.update(member.user_id for member in team_availability.members)
    if implementation_plan is not None:
        candidate_ids.update(
            step.assignee_user_id
            for step in implementation_plan
            if step.assignee_user_id is not None
        )
    return candidate_ids


async def _validate_project_members(
    session: AsyncSession,
    project_id: str,
    candidate_ids: set[str],
) -> None:
    """Гарантирует, что все указанные user_id состоят в project_members данного проекта."""
    if not candidate_ids:
        return
    existing_ids = set(
        (
            await session.scalars(
                select(ProjectMember.user_id).where(
                    ProjectMember.project_id == project_id,
                    ProjectMember.user_id.in_(candidate_ids),
                )
            )
        ).all()
    )
    missing = sorted(candidate_ids - existing_ids)
    if missing:
        raise AppError(
            code="VALIDATION_ERROR",
            message="Указанный пользователь не является участником проекта",
            status_code=422,
            details={"invalid_user_ids": missing},
        )


def _resolve_patch_capacity_limit(
    *,
    sprint: Sprint,
    fields: set[str],
    payload: SprintUpdate,
    effective_unit: CapacityUnit,
    old_availability: TeamAvailability,
) -> float | None:
    """Определяет передаваемый в compute_sprint_capacity лимит после слияния полей PATCH."""
    if "capacity_limit" in fields:
        if payload.capacity_limit is None:
            if effective_unit == "sp":
                raise AppError(
                    code="VALIDATION_ERROR",
                    message="При capacity_unit='sp' необходимо явно задать capacity_limit",
                    status_code=422,
                )
            return None
        return payload.capacity_limit

    if effective_unit == "sp":
        if sprint.capacity_unit != "sp":
            raise AppError(
                code="VALIDATION_ERROR",
                message="При capacity_unit='sp' необходимо явно задать capacity_limit",
                status_code=422,
            )
        return sprint.capacity_limit

    if sprint.capacity_unit == "sp":
        return None

    if "team_availability" in fields:
        old_summary = _build_capacity_summary(
            capacity_unit="hours",
            capacity_limit=None,
            team_availability=old_availability,
            items=[],
        )
        # Если прежний лимит совпадал с авто-рассчитанными часами, пересчитываем его.
        if abs(sprint.capacity_limit - old_summary.available_hours) <= _AUTO_CAPACITY_EPSILON:
            return None

    return sprint.capacity_limit


async def list_sprints(
    session_factory: async_sessionmaker[AsyncSession],
    project_id: str,
    user_id: str,
) -> list[SprintOut]:
    """Возвращает спринты проекта в порядке убывания номера в едином WAL-снимке."""
    async with begin_read_snapshot(session_factory) as session:
        await get_accessible_project(session, project_id, user_id)
        sprints = list(
            (
                await session.scalars(
                    select(Sprint)
                    .where(Sprint.project_id == project_id)
                    .order_by(Sprint.number.desc(), Sprint.id.desc())
                )
            ).all()
        )
        if not sprints:
            return []

        sprint_ids = [sprint.id for sprint in sprints]
        rows = (
            await session.execute(
                select(SprintItem.sprint_id, BacklogItem)
                .join(BacklogItem, BacklogItem.id == SprintItem.backlog_item_id)
                .where(SprintItem.sprint_id.in_(sprint_ids))
                .order_by(SprintItem.position.asc(), SprintItem.id.asc())
            )
        ).all()
        items_by_sprint: dict[str, list[BacklogItem]] = {}
        for sprint_id, item in rows:
            items_by_sprint.setdefault(sprint_id, []).append(item)

        return [_to_sprint_out(sprint, items_by_sprint.get(sprint.id, [])) for sprint in sprints]


async def get_sprint_detail(
    session_factory: async_sessionmaker[AsyncSession],
    project_id: str,
    user_id: str,
    sprint_id: str,
) -> SprintDetailOut:
    """Возвращает детальную карточку спринта с составом задач в едином WAL-снимке."""
    async with begin_read_snapshot(session_factory) as session:
        await get_accessible_project(session, project_id, user_id)
        sprint = await _load_project_sprint(session, project_id, sprint_id)
        items = await _load_sprint_items(session, sprint.id)
        return _to_sprint_detail_out(sprint, items)


async def create_sprint(
    session_factory: async_sessionmaker[AsyncSession],
    project_id: str,
    user_id: str,
    payload: SprintCreate,
    settings: Settings | None = None,
) -> SprintDetailOut:
    """Создаёт черновик спринта с атомарным номером, проверкой квоты и состава задач."""
    async with begin_immediate(session_factory) as session:
        await get_accessible_project(session, project_id, user_id)
        if settings is not None:
            current_count = int(
                (
                    await session.scalar(
                        select(func.count(Sprint.id)).where(Sprint.project_id == project_id)
                    )
                )
                or 0
            )
            if current_count >= settings.max_sprints_per_project:
                raise AppError(
                    code="QUOTA_EXCEEDED",
                    message="Превышен лимит количества спринтов в одном проекте",
                    status_code=409,
                    details={"resource": "sprints", "limit": settings.max_sprints_per_project},
                )

        candidate_ids = _collect_candidate_member_ids(
            payload.team_availability,
            payload.implementation_plan,
        )
        await _validate_project_members(session, project_id, candidate_ids)

        items = await _load_ordered_backlog_items(session, project_id, payload.backlog_item_ids)
        summary = _build_capacity_summary(
            capacity_unit=payload.capacity_unit,
            capacity_limit=payload.capacity_limit,
            team_availability=payload.team_availability,
            items=items,
        )

        max_number = await session.scalar(
            select(func.max(Sprint.number)).where(Sprint.project_id == project_id)
        )
        next_number = int(max_number or 0) + 1

        sprint = Sprint(
            project_id=project_id,
            number=next_number,
            title=payload.title,
            status="draft",
            goal=payload.goal,
            start_date=payload.start_date,
            end_date=payload.end_date,
            team_availability_json=payload.team_availability.model_dump(mode="json"),
            capacity_unit=payload.capacity_unit,
            capacity_limit=summary.capacity_limit,
            implementation_plan_json=[
                step.model_dump(mode="json") for step in payload.implementation_plan
            ],
            definition_of_done=payload.definition_of_done,
            version=1,
        )
        session.add(sprint)
        await session.flush()

        if items:
            session.add_all(
                [
                    SprintItem(sprint_id=sprint.id, backlog_item_id=item.id, position=idx)
                    for idx, item in enumerate(items)
                ]
            )
            await session.flush()

    return _to_sprint_detail_out(sprint, items)


async def update_sprint(
    session_factory: async_sessionmaker[AsyncSession],
    project_id: str,
    user_id: str,
    sprint_id: str,
    payload: SprintUpdate,
) -> SprintDetailOut:
    """Обновляет параметры спринта с проверкой версии и post-merge инвариантов."""
    async with begin_immediate(session_factory) as session:
        await get_accessible_project(session, project_id, user_id)
        sprint = await _load_project_sprint(session, project_id, sprint_id)

        if sprint.status == "completed":
            raise AppError(
                code="SPRINT_INVALID_STATE",
                message="Завершённый спринт доступен только для чтения",
                status_code=409,
                details={"status": sprint.status},
            )
        if payload.expected_version != sprint.version:
            raise AppError(
                code="SPRINT_VERSION_CONFLICT",
                message="Версия спринта устарела, обновите данные перед сохранением",
                status_code=409,
                details={
                    "expected_version": payload.expected_version,
                    "current_version": sprint.version,
                },
            )

        fields = set(payload.model_fields_set)
        old_availability = _parse_team_availability(sprint.team_availability_json)
        old_plan = _parse_implementation_plan(sprint.implementation_plan_json)

        candidate_member_ids: set[str] = set()
        if "team_availability" in fields and payload.team_availability is not None:
            preserved_avail_ids = {member.user_id for member in old_availability.members}
            candidate_member_ids.update(
                member.user_id
                for member in payload.team_availability.members
                if member.user_id not in preserved_avail_ids
            )
        if "implementation_plan" in fields and payload.implementation_plan is not None:
            candidate_member_ids.update(
                collect_new_member_references(
                    [(step.action, step.assignee_user_id) for step in payload.implementation_plan],
                    [(step.action, step.assignee_user_id) for step in old_plan],
                )
            )
        await _validate_project_members(session, project_id, candidate_member_ids)

        effective_start_date = payload.start_date if "start_date" in fields else sprint.start_date
        effective_end_date = payload.end_date if "end_date" in fields else sprint.end_date
        if (
            effective_start_date is not None
            and effective_end_date is not None
            and date.fromisoformat(effective_end_date) < date.fromisoformat(effective_start_date)
        ):
            raise AppError(
                code="VALIDATION_ERROR",
                message="Дата окончания спринта end_date не может быть раньше start_date",
                status_code=422,
            )

        effective_unit = cast(
            CapacityUnit,
            payload.capacity_unit
            if "capacity_unit" in fields and payload.capacity_unit is not None
            else sprint.capacity_unit,
        )
        effective_availability = (
            payload.team_availability
            if "team_availability" in fields and payload.team_availability is not None
            else old_availability
        )
        limit_arg = _resolve_patch_capacity_limit(
            sprint=sprint,
            fields=fields,
            payload=payload,
            effective_unit=effective_unit,
            old_availability=old_availability,
        )

        items = await _load_sprint_items(session, sprint.id)
        summary = _build_capacity_summary(
            capacity_unit=effective_unit,
            capacity_limit=limit_arg,
            team_availability=effective_availability,
            items=items,
        )
        if sprint.status == "active" and summary.over_capacity:
            raise AppError(
                code="SPRINT_CAPACITY_EXCEEDED",
                message="Задачи активного спринта превышают доступную ёмкость",
                status_code=409,
                details={
                    "planned_total": summary.planned_total,
                    "capacity_limit": summary.capacity_limit,
                },
            )

        if "title" in fields and payload.title is not None:
            sprint.title = payload.title
        if "goal" in fields and payload.goal is not None:
            sprint.goal = payload.goal
        if "start_date" in fields:
            sprint.start_date = payload.start_date
        if "end_date" in fields:
            sprint.end_date = payload.end_date
        if "team_availability" in fields:
            sprint.team_availability_json = effective_availability.model_dump(mode="json")
        if "implementation_plan" in fields and payload.implementation_plan is not None:
            sprint.implementation_plan_json = [
                step.model_dump(mode="json") for step in payload.implementation_plan
            ]
        if "definition_of_done" in fields and payload.definition_of_done is not None:
            sprint.definition_of_done = payload.definition_of_done

        sprint.capacity_unit = effective_unit
        sprint.capacity_limit = summary.capacity_limit
        sprint.version += 1
        sprint.updated_at = utc_now()
        await session.flush()

    return _to_sprint_detail_out(sprint, items)


async def replace_sprint_items(
    session_factory: async_sessionmaker[AsyncSession],
    project_id: str,
    user_id: str,
    sprint_id: str,
    payload: SprintItemsReplaceRequest,
) -> SprintDetailOut:
    """Атомарно заменяет состав задач спринта с проверкой версии и перегруза для active."""
    async with begin_immediate(session_factory) as session:
        await get_accessible_project(session, project_id, user_id)
        sprint = await _load_project_sprint(session, project_id, sprint_id)

        if sprint.status == "completed":
            raise AppError(
                code="SPRINT_INVALID_STATE",
                message="Завершённый спринт доступен только для чтения",
                status_code=409,
                details={"status": sprint.status},
            )
        if payload.expected_version != sprint.version:
            raise AppError(
                code="SPRINT_VERSION_CONFLICT",
                message="Версия спринта устарела, обновите данные перед сохранением",
                status_code=409,
                details={
                    "expected_version": payload.expected_version,
                    "current_version": sprint.version,
                },
            )

        items = await _load_ordered_backlog_items(session, project_id, payload.backlog_item_ids)
        team_availability = _parse_team_availability(sprint.team_availability_json)
        summary = _build_capacity_summary(
            capacity_unit=cast(CapacityUnit, sprint.capacity_unit),
            capacity_limit=sprint.capacity_limit,
            team_availability=team_availability,
            items=items,
        )
        if sprint.status == "active" and summary.over_capacity:
            raise AppError(
                code="SPRINT_CAPACITY_EXCEEDED",
                message="Задачи активного спринта превышают доступную ёмкость",
                status_code=409,
                details={
                    "planned_total": summary.planned_total,
                    "capacity_limit": summary.capacity_limit,
                },
            )

        await session.execute(delete(SprintItem).where(SprintItem.sprint_id == sprint.id))
        await session.flush()
        if items:
            session.add_all(
                [
                    SprintItem(sprint_id=sprint.id, backlog_item_id=item.id, position=idx)
                    for idx, item in enumerate(items)
                ]
            )
        sprint.version += 1
        sprint.updated_at = utc_now()
        await session.flush()

    return _to_sprint_detail_out(sprint, items)


async def start_sprint(
    session_factory: async_sessionmaker[AsyncSession],
    project_id: str,
    user_id: str,
    sprint_id: str,
    expected_version: int | None = None,
) -> SprintDetailOut:
    """Переводит спринт из draft в active, проверяя версию, отсутствие другого active и перегруз."""
    async with begin_immediate(session_factory) as session:
        await get_accessible_project(session, project_id, user_id)
        sprint = await _load_project_sprint(session, project_id, sprint_id)

        if expected_version is not None and sprint.version != expected_version:
            raise AppError(
                code="VERSION_CONFLICT",
                message="Версия спринта устарела, обновите данные перед запуском",
                status_code=409,
                details={"current_version": sprint.version},
            )

        if sprint.status != "draft":
            raise AppError(
                code="SPRINT_INVALID_STATE",
                message="Запустить можно только спринт в статусе draft",
                status_code=409,
                details={"status": sprint.status},
            )

        existing_active_id = await session.scalar(
            select(Sprint.id).where(
                Sprint.project_id == project_id,
                Sprint.status == "active",
                Sprint.id != sprint.id,
            )
        )
        if existing_active_id is not None:
            raise AppError(
                code="ACTIVE_SPRINT_EXISTS",
                message="В проекте уже есть активный спринт",
                status_code=409,
                details={"active_sprint_id": existing_active_id},
            )

        items = await _load_sprint_items(session, sprint.id)
        team_availability = _parse_team_availability(sprint.team_availability_json)
        summary = _build_capacity_summary(
            capacity_unit=cast(CapacityUnit, sprint.capacity_unit),
            capacity_limit=sprint.capacity_limit,
            team_availability=team_availability,
            items=items,
        )
        if summary.over_capacity:
            raise AppError(
                code="SPRINT_CAPACITY_EXCEEDED",
                message="Нельзя запустить спринт: плановая нагрузка превышает ёмкость",
                status_code=409,
                details={
                    "planned_total": summary.planned_total,
                    "capacity_limit": summary.capacity_limit,
                },
            )

        sprint.status = "active"
        sprint.version += 1
        sprint.updated_at = utc_now()
        try:
            await session.flush()
        except IntegrityError as exc:
            raise AppError(
                code="ACTIVE_SPRINT_EXISTS",
                message="В проекте уже есть активный спринт",
                status_code=409,
            ) from exc

    return _to_sprint_detail_out(sprint, items)


async def complete_sprint(
    session_factory: async_sessionmaker[AsyncSession],
    project_id: str,
    user_id: str,
    sprint_id: str,
    expected_version: int | None = None,
) -> SprintDetailOut:
    """Переводит активный спринт в завершённый (completed, строго read-only)."""
    async with begin_immediate(session_factory) as session:
        await get_accessible_project(session, project_id, user_id)
        sprint = await _load_project_sprint(session, project_id, sprint_id)

        if expected_version is not None and sprint.version != expected_version:
            raise AppError(
                code="VERSION_CONFLICT",
                message="Версия спринта устарела, обновите данные перед завершением",
                status_code=409,
                details={"current_version": sprint.version},
            )

        if sprint.status != "active":
            raise AppError(
                code="SPRINT_INVALID_STATE",
                message="Завершить можно только активный спринт",
                status_code=409,
                details={"status": sprint.status},
            )

        items = await _load_sprint_items(session, sprint.id)
        sprint.status = "completed"
        sprint.version += 1
        sprint.updated_at = utc_now()
        await session.flush()

    return _to_sprint_detail_out(sprint, items)
