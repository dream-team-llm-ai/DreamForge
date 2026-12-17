"""Сервисный слой продуктового бэклога (CRUD, перестановка, детерминированный agent-brief)."""

from collections.abc import Sequence
from datetime import datetime
from typing import Any, cast

from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.config import Settings
from app.core.errors import AppError
from app.schemas.backlog import (
    AgentBriefOut,
    BacklogExecutor,
    BacklogItemCreate,
    BacklogItemOut,
    BacklogItemType,
    BacklogItemUpdate,
    BacklogListResponse,
    BacklogPriority,
    BacklogReorderRequest,
    BacklogStatus,
    compute_backlog_cycle_time,
)
from app.schemas.sprint import (
    CapacityUnit,
    SprintItemCapacityInput,
    TeamAvailability,
    compute_sprint_capacity,
)
from app.services.membership import get_accessible_project, is_project_member
from app.storage.database import begin_immediate
from app.storage.models import Artifact, BacklogItem, Sprint, SprintItem, utc_now


async def _load_project_backlog_items(
    session: AsyncSession,
    project_id: str,
) -> list[BacklogItem]:
    """Загружает все карточки бэклога проекта в детерминированном порядке позиции."""
    stmt = (
        select(BacklogItem)
        .where(BacklogItem.project_id == project_id)
        .order_by(BacklogItem.position.asc(), BacklogItem.id.asc())
    )
    return list((await session.scalars(stmt)).all())


def _normalize_positions(items: Sequence[BacklogItem]) -> None:
    """Выравнивает позиции карточек строго в плотный диапазон 0..N-1."""
    for idx, item in enumerate(items):
        if item.position != idx:
            item.position = idx


def initial_backlog_timestamps(
    status: BacklogStatus,
    now: datetime,
) -> tuple[datetime | None, datetime | None]:
    """Возвращает (started_at, completed_at) для новой задачи по начальному статусу."""
    if status == "in_progress":
        return now, None
    return None, None


def apply_backlog_status_timestamps(
    item: BacklogItem,
    new_status: BacklogStatus,
    now: datetime,
) -> None:
    """Обновляет статус и метки цикла in_progress -> done без искажения прямого done."""
    if new_status == item.status:
        if new_status == "in_progress" and item.started_at is None:
            item.started_at = now
        return

    if new_status == "in_progress":
        if item.started_at is None:
            item.started_at = now
        item.completed_at = None
    elif new_status == "done":
        if item.status == "in_progress" and item.started_at is not None:
            item.completed_at = now
        else:
            item.completed_at = None
    else:
        item.completed_at = None
    item.status = new_status


async def _ensure_assignee_member(
    session: AsyncSession,
    project_id: str,
    assignee_user_id: str | None,
) -> None:
    """Проверяет, что назначенный исполнитель является участником проекта."""
    if assignee_user_id is None:
        return
    if not await is_project_member(session, project_id, assignee_user_id):
        raise AppError(
            code="VALIDATION_ERROR",
            message="Исполнитель задачи должен быть участником проекта",
            status_code=422,
            details={"field": "assignee_user_id"},
        )


async def _has_completed_sprint(session: AsyncSession, item_id: str) -> bool:
    """Проверяет, входит ли задача бэклога хотя бы в один завершённый спринт."""
    completed_sprint_id = await session.scalar(
        select(Sprint.id)
        .join(SprintItem, SprintItem.sprint_id == Sprint.id)
        .where(
            SprintItem.backlog_item_id == item_id,
            Sprint.status == "completed",
        )
        .limit(1)
    )
    return completed_sprint_id is not None


