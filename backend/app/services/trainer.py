"""Сервис ходов ИИ-тренера: идемпотентность (author + cmid), first-message, AgentRunner, S1 и S4."""

import asyncio
import contextlib
import copy
import logging
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, timedelta
from typing import Any, Literal, cast

from sqlalchemy import func, or_, select, update
from sqlalchemy.engine import CursorResult
from sqlalchemy.exc import TimeoutError as SQLAlchemyTimeoutError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from sqlalchemy.orm import aliased

from app.agent.events import append_draft_ready_step, sanitize_agent_steps
from app.agent.runner import AgentRunner
from app.config import Settings
from app.core.concurrency import RuntimeLocks, track_shielded
from app.core.errors import AppError
from app.core.security import check_account_ban
from app.llm.base import (
    AgentTurnResult,
    ChatTransport,
    LLMRequest,
    MaterialCatalogItem,
    TurnTelemetry,
)
from app.llm.gateway import LLMGateway
from app.llm.prompts import PROMPT_VERSION
from app.schemas.artifact import ARTIFACT_TOP_LEVEL_KEYS
from app.schemas.dialog import (
    DialogModule,
    FirstMessageRequest,
    SendMessageRequest,
    SendMessageResponse,
    TrainerMode,
    TrainerStyle,
    UserMessageOut,
)
from app.schemas.project import ArtifactSnapshot, build_related_artifacts_summary
from app.schemas.sprint import (
    CapacityUnit,
    SprintItemCapacityInput,
    TeamAvailability,
    compute_sprint_capacity,
)
from app.schemas.team_review import TeamReviewItemsData
from app.services.dialog import (
    default_dialog_title,
    enforce_dialog_quota,
    get_accessible_dialog,
    to_assistant_message_out,
    to_user_message_out,
)
from app.services.membership import get_accessible_project, is_project_member
from app.storage.database import begin_immediate, reap_stale_runs
from app.storage.models import (
    AgentRun,
    AiDraft,
    Artifact,
    BacklogItem,
    Dialog,
    Material,
    Message,
    Project,
    Sprint,
    SprintItem,
    TeamReview,
    User,
    generate_uuid,
    utc_now,
)

_logger = logging.getLogger("dreamforge")
_CLEANUP_TIMEOUT_CAP_S = 1.5


class _MembershipRevokedError(Exception):
    """Внутреннее исключение отзыва членства в проекте между Фазой 1 и Фазой 2."""


@dataclass(frozen=True, slots=True)
class _FirstMessageDialogSpec:
    title: str | None
    module_type: DialogModule | None


@dataclass(frozen=True, slots=True)
class _TurnLookupResult:
    """Результат проверки клиентского хода: отсутствует, завершён или доступен для повтора."""

    status: Literal["absent", "completed", "retryable"]
    response: SendMessageResponse | None = None


async def _load_trainer_target_context(
    session: AsyncSession,
    *,
    project: Project,
    norm_mode: TrainerMode,
    norm_target_id: str | None,
    project_artifacts: list[Artifact],
    validate_target_existence: bool = True,
) -> tuple[str | None, dict[str, Any], int, dict[str, Any]]:
    """Собирает target_id, base_revisions, версию и полный 0-PII current_artifact_data."""
    project_id = project.id
    if norm_mode == "backlog":
        backlog_rows = list(
            (
                await session.scalars(
                    select(BacklogItem)
                    .where(BacklogItem.project_id == project_id)
                    .order_by(BacklogItem.position.asc(), BacklogItem.id.asc())
                )
            ).all()
        )
        items_payload = [
            {
                "id": item.id,
                "title": item.title,
                "item_type": item.item_type,
                "priority": item.priority,
                "status": item.status,
                "epic": item.epic,
                "executor": item.executor,
                "executor_reason": item.executor_reason,
                "estimate_hours": item.estimate_hours,
                "story_points": item.story_points,
                "acceptance_criteria": list(item.acceptance_criteria_json or []),
                "version": item.version,
                "has_assignee": item.assignee_user_id is not None,
            }
            for item in backlog_rows
        ]
        base_revisions: dict[str, Any] = {
            "backlog_version": int(project.backlog_version),
            "items": {item.id: int(item.version) for item in backlog_rows},
        }
        data: dict[str, Any] = {
            "backlog_version": int(project.backlog_version),
            "items": items_payload,
        }
        return None, base_revisions, int(project.backlog_version), data

    if norm_mode == "sprint":
        target_sprint: Sprint | None = None
        if norm_target_id is not None:
            target_sprint = await session.scalar(
                select(Sprint).where(Sprint.id == norm_target_id, Sprint.project_id == project_id)
            )
            if target_sprint is None and validate_target_existence:
                raise AppError(
                    code="NOT_FOUND",
                    message="Указанный спринт не найден в проекте",
                    status_code=404,
                )
        else:
            target_sprint = await session.scalar(
                select(Sprint).where(Sprint.project_id == project_id, Sprint.status == "active")
            )
            if target_sprint is None:
                target_sprint = await session.scalar(
                    select(Sprint)
                    .where(Sprint.project_id == project_id, Sprint.status == "draft")
                    .order_by(Sprint.number.desc(), Sprint.id.desc())
                    .limit(1)
                )

        backlog_rows = list(
            (
                await session.scalars(
                    select(BacklogItem)
                    .where(BacklogItem.project_id == project_id)
                    .order_by(BacklogItem.position.asc(), BacklogItem.id.asc())
                )
            ).all()
        )
        backlog_by_id = {item.id: item for item in backlog_rows}
        resolved_sprint_id = target_sprint.id if target_sprint is not None else None
        sprint_ver = int(target_sprint.version) if target_sprint is not None else 0

        sprint_payload: dict[str, Any] | None = None
        if target_sprint is not None:
            sprint_item_ids = list(
                (
                    await session.scalars(
                        select(SprintItem.backlog_item_id)
                        .where(SprintItem.sprint_id == target_sprint.id)
                        .order_by(SprintItem.position.asc(), SprintItem.id.asc())
                    )
                ).all()
            )
            selected_items = [backlog_by_id[bid] for bid in sprint_item_ids if bid in backlog_by_id]
            avail = TeamAvailability.model_validate(target_sprint.team_availability_json or {})
            cap_summary = compute_sprint_capacity(
                capacity_unit=cast(CapacityUnit, target_sprint.capacity_unit),
                capacity_limit=target_sprint.capacity_limit,
                team_availability=avail,
                items=[
                    SprintItemCapacityInput(
                        id=item.id,
                        estimate_hours=item.estimate_hours,
                        story_points=item.story_points,
                    )
                    for item in selected_items
                ],
            )
            sprint_payload = {
                "id": target_sprint.id,
                "number": target_sprint.number,
                "title": target_sprint.title,
                "status": target_sprint.status,
                "goal": target_sprint.goal,
                "start_date": target_sprint.start_date,
                "end_date": target_sprint.end_date,
                "capacity_unit": target_sprint.capacity_unit,
                "capacity_limit": target_sprint.capacity_limit,
                "raw_member_hours": cap_summary.raw_member_hours,
                "available_hours": cap_summary.available_hours,
                "reserve_hours": cap_summary.reserve_hours,
                "members_count": len(avail.members),
                "capacity_summary": cap_summary.model_dump(mode="json"),
                "backlog_item_ids": sprint_item_ids,
                "implementation_plan": [
                    {
                        "action": step.get("action", ""),
                        "executor": step.get("executor", "human"),
                        "deadline": step.get("deadline"),
                        "has_assignee": bool(step.get("assignee_user_id")),
                    }
                    for step in (target_sprint.implementation_plan_json or [])
                    if isinstance(step, dict)
                ],
                "definition_of_done": target_sprint.definition_of_done,
                "version": target_sprint.version,
            }

        backlog_summary = [
            {
                "id": item.id,
                "title": item.title,
                "item_type": item.item_type,
                "priority": item.priority,
                "status": item.status,
                "executor": item.executor,
                "estimate_hours": item.estimate_hours,
                "story_points": item.story_points,
                "has_assignee": item.assignee_user_id is not None,
            }
            for item in backlog_rows
        ]
        base_revisions = {
            "sprint": sprint_ver,
            "backlog_version": int(project.backlog_version),
        }
        return (
            resolved_sprint_id,
            base_revisions,
            sprint_ver,
            {"sprint": sprint_payload, "backlog_items": backlog_summary},
        )

    if norm_mode == "team_review":
        target_review: TeamReview | None = None
        if norm_target_id is not None:
            target_review = await session.scalar(
                select(TeamReview).where(
                    TeamReview.id == norm_target_id, TeamReview.project_id == project_id
                )
            )
            if target_review is None and validate_target_existence:
                raise AppError(
                    code="NOT_FOUND",
                    message="Указанная запись встречи команды не найдена в проекте",
                    status_code=404,
                )

        sprint_rows = (
            await session.execute(
                select(Sprint.id, Sprint.status)
                .where(Sprint.project_id == project_id)
                .order_by(Sprint.number.desc(), Sprint.id.desc())
            )
        ).all()
        sprint_ids = [row[0] for row in sprint_rows]
        active_sprint_id = next((row[0] for row in sprint_rows if row[1] == "active"), None)
        resolved_review_id = target_review.id if target_review is not None else None
        review_ver = int(target_review.version) if target_review is not None else 0

        review_payload: dict[str, Any] | None = None
        if target_review is not None:
            raw_data = target_review.data_json or {}
            items_parsed = TeamReviewItemsData.model_validate(raw_data.get("items") or {})
            review_payload = {
                "id": target_review.id,
                "kind": target_review.kind,
                "sprint_id": target_review.sprint_id,
                "review_date": target_review.review_date,
                "version": target_review.version,
                "summary": raw_data.get("summary")
                if isinstance(raw_data.get("summary"), str)
                else "",
                "items": {
                    "completed": list(items_parsed.completed),
                    "planned": list(items_parsed.planned),
                    "blockers": list(items_parsed.blockers),
                    "demonstrated": list(items_parsed.demonstrated),
                    "feedback": list(items_parsed.feedback),
                    "improvements": [
                        {
                            "action": imp.action,
                            "due_date": imp.due_date,
                            "status": imp.status,
                            "outcome_note": imp.outcome_note,
                            "verified_at": imp.verified_at,
                            "has_owner": imp.owner_user_id is not None,
                        }
                        for imp in items_parsed.improvements
                    ],
                },
            }

        return (
            resolved_review_id,
            {"team_review": review_ver},
            review_ver,
            {
                "review": review_payload,
                "sprint_ids": sprint_ids,
                "active_sprint_id": active_sprint_id,
            },
        )

    current_version = 0
    current_data: dict[str, Any] = {}
    if norm_mode != "general":
        for art in project_artifacts:
            if art.module_type == norm_mode:
                current_version = int(art.current_version)
                current_data = copy.deepcopy(art.data_json)
                break
    return None, {"artifact": current_version}, current_version, current_data


