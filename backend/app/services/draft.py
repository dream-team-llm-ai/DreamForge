"""Сервисный слой атомарного применения и отклонения multi-target ИИ-черновиков (HITL)."""

from __future__ import annotations

import copy
import unicodedata
from typing import Any, cast

from pydantic import ValidationError
from sqlalchemy import delete, func, select, update
from sqlalchemy.engine import CursorResult
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.config import Settings
from app.core.concurrency import RuntimeLocks
from app.core.errors import AppError
from app.schemas.artifact import ArtifactModule
from app.schemas.backlog import (
    BacklogDraftPatch,
    BacklogItemOut,
    find_duplicate_title_warnings,
)
from app.schemas.dialog import DraftApplyResponse, DraftDismissResponse
from app.schemas.sprint import (
    CapacityUnit,
    ImplementationPlanItem,
    SprintDetailOut,
    SprintDraftPatch,
    SprintItemCapacityInput,
    SprintStatus,
    TeamAvailability,
    compute_sprint_capacity,
)
from app.schemas.team_review import (
    ReviewImprovementItem,
    TeamReviewDraftPatch,
    TeamReviewItemsData,
)
from app.services.artifact import persist_artifact_version
from app.services.backlog import (
    apply_backlog_status_timestamps,
    ensure_sprint_constraints_for_backlog_updates,
    initial_backlog_timestamps,
)
from app.services.membership import get_accessible_project
from app.services.team_review import to_team_review_out
from app.storage.database import begin_immediate
from app.storage.models import (
    AiDraft,
    Artifact,
    BacklogItem,
    Material,
    Project,
    ProjectMember,
    Sprint,
    SprintItem,
    TeamReview,
    utc_now,
)


async def _get_accessible_draft(
    session: AsyncSession,
    project_id: str,
    draft_id: str,
    user_id: str,
) -> tuple[Project, AiDraft]:
    project, _member = await get_accessible_project(session, project_id, user_id)
    stmt = select(AiDraft).where(AiDraft.id == draft_id, AiDraft.project_id == project_id)
    draft = await session.scalar(stmt)
    if draft is None:
        raise AppError(code="NOT_FOUND", message="Черновик не найден", status_code=404)
    return project, draft


async def _ensure_project_members(
    session: AsyncSession,
    project_id: str,
    user_ids: set[str],
    *,
    field_label: str,
) -> None:
    if not user_ids:
        return
    present = set(
        (
            await session.scalars(
                select(ProjectMember.user_id).where(
                    ProjectMember.project_id == project_id,
                    ProjectMember.user_id.in_(user_ids),
                )
            )
        ).all()
    )
    missing = sorted(user_ids - present)
    if missing:
        raise AppError(
            code="VALIDATION_ERROR",
            message=f"Участник из {field_label} не состоит в данном проекте",
            status_code=422,
            details={"missing_user_ids": missing, "field": field_label},
        )


def _normalize_rationale(rationale: str | None) -> str | None:
    if not isinstance(rationale, str):
        return None
    cleaned = rationale.strip()
    return cleaned or None


def _norm_plan_action(action: str) -> str:
    return " ".join(action.split()).casefold()


def _merge_sprint_implementation_plan(
    patch_json: dict[str, Any],
    patch_plan: list[ImplementationPlanItem],
    existing_plan_raw: list[Any] | None,
) -> list[ImplementationPlanItem]:
    """Сохраняет прежний план или assignee_user_id при обновлении существующего спринта."""
    existing_plan = [
        ImplementationPlanItem.model_validate(step)
        for step in (existing_plan_raw or [])
        if isinstance(step, dict)
    ]
    if existing_plan and ("implementation_plan" not in patch_json or not patch_plan):
        return existing_plan
    if not existing_plan or not patch_plan:
        return list(patch_plan)

    by_action_order: dict[tuple[str, int], str] = {}
    action_assignees: dict[str, list[str | None]] = {}
    for idx, prev_step in enumerate(existing_plan):
        norm_action = _norm_plan_action(prev_step.action)
        action_assignees.setdefault(norm_action, []).append(prev_step.assignee_user_id)
        if prev_step.assignee_user_id is not None:
            by_action_order[(norm_action, idx)] = prev_step.assignee_user_id

    merged: list[ImplementationPlanItem] = []
    for idx, step in enumerate(patch_plan):
        if step.assignee_user_id is None:
            norm_action = _norm_plan_action(step.action)
            matched_assignee = by_action_order.get((norm_action, idx))
            if matched_assignee is None:
                candidates = action_assignees.get(norm_action) or []
                if len(candidates) == 1:
                    matched_assignee = candidates[0]
            if matched_assignee is not None:
                step = step.model_copy(update={"assignee_user_id": matched_assignee})
        merged.append(step)
    return merged