async def ensure_sprint_constraints_for_backlog_updates(
    session: AsyncSession,
    updated_items: Sequence[tuple[BacklogItem, float | None, int | None]],
) -> None:
    """Проверяет запрет правки оценок в completed-спринте и ёмкость активных/плановых спринтов."""
    changed_updates = [
        (item, next_hours, next_sp)
        for item, next_hours, next_sp in updated_items
        if next_hours != item.estimate_hours or next_sp != item.story_points
    ]
    if not changed_updates:
        return

    changed_ids = [item.id for item, _h, _sp in changed_updates]
    completed_item_id = await session.scalar(
        select(SprintItem.backlog_item_id)
        .join(Sprint, Sprint.id == SprintItem.sprint_id)
        .where(
            SprintItem.backlog_item_id.in_(changed_ids),
            Sprint.status == "completed",
        )
        .limit(1)
    )
    if completed_item_id is not None:
        raise AppError(
            code="SPRINT_COMPLETED",
            message="Нельзя изменить оценку задачи из завершённого спринта",
            status_code=409,
            details={"item_id": completed_item_id},
        )

    override_by_id: dict[str, tuple[float | None, int | None]] = {
        item.id: (next_hours, next_sp) for item, next_hours, next_sp in updated_items
    }
    changed_hours_ids = {
        item.id for item, next_hours, _sp in changed_updates if next_hours != item.estimate_hours
    }
    changed_sp_ids = {
        item.id for item, _h, next_sp in changed_updates if next_sp != item.story_points
    }

    sprints = list(
        (
            await session.scalars(
                select(Sprint)
                .join(SprintItem, SprintItem.sprint_id == Sprint.id)
                .where(
                    SprintItem.backlog_item_id.in_(changed_ids),
                    Sprint.status.in_(("active", "draft", "planned")),
                )
                .distinct()
                .order_by(Sprint.number.asc(), Sprint.id.asc())
            )
        ).all()
    )
    if not sprints:
        return

    sprint_ids = [sprint.id for sprint in sprints]
    rows = (
        await session.execute(
            select(SprintItem.sprint_id, BacklogItem)
            .join(BacklogItem, BacklogItem.id == SprintItem.backlog_item_id)
            .where(SprintItem.sprint_id.in_(sprint_ids))
        )
    ).all()
    items_by_sprint: dict[str, list[BacklogItem]] = {}
    for sprint_id, row in rows:
        items_by_sprint.setdefault(sprint_id, []).append(row)

    for sprint in sprints:
        sprint_items = items_by_sprint.get(sprint.id, [])
        unit = cast(CapacityUnit, sprint.capacity_unit)
        relevant_ids = changed_hours_ids if unit == "hours" else changed_sp_ids
        if not any(row.id in relevant_ids for row in sprint_items):
            continue
        summary = compute_sprint_capacity(
            capacity_unit=unit,
            capacity_limit=sprint.capacity_limit,
            team_availability=TeamAvailability.model_validate(sprint.team_availability_json or {}),
            items=[
                SprintItemCapacityInput(
                    id=row.id,
                    estimate_hours=(
                        override_by_id[row.id][0]
                        if row.id in override_by_id
                        else row.estimate_hours
                    ),
                    story_points=(
                        override_by_id[row.id][1] if row.id in override_by_id else row.story_points
                    ),
                )
                for row in sprint_items
            ],
        )
        if summary.over_capacity:
            raise AppError(
                code="SPRINT_CAPACITY_EXCEEDED",
                message="Обновление оценки превышает доступную ёмкость спринта",
                status_code=409,
                details={
                    "sprint_id": sprint.id,
                    "planned_total": summary.planned_total,
                    "capacity_limit": summary.capacity_limit,
                },
            )


async def _get_backlog_item_or_404(
    session: AsyncSession,
    project_id: str,
    item_id: str,
) -> BacklogItem:
    """Возвращает карточку бэклога в рамках проекта или 404 без раскрытия чужих ID."""
    item = await session.scalar(
        select(BacklogItem).where(
            BacklogItem.id == item_id,
            BacklogItem.project_id == project_id,
        )
    )
    if item is None:
        raise AppError(
            code="NOT_FOUND",
            message="Задача бэклога не найдена",
            status_code=404,
        )
    return item