def _assistant_turn_has_draft(meta: Any) -> bool:
    """Проверяет, завершился ли ход ассистента созданием черновика (draft_ready)."""
    if not isinstance(meta, dict):
        return False
    steps = meta.get("agent_steps")
    if not isinstance(steps, list):
        return False
    return any(isinstance(step, dict) and step.get("type") == "draft_ready" for step in steps)


def _compute_smarter_ladder_turns(
    recent_pairs: Sequence[tuple[Any, ...]],
    active_field: str | None,
) -> int:
    """Считает ходы SMARTER без черновика для текущего поля, пропуская конфликты."""
    turns = 0
    for pair in recent_pairs:
        _u_content, u_mode, u_meta, _a_content, a_mode, a_meta = pair[:6]
        if isinstance(a_meta, dict) and a_meta.get("context_conflict") is True:
            continue
        if u_mode != "smarter" or a_mode != "smarter":
            break
        if _assistant_turn_has_draft(a_meta):
            break
        pair_field = u_meta.get("active_field") if isinstance(u_meta, dict) else None
        if pair_field != active_field:
            break
        turns += 1
    return turns


def _extract_confirmed_ikr(project_artifacts: list[Artifact]) -> dict[str, Any] | None:
    """Возвращает 5-ключевой снимок подтверждённого ИКР без мутации ORM или None."""
    for art in project_artifacts:
        if art.module_type != "ikr":
            continue
        raw_ver: Any = art.current_version
        if (
            not isinstance(raw_ver, int)
            or isinstance(raw_ver, bool)
            or raw_ver <= 0
            or art.status not in {"in_progress", "done"}
        ):
            return None
        raw_data: Any = art.data_json
        raw = raw_data if isinstance(raw_data, dict) else {}
        raw_l1 = raw.get("level_1_self_service")
        raw_l2 = raw.get("level_2_no_system")
        raw_l3 = raw.get("level_3_no_need")
        l1 = raw_l1 if isinstance(raw_l1, str) else ""
        l2 = raw_l2 if isinstance(raw_l2, str) else ""
        l3 = raw_l3 if isinstance(raw_l3, str) else ""
        raw_funnel = raw.get("funnel_levels")
        funnel_items: list[dict[str, Any]] = []
        has_funnel_text = False
        if isinstance(raw_funnel, list):
            for item in raw_funnel:
                if not isinstance(item, dict):
                    continue
                raw_order = item.get("order")
                order = (
                    int(raw_order)
                    if isinstance(raw_order, int) and not isinstance(raw_order, bool)
                    else None
                )
                raw_text = item.get("text")
                text = raw_text if isinstance(raw_text, str) else ""
                if text.strip():
                    has_funnel_text = True
                funnel_items.append({"order": order, "text": text})
        if not (l1.strip() or l2.strip() or l3.strip() or has_funnel_text):
            return None
        return {
            "version": int(raw_ver),
            "level_1_self_service": l1,
            "level_2_no_system": l2,
            "level_3_no_need": l3,
            "funnel_levels": funnel_items,
        }
    return None


_SMARTER_CONTEXT_FIELDS: tuple[str, ...] = (
    "specific",
    "measurable",
    "achievable",
    "relevant",
    "time_bound",
    "evaluate",
    "reevaluate",
    "final_statement",
)


def _extract_confirmed_smarter(project_artifacts: list[Artifact]) -> dict[str, Any] | None:
    """Возвращает компактный 0-PII снимок сохранённого SMARTER без мутации ORM или None."""
    for art in project_artifacts:
        if art.module_type != "smarter":
            continue
        raw_ver: Any = art.current_version
        if (
            not isinstance(raw_ver, int)
            or isinstance(raw_ver, bool)
            or raw_ver <= 0
            or art.status not in {"in_progress", "done"}
        ):
            return None
        raw_data: Any = art.data_json
        raw = raw_data if isinstance(raw_data, dict) else {}
        snapshot: dict[str, Any] = {"version": int(raw_ver)}
        has_text = False
        for field_name in _SMARTER_CONTEXT_FIELDS:
            raw_val = raw.get(field_name)
            if isinstance(raw_val, str):
                cleaned = raw_val.strip()
                if cleaned:
                    snapshot[field_name] = cleaned
                    has_text = True
        return snapshot if has_text else None
    return None


def _extract_confirmed_research_analysis(
    project_artifacts: list[Artifact],
) -> dict[str, Any] | None:
    """Возвращает компактный 0-PII снимок сохранённого анализа исследований без мутации ORM."""
    for art in project_artifacts:
        if art.module_type != "research_analysis":
            continue
        raw_ver: Any = art.current_version
        if (
            not isinstance(raw_ver, int)
            or isinstance(raw_ver, bool)
            or raw_ver <= 0
            or art.status not in {"in_progress", "done"}
        ):
            return None
        raw_data: Any = art.data_json
        raw = raw_data if isinstance(raw_data, dict) else {}
        raw_summary = raw.get("summary")
        summary = raw_summary.strip()[:600] if isinstance(raw_summary, str) else ""

        findings: list[dict[str, Any]] = []
        raw_findings = raw.get("findings")
        if isinstance(raw_findings, list):
            for item in raw_findings[:8]:
                if not isinstance(item, dict):
                    continue
                raw_text = item.get("text")
                raw_id = item.get("id")
                text = raw_text.strip()[:300] if isinstance(raw_text, str) else ""
                item_id = raw_id.strip()[:64] if isinstance(raw_id, str) else ""
                sources = [
                    s.strip().upper()[:32]
                    for s in (item.get("cited_source_ids") or [])
                    if isinstance(s, str) and s.strip()
                ][:10]
                if text or sources:
                    findings.append({"id": item_id, "text": text, "cited_source_ids": sources})

        verdicts: list[dict[str, str]] = []
        raw_verdicts = raw.get("hypothesis_verdicts")
        if isinstance(raw_verdicts, list):
            for item in raw_verdicts[:8]:
                if not isinstance(item, dict):
                    continue
                raw_hyp = item.get("hypothesis")
                raw_verdict = item.get("verdict")
                raw_evidence = item.get("evidence")
                hyp = raw_hyp.strip()[:200] if isinstance(raw_hyp, str) else ""
                verdict = raw_verdict.strip()[:32] if isinstance(raw_verdict, str) else ""
                evidence = raw_evidence.strip()[:200] if isinstance(raw_evidence, str) else ""
                if hyp or verdict or evidence:
                    verdicts.append({"hypothesis": hyp, "verdict": verdict, "evidence": evidence})

        actions: list[str] = []
        raw_actions = raw.get("next_actions")
        if isinstance(raw_actions, list):
            for item in raw_actions[:6]:
                if isinstance(item, str) and item.strip():
                    actions.append(item.strip()[:200])

        if not (summary or findings or verdicts or actions):
            return None
        return {
            "version": int(raw_ver),
            "summary": summary,
            "findings": findings,
            "hypothesis_verdicts": verdicts,
            "next_actions": actions,
        }
    return None