def _build_sprint_detail_out(sprint: Sprint, items: list[BacklogItem]) -> SprintDetailOut:
    availability = TeamAvailability.model_validate(sprint.team_availability_json or {})
    plan = [
        ImplementationPlanItem.model_validate(step)
        for step in (sprint.implementation_plan_json or [])
    ]
    unit = cast(CapacityUnit, sprint.capacity_unit)
    summary = compute_sprint_capacity(
        capacity_unit=unit,
        capacity_limit=sprint.capacity_limit,
        team_availability=availability,
        items=[
            SprintItemCapacityInput(
                id=item.id,
                estimate_hours=item.estimate_hours,
                story_points=item.story_points,
            )
            for item in items
        ],
    )
    return SprintDetailOut(
        id=sprint.id,
        project_id=sprint.project_id,
        number=sprint.number,
        title=sprint.title,
        status=cast(SprintStatus, sprint.status),
        goal=sprint.goal,
        start_date=sprint.start_date,
        end_date=sprint.end_date,
        team_availability=availability,
        capacity_unit=unit,
        capacity_limit=sprint.capacity_limit,
        implementation_plan=plan,
        definition_of_done=sprint.definition_of_done,
        version=sprint.version,
        capacity_summary=summary,
        created_at=sprint.created_at,
        updated_at=sprint.updated_at,
        items=[BacklogItemOut.model_validate(item) for item in items],
    )


def _deduplicate_new_research_findings(candidate: dict[str, Any], current: dict[str, Any]) -> None:
    """Не добавляет повтор уже сохранённого вывода с теми же источниками."""
    proposed = candidate.get("findings")
    previous = current.get("findings")
    if not isinstance(proposed, list) or not isinstance(previous, list):
        return

    def _norm_id(raw: Any) -> str:
        return raw.strip() if isinstance(raw, str) else ""

    def _norm_text(raw: Any) -> str:
        if not isinstance(raw, str):
            return ""
        return " ".join(unicodedata.normalize("NFC", raw).split()).casefold()

    def _norm_sources(raw: Any) -> frozenset[str] | None:
        if not isinstance(raw, list):
            return None
        return frozenset(s.strip().upper() for s in raw if isinstance(s, str) and s.strip())

    def _same_finding_content(left: dict[str, Any], right: dict[str, Any]) -> bool:
        return _norm_text(left.get("text")) == _norm_text(right.get("text")) and _norm_sources(
            left.get("cited_source_ids")
        ) == _norm_sources(right.get("cited_source_ids"))

    previous_items = [item for item in previous if isinstance(item, dict)]
    previous_ids = {pid for item in previous_items if (pid := _norm_id(item.get("id")))}
    proposed_by_id = {
        pid: item
        for item in proposed
        if isinstance(item, dict) and (pid := _norm_id(item.get("id")))
    }

    def previous_duplicate(item: Any) -> dict[str, Any] | None:
        if not isinstance(item, dict):
            return None
        item_id = _norm_id(item.get("id"))
        if item_id and item_id in previous_ids:
            return None
        norm_text = _norm_text(item.get("text"))
        norm_sources = _norm_sources(item.get("cited_source_ids"))
        if not isinstance(item.get("text"), str) or norm_sources is None:
            return None
        return next(
            (
                old
                for old in previous_items
                if isinstance(old.get("text"), str)
                and _norm_text(old.get("text")) == norm_text
                and _norm_sources(old.get("cited_source_ids")) == norm_sources
            ),
            None,
        )

    deduplicated: list[Any] = []
    emitted_ids: set[str] = set()
    for item in proposed:
        duplicate = previous_duplicate(item)
        if duplicate is None:
            item_id = _norm_id(item.get("id")) if isinstance(item, dict) else ""
            if item_id and item_id in emitted_ids:
                continue
            deduplicated.append(item)
            if item_id:
                emitted_ids.add(item_id)
            continue

        dup_id = _norm_id(duplicate.get("id"))
        if not dup_id:
            continue
        prior_in_patch = proposed_by_id.get(dup_id)
        if prior_in_patch is None:
            if dup_id not in emitted_ids:
                deduplicated.append(copy.deepcopy(duplicate))
                proposed_by_id[dup_id] = duplicate
                emitted_ids.add(dup_id)
        elif not _same_finding_content(prior_in_patch, duplicate):
            item_id = _norm_id(item.get("id")) if isinstance(item, dict) else ""
            if not item_id or item_id not in emitted_ids:
                deduplicated.append(item)
                if item_id:
                    emitted_ids.add(item_id)
    candidate["findings"] = deduplicated