def _format_onboarding_lines(onboarding_json: dict[str, Any]) -> list[str]:
    """Извлекает непустые поля анкеты онбординга для текста ТЗ."""
    labels = (
        ("idea_summary", "Идея"),
        ("team_info", "Команда"),
        ("experience_level", "Опыт"),
    )
    lines: list[str] = []
    for key, label in labels:
        raw = onboarding_json.get(key)
        if isinstance(raw, str) and raw.strip():
            lines.append(f"- {label}: {raw.strip()}")
    if onboarding_json.get("needs_idea_help") is True:
        lines.append("- Требуется помощь в проработке идеи: да")
    return lines


def _format_smarter_lines(artifact: Artifact | None) -> tuple[list[str], str]:
    """Формирует строки цели SMARTER и краткую выжимку для context_summary."""
    if artifact is None or not isinstance(artifact.data_json, dict):
        return [], ""
    data = artifact.data_json
    fields = (
        ("final_statement", "Итоговая формулировка"),
        ("specific", "Specific"),
        ("measurable", "Measurable"),
        ("achievable", "Achievable"),
        ("relevant", "Relevant"),
        ("time_bound", "Time-bound"),
        ("evaluate", "Evaluate"),
        ("reevaluate", "Reevaluate"),
    )
    lines: list[str] = []
    headline = ""
    for key, label in fields:
        raw = data.get(key)
        if isinstance(raw, str) and raw.strip():
            cleaned = raw.strip()
            lines.append(f"- {label}: {cleaned}")
            if not headline:
                headline = cleaned
    return lines, headline


def _format_sprint_lines(sprint: Sprint | None) -> tuple[list[str], str]:
    """Формирует блок активного спринта для Markdown-ТЗ и краткой сводки."""
    if sprint is None:
        return [], ""
    lines = [f"- Спринт #{sprint.number}: {sprint.title}"]
    if sprint.goal.strip():
        lines.append(f"- Цель спринта: {sprint.goal.strip()}")
    if sprint.start_date or sprint.end_date:
        lines.append(f"- Даты: {sprint.start_date or '—'} .. {sprint.end_date or '—'}")
    if sprint.definition_of_done.strip():
        lines.append(f"- Definition of Done: {sprint.definition_of_done.strip()}")
    summary = f"Активный спринт #{sprint.number} «{sprint.title}»"
    if sprint.goal.strip():
        summary += f" (цель: {sprint.goal.strip()})"
    return lines, summary


async def list_backlog_items(
    session: AsyncSession,
    project_id: str,
    user_id: str,
    *,
    q: str | None = None,
    item_type: BacklogItemType | None = None,
    priority: BacklogPriority | None = None,
    status: BacklogStatus | None = None,
    assignee_user_id: str | None = None,
    executor: BacklogExecutor | None = None,
) -> BacklogListResponse:
    """Возвращает отфильтрованный список задач бэклога, ревизию проекта и cycle time."""
    if session.in_transaction():
        project, _member = await get_accessible_project(session, project_id, user_id)
        all_rows = await _load_project_backlog_items(session, project_id)
        backlog_version = project.backlog_version
    else:
        async with session.begin():
            # При isolation_level=None в aiosqlite явный BEGIN фиксирует единый WAL-снимок.
            await session.execute(text("BEGIN"))
            project, _member = await get_accessible_project(session, project_id, user_id)
            all_rows = await _load_project_backlog_items(session, project_id)
            backlog_version = project.backlog_version
    cycle_time = compute_backlog_cycle_time(all_rows)

    rows = all_rows
    if item_type is not None:
        rows = [item for item in rows if item.item_type == item_type]
    if priority is not None:
        rows = [item for item in rows if item.priority == priority]
    if status is not None:
        rows = [item for item in rows if item.status == status]
    if assignee_user_id is not None and assignee_user_id.strip():
        target_assignee = assignee_user_id.strip()
        rows = [item for item in rows if item.assignee_user_id == target_assignee]
    if executor is not None:
        rows = [item for item in rows if item.executor == executor]

    # Фильтруем q через casefold() в Python для корректного поиска кириллицы в SQLite.
    if q is not None:
        needle = q.strip().casefold()
        if needle:
            rows = [
                item
                for item in rows
                if needle in item.title.casefold()
                or needle in item.epic.casefold()
                or needle in item.executor_reason.casefold()
            ]

    return BacklogListResponse(
        backlog_version=backlog_version,
        items=[BacklogItemOut.model_validate(item) for item in rows],
        cycle_time=cycle_time,
    )