async def _validate_project_materials(
    session: AsyncSession,
    project_id: str,
    material_ids: list[str],
) -> None:
    if not material_ids:
        return
    stmt = select(Material.code).where(
        Material.project_id == project_id,
        Material.code.in_(material_ids),
    )
    found_codes = set((await session.scalars(stmt)).all())
    missing = sorted(set(material_ids) - found_codes)
    if missing:
        raise AppError(
            code="SOURCE_NOT_IN_PROJECT",
            message="Указанные материалы не принадлежат проекту",
            status_code=400,
            details={"source_ids": missing},
        )


def _normalize_send_payload(
    payload: SendMessageRequest,
) -> tuple[str, TrainerMode, str | None, str | None, list[str]]:
    norm_content = payload.content.strip()
    norm_mode = payload.mode
    norm_active_field = (
        payload.active_field.strip()
        if payload.active_field is not None and payload.active_field.strip()
        else None
    )
    norm_target_id = (
        payload.target_id.strip()
        if payload.target_id is not None and payload.target_id.strip()
        else None
    )
    norm_material_ids = sorted(
        {code.strip().upper() for code in (payload.material_ids or []) if code.strip()}
    )
    return norm_content, norm_mode, norm_active_field, norm_target_id, norm_material_ids


def _assert_same_client_payload(
    existing_user_msg: Message,
    norm_content: str,
    norm_mode: TrainerMode,
    norm_active_field: str | None,
    norm_target_id: str | None,
    norm_material_ids: list[str],
    norm_style: TrainerStyle = "coach",
) -> None:
    meta = existing_user_msg.meta_json or {}
    existing_active = meta.get("active_field")
    existing_target = meta.get("target_id")
    existing_style = meta.get("style") or "coach"
    existing_materials = sorted(
        {
            str(code).strip().upper()
            for code in (meta.get("material_ids") or [])
            if str(code).strip()
        }
    )
    if (
        existing_user_msg.content != norm_content
        or existing_user_msg.mode != norm_mode
        or existing_active != norm_active_field
        or existing_target != norm_target_id
        or existing_materials != norm_material_ids
        or existing_style != norm_style
    ):
        raise AppError(
            code="CLIENT_MESSAGE_ID_CONFLICT",
            message="Идентификатор client_message_id уже использован для другого запроса",
            status_code=409,
        )


async def _load_existing_turn_response(
    session: AsyncSession,
    user_msg: Message,
    *,
    author_name: str | None = None,
) -> SendMessageResponse | None:
    assistant_stmt = select(Message).where(Message.reply_to_id == user_msg.id)
    assistant_msg = await session.scalar(assistant_stmt)
    if assistant_msg is None:
        return None
    resolved_author_name = author_name
    if resolved_author_name is None and user_msg.author_user_id is not None:
        resolved_author_name = await session.scalar(
            select(User.name).where(User.id == user_msg.author_user_id)
        )
    draft = await session.scalar(select(AiDraft).where(AiDraft.message_id == assistant_msg.id))
    return SendMessageResponse(
        user_message=to_user_message_out(user_msg, author_name=resolved_author_name),
        assistant_message=to_assistant_message_out(assistant_msg, draft),
    )


def _cleanup_timeout_s(deadline_s: float, started_monotonic: float) -> float:
    """Совместимый помощник расчёта окна cleanup по бюджету хода (от >= 50 мс до 1.5 с)."""
    remaining = deadline_s - (asyncio.get_running_loop().time() - started_monotonic)
    return min(_CLEANUP_TIMEOUT_CAP_S, max(0.05, remaining))


def _compute_reconcile_deadline(response_deadline: float) -> float:
    """Ограничивает сверку/cleanup окном <= _CLEANUP_TIMEOUT_CAP_S в пределах response_deadline."""
    return min(response_deadline, asyncio.get_running_loop().time() + _CLEANUP_TIMEOUT_CAP_S)


async def _mark_run_failed(
    session_factory: async_sessionmaker[AsyncSession],
    turn_id: str,
    error_code: str,
    duration_ms: int,
    *,
    model_requests_cnt: int = 0,
    metered_tokens: tuple[int, int] | None = None,
    repair_triggered: bool = False,
    injection_flagged: bool = False,
    queue_wait_ms: int = 0,
    model_id: str | None = None,
    reconcile_deadline: float | None = None,
    timeout_s: float = 1.5,
) -> None:
    loop = asyncio.get_running_loop()
    bounded_timeout_s = (
        max(0.01, reconcile_deadline - loop.time())
        if reconcile_deadline is not None
        else max(0.01, timeout_s)
    )
    sqlite_busy_ms = max(1, min(5000, int(bounded_timeout_s * 500)))
    values: dict[str, Any] = {
        "status": "failed",
        "error_code": error_code,
        "model_requests_cnt": model_requests_cnt,
        "repair_triggered": repair_triggered,
        "injection_flagged": injection_flagged,
        "queue_wait_ms": queue_wait_ms,
        "total_duration_ms": duration_ms,
        "finished_at": utc_now(),
    }
    if model_id:
        values["model_id"] = model_id
    if metered_tokens is not None:
        values["prompt_tokens"], values["completion_tokens"] = metered_tokens
    try:
        async with (
            asyncio.timeout(bounded_timeout_s),
            begin_immediate(
                session_factory,
                max_attempts=1,
                busy_timeout_ms=sqlite_busy_ms,
            ) as session,
        ):
            await session.execute(
                update(AgentRun)
                .where(AgentRun.turn_id == turn_id, AgentRun.status == "running")
                .values(**values)
            )
    except Exception as exc:
        _logger.warning(
            "Не удалось отметить сбой AgentRun %s (%s): %s",
            turn_id,
            error_code,
            type(exc).__name__,
        )


def _log_trainer_turn(
    *,
    turn_id: str,
    outcome: Literal["succeeded", "failed", "cancelled"],
    duration_ms: int,
    queue_wait_ms: int,
    provider: str,
    model_id: str | None = None,
    error_code: str | None = None,
    model_requests_cnt: int = 0,
    precached_prompt_tokens: int = 0,
    repair_triggered: bool = False,
    injection_flagged: bool = False,
) -> None:
    """Пишет структурированное событие завершения хода ИИ-тренера."""
    log_fn = _logger.info if outcome == "succeeded" else _logger.warning
    log_fn(
        "trainer_turn %s (turn_id=%s, duration_ms=%s, error_code=%s)",
        outcome,
        turn_id,
        duration_ms,
        error_code,
        extra={
            "event": "trainer_turn",
            "turn_id": turn_id,
            "outcome": outcome,
            "duration_ms": duration_ms,
            "queue_wait_ms": queue_wait_ms,
            "provider": provider,
            "model_id": model_id,
            "error_code": error_code,
            "model_requests_cnt": model_requests_cnt,
            "precached_prompt_tokens": precached_prompt_tokens,
            "repair_triggered": repair_triggered,
            "injection_flagged": injection_flagged,
        },
    )


async def _abort_turn(
    *,
    session_factory: async_sessionmaker[AsyncSession],
    locks: RuntimeLocks,
    turn_id: str,
    started_monotonic: float,
    response_deadline: float,
    provider: str,
    outcome: Literal["failed", "cancelled"],
    error_code: str,
    queue_wait_ms: int = 0,
    model_id: str | None = None,
    model_requests_cnt: int = 0,
    repair_triggered: bool = False,
    injection_flagged: bool = False,
    precached_prompt_tokens: int = 0,
    metered_tokens: tuple[int, int] | None = None,
    update_run_in_db: bool = True,
) -> None:
    """Единый cleanup сбоя/отмены хода через track_shielded с записью полной телеметрии."""
    loop = asyncio.get_running_loop()
    elapsed_ms = int((loop.time() - started_monotonic) * 1000)
    reconcile_dl = _compute_reconcile_deadline(response_deadline)
    if update_run_in_db:
        with contextlib.suppress(BaseException):
            await track_shielded(
                locks,
                _mark_run_failed(
                    session_factory,
                    turn_id,
                    error_code,
                    elapsed_ms,
                    model_requests_cnt=model_requests_cnt,
                    metered_tokens=metered_tokens,
                    repair_triggered=repair_triggered,
                    injection_flagged=injection_flagged,
                    queue_wait_ms=queue_wait_ms,
                    model_id=model_id,
                    reconcile_deadline=reconcile_dl,
                ),
            )
    _log_trainer_turn(
        turn_id=turn_id,
        outcome=outcome,
        duration_ms=elapsed_ms,
        queue_wait_ms=queue_wait_ms,
        provider=provider,
        model_id=model_id,
        error_code=error_code,
        model_requests_cnt=model_requests_cnt,
        precached_prompt_tokens=precached_prompt_tokens,
        repair_triggered=repair_triggered,
        injection_flagged=injection_flagged,
    )


def _metered_tokens(telemetry: TurnTelemetry) -> tuple[int, int] | None:
    if telemetry.prompt_tokens or telemetry.completion_tokens:
        return telemetry.prompt_tokens, telemetry.completion_tokens
    return None