async def _apply_artifact_draft(
    session: AsyncSession,
    *,
    project_id: str,
    owner_id: str,
    draft: AiDraft,
    clean_rationale: str | None,
) -> DraftApplyResponse:
    module = cast(ArtifactModule, draft.artifact_type)
    artifact = await session.scalar(
        select(Artifact).where(
            Artifact.project_id == project_id,
            Artifact.module_type == module,
        )
    )
    current_version = artifact.current_version if artifact is not None else 0
    base_version = int(draft.base_revisions_json.get("artifact", 0))

    if base_version != current_version:
        raise AppError(
            code="DRAFT_STALE",
            message="Артефакт был изменён после создания черновика",
            status_code=409,
            details={
                "base_revisions": copy.deepcopy(draft.base_revisions_json),
                "current_revisions": {"artifact": current_version},
            },
        )

    base_materials = draft.base_revisions_json.get("materials")
    if isinstance(base_materials, dict) and base_materials:
        mat_codes = [str(code).strip().upper() for code in base_materials if str(code).strip()]
        mat_rows = list(
            (
                await session.scalars(
                    select(Material).where(
                        Material.project_id == project_id,
                        Material.code.in_(mat_codes),
                    )
                )
            ).all()
        )
        current_by_code = {row.code.strip().upper(): row for row in mat_rows}
        for raw_code, expected_meta in base_materials.items():
            code = str(raw_code).strip().upper()
            row = current_by_code.get(code)
            expected_status = (
                expected_meta.get("status") if isinstance(expected_meta, dict) else None
            )
            expected_updated_at = (
                expected_meta.get("updated_at") if isinstance(expected_meta, dict) else None
            )
            if (
                row is None
                or row.status != "conducted"
                or expected_status != "conducted"
                or not isinstance(expected_updated_at, str)
                or row.updated_at.isoformat() != expected_updated_at
            ):
                raise AppError(
                    code="DRAFT_STALE",
                    message=(
                        "Исходные материалы анализа были изменены или удалены "
                        "после создания черновика"
                    ),
                    status_code=409,
                    details={
                        "base_revisions": copy.deepcopy(draft.base_revisions_json),
                        "current_revisions": {
                            "materials": {
                                c: (
                                    {"status": r.status, "updated_at": r.updated_at.isoformat()}
                                    if (r := current_by_code.get(c)) is not None
                                    else None
                                )
                                for c in mat_codes
                            }
                        },
                    },
                )

    candidate_data = copy.deepcopy(artifact.data_json) if artifact is not None else {}
    candidate_data.update(copy.deepcopy(draft.patch_json))
    if module == "research_analysis" and artifact is not None:
        _deduplicate_new_research_findings(candidate_data, artifact.data_json)

    artifact, validated_data = await persist_artifact_version(
        session,
        project_id=project_id,
        module=module,
        artifact=artifact,
        current_version=current_version,
        candidate_data=candidate_data,
        source="ai_draft",
        created_by=owner_id,
        draft_id=draft.id,
        rationale=clean_rationale,
    )

    return DraftApplyResponse(
        draft_status="applied",
        target={"kind": "artifact", "id": artifact.id},
        artifact_version=artifact.current_version,
        updated_data=validated_data,
        rationale=clean_rationale,
    )