async def create_backlog_item(
    session_factory: async_sessionmaker[AsyncSession],
    project_id: str,
    user_id: str,
    payload: BacklogItemCreate,
    settings: Settings,
) -> BacklogItemOut:
    """Создаёт карточку бэклога с проверкой квоты, участника и нормализацией позиций."""
    async with begin_immediate(session_factory) as session:
        project, _member = await get_accessible_project(session, project_id, user_id)
        existing_items = await _load_project_backlog_items(session, project_id)
        if len(existing_items) >= settings.max_backlog_items_per_project:
            raise AppError(
                code="QUOTA_EXCEEDED",
                message="Превышен лимит количества задач бэклога в одном проекте",
                status_code=409,
                details={
                    "resource": "backlog_items",
                    "limit": settings.max_backlog_items_per_project,
                },
            )

        await _ensure_assignee_member(session, project_id, payload.assignee_user_id)
        _normalize_positions(existing_items)

        now = utc_now()
        started_at, completed_at = initial_backlog_timestamps(payload.status, now)
        item = BacklogItem(
            project_id=project_id,
            title=payload.title,
            item_type=payload.item_type,
            priority=payload.priority,
            status=payload.status,
            epic=payload.epic,
            assignee_user_id=payload.assignee_user_id,
            executor=payload.executor,
            executor_reason=payload.executor_reason,
            estimate_hours=payload.estimate_hours,
            story_points=payload.story_points,
            result_url=payload.result_url,
            acceptance_criteria_json=list(payload.acceptance_criteria),
            position=len(existing_items),
            version=1,
            started_at=started_at,
            completed_at=completed_at,
            created_at=now,
            updated_at=now,
        )
        session.add(item)
        project.backlog_version += 1
        project.updated_at = now
        await session.flush()

    return BacklogItemOut.model_validate(item)


async def update_backlog_item(
    session_factory: async_sessionmaker[AsyncSession],
    project_id: str,
    user_id: str,
    item_id: str,
    payload: BacklogItemUpdate,
) -> BacklogItemOut:
    """Частично обновляет карточку бэклога с оптимистичной блокировкой по version."""
    async with begin_immediate(session_factory) as session:
        project, _member = await get_accessible_project(session, project_id, user_id)
        item = await _get_backlog_item_or_404(session, project_id, item_id)

        if payload.expected_version != item.version:
            raise AppError(
                code="BACKLOG_VERSION_CONFLICT",
                message="Версия задачи бэклога устарела, обновите данные",
                status_code=409,
                details={
                    "expected_version": payload.expected_version,
                    "current_version": item.version,
                },
            )

        fields = payload.model_fields_set - {"expected_version"}
        if "assignee_user_id" in fields:
            await _ensure_assignee_member(session, project_id, payload.assignee_user_id)
            item.assignee_user_id = payload.assignee_user_id

        now = utc_now()
        if "title" in fields and payload.title is not None:
            item.title = payload.title
        if "item_type" in fields and payload.item_type is not None:
            item.item_type = payload.item_type
        if "priority" in fields and payload.priority is not None:
            item.priority = payload.priority
        if "status" in fields and payload.status is not None:
            apply_backlog_status_timestamps(item, payload.status, now)
        if "epic" in fields and payload.epic is not None:
            item.epic = payload.epic
        if "executor" in fields and payload.executor is not None:
            item.executor = payload.executor
        if "executor_reason" in fields and payload.executor_reason is not None:
            item.executor_reason = payload.executor_reason
        next_estimate_hours = (
            payload.estimate_hours if "estimate_hours" in fields else item.estimate_hours
        )
        next_story_points = payload.story_points if "story_points" in fields else item.story_points
        await ensure_sprint_constraints_for_backlog_updates(
            session,
            [(item, next_estimate_hours, next_story_points)],
        )
        if "estimate_hours" in fields:
            item.estimate_hours = payload.estimate_hours
        if "story_points" in fields:
            item.story_points = payload.story_points
        if "result_url" in fields:
            item.result_url = payload.result_url
        if "acceptance_criteria" in fields and payload.acceptance_criteria is not None:
            item.acceptance_criteria_json = list(payload.acceptance_criteria)

        item.version += 1
        item.updated_at = now
        project.backlog_version += 1
        project.updated_at = now
        await session.flush()

    return BacklogItemOut.model_validate(item)