async def _reconcile_phase2_outcome(
    *,
    session_factory: async_sessionmaker[AsyncSession],
    locks: RuntimeLocks,
    turn_id: str,
    user_msg_id: str,
    started_monotonic: float,
    response_deadline: float,
    provider: str,
    outcome: Literal["failed", "cancelled"],
    error_code: str,
    telemetry: TurnTelemetry,
    model_id: str | None,
) -> tuple[
    Literal["marked_failed", "succeeded", "already_failed", "unconfirmed"],
    SendMessageResponse | None,
    str | None,
]:
    """Выполняет ограниченную сверку исхода Фазы 2 после отмены, таймаута или сбоя."""
    loop = asyncio.get_running_loop()
    reconcile_dl = _compute_reconcile_deadline(response_deadline)
    elapsed_ms = int((loop.time() - started_monotonic) * 1000)

    async def _run_reconcile() -> tuple[
        Literal["marked_failed", "succeeded", "already_failed"],
        SendMessageResponse | None,
        str | None,
    ]:
        remaining = max(0.01, reconcile_dl - loop.time())
        sqlite_busy_ms = max(1, min(5000, int(remaining * 500)))
        values: dict[str, Any] = {
            "status": "failed",
            "error_code": error_code,
            "model_requests_cnt": telemetry.model_requests_cnt,
            "prompt_tokens": telemetry.prompt_tokens
            if telemetry.prompt_tokens or telemetry.completion_tokens
            else None,
            "completion_tokens": telemetry.completion_tokens
            if telemetry.prompt_tokens or telemetry.completion_tokens
            else None,
            "repair_triggered": telemetry.repair_triggered,
            "injection_flagged": telemetry.injection_flagged,
            "queue_wait_ms": telemetry.queue_wait_ms,
            "total_duration_ms": elapsed_ms,
            "finished_at": utc_now(),
        }
        if model_id:
            values["model_id"] = model_id
        async with begin_immediate(
            session_factory,
            max_attempts=1,
            busy_timeout_ms=sqlite_busy_ms,
        ) as session:
            upd = await session.execute(
                update(AgentRun)
                .where(AgentRun.turn_id == turn_id, AgentRun.status == "running")
                .values(**values)
            )
            updated_rows = int(upd.rowcount or 0) if isinstance(upd, CursorResult) else 0
            if updated_rows == 1:
                return "marked_failed", None, error_code

            current_run = await session.scalar(select(AgentRun).where(AgentRun.turn_id == turn_id))
            if current_run is not None and current_run.status == "succeeded":
                user_msg = await session.scalar(select(Message).where(Message.id == user_msg_id))
                cached = (
                    await _load_existing_turn_response(session, user_msg)
                    if user_msg is not None
                    else None
                )
                if cached is not None:
                    return "succeeded", cached, None
            confirmed_err = current_run.error_code if current_run is not None else None
            return "already_failed", None, confirmed_err

    try:
        async with asyncio.timeout_at(reconcile_dl):
            status_kind, cached_resp, confirmed_err = await track_shielded(
                locks,
                _run_reconcile(),
            )
    except (TimeoutError, asyncio.CancelledError, Exception):
        _log_trainer_turn(
            turn_id=turn_id,
            outcome=outcome,
            duration_ms=elapsed_ms,
            queue_wait_ms=telemetry.queue_wait_ms,
            provider=provider,
            model_id=model_id,
            error_code="RECONCILE_UNCONFIRMED",
            model_requests_cnt=telemetry.model_requests_cnt,
            precached_prompt_tokens=telemetry.precached_prompt_tokens,
            repair_triggered=telemetry.repair_triggered,
            injection_flagged=telemetry.injection_flagged,
        )
        return "unconfirmed", None, None

    if status_kind == "succeeded":
        _log_trainer_turn(
            turn_id=turn_id,
            outcome="succeeded",
            duration_ms=elapsed_ms,
            queue_wait_ms=telemetry.queue_wait_ms,
            provider=provider,
            model_id=model_id,
            model_requests_cnt=telemetry.model_requests_cnt,
            precached_prompt_tokens=telemetry.precached_prompt_tokens,
            repair_triggered=telemetry.repair_triggered,
            injection_flagged=telemetry.injection_flagged,
        )
        return "succeeded", cached_resp, None

    _log_trainer_turn(
        turn_id=turn_id,
        outcome=outcome,
        duration_ms=elapsed_ms,
        queue_wait_ms=telemetry.queue_wait_ms,
        provider=provider,
        model_id=model_id,
        error_code=confirmed_err or error_code,
        model_requests_cnt=telemetry.model_requests_cnt,
        precached_prompt_tokens=telemetry.precached_prompt_tokens,
        repair_triggered=telemetry.repair_triggered,
        injection_flagged=telemetry.injection_flagged,
    )
    return status_kind, None, confirmed_err


async def _enforce_daily_turn_budget(
    session: AsyncSession,
    *,
    owner_id: str,
    settings: Settings,
) -> None:
    """Проверяет дневной бюджет (S1: running, succeeded и failed с model_requests_cnt > 0)."""
    checks: list[tuple[int, bool]] = []
    if settings.daily_turn_limit_per_user is not None:
        checks.append((settings.daily_turn_limit_per_user, True))
    if settings.daily_turn_limit_global is not None:
        checks.append((settings.daily_turn_limit_global, False))
    if not checks:
        return

    now_utc = utc_now()
    day_start = now_utc.replace(hour=0, minute=0, second=0, microsecond=0)
    next_day_start = day_start + timedelta(days=1)
    retry_after_s = max(1, min(86400, int((next_day_start - now_utc).total_seconds()) + 1))

    for limit, filter_by_owner in checks:
        # Порядок select(func.count()).select_from(AgentRun) попадает в ix_agent_runs_budget_*.
        stmt = (
            select(func.count())
            .select_from(AgentRun)
            .where(
                or_(
                    AgentRun.status.in_(("running", "succeeded")),
                    AgentRun.model_requests_cnt > 0,
                ),
                AgentRun.created_at >= day_start,
                AgentRun.created_at < next_day_start,
            )
        )
        if filter_by_owner:
            stmt = stmt.where(AgentRun.owner_id == owner_id)
        used = int((await session.scalar(stmt)) or 0)
        if used >= limit:
            raise AppError(
                code="LLM_BUDGET_EXCEEDED",
                message="Дневной лимит обращений к ИИ-тренеру исчерпан",
                status_code=429,
                headers={"Retry-After": str(retry_after_s)},
            )


async def _inspect_client_turn(
    session: AsyncSession,
    *,
    dialog_id: str,
    owner_id: str,
    client_message_id: str,
    norm_content: str,
    norm_mode: TrainerMode,
    norm_active_field: str | None,
    norm_target_id: str | None,
    norm_material_ids: list[str],
    stale_run_seconds: int,
    norm_style: TrainerStyle = "coach",
) -> _TurnLookupResult:
    """Проверяет конфликт client_message_id, готовый ответ, активный запуск или retryable-ход."""
    existing_msg = await session.scalar(
        select(Message).where(
            Message.dialog_id == dialog_id,
            Message.author_user_id == owner_id,
            Message.client_message_id == client_message_id,
        )
    )
    if existing_msg is None:
        return _TurnLookupResult(status="absent")

    _assert_same_client_payload(
        existing_msg,
        norm_content,
        norm_mode,
        norm_active_field,
        norm_target_id,
        norm_material_ids,
        norm_style=norm_style,
    )
    cached = await _load_existing_turn_response(session, existing_msg)
    if cached is not None:
        return _TurnLookupResult(status="completed", response=cached)

    stale_cutoff = utc_now() - timedelta(seconds=stale_run_seconds)
    active_run = await session.scalar(
        select(AgentRun).where(
            AgentRun.dialog_id == dialog_id,
            AgentRun.owner_id == owner_id,
            AgentRun.client_message_id == client_message_id,
            AgentRun.status == "running",
        )
    )
    if active_run is not None:
        created = (
            active_run.created_at.replace(tzinfo=UTC)
            if active_run.created_at.tzinfo is None
            else active_run.created_at.astimezone(UTC)
        )
        if created >= stale_cutoff:
            raise AppError(
                code="GENERATION_IN_PROGRESS",
                message="Генерация ответа уже выполняется",
                status_code=409,
            )
    return _TurnLookupResult(status="retryable")


async def send_message(
    session_factory: async_sessionmaker[AsyncSession],
    settings: Settings,
    locks: RuntimeLocks,
    llm_provider: ChatTransport,
    project_id: str,
    owner_id: str,
    dialog_id: str,
    payload: SendMessageRequest,
) -> SendMessageResponse:
    """Отправляет сообщение в существующий диалог проекта."""
    return await _execute_turn(
        session_factory=session_factory,
        settings=settings,
        locks=locks,
        llm_provider=llm_provider,
        project_id=project_id,
        owner_id=owner_id,
        dialog_id=dialog_id,
        payload=payload,
        first_message_spec=None,
    )