async def _apply_backlog_draft(
    session: AsyncSession,
    *,
    project: Project,
    draft: AiDraft,
    settings: Settings | None,
    clean_rationale: str | None,
) -> DraftApplyResponse:
    try:
        patch = BacklogDraftPatch.model_validate(draft.patch_json)
    except ValidationError as exc:
        raise AppError(
            code="VALIDATION_ERROR",
            message="Сохранённый патч бэклога невалиден",
            status_code=422,
        ) from exc

    assignee_ids = {
        item.assignee_user_id for item in patch.items if item.assignee_user_id is not None
    }
    await _ensure_project_members(session, project.id, assignee_ids, field_label="assignee_user_id")

    base_backlog_ver = int(draft.base_revisions_json.get("backlog_version", 0))
    if base_backlog_ver != project.backlog_version:
        raise AppError(
            code="DRAFT_STALE",
            message="Бэклог проекта был изменён после создания черновика",
            status_code=409,
            details={
                "base_revisions": copy.deepcopy(draft.base_revisions_json),
                "current_revisions": {"backlog_version": project.backlog_version},
            },
        )

    existing_rows = list(
        (
            await session.scalars(
                select(BacklogItem)
                .where(BacklogItem.project_id == project.id)
                .order_by(BacklogItem.position.asc(), BacklogItem.id.asc())
            )
        ).all()
    )
    by_id = {row.id: row for row in existing_rows}

    base_items_map_raw = draft.base_revisions_json.get("items")
    base_items_map: dict[str, int] = (
        {str(k): int(v) for k, v in base_items_map_raw.items()}
        if isinstance(base_items_map_raw, dict)
        else {}
    )
    new_count = 0
    for item in patch.items:
        if item.id is None:
            new_count += 1
            continue
        existing = by_id.get(item.id)
        if existing is None:
            raise AppError(
                code="DRAFT_STALE",
                message="Задача из черновика бэклога была удалена",
                status_code=409,
                details={
                    "missing_item_id": item.id,
                    "base_revisions": copy.deepcopy(draft.base_revisions_json),
                    "current_revisions": {
                        "backlog_version": project.backlog_version,
                        "items": {row.id: row.version for row in existing_rows},
                    },
                },
            )
        for expected_ver in (base_items_map.get(item.id), patch.base_item_versions.get(item.id)):
            if expected_ver is not None and int(expected_ver) != existing.version:
                raise AppError(
                    code="DRAFT_STALE",
                    message="Задача бэклога была изменена после создания черновика",
                    status_code=409,
                    details={
                        "item_id": item.id,
                        "current_version": existing.version,
                        "base_revisions": copy.deepcopy(draft.base_revisions_json),
                        "current_revisions": {
                            "backlog_version": project.backlog_version,
                            "items": {item.id: existing.version},
                        },
                    },
                )

    if (
        settings is not None
        and new_count > 0
        and len(existing_rows) + new_count > settings.max_backlog_items_per_project
    ):
        raise AppError(
            code="QUOTA_EXCEEDED",
            message="Превышен лимит количества задач в бэклоге проекта",
            status_code=409,
            details={
                "resource": "backlog_items",
                "limit": settings.max_backlog_items_per_project,
            },
        )

    raw_items = draft.patch_json.get("items")
    sprint_updates: list[tuple[BacklogItem, float | None, int | None]] = []
    for idx, item in enumerate(patch.items):
        if item.id is None:
            continue
        raw_item = (
            raw_items[idx]
            if isinstance(raw_items, list)
            and idx < len(raw_items)
            and isinstance(raw_items[idx], dict)
            else {}
        )
        row = by_id[item.id]
        next_hours = item.estimate_hours if "estimate_hours" in raw_item else row.estimate_hours
        next_sp = item.story_points if "story_points" in raw_item else row.story_points
        sprint_updates.append((row, next_hours, next_sp))
    if sprint_updates:
        await ensure_sprint_constraints_for_backlog_updates(session, sprint_updates)

    existing_title_rows = [{"id": row.id, "title": row.title} for row in existing_rows]
    duplicate_warnings = find_duplicate_title_warnings(patch.items, existing_title_rows)

    now = utc_now()
    created_ids: list[str] = []
    updated_ids: list[str] = []
    next_position = len(existing_rows)

    for idx, item in enumerate(patch.items):
        if item.id is not None:
            raw_item = (
                raw_items[idx]
                if isinstance(raw_items, list)
                and idx < len(raw_items)
                and isinstance(raw_items[idx], dict)
                else {}
            )
            row = by_id[item.id]
            if "title" in raw_item and item.title is not None:
                row.title = item.title
            if "item_type" in raw_item:
                row.item_type = item.item_type
            if "priority" in raw_item:
                row.priority = item.priority
            if "status" in raw_item:
                apply_backlog_status_timestamps(row, item.status, now)
            if "epic" in raw_item:
                row.epic = item.epic
            # Инвариант 2.2: если модель прислала None, сохраняем прежнее назначение команды.
            if "assignee_user_id" in raw_item and item.assignee_user_id is not None:
                row.assignee_user_id = item.assignee_user_id
            if "executor" in raw_item:
                row.executor = item.executor
            if "executor_reason" in raw_item:
                row.executor_reason = item.executor_reason
            if "estimate_hours" in raw_item:
                row.estimate_hours = item.estimate_hours
            if "story_points" in raw_item:
                row.story_points = item.story_points
            if "acceptance_criteria" in raw_item:
                row.acceptance_criteria_json = list(item.acceptance_criteria)
            row.version += 1
            row.updated_at = now
            updated_ids.append(row.id)
        else:
            assert item.title is not None
            started_at, completed_at = initial_backlog_timestamps(item.status, now)
            new_row = BacklogItem(
                project_id=project.id,
                title=item.title,
                item_type=item.item_type,
                priority=item.priority,
                status=item.status,
                epic=item.epic,
                assignee_user_id=item.assignee_user_id,
                executor=item.executor,
                executor_reason=item.executor_reason,
                estimate_hours=item.estimate_hours,
                story_points=item.story_points,
                acceptance_criteria_json=list(item.acceptance_criteria),
                position=next_position,
                version=1,
                started_at=started_at,
                completed_at=completed_at,
                created_at=now,
                updated_at=now,
            )
            next_position += 1
            session.add(new_row)
            await session.flush()
            existing_rows.append(new_row)
            created_ids.append(new_row.id)

    for idx, row in enumerate(existing_rows):
        row.position = idx

    project.backlog_version += 1
    project.updated_at = now
    await session.flush()

    return DraftApplyResponse(
        draft_status="applied",
        target={"kind": "backlog", "id": project.id},
        artifact_version=project.backlog_version,
        updated_data={
            "backlog_version": project.backlog_version,
            "created_ids": created_ids,
            "updated_ids": updated_ids,
            "duplicate_warnings": [warn.model_dump(mode="json") for warn in duplicate_warnings],
            "items": [
                BacklogItemOut.model_validate(row).model_dump(mode="json") for row in existing_rows
            ],
        },
        rationale=clean_rationale,
    )