async def delete_backlog_item(
    session_factory: async_sessionmaker[AsyncSession],
    project_id: str,
    user_id: str,
    item_id: str,
    expected_version: int | None = None,
) -> None:
    """Удаляет карточку бэклога и пересчитывает позиции оставшихся элементов."""
    async with begin_immediate(session_factory) as session:
        project, _member = await get_accessible_project(session, project_id, user_id)
        item = await _get_backlog_item_or_404(session, project_id, item_id)

        if expected_version is not None and expected_version != item.version:
            raise AppError(
                code="VERSION_CONFLICT",
                message="Версия задачи бэклога устарела, обновите данные",
                status_code=409,
                details={
                    "expected_version": expected_version,
                    "current_version": item.version,
                },
            )

        if await _has_completed_sprint(session, item.id):
            raise AppError(
                code="SPRINT_COMPLETED",
                message="Нельзя удалить задачу из завершённого спринта",
                status_code=409,
                details={"item_id": item.id},
            )

        await session.delete(item)
        await session.flush()

        remaining = await _load_project_backlog_items(session, project_id)
        _normalize_positions(remaining)

        now = utc_now()
        project.backlog_version += 1
        project.updated_at = now
        await session.flush()


async def reorder_backlog_items(
    session_factory: async_sessionmaker[AsyncSession],
    project_id: str,
    user_id: str,
    payload: BacklogReorderRequest,
) -> BacklogListResponse:
    """Атомарно переставляет карточку в начало или сразу после указанной карточки."""
    async with begin_immediate(session_factory) as session:
        project, _member = await get_accessible_project(session, project_id, user_id)
        if payload.backlog_version != project.backlog_version:
            raise AppError(
                code="BACKLOG_VERSION_CONFLICT",
                message="Версия бэклога устарела, обновите список перед перестановкой",
                status_code=409,
                details={
                    "expected_backlog_version": payload.backlog_version,
                    "current_backlog_version": project.backlog_version,
                },
            )

        items = await _load_project_backlog_items(session, project_id)
        by_id = {item.id: item for item in items}
        target_item = by_id.get(payload.item_id)
        if target_item is None:
            raise AppError(
                code="NOT_FOUND",
                message="Задача бэклога не найдена",
                status_code=404,
            )
        if payload.after_item_id is not None and payload.after_item_id not in by_id:
            raise AppError(
                code="NOT_FOUND",
                message="Опорная задача бэклога не найдена",
                status_code=404,
            )

        reordered = [item for item in items if item.id != payload.item_id]
        if payload.after_item_id is None:
            reordered.insert(0, target_item)
        else:
            anchor_idx = next(
                idx for idx, item in enumerate(reordered) if item.id == payload.after_item_id
            )
            reordered.insert(anchor_idx + 1, target_item)

        _normalize_positions(reordered)
        now = utc_now()
        project.backlog_version += 1
        project.updated_at = now
        await session.flush()

    return BacklogListResponse(
        backlog_version=project.backlog_version,
        items=[BacklogItemOut.model_validate(item) for item in reordered],
        cycle_time=compute_backlog_cycle_time(reordered),
    )