async def send_first_message(
    session_factory: async_sessionmaker[AsyncSession],
    settings: Settings,
    locks: RuntimeLocks,
    llm_provider: ChatTransport,
    project_id: str,
    owner_id: str,
    payload: FirstMessageRequest,
) -> SendMessageResponse:
    """Атомарно создаёт новый диалог (320:3) и выполняет первый ход ИИ-тренера."""
    spec = _FirstMessageDialogSpec(title=payload.title, module_type=payload.module_type)
    return await _execute_turn(
        session_factory=session_factory,
        settings=settings,
        locks=locks,
        llm_provider=llm_provider,
        project_id=project_id,
        owner_id=owner_id,
        dialog_id=payload.dialog_id,
        payload=payload,
        first_message_spec=spec,
    )


async def _execute_turn(
    *,
    session_factory: async_sessionmaker[AsyncSession],
    settings: Settings,
    locks: RuntimeLocks,
    llm_provider: ChatTransport,
    project_id: str,
    owner_id: str,
    dialog_id: str,
    payload: SendMessageRequest,
    first_message_spec: _FirstMessageDialogSpec | None,
) -> SendMessageResponse:
    """Общий пайплайн хода тренера: pre-check, lock, Phase 1, AgentRunner, Phase 2."""
    loop = asyncio.get_running_loop()
    started_monotonic = loop.time()
    deadline = started_monotonic + float(settings.llm_turn_deadline_s)
    norm_content, norm_mode, norm_active_field, norm_target_id, norm_material_ids = (
        _normalize_send_payload(payload)
    )

    if loop.time() >= deadline:
        raise AppError(
            code="LLM_TIMEOUT",
            message="Превышено время ожидания ответа ИИ-тренера",
            status_code=504,
        )

    try:
        async with asyncio.timeout_at(deadline), session_factory() as session:
            if first_message_spec is None:
                await get_accessible_dialog(session, project_id, dialog_id, owner_id)
                lookup = await _inspect_client_turn(
                    session,
                    dialog_id=dialog_id,
                    owner_id=owner_id,
                    client_message_id=payload.client_message_id,
                    norm_content=norm_content,
                    norm_mode=norm_mode,
                    norm_active_field=norm_active_field,
                    norm_target_id=norm_target_id,
                    norm_material_ids=norm_material_ids,
                    stale_run_seconds=settings.stale_run_seconds,
                    norm_style=payload.style,
                )
                if lookup.status == "completed" and lookup.response is not None:
                    return lookup.response
            else:
                await get_accessible_project(session, project_id, owner_id)
                existing_dlg = await session.scalar(select(Dialog).where(Dialog.id == dialog_id))
                if existing_dlg is not None:
                    if existing_dlg.project_id != project_id:
                        raise AppError(
                            code="NOT_FOUND", message="Диалог не найден", status_code=404
                        )
                    lookup = await _inspect_client_turn(
                        session,
                        dialog_id=dialog_id,
                        owner_id=owner_id,
                        client_message_id=payload.client_message_id,
                        norm_content=norm_content,
                        norm_mode=norm_mode,
                        norm_active_field=norm_active_field,
                        norm_target_id=norm_target_id,
                        norm_material_ids=norm_material_ids,
                        stale_run_seconds=settings.stale_run_seconds,
                        norm_style=payload.style,
                    )
                    if lookup.status == "completed" and lookup.response is not None:
                        return lookup.response
                    if lookup.status == "absent":
                        raise AppError(
                            code="DIALOG_ALREADY_EXISTS",
                            message="Диалог с таким идентификатором уже существует",
                            status_code=409,
                        )

            if (
                norm_mode in ARTIFACT_TOP_LEVEL_KEYS
                and norm_active_field is not None
                and norm_active_field not in ARTIFACT_TOP_LEVEL_KEYS[norm_mode]
            ):
                raise AppError(
                    code="VALIDATION_ERROR",
                    message=(
                        f"Недопустимое поле active_field='{norm_active_field}' "
                        f"для режима {norm_mode}"
                    ),
                    status_code=422,
                )

            if norm_target_id is not None:
                if norm_mode == "sprint":
                    sp_exists = await session.scalar(
                        select(Sprint.id).where(
                            Sprint.id == norm_target_id, Sprint.project_id == project_id
                        )
                    )
                    if sp_exists is None:
                        raise AppError(
                            code="NOT_FOUND",
                            message="Указанный спринт не найден в проекте",
                            status_code=404,
                        )
                elif norm_mode == "team_review":
                    rev_exists = await session.scalar(
                        select(TeamReview.id).where(
                            TeamReview.id == norm_target_id, TeamReview.project_id == project_id
                        )
                    )
                    if rev_exists is None:
                        raise AppError(
                            code="NOT_FOUND",
                            message="Указанная запись встречи не найдена в проекте",
                            status_code=404,
                        )

            await _validate_project_materials(session, project_id, norm_material_ids)
    except (TimeoutError, SQLAlchemyTimeoutError) as exc:
        raise AppError(
            code="LLM_TIMEOUT",
            message="Превышено время ожидания ответа ИИ-тренера",
            status_code=504,
        ) from exc

    lock_acquired = False
    try:
        async with locks.user_turn_lock(owner_id):
            lock_acquired = True
            return await _execute_locked_turn(
                session_factory=session_factory,
                settings=settings,
                locks=locks,
                llm_provider=llm_provider,
                project_id=project_id,
                owner_id=owner_id,
                dialog_id=dialog_id,
                payload=payload,
                first_message_spec=first_message_spec,
                started_monotonic=started_monotonic,
                deadline=deadline,
                norm_content=norm_content,
                norm_mode=norm_mode,
                norm_active_field=norm_active_field,
                norm_target_id=norm_target_id,
                norm_material_ids=norm_material_ids,
            )
    except AppError as exc:
        if not lock_acquired and exc.code == "LLM_BUSY":
            recheck_deadline = min(deadline, loop.time() + 1.0)
            if recheck_deadline > loop.time():
                with contextlib.suppress(TimeoutError, SQLAlchemyTimeoutError):
                    async with asyncio.timeout_at(recheck_deadline), session_factory() as session:
                        rechecked = await _inspect_client_turn(
                            session,
                            dialog_id=dialog_id,
                            owner_id=owner_id,
                            client_message_id=payload.client_message_id,
                            norm_content=norm_content,
                            norm_mode=norm_mode,
                            norm_active_field=norm_active_field,
                            norm_target_id=norm_target_id,
                            norm_material_ids=norm_material_ids,
                            stale_run_seconds=settings.stale_run_seconds,
                            norm_style=payload.style,
                        )
                        if rechecked.status == "completed" and rechecked.response is not None:
                            return rechecked.response
        raise