async def _apply_sprint_draft(
    session: AsyncSession,
    *,
    project: Project,
    draft: AiDraft,
    settings: Settings | None,
    clean_rationale: str | None,
) -> DraftApplyResponse:
    try:
        patch = SprintDraftPatch.model_validate(draft.patch_json)
    except ValidationError as exc:
        raise AppError(
            code="VALIDATION_ERROR",
            message="Сохранённый патч спринта невалиден",
            status_code=422,
        ) from exc

    user_ids = {m.user_id for m in patch.team_availability.members} | {
        step.assignee_user_id
        for step in patch.implementation_plan
        if step.assignee_user_id is not None
    }
    await _ensure_project_members(
        session, project.id, user_ids, field_label="team_availability/implementation_plan"
    )

    base_backlog_ver = int(draft.base_revisions_json.get("backlog_version", 0))
    if base_backlog_ver != project.backlog_version:
        raise AppError(
            code="DRAFT_STALE",
            message="Бэклог проекта изменился после формирования черновика спринта",
            status_code=409,
            details={
                "base_revisions": copy.deepcopy(draft.base_revisions_json),
                "current_revisions": {"backlog_version": project.backlog_version},
            },
        )

    selected_items: list[BacklogItem] = []
    if patch.backlog_item_ids:
        rows = list(
            (
                await session.scalars(
                    select(BacklogItem).where(
                        BacklogItem.project_id == project.id,
                        BacklogItem.id.in_(patch.backlog_item_ids),
                    )
                )
            ).all()
        )
        items_by_id = {row.id: row for row in rows}
        missing_ids = [bid for bid in patch.backlog_item_ids if bid not in items_by_id]
        if missing_ids:
            raise AppError(
                code="DRAFT_STALE",
                message="Часть задач бэклога для спринта была удалена",
                status_code=409,
                details={
                    "missing_backlog_item_ids": missing_ids,
                    "base_revisions": copy.deepcopy(draft.base_revisions_json),
                    "current_revisions": {
                        "backlog_version": project.backlog_version,
                        "backlog_item_ids": sorted(items_by_id.keys()),
                    },
                },
            )
        selected_items = [items_by_id[bid] for bid in patch.backlog_item_ids]

    now = utc_now()
    sprint: Sprint
    effective_capacity_limit: float | None = patch.capacity_limit
    if draft.target_id is not None:
        existing_sprint = await session.scalar(
            select(Sprint).where(Sprint.id == draft.target_id, Sprint.project_id == project.id)
        )
        if existing_sprint is None:
            raise AppError(
                code="DRAFT_STALE",
                message="Целевой спринт для черновика не найден",
                status_code=409,
                details={
                    "base_revisions": copy.deepcopy(draft.base_revisions_json),
                    "current_revisions": {
                        "backlog_version": project.backlog_version,
                        "sprint": None,
                    },
                },
            )
        if existing_sprint.status == "completed":
            raise AppError(
                code="SPRINT_INVALID_STATE",
                message="Завершённый спринт нельзя изменять через черновик",
                status_code=409,
            )
        base_sprint_ver = int(draft.base_revisions_json.get("sprint", 0))
        if base_sprint_ver != existing_sprint.version:
            raise AppError(
                code="DRAFT_STALE",
                message="Спринт был изменён после создания черновика",
                status_code=409,
                details={
                    "base_revisions": copy.deepcopy(draft.base_revisions_json),
                    "current_revisions": {"sprint": existing_sprint.version},
                },
            )

        existing_avail = TeamAvailability.model_validate(
            existing_sprint.team_availability_json or {}
        )
        merged_members = (
            list(patch.team_availability.members)
            if patch.team_availability.members
            else list(existing_avail.members)
        )
        merged_reserve = (
            patch.team_availability.reserve_hours
            if patch.team_availability.reserve_hours > 0.0
            else existing_avail.reserve_hours
        )
        merged_notes = (
            patch.team_availability.notes if patch.team_availability.notes else existing_avail.notes
        )
        effective_avail = TeamAvailability(
            members=merged_members,
            reserve_hours=merged_reserve,
            notes=merged_notes,
        )
        # Паритет с parser.py: при AI-спринте (members=[]) без явного лимита сохраняем сохранённый.
        if (
            patch.capacity_unit == "hours"
            and effective_capacity_limit is None
            and not effective_avail.members
            and existing_sprint.capacity_unit == "hours"
            and existing_sprint.capacity_limit > 0.0
        ):
            effective_capacity_limit = round(float(existing_sprint.capacity_limit), 2)
        sprint = existing_sprint
    else:
        base_sprint_ver = int(draft.base_revisions_json.get("sprint", 0))
        if base_sprint_ver != 0:
            raise AppError(
                code="DRAFT_STALE",
                message="Несогласованная базовая ревизия нового спринта",
                status_code=409,
                details={
                    "base_revisions": copy.deepcopy(draft.base_revisions_json),
                    "current_revisions": {
                        "backlog_version": project.backlog_version,
                        "sprint": 0,
                    },
                },
            )
        concurrent_open = await session.scalar(
            select(Sprint.id).where(
                Sprint.project_id == project.id,
                Sprint.status.in_(("draft", "active")),
            )
        )
        if concurrent_open is not None:
            raise AppError(
                code="DRAFT_STALE",
                message="В проекте уже появился новый или активный спринт после создания черновика",
                status_code=409,
                details={
                    "concurrent_sprint_id": concurrent_open,
                    "base_revisions": copy.deepcopy(draft.base_revisions_json),
                    "current_revisions": {
                        "backlog_version": project.backlog_version,
                        "concurrent_sprint_id": concurrent_open,
                    },
                },
            )
        if settings is not None:
            sprint_count = int(
                (
                    await session.scalar(
                        select(func.count(Sprint.id)).where(Sprint.project_id == project.id)
                    )
                )
                or 0
            )
            if sprint_count >= settings.max_sprints_per_project:
                raise AppError(
                    code="QUOTA_EXCEEDED",
                    message="Превышен лимит количества спринтов в одном проекте",
                    status_code=409,
                    details={"resource": "sprints", "limit": settings.max_sprints_per_project},
                )
        effective_avail = patch.team_availability

    capacity = compute_sprint_capacity(
        capacity_unit=patch.capacity_unit,
        capacity_limit=effective_capacity_limit,
        team_availability=effective_avail,
        items=[
            SprintItemCapacityInput(
                id=item.id,
                estimate_hours=item.estimate_hours,
                story_points=item.story_points,
            )
            for item in selected_items
        ],
    )
    if capacity.over_capacity:
        raise AppError(
            code="SPRINT_CAPACITY_EXCEEDED",
            message="Суммарная оценка задач превышает доступную ёмкость спринта",
            status_code=409,
            details={"capacity_summary": capacity.model_dump(mode="json")},
        )

    effective_plan = (
        _merge_sprint_implementation_plan(
            draft.patch_json,
            patch.implementation_plan,
            sprint.implementation_plan_json,
        )
        if draft.target_id is not None
        else patch.implementation_plan
    )
    plan_json = [step.model_dump(mode="json") for step in effective_plan]
    avail_json = effective_avail.model_dump(mode="json")
    if draft.target_id is not None:
        sprint.title = patch.sprint_title
        sprint.goal = patch.goal
        sprint.start_date = patch.start_date
        sprint.end_date = patch.end_date
        sprint.team_availability_json = avail_json
        sprint.capacity_unit = patch.capacity_unit
        sprint.capacity_limit = capacity.capacity_limit
        sprint.implementation_plan_json = plan_json
        sprint.definition_of_done = patch.definition_of_done
        sprint.version += 1
        sprint.updated_at = now
        await session.execute(delete(SprintItem).where(SprintItem.sprint_id == sprint.id))
    else:
        max_num = int(
            (
                await session.scalar(
                    select(func.coalesce(func.max(Sprint.number), 0)).where(
                        Sprint.project_id == project.id
                    )
                )
            )
            or 0
        )
        sprint = Sprint(
            project_id=project.id,
            number=max_num + 1,
            title=patch.sprint_title,
            status="draft",
            goal=patch.goal,
            start_date=patch.start_date,
            end_date=patch.end_date,
            team_availability_json=avail_json,
            capacity_unit=patch.capacity_unit,
            capacity_limit=capacity.capacity_limit,
            implementation_plan_json=plan_json,
            definition_of_done=patch.definition_of_done,
            version=1,
            created_at=now,
            updated_at=now,
        )
        session.add(sprint)
        await session.flush()

    for idx, item in enumerate(selected_items):
        session.add(
            SprintItem(
                sprint_id=sprint.id,
                backlog_item_id=item.id,
                position=idx,
                added_at=now,
            )
        )
    await session.flush()

    detail = _build_sprint_detail_out(sprint, selected_items)
    return DraftApplyResponse(
        draft_status="applied",
        target={"kind": "sprint", "id": sprint.id},
        artifact_version=sprint.version,
        updated_data=detail.model_dump(mode="json"),
        rationale=clean_rationale,
    )