async def build_agent_brief(
    session: AsyncSession,
    project_id: str,
    user_id: str,
    item_id: str,
) -> AgentBriefOut:
    """Формирует детерминированное ТЗ по задаче без вызовов LLM (для human и agent)."""
    project, _member = await get_accessible_project(session, project_id, user_id)
    item = await _get_backlog_item_or_404(session, project_id, item_id)

    smarter_artifact = await session.scalar(
        select(Artifact).where(
            Artifact.project_id == project_id,
            Artifact.module_type == "smarter",
        )
    )
    active_sprint = await session.scalar(
        select(Sprint).where(
            Sprint.project_id == project_id,
            Sprint.status == "active",
        )
    )

    onboarding = project.onboarding_json if isinstance(project.onboarding_json, dict) else {}
    onboarding_lines = _format_onboarding_lines(onboarding)
    smarter_lines, smarter_headline = _format_smarter_lines(smarter_artifact)
    sprint_lines, sprint_summary = _format_sprint_lines(active_sprint)
    criteria = list(item.acceptance_criteria_json)

    md_sections: list[str] = [
        f"# ТЗ по задаче: {item.title}",
        "",
        "## Параметры задачи",
        f"- ID: `{item.id}`",
        f"- Тип: {item.item_type}",
        f"- Приоритет: {item.priority}",
        f"- Статус: {item.status}",
        f"- Исполнитель (режим): {item.executor}",
        f"- Ответственный (user_id): {item.assignee_user_id or 'не назначен'}",
    ]
    if item.epic:
        md_sections.append(f"- Эпик: {item.epic}")
    if item.executor_reason:
        md_sections.append(f"- Обоснование режима: {item.executor_reason}")
    if item.estimate_hours is not None:
        md_sections.append(f"- Оценка (часы): {item.estimate_hours}")
    if item.story_points is not None:
        md_sections.append(f"- Оценка (SP): {item.story_points}")
    if item.result_url:
        md_sections.append(f"- Ссылка на результат: {item.result_url}")

    md_sections.extend(["", "## Критерии приёмки"])
    if criteria:
        md_sections.extend(f"- {criterion}" for criterion in criteria)
    else:
        md_sections.append("- Критерии приёмки не указаны")

    md_sections.extend(["", "## Контекст проекта", f"- Проект: {project.title}"])
    if project.description.strip():
        md_sections.append(f"- Описание: {project.description.strip()}")
    md_sections.extend(onboarding_lines)

    if smarter_lines:
        md_sections.extend(["", "## Цель SMARTER", *smarter_lines])
    if sprint_lines:
        md_sections.extend(["", "## Активный спринт", *sprint_lines])

    md_sections.extend(
        [
            "",
            "## Передача внешнему агенту и приёмка",
            "- Внешний ИИ-агент запускается вне DreamForge; результат проверяет владелец задачи.",
            (
                "- После выполнения проверьте критерии приёмки и "
                "подтвердите статус задачи в бэклоге DreamForge."
            ),
        ]
    )

    summary_parts = [f"Проект «{project.title}»"]
    if project.description.strip():
        summary_parts.append(project.description.strip())
    raw_idea = onboarding.get("idea_summary")
    if isinstance(raw_idea, str) and raw_idea.strip():
        summary_parts.append(f"Идея: {raw_idea.strip()}")
    if smarter_headline:
        summary_parts.append(f"SMARTER: {smarter_headline}")
    if sprint_summary:
        summary_parts.append(sprint_summary)

    return AgentBriefOut(
        item_id=item.id,
        executor=cast(BacklogExecutor, item.executor),
        title=item.title,
        result_url=item.result_url,
        brief_markdown="\n".join(md_sections),
        acceptance_criteria=criteria,
        context_summary=" | ".join(summary_parts),
    )