async def _execute_locked_turn(
    *,
    session_factory: async_sessionmaker[AsyncSession],
    settings: Settings,
    locks: RuntimeLocks,
    llm_provider: ChatTransport,
    project_id: str,
    owner_id: str,
    dialog_id: str,
    payload: SendMessageRequest,
    first_message_spec: _FirstMessageDialogSpec | None,
    started_monotonic: float,
    deadline: float,
    norm_content: str,
    norm_mode: TrainerMode,
    norm_active_field: str | None,
    norm_target_id: str | None,
    norm_material_ids: list[str],
) -> SendMessageResponse:
    """Выполняет Фазу 1, AgentRunner и Фазу 2 внутри уже захваченного user_turn_lock."""
    loop = asyncio.get_running_loop()
    response_deadline = deadline + _CLEANUP_TIMEOUT_CAP_S
    cached_response: SendMessageResponse | None = None
    turn_id = generate_uuid()
    provider_name = getattr(llm_provider, "provider_name", settings.llm_provider)
    user_msg_id = ""
    user_msg_out: UserMessageOut | None = None
    base_revisions: dict[str, Any] = {"artifact": 0}
    current_artifact_data: dict[str, Any] = {}
    resolved_target_id: str | None = None
    llm_request: LLMRequest | None = None

    remaining_p1 = deadline - loop.time()
    if remaining_p1 <= 0:
        _log_trainer_turn(
            turn_id=turn_id,
            outcome="failed",
            duration_ms=int((loop.time() - started_monotonic) * 1000),
            queue_wait_ms=0,
            provider=provider_name,
            error_code="LLM_TIMEOUT",
        )
        raise AppError(
            code="LLM_TIMEOUT",
            message="Превышено время ожидания ответа ИИ-тренера",
            status_code=504,
        )

    try:
        async with (
            asyncio.timeout_at(deadline),
            begin_immediate(
                session_factory,
                max_attempts=1 if remaining_p1 < 1.0 else 5,
                busy_timeout_ms=min(5000, max(1, int(remaining_p1 * 1000))),
            ) as session,
        ):
            await reap_stale_runs(session, settings.stale_run_seconds)
            project, _member = await get_accessible_project(session, project_id, owner_id)
            author_row = await session.get(User, owner_id)
            if author_row is not None:
                check_account_ban(author_row)

            existing_dlg = await session.scalar(select(Dialog).where(Dialog.id == dialog_id))
            creating_new_dialog = False
            if first_message_spec is None:
                if existing_dlg is None or existing_dlg.project_id != project_id:
                    raise AppError(code="NOT_FOUND", message="Диалог не найден", status_code=404)
            else:
                if existing_dlg is not None and existing_dlg.project_id != project_id:
                    raise AppError(code="NOT_FOUND", message="Диалог не найден", status_code=404)
                if existing_dlg is None:
                    await enforce_dialog_quota(session, project_id, settings)
                    now = utc_now()
                    resolved_title = (
                        first_message_spec.title.strip()
                        if first_message_spec.title is not None and first_message_spec.title.strip()
                        else default_dialog_title(first_message_spec.module_type)
                    )
                    existing_dlg = Dialog(
                        id=dialog_id,
                        project_id=project_id,
                        module_type=first_message_spec.module_type,
                        title=resolved_title,
                        last_activity_at=now,
                    )
                    session.add(existing_dlg)
                    await session.flush()
                    creating_new_dialog = True

            author_name = await session.scalar(select(User.name).where(User.id == owner_id))
            user_msg = await session.scalar(
                select(Message).where(
                    Message.dialog_id == dialog_id,
                    Message.author_user_id == owner_id,
                    Message.client_message_id == payload.client_message_id,
                )
            )
            if user_msg is not None:
                _assert_same_client_payload(
                    user_msg,
                    norm_content,
                    norm_mode,
                    norm_active_field,
                    norm_target_id,
                    norm_material_ids,
                    norm_style=payload.style,
                )
                cached_response = await _load_existing_turn_response(
                    session,
                    user_msg,
                    author_name=author_name,
                )
            elif first_message_spec is not None and not creating_new_dialog:
                raise AppError(
                    code="DIALOG_ALREADY_EXISTS",
                    message="Диалог с таким идентификатором уже существует",
                    status_code=409,
                )

            if cached_response is None:
                await _validate_project_materials(session, project_id, norm_material_ids)

                active_dialog_run = await session.scalar(
                    select(AgentRun).where(
                        AgentRun.dialog_id == dialog_id,
                        AgentRun.status == "running",
                    )
                )
                if active_dialog_run is not None:
                    if (
                        active_dialog_run.owner_id == owner_id
                        and active_dialog_run.client_message_id == payload.client_message_id
                    ):
                        raise AppError(
                            code="GENERATION_IN_PROGRESS",
                            message="Генерация ответа уже выполняется",
                            status_code=409,
                        )
                    raise AppError(
                        code="LLM_BUSY",
                        message="В этом диалоге уже выполняется генерация ответа, повторите позже",
                        status_code=429,
                        headers={"Retry-After": "3"},
                        details={"accepted": False, "dialog_id": dialog_id},
                    )

                await _enforce_daily_turn_budget(session, owner_id=owner_id, settings=settings)

                now = utc_now()
                if user_msg is None:
                    user_msg = Message(
                        id=generate_uuid(),
                        dialog_id=dialog_id,
                        author_user_id=owner_id,
                        role="user",
                        mode=norm_mode,
                        content=norm_content,
                        meta_json={
                            "active_field": norm_active_field,
                            "target_id": norm_target_id,
                            "material_ids": norm_material_ids,
                            "style": payload.style,
                        },
                        client_message_id=payload.client_message_id,
                    )
                    session.add(user_msg)
                    await session.flush()

                existing_dlg.last_activity_at = now
                existing_dlg.updated_at = now

                user_msg_id = user_msg.id
                user_msg_out = to_user_message_out(user_msg, author_name=author_name)

                max_attempt = await session.scalar(
                    select(func.coalesce(func.max(AgentRun.attempt_no), 0)).where(
                        AgentRun.dialog_id == dialog_id,
                        AgentRun.owner_id == owner_id,
                        AgentRun.client_message_id == payload.client_message_id,
                    )
                )
                attempt_no = int(max_attempt or 0) + 1

                run = AgentRun(
                    turn_id=turn_id,
                    project_id=project_id,
                    dialog_id=dialog_id,
                    owner_id=owner_id,
                    client_message_id=payload.client_message_id,
                    attempt_no=attempt_no,
                    active_stage=norm_mode,
                    provider=provider_name,
                    model_id="pending",
                    prompt_version=PROMPT_VERSION,
                    status="running",
                )
                session.add(run)

                project_artifacts = list(
                    (
                        await session.scalars(
                            select(Artifact).where(Artifact.project_id == project_id)
                        )
                    ).all()
                )
                snapshots: list[ArtifactSnapshot] = [
                    ArtifactSnapshot(
                        module_type=art.module_type,
                        status=art.status,
                        version=int(art.current_version),
                        updated_at=art.updated_at,
                    )
                    for art in project_artifacts
                ]

                related_artifacts_summary = build_related_artifacts_summary(
                    snapshots,
                    exclude_mode=norm_mode,
                )
                is_canvas_full = norm_mode == "canvas" and norm_active_field is None
                confirmed_ikr = (
                    _extract_confirmed_ikr(project_artifacts)
                    if norm_mode in {"research_plan", "smarter"}
                    else None
                )
                confirmed_smarter = (
                    _extract_confirmed_smarter(project_artifacts) if norm_mode == "canvas" else None
                )
                canvas_context = (
                    {
                        "ikr": _extract_confirmed_ikr(project_artifacts),
                        "research_analysis": _extract_confirmed_research_analysis(
                            project_artifacts
                        ),
                    }
                    if is_canvas_full
                    else None
                )
                (
                    resolved_target_id,
                    base_revisions,
                    current_artifact_version,
                    current_artifact_data,
                ) = await _load_trainer_target_context(
                    session,
                    project=project,
                    norm_mode=norm_mode,
                    norm_target_id=norm_target_id,
                    project_artifacts=project_artifacts,
                )

                catalog_rows = (
                    await session.execute(
                        select(
                            Material.code,
                            Material.title,
                            Material.kind,
                            Material.status,
                            func.length(Material.content),
                        )
                        .where(Material.project_id == project_id)
                        .order_by(Material.code.asc())
                    )
                ).all()
                catalog = [
                    MaterialCatalogItem(
                        code=code,
                        title=title,
                        kind=kind,
                        chars=int(chars or 0),
                        status=status,
                    )
                    for code, title, kind, status, chars in catalog_rows
                ]

                user_msg_alias = aliased(Message)
                recent_pairs = (
                    await session.execute(
                        select(
                            user_msg_alias.content,
                            user_msg_alias.mode,
                            user_msg_alias.meta_json,
                            Message.content,
                            Message.mode,
                            Message.meta_json,
                            AiDraft.status,
                            AiDraft.summary,
                            AiDraft.artifact_type,
                            AiDraft.target_field,
                        )
                        .join(
                            user_msg_alias,
                            (Message.reply_to_id == user_msg_alias.id)
                            & (user_msg_alias.dialog_id == dialog_id)
                            & (user_msg_alias.role == "user"),
                        )
                        .outerjoin(AiDraft, AiDraft.message_id == Message.id)
                        .where(
                            Message.dialog_id == dialog_id,
                            Message.role == "assistant",
                        )
                        .order_by(Message.created_at.desc(), Message.id.desc())
                        .limit(6)
                    )
                ).all()
                history: list[dict[str, str]] = []
                for (
                    user_content,
                    user_mode,
                    _user_meta,
                    assistant_content,
                    assistant_mode,
                    _assistant_meta,
                    draft_status,
                    draft_summary,
                    draft_artifact_type,
                    draft_target_field,
                ) in reversed(recent_pairs):
                    history.append({"role": "user", "content": user_content, "mode": user_mode})
                    assistant_hist_text = assistant_content
                    if draft_status == "dismissed":
                        target_spec = (
                            f"{draft_artifact_type}/{draft_target_field}"
                            if draft_target_field
                            else str(draft_artifact_type or assistant_mode)
                        )
                        summary_snip = str(draft_summary or "").strip().replace("\n", " ")[:160]
                        assistant_hist_text = (
                            f"{assistant_content}\n"
                            f"[Команда отклонила этот черновик ({target_spec}): {summary_snip}. "
                            "Не повторяй отклонённый вариант и учти новое направление команды.]"
                        )
                    history.append(
                        {
                            "role": "assistant",
                            "content": assistant_hist_text,
                            "mode": assistant_mode,
                        }
                    )
                smarter_turns = (
                    _compute_smarter_ladder_turns(recent_pairs, norm_active_field)
                    if norm_mode == "smarter"
                    else None
                )
                raw_result_urls = list(
                    (
                        await session.scalars(
                            select(BacklogItem.result_url).where(
                                BacklogItem.project_id == project_id,
                                BacklogItem.result_url.is_not(None),
                            )
                        )
                    ).all()
                )
                allowed_result_urls = tuple(
                    dict.fromkeys(
                        cleaned
                        for raw_url in raw_result_urls
                        if isinstance(raw_url, str) and (cleaned := raw_url.strip())
                    )
                )

                llm_request = LLMRequest(
                    project_id=project_id,
                    dialog_id=dialog_id,
                    mode=norm_mode,
                    user_message=norm_content,
                    active_field=norm_active_field,
                    target_id=resolved_target_id,
                    requested_material_ids=norm_material_ids,
                    available_materials=catalog,
                    current_artifact_data=copy.deepcopy(current_artifact_data),
                    current_artifact_version=current_artifact_version,
                    related_artifacts_summary=related_artifacts_summary,
                    confirmed_ikr=confirmed_ikr,
                    confirmed_smarter=confirmed_smarter,
                    canvas_context=canvas_context,
                    history=history,
                    project_title=project.title,
                    project_description=project.description,
                    onboarding=copy.deepcopy(project.onboarding_json),
                    smarter_consecutive_turns=smarter_turns,
                    style=payload.style,
                    allowed_result_urls=allowed_result_urls,
                )
    except asyncio.CancelledError:
        await _abort_turn(
            session_factory=session_factory,
            locks=locks,
            turn_id=turn_id,
            started_monotonic=started_monotonic,
            response_deadline=response_deadline,
            provider=provider_name,
            outcome="cancelled",
            error_code="LLM_CANCELLED",
            update_run_in_db=(llm_request is not None),
        )
        raise
    except (TimeoutError, SQLAlchemyTimeoutError) as exc:
        await _abort_turn(
            session_factory=session_factory,
            locks=locks,
            turn_id=turn_id,
            started_monotonic=started_monotonic,
            response_deadline=response_deadline,
            provider=provider_name,
            outcome="failed",
            error_code="LLM_TIMEOUT",
            update_run_in_db=(llm_request is not None),
        )
        raise AppError(
            code="LLM_TIMEOUT",
            message="Превышено время ожидания ответа ИИ-тренера",
            status_code=504,
        ) from exc

    if cached_response is not None:
        return cached_response

    assert llm_request is not None and user_msg_out is not None

    # Выполнение AgentRunner строго вне транзакций БД (Semaphore(1) только внутри LLMGateway).
    telemetry = TurnTelemetry()
    accept_meta: dict[str, Any] = {
        "accepted": True,
        "dialog_id": dialog_id,
        "user_message_id": user_msg_id,
    }
    gateway = LLMGateway(transport=llm_provider, locks=locks, settings=settings)
    runner = AgentRunner(gateway=gateway, settings=settings)

    try:
        turn_result: AgentTurnResult = await runner.run_turn(
            llm_request,
            session_factory=session_factory,
            owner_id=owner_id,
            deadline=deadline,
            telemetry=telemetry,
            accept_meta=accept_meta,
        )
    except asyncio.CancelledError:
        await _abort_turn(
            session_factory=session_factory,
            locks=locks,
            turn_id=turn_id,
            started_monotonic=started_monotonic,
            response_deadline=response_deadline,
            provider=provider_name,
            outcome="cancelled",
            error_code="LLM_CANCELLED",
            queue_wait_ms=telemetry.queue_wait_ms,
            model_id=telemetry.model_id or None,
            model_requests_cnt=telemetry.model_requests_cnt,
            repair_triggered=telemetry.repair_triggered,
            injection_flagged=telemetry.injection_flagged,
            precached_prompt_tokens=telemetry.precached_prompt_tokens,
            metered_tokens=_metered_tokens(telemetry),
        )
        raise
    except TimeoutError as exc:
        await _abort_turn(
            session_factory=session_factory,
            locks=locks,
            turn_id=turn_id,
            started_monotonic=started_monotonic,
            response_deadline=response_deadline,
            provider=provider_name,
            outcome="failed",
            error_code="LLM_TIMEOUT",
            queue_wait_ms=telemetry.queue_wait_ms,
            model_id=telemetry.model_id or None,
            model_requests_cnt=telemetry.model_requests_cnt,
            repair_triggered=telemetry.repair_triggered,
            injection_flagged=telemetry.injection_flagged,
            precached_prompt_tokens=telemetry.precached_prompt_tokens,
            metered_tokens=_metered_tokens(telemetry),
        )
        raise AppError(
            code="LLM_TIMEOUT",
            message="Превышено время ожидания ответа ИИ-тренера",
            status_code=504,
        ) from exc
    except AppError as exc:
        await _abort_turn(
            session_factory=session_factory,
            locks=locks,
            turn_id=turn_id,
            started_monotonic=started_monotonic,
            response_deadline=response_deadline,
            provider=provider_name,
            outcome="failed",
            error_code=exc.code,
            queue_wait_ms=telemetry.queue_wait_ms,
            model_id=telemetry.model_id or None,
            model_requests_cnt=telemetry.model_requests_cnt,
            repair_triggered=telemetry.repair_triggered,
            injection_flagged=telemetry.injection_flagged,
            precached_prompt_tokens=telemetry.precached_prompt_tokens,
            metered_tokens=_metered_tokens(telemetry),
        )
        raise
    except Exception as exc:
        await _abort_turn(
            session_factory=session_factory,
            locks=locks,
            turn_id=turn_id,
            started_monotonic=started_monotonic,
            response_deadline=response_deadline,
            provider=provider_name,
            outcome="failed",
            error_code="LLM_PROVIDER_ERROR",
            queue_wait_ms=telemetry.queue_wait_ms,
            model_id=telemetry.model_id or None,
            model_requests_cnt=telemetry.model_requests_cnt,
            repair_triggered=telemetry.repair_triggered,
            injection_flagged=telemetry.injection_flagged,
            precached_prompt_tokens=telemetry.precached_prompt_tokens,
            metered_tokens=_metered_tokens(telemetry),
        )
        raise AppError(
            code="LLM_PROVIDER_ERROR",
            message="Ошибка при обращении к провайдеру ИИ-тренера",
            status_code=502,
        ) from exc

    envelope = turn_result.envelope
    resolved_model_id = turn_result.model_id or telemetry.model_id or settings.active_llm_model
    draft_id = generate_uuid() if envelope.draft is not None else None
    if draft_id is not None and envelope.draft is not None:
        sanitized_steps = append_draft_ready_step(
            turn_result.agent_steps,
            draft_id=draft_id,
            target_label=envelope.draft.target_label,
            source_codes=envelope.cited_source_ids,
        )
    else:
        sanitized_steps = sanitize_agent_steps(turn_result.agent_steps, draft_id=None)

    # Фаза 2: если общий дедлайн уже истёк — _commit_phase2 не стартует (немедленный 504).
    remaining_final = deadline - loop.time()
    if remaining_final <= 0.0:
        await _abort_turn(
            session_factory=session_factory,
            locks=locks,
            turn_id=turn_id,
            started_monotonic=started_monotonic,
            response_deadline=response_deadline,
            provider=provider_name,
            outcome="failed",
            error_code="LLM_TIMEOUT",
            queue_wait_ms=telemetry.queue_wait_ms,
            model_id=resolved_model_id,
            model_requests_cnt=telemetry.model_requests_cnt,
            repair_triggered=telemetry.repair_triggered,
            injection_flagged=telemetry.injection_flagged,
            precached_prompt_tokens=telemetry.precached_prompt_tokens,
            metered_tokens=_metered_tokens(telemetry),
        )
        raise AppError(
            code="LLM_TIMEOUT",
            message="Превышено время ожидания ответа ИИ-тренера",
            status_code=504,
        )

    async def _commit_phase2() -> tuple[SendMessageResponse, int]:
        rem = max(0.01, deadline - loop.time())
        async with begin_immediate(
            session_factory,
            max_attempts=1 if rem < 1.0 else 5,
            busy_timeout_ms=min(5000, max(1, int(rem * 1000))),
        ) as session:
            if not await is_project_member(session, project_id, owner_id):
                raise _MembershipRevokedError()
            current_user = await session.get(User, owner_id)
            if current_user is None:
                raise _MembershipRevokedError()
            check_account_ban(current_user)

            total_duration_ms = int((loop.time() - started_monotonic) * 1000)
            now_phase2 = utc_now()
            update_stmt = (
                update(AgentRun)
                .where(AgentRun.turn_id == turn_id, AgentRun.status == "running")
                .values(
                    status="succeeded",
                    model_id=resolved_model_id,
                    prompt_version=turn_result.prompt_version,
                    model_requests_cnt=telemetry.model_requests_cnt,
                    prompt_tokens=telemetry.prompt_tokens
                    if telemetry.prompt_tokens or telemetry.completion_tokens
                    else None,
                    completion_tokens=telemetry.completion_tokens
                    if telemetry.prompt_tokens or telemetry.completion_tokens
                    else None,
                    repair_triggered=telemetry.repair_triggered,
                    injection_flagged=telemetry.injection_flagged,
                    queue_wait_ms=telemetry.queue_wait_ms,
                    total_duration_ms=total_duration_ms,
                    finished_at=now_phase2,
                )
            )
            update_result = await session.execute(update_stmt)
            updated_rows = (
                int(update_result.rowcount or 0) if isinstance(update_result, CursorResult) else 0
            )
            if updated_rows != 1:
                current_run = await session.scalar(
                    select(AgentRun).where(AgentRun.turn_id == turn_id)
                )
                if (
                    current_run is not None
                    and current_run.status == "failed"
                    and current_run.error_code == "LLM_TIMEOUT"
                ):
                    raise AppError(
                        code="LLM_TIMEOUT",
                        message="Превышено время ожидания ответа ИИ-тренера",
                        status_code=504,
                    )
                raise AppError(
                    code="GENERATION_IN_PROGRESS",
                    message="Выполнение хода было прервано или уже завершено",
                    status_code=409,
                )

            assistant_msg_id = generate_uuid()
            assistant_msg = Message(
                id=assistant_msg_id,
                dialog_id=dialog_id,
                author_user_id=None,
                role="assistant",
                mode=norm_mode,
                content=envelope.reply,
                meta_json={
                    "turn_id": turn_id,
                    "questions": list(envelope.questions),
                    "quick_replies": list(envelope.quick_replies),
                    "cited_source_ids": list(envelope.cited_source_ids),
                    "evidence_quotes": [q.model_dump() for q in envelope.evidence_quotes],
                    "agent_steps": sanitized_steps,
                },
                reply_to_id=user_msg_id,
            )
            if turn_result.context_conflict:
                assistant_msg.meta_json["context_conflict"] = True
            session.add(assistant_msg)
            await session.flush()

            draft_row: AiDraft | None = None
            if envelope.draft is not None and draft_id is not None:
                draft_base_revisions = copy.deepcopy(base_revisions)
                if norm_mode == "research_analysis":
                    material_codes = sorted(
                        {
                            code.strip().upper()
                            for code in (
                                set(turn_result.read_source_codes) | set(envelope.cited_source_ids)
                            )
                            if code and code.strip()
                        }
                    )
                    if material_codes:
                        mat_rows = list(
                            (
                                await session.scalars(
                                    select(Material).where(
                                        Material.project_id == project_id,
                                        Material.code.in_(material_codes),
                                    )
                                )
                            ).all()
                        )
                        mat_by_code = {row.code.strip().upper(): row for row in mat_rows}
                        draft_base_revisions["materials"] = {
                            code: (
                                {
                                    "status": mat_by_code[code].status,
                                    "updated_at": mat_by_code[code].updated_at.isoformat(),
                                }
                                if code in mat_by_code
                                else {"status": "missing", "updated_at": None}
                            )
                            for code in material_codes
                        }
                draft_row = AiDraft(
                    id=draft_id,
                    project_id=project_id,
                    dialog_id=dialog_id,
                    message_id=assistant_msg_id,
                    mode=norm_mode,
                    artifact_type=envelope.draft.artifact_type,
                    target_kind=(
                        envelope.draft.target_kind
                        or (
                            "artifact"
                            if envelope.draft.artifact_type in ARTIFACT_TOP_LEVEL_KEYS
                            else envelope.draft.artifact_type
                        )
                    ),
                    target_id=resolved_target_id,
                    draft_scope=envelope.draft.scope,
                    target_field=envelope.draft.target_field,
                    target_label=envelope.draft.target_label,
                    summary=envelope.draft.summary,
                    base_revisions_json=draft_base_revisions,
                    patch_json=copy.deepcopy(envelope.draft.patch),
                    cited_source_ids_json=list(envelope.cited_source_ids),
                    status="pending",
                )
                session.add(draft_row)
                await session.flush()

            await session.execute(
                update(Dialog)
                .where(Dialog.id == dialog_id)
                .values(last_activity_at=now_phase2, updated_at=now_phase2)
            )

            resp = SendMessageResponse(
                user_message=user_msg_out,
                assistant_message=to_assistant_message_out(assistant_msg, draft_row),
            )
            return resp, total_duration_ms

    try:
        async with asyncio.timeout_at(deadline):
            phase2_response, phase2_duration_ms = await track_shielded(locks, _commit_phase2())
    except _MembershipRevokedError as exc:
        await _abort_turn(
            session_factory=session_factory,
            locks=locks,
            turn_id=turn_id,
            started_monotonic=started_monotonic,
            response_deadline=response_deadline,
            provider=provider_name,
            outcome="failed",
            error_code="NOT_FOUND",
            queue_wait_ms=telemetry.queue_wait_ms,
            model_id=resolved_model_id,
            model_requests_cnt=telemetry.model_requests_cnt,
            repair_triggered=telemetry.repair_triggered,
            injection_flagged=telemetry.injection_flagged,
            precached_prompt_tokens=telemetry.precached_prompt_tokens,
            metered_tokens=_metered_tokens(telemetry),
        )
        raise AppError(code="NOT_FOUND", message="Проект не найден", status_code=404) from exc
    except AppError as exc:
        if exc.code == "ACCOUNT_BANNED":
            await _abort_turn(
                session_factory=session_factory,
                locks=locks,
                turn_id=turn_id,
                started_monotonic=started_monotonic,
                response_deadline=response_deadline,
                provider=provider_name,
                outcome="failed",
                error_code="ACCOUNT_BANNED",
                queue_wait_ms=telemetry.queue_wait_ms,
                model_id=resolved_model_id,
                model_requests_cnt=telemetry.model_requests_cnt,
                repair_triggered=telemetry.repair_triggered,
                injection_flagged=telemetry.injection_flagged,
                precached_prompt_tokens=telemetry.precached_prompt_tokens,
                metered_tokens=_metered_tokens(telemetry),
            )
            raise
        _log_trainer_turn(
            turn_id=turn_id,
            outcome="failed",
            duration_ms=int((loop.time() - started_monotonic) * 1000),
            queue_wait_ms=telemetry.queue_wait_ms,
            provider=provider_name,
            model_id=resolved_model_id,
            error_code=exc.code,
            model_requests_cnt=telemetry.model_requests_cnt,
            precached_prompt_tokens=telemetry.precached_prompt_tokens,
            repair_triggered=telemetry.repair_triggered,
            injection_flagged=telemetry.injection_flagged,
        )
        raise
    except asyncio.CancelledError:
        status_kind, cached_resp, _confirmed = await _reconcile_phase2_outcome(
            session_factory=session_factory,
            locks=locks,
            turn_id=turn_id,
            user_msg_id=user_msg_id,
            started_monotonic=started_monotonic,
            response_deadline=response_deadline,
            provider=provider_name,
            outcome="cancelled",
            error_code="LLM_CANCELLED",
            telemetry=telemetry,
            model_id=resolved_model_id,
        )
        _ = status_kind, cached_resp
        raise
    except TimeoutError as exc:
        status_kind, cached_resp, confirmed_err = await _reconcile_phase2_outcome(
            session_factory=session_factory,
            locks=locks,
            turn_id=turn_id,
            user_msg_id=user_msg_id,
            started_monotonic=started_monotonic,
            response_deadline=response_deadline,
            provider=provider_name,
            outcome="failed",
            error_code="LLM_TIMEOUT",
            telemetry=telemetry,
            model_id=resolved_model_id,
        )
        if status_kind == "succeeded" and cached_resp is not None:
            return cached_resp
        if status_kind == "already_failed" and confirmed_err != "LLM_TIMEOUT":
            raise AppError(
                code="GENERATION_IN_PROGRESS",
                message="Выполнение хода было прервано или уже завершено",
                status_code=409,
            ) from exc
        raise AppError(
            code="LLM_TIMEOUT",
            message="Превышено время ожидания ответа ИИ-тренера",
            status_code=504,
        ) from exc
    except Exception as exc:
        status_kind, cached_resp, confirmed_err = await _reconcile_phase2_outcome(
            session_factory=session_factory,
            locks=locks,
            turn_id=turn_id,
            user_msg_id=user_msg_id,
            started_monotonic=started_monotonic,
            response_deadline=response_deadline,
            provider=provider_name,
            outcome="failed",
            error_code="INTERNAL_ERROR",
            telemetry=telemetry,
            model_id=resolved_model_id,
        )
        if status_kind == "succeeded" and cached_resp is not None:
            return cached_resp
        if status_kind == "already_failed":
            if confirmed_err == "LLM_TIMEOUT":
                raise AppError(
                    code="LLM_TIMEOUT",
                    message="Превышено время ожидания ответа ИИ-тренера",
                    status_code=504,
                ) from exc
            raise AppError(
                code="GENERATION_IN_PROGRESS",
                message="Выполнение хода было прервано или уже завершено",
                status_code=409,
            ) from exc
        raise AppError(
            code="INTERNAL_ERROR",
            message="Не удалось сохранить ответ ИИ-тренера",
            status_code=500,
        ) from exc

    _log_trainer_turn(
        turn_id=turn_id,
        outcome="succeeded",
        duration_ms=phase2_duration_ms,
        queue_wait_ms=telemetry.queue_wait_ms,
        provider=provider_name,
        model_id=resolved_model_id,
        model_requests_cnt=telemetry.model_requests_cnt,
        precached_prompt_tokens=telemetry.precached_prompt_tokens,
        repair_triggered=telemetry.repair_triggered,
        injection_flagged=telemetry.injection_flagged,
    )
    return phase2_response