async def _apply_team_review_draft(
    session: AsyncSession,
    *,
    project: Project,
    owner_id: str,
    draft: AiDraft,
    settings: Settings | None,
    clean_rationale: str | None,
) -> DraftApplyResponse:
    try:
        patch = TeamReviewDraftPatch.model_validate(draft.patch_json)
    except ValidationError as exc:
        raise AppError(
            code="VALIDATION_ERROR",
            message="Сохранённый патч встречи команды невалиден",
            status_code=422,
        ) from exc

    owner_ids = {
        item.owner_user_id for item in patch.items.improvements if item.owner_user_id is not None
    }
    await _ensure_project_members(session, project.id, owner_ids, field_label="owner_user_id")

    verified_review_ids = {
        item.verified_in_review_id
        for item in patch.items.improvements
        if item.verified_in_review_id is not None
    }
    if verified_review_ids:
        known_reviews = set(
            (
                await session.scalars(
                    select(TeamReview.id).where(
                        TeamReview.project_id == project.id,
                        TeamReview.id.in_(verified_review_ids),
                    )
                )
            ).all()
        )
        if verified_review_ids - known_reviews:
            raise AppError(
                code="DRAFT_STALE",
                message="Указанная в черновике встреча проверки не найдена в проекте",
                status_code=409,
                details={
                    "base_revisions": copy.deepcopy(draft.base_revisions_json),
                    "current_revisions": {"known_review_ids": sorted(known_reviews)},
                },
            )

    if patch.sprint_id is not None:
        sprint_exists = await session.scalar(
            select(Sprint.id).where(Sprint.id == patch.sprint_id, Sprint.project_id == project.id)
        )
        if sprint_exists is None:
            raise AppError(
                code="DRAFT_STALE",
                message="Указанный в черновике спринт не найден в проекте",
                status_code=409,
                details={
                    "base_revisions": copy.deepcopy(draft.base_revisions_json),
                    "current_revisions": {"sprint_id": None},
                },
            )

    now = utc_now()
    canonical_data: dict[str, Any] = {
        "summary": patch.summary,
        "items": patch.items.model_dump(mode="json"),
    }

    if draft.target_id is not None:
        review = await session.scalar(
            select(TeamReview).where(
                TeamReview.id == draft.target_id, TeamReview.project_id == project.id
            )
        )
        base_ver = int(draft.base_revisions_json.get("team_review", 0))
        if review is None or review.version != base_ver:
            raise AppError(
                code="DRAFT_STALE",
                message="Запись встречи команды была изменена или удалена",
                status_code=409,
                details={
                    "base_revisions": copy.deepcopy(draft.base_revisions_json),
                    "current_revisions": {
                        "team_review": review.version if review is not None else None,
                    },
                },
            )
        existing_items = TeamReviewItemsData.model_validate(
            (review.data_json or {}).get("items") or {}
        )
        prev_by_action: dict[str, list[ReviewImprovementItem]] = {}
        for prev_imp in existing_items.improvements:
            prev_by_action.setdefault(prev_imp.action.strip().casefold(), []).append(prev_imp)
        for imp in patch.items.improvements:
            bucket = prev_by_action.get(imp.action.strip().casefold())
            if not bucket:
                continue
            prev_imp = bucket.pop(0)
            if imp.owner_user_id is None and prev_imp.owner_user_id is not None:
                imp.owner_user_id = prev_imp.owner_user_id
            if imp.status == "open" and prev_imp.status == "done":
                imp.status = prev_imp.status
            if imp.outcome_note is None and prev_imp.outcome_note is not None:
                imp.outcome_note = prev_imp.outcome_note
            if imp.verified_in_review_id is None and prev_imp.verified_in_review_id is not None:
                imp.verified_in_review_id = prev_imp.verified_in_review_id
            if imp.verified_at is None and prev_imp.verified_at is not None:
                imp.verified_at = prev_imp.verified_at
        canonical_data = {
            "summary": patch.summary,
            "items": patch.items.model_dump(mode="json"),
        }
        review.kind = patch.kind
        review.sprint_id = patch.sprint_id
        if patch.review_date is not None:
            review.review_date = patch.review_date
        review.data_json = canonical_data
        review.version += 1
        review.updated_at = now
        await session.flush()
    else:
        if settings is not None:
            review_count = int(
                (
                    await session.scalar(
                        select(func.count(TeamReview.id)).where(TeamReview.project_id == project.id)
                    )
                )
                or 0
            )
            if review_count >= settings.max_team_reviews_per_project:
                raise AppError(
                    code="QUOTA_EXCEEDED",
                    message="Превышен лимит количества встреч команды в одном проекте",
                    status_code=409,
                    details={
                        "resource": "team_reviews",
                        "limit": settings.max_team_reviews_per_project,
                    },
                )
        review = TeamReview(
            project_id=project.id,
            sprint_id=patch.sprint_id,
            kind=patch.kind,
            review_date=patch.review_date or now.date().isoformat(),
            author_user_id=owner_id,
            version=1,
            data_json=canonical_data,
            created_at=now,
            updated_at=now,
        )
        session.add(review)
        await session.flush()

    return DraftApplyResponse(
        draft_status="applied",
        target={"kind": "team_review", "id": review.id},
        artifact_version=review.version,
        updated_data=to_team_review_out(review).model_dump(mode="json"),
        rationale=clean_rationale,
    )


async def apply_draft(
    session_factory: async_sessionmaker[AsyncSession],
    locks: RuntimeLocks,
    project_id: str,
    owner_id: str,
    draft_id: str,
    *,
    settings: Settings | None = None,
    rationale: str | None = None,
) -> DraftApplyResponse:
    """Атомарно применяет черновик с защитой от гонок и ретраями без перезаписи rationale."""
    clean_rationale = _normalize_rationale(rationale)
    async with locks.apply_draft_lock, begin_immediate(session_factory) as session:
        project, draft = await _get_accessible_draft(session, project_id, draft_id, owner_id)

        if draft.status == "applied" and draft.applied_ref_json is not None:
            return DraftApplyResponse.model_validate(draft.applied_ref_json)

        if draft.status == "dismissed":
            raise AppError(
                code="DRAFT_DISMISSED",
                message="Отклонённый черновик нельзя применить",
                status_code=409,
            )

        claim_result = await session.execute(
            update(AiDraft)
            .where(
                AiDraft.id == draft_id,
                AiDraft.project_id == project_id,
                AiDraft.status == "pending",
            )
            .values(status="applying")
        )
        claimed_rows = (
            int(claim_result.rowcount or 0) if isinstance(claim_result, CursorResult) else 0
        )
        if claimed_rows != 1:
            raise AppError(
                code="DRAFT_STALE",
                message="Черновик уже обрабатывается или устарел",
                status_code=409,
                details={
                    "base_revisions": copy.deepcopy(draft.base_revisions_json),
                    "current_revisions": {"draft_status": draft.status},
                },
            )

        target_kind = draft.target_kind or "artifact"
        if target_kind == "artifact":
            response = await _apply_artifact_draft(
                session,
                project_id=project_id,
                owner_id=owner_id,
                draft=draft,
                clean_rationale=clean_rationale,
            )
        elif target_kind == "backlog":
            response = await _apply_backlog_draft(
                session,
                project=project,
                draft=draft,
                settings=settings,
                clean_rationale=clean_rationale,
            )
        elif target_kind == "sprint":
            response = await _apply_sprint_draft(
                session,
                project=project,
                draft=draft,
                settings=settings,
                clean_rationale=clean_rationale,
            )
        elif target_kind == "team_review":
            response = await _apply_team_review_draft(
                session,
                project=project,
                owner_id=owner_id,
                draft=draft,
                settings=settings,
                clean_rationale=clean_rationale,
            )
        else:
            raise AppError(
                code="DRAFT_STALE",
                message="Неизвестный тип цели черновика",
                status_code=409,
                details={
                    "base_revisions": copy.deepcopy(draft.base_revisions_json),
                    "current_revisions": {"target_kind": target_kind},
                },
            )

        draft.status = "applied"
        draft.applied_ref_json = response.model_dump(mode="json")
        return response


async def dismiss_draft(
    session_factory: async_sessionmaker[AsyncSession],
    project_id: str,
    owner_id: str,
    draft_id: str,
) -> DraftDismissResponse:
    """Отклоняет ожидающий черновик ИИ-тренера (идемпотентно для уже отклонённого)."""
    async with begin_immediate(session_factory) as session:
        _project, draft = await _get_accessible_draft(session, project_id, draft_id, owner_id)

        if draft.status == "dismissed":
            return DraftDismissResponse(draft_status="dismissed", id=draft.id)

        if draft.status == "applied":
            raise AppError(
                code="DRAFT_STALE",
                message="Уже применённый черновик нельзя отклонить",
                status_code=409,
                details={
                    "base_revisions": copy.deepcopy(draft.base_revisions_json),
                    "current_revisions": {"draft_status": draft.status},
                },
            )

        res = await session.execute(
            update(AiDraft)
            .where(
                AiDraft.id == draft_id,
                AiDraft.project_id == project_id,
                AiDraft.status == "pending",
            )
            .values(status="dismissed")
        )
        updated_rows = int(res.rowcount or 0) if isinstance(res, CursorResult) else 0
        if updated_rows != 1:
            raise AppError(
                code="DRAFT_STALE",
                message="Не удалось отклонить черновик в текущем состоянии",
                status_code=409,
                details={
                    "base_revisions": copy.deepcopy(draft.base_revisions_json),
                    "current_revisions": {"draft_status": draft.status},
                },
            )
        return DraftDismissResponse(draft_status="dismissed", id=draft.id)
