"""Сервис ходов ИИ-тренера: идемпотентность (author + cmid), first-message, S1 и S4 ч.1."""

import asyncio
import contextlib
import copy
import logging
import time
from dataclasses import dataclass
from datetime import UTC, timedelta
from typing import Any, Literal

from sqlalchemy import func, or_, select, update
from sqlalchemy.engine import CursorResult
from sqlalchemy.exc import TimeoutError as SQLAlchemyTimeoutError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from sqlalchemy.orm import aliased

from app.config import Settings
from app.core.concurrency import RuntimeLocks, track_shielded
from app.core.errors import AppError
from app.llm.base import LLMProvider, LLMRequest, LLMResult, MaterialCatalogItem
from app.llm.parser import parse_and_validate_envelope
from app.schemas.artifact import ARTIFACT_TOP_LEVEL_KEYS, ArtifactModule
from app.schemas.dialog import (
    AgentStepOut,
    FirstMessageRequest,
    SendMessageRequest,
    SendMessageResponse,
    TrainerMode,
    UserMessageOut,
)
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
    Dialog,
    Material,
    Message,
    User,
    generate_uuid,
    utc_now,
)

_logger = logging.getLogger("dreamforge")
_TRUNCATION_SUFFIX = "\n...[усечено]"


class _MembershipRevokedError(Exception):
    """Внутреннее исключение отзыва членства в проекте между Фазой 1 и Фазой 2."""


@dataclass(frozen=True, slots=True)
class _FirstMessageDialogSpec:
    title: str | None
    module_type: ArtifactModule | None


@dataclass(frozen=True, slots=True)
class _TurnLookupResult:
    """Результат проверки клиентского хода: отсутствует, завершён или доступен для повтора."""

    status: Literal["absent", "completed", "retryable"]
    response: SendMessageResponse | None = None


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
) -> None:
    meta = existing_user_msg.meta_json or {}
    existing_active = meta.get("active_field")
    existing_target = meta.get("target_id")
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


def _sanitize_agent_steps(
    raw_steps: list[dict[str, Any]],
    draft_id: str | None,
) -> list[dict[str, Any]]:
    """Оставляет только разрешённые поля AgentStepOut (политика Redaction)."""
    sanitized: list[dict[str, Any]] = []
    for index, step in enumerate(raw_steps, start=1):
        if not isinstance(step, dict):
            continue
        step_type = str(step.get("type") or "step_started")
        resolved_draft_id = (
            draft_id if step_type == "draft_ready" and draft_id else step.get("draft_id")
        )
        clean_step = AgentStepOut(
            type=step_type,
            seq=int(step.get("seq") or index),
            kind=step.get("kind"),
            label_ru=step.get("label_ru"),
            tool_name=step.get("tool_name"),
            status=step.get("status"),
            source_codes=list(step["source_codes"])
            if isinstance(step.get("source_codes"), list)
            else None,
            duration_ms=int(step["duration_ms"]) if step.get("duration_ms") is not None else None,
            draft_id=resolved_draft_id,
        )
        sanitized.append(clean_step.model_dump(exclude_none=True))
    return sanitized


def _cleanup_timeout_s(deadline_s: float, started_monotonic: float) -> float:
    """Ограничивает время cleanup остатком бюджета хода (но даёт >= 50 мс при свободной БД)."""
    remaining = deadline_s - (time.monotonic() - started_monotonic)
    return min(1.5, max(0.05, remaining))


async def _mark_run_failed(
    session_factory: async_sessionmaker[AsyncSession],
    turn_id: str,
    error_code: str,
    duration_ms: int,
    *,
    model_requests_cnt: int = 0,
    queue_wait_ms: int = 0,
    timeout_s: float = 1.5,
) -> None:
    # Ограничиваем ожидание блокировки на уровне SQLite, чтобы aiosqlite не держал пул до 5 с.
    bounded_timeout_s = max(0.01, timeout_s)
    sqlite_busy_ms = max(1, min(5000, int(bounded_timeout_s * 500)))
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
                .values(
                    status="failed",
                    error_code=error_code,
                    model_requests_cnt=model_requests_cnt,
                    queue_wait_ms=queue_wait_ms,
                    total_duration_ms=duration_ms,
                    finished_at=utc_now(),
                )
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
        },
    )


async def _abort_turn(
    *,
    session_factory: async_sessionmaker[AsyncSession],
    locks: RuntimeLocks,
    turn_id: str,
    started_monotonic: float,
    deadline_s: float,
    provider: str,
    outcome: Literal["failed", "cancelled"],
    error_code: str,
    queue_wait_ms: int = 0,
    model_id: str | None = None,
    model_requests_cnt: int = 0,
    update_run_in_db: bool = True,
) -> None:
    """Единый cleanup сбоя/отмены хода через track_shielded с записью model_requests_cnt."""
    elapsed_ms = int((time.monotonic() - started_monotonic) * 1000)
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
                    queue_wait_ms=queue_wait_ms,
                    timeout_s=_cleanup_timeout_s(deadline_s, started_monotonic),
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
    )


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


def _truncate_material_text(text: str, max_chars: int) -> str:
    """Обрезает материал в рамках бюджета символов (S4 защита от переполнения контекста)."""
    if max_chars <= 0:
        return ""
    if len(text) <= max_chars:
        return text
    if max_chars <= len(_TRUNCATION_SUFFIX):
        return text[:max_chars]
    return text[: max_chars - len(_TRUNCATION_SUFFIX)] + _TRUNCATION_SUFFIX


async def send_message(
    session_factory: async_sessionmaker[AsyncSession],
    settings: Settings,
    locks: RuntimeLocks,
    llm_provider: LLMProvider,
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
    llm_provider: LLMProvider,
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
    llm_provider: LLMProvider,
    project_id: str,
    owner_id: str,
    dialog_id: str,
    payload: SendMessageRequest,
    first_message_spec: _FirstMessageDialogSpec | None,
) -> SendMessageResponse:
    """Общий пайплайн хода тренера: pre-check, lock, Phase 1, LLM, Phase 2."""
    started_monotonic = time.monotonic()
    deadline_s = float(settings.llm_turn_deadline_s)
    norm_content, norm_mode, norm_active_field, norm_target_id, norm_material_ids = (
        _normalize_send_payload(payload)
    )

    remaining_pre = deadline_s - (time.monotonic() - started_monotonic)
    if remaining_pre <= 0:
        raise AppError(
            code="LLM_TIMEOUT",
            message="Превышено время ожидания ответа ИИ-тренера",
            status_code=504,
        )

    try:
        async with asyncio.timeout(remaining_pre), session_factory() as session:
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
                norm_mode != "general"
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
                deadline_s=deadline_s,
                norm_content=norm_content,
                norm_mode=norm_mode,
                norm_active_field=norm_active_field,
                norm_target_id=norm_target_id,
                norm_material_ids=norm_material_ids,
            )
    except AppError as exc:
        if not lock_acquired and exc.code == "LLM_BUSY":
            remaining_recheck = max(
                0.05, min(1.0, deadline_s - (time.monotonic() - started_monotonic))
            )
            with contextlib.suppress(TimeoutError, SQLAlchemyTimeoutError):
                async with asyncio.timeout(remaining_recheck), session_factory() as session:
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
                    )
                    if rechecked.status == "completed" and rechecked.response is not None:
                        return rechecked.response
        raise


async def _execute_locked_turn(
    *,
    session_factory: async_sessionmaker[AsyncSession],
    settings: Settings,
    locks: RuntimeLocks,
    llm_provider: LLMProvider,
    project_id: str,
    owner_id: str,
    dialog_id: str,
    payload: SendMessageRequest,
    first_message_spec: _FirstMessageDialogSpec | None,
    started_monotonic: float,
    deadline_s: float,
    norm_content: str,
    norm_mode: TrainerMode,
    norm_active_field: str | None,
    norm_target_id: str | None,
    norm_material_ids: list[str],
) -> SendMessageResponse:
    """Выполняет Фазу 1, LLM-вызов и Фазу 2 внутри уже захваченного user_turn_lock."""
    cached_response: SendMessageResponse | None = None
    turn_id = generate_uuid()
    provider_name = getattr(llm_provider, "provider_name", settings.llm_provider)
    user_msg_id = ""
    user_msg_out: UserMessageOut | None = None
    base_revisions: dict[str, Any] = {"artifact": 0}
    current_artifact_data: dict[str, Any] = {}
    llm_request: LLMRequest | None = None

    remaining_p1 = deadline_s - (time.monotonic() - started_monotonic)
    if remaining_p1 <= 0:
        _log_trainer_turn(
            turn_id=turn_id,
            outcome="failed",
            duration_ms=int((time.monotonic() - started_monotonic) * 1000),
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
            asyncio.timeout(remaining_p1),
            begin_immediate(
                session_factory,
                max_attempts=1 if remaining_p1 < 1.0 else 5,
                busy_timeout_ms=min(5000, max(1, int(remaining_p1 * 1000))),
            ) as session,
        ):
            await reap_stale_runs(session, settings.stale_run_seconds)
            project, _member = await get_accessible_project(session, project_id, owner_id)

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
                    prompt_version="v2",
                    status="running",
                )
                session.add(run)

                current_artifact_version = 0
                if norm_mode != "general":
                    artifact = await session.scalar(
                        select(Artifact).where(
                            Artifact.project_id == project_id,
                            Artifact.module_type == norm_mode,
                        )
                    )
                    if artifact is not None:
                        current_artifact_version = artifact.current_version
                        current_artifact_data = copy.deepcopy(artifact.data_json)

                base_revisions = {"artifact": current_artifact_version}

                catalog_rows = (
                    await session.execute(
                        select(
                            Material.code,
                            Material.title,
                            Material.kind,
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
                    )
                    for code, title, kind, chars in catalog_rows
                ]

                user_msg_alias = aliased(Message)
                recent_pairs = (
                    await session.execute(
                        select(user_msg_alias.content, Message.content)
                        .join(
                            user_msg_alias,
                            (Message.reply_to_id == user_msg_alias.id)
                            & (user_msg_alias.dialog_id == dialog_id)
                            & (user_msg_alias.role == "user"),
                        )
                        .where(
                            Message.dialog_id == dialog_id,
                            Message.role == "assistant",
                        )
                        .order_by(Message.created_at.desc(), Message.id.desc())
                        .limit(6)
                    )
                ).all()
                history: list[dict[str, str]] = []
                for user_content, assistant_content in reversed(recent_pairs):
                    history.append({"role": "user", "content": user_content})
                    history.append({"role": "assistant", "content": assistant_content})

                max_per_source = settings.llm_max_material_chars_per_source
                remaining_total = settings.llm_max_total_material_chars

                async def _load_project_materials(codes: list[str]) -> dict[str, str]:
                    nonlocal remaining_total
                    clean_codes = sorted({c.strip().upper() for c in codes if c.strip()})[:20]
                    if not clean_codes or remaining_total <= len(_TRUNCATION_SUFFIX):
                        return {}
                    async with session_factory() as read_session:
                        if not await is_project_member(read_session, project_id, owner_id):
                            raise AppError(
                                code="NOT_FOUND",
                                message="Проект не найден",
                                status_code=404,
                            )
                        rows = (
                            await read_session.execute(
                                select(Material.code, Material.content)
                                .where(
                                    Material.project_id == project_id,
                                    Material.code.in_(clean_codes),
                                )
                                .order_by(Material.code.asc())
                            )
                        ).all()

                    result_map: dict[str, str] = {}
                    for code, content in rows:
                        if remaining_total <= len(_TRUNCATION_SUFFIX):
                            break
                        allowance = min(max_per_source, remaining_total)
                        snippet = _truncate_material_text(content, allowance)
                        result_map[code] = snippet
                        remaining_total -= len(snippet)
                    return result_map

                llm_request = LLMRequest(
                    project_id=project_id,
                    dialog_id=dialog_id,
                    mode=norm_mode,
                    user_message=norm_content,
                    active_field=norm_active_field,
                    requested_material_ids=norm_material_ids,
                    available_materials=catalog,
                    materials_by_code={},
                    load_materials=_load_project_materials,
                    current_artifact_data=copy.deepcopy(current_artifact_data),
                    current_artifact_version=current_artifact_version,
                    history=history,
                    project_title=project.title,
                    project_description=project.description,
                    onboarding=copy.deepcopy(project.onboarding_json),
                )
    except asyncio.CancelledError:
        await _abort_turn(
            session_factory=session_factory,
            locks=locks,
            turn_id=turn_id,
            started_monotonic=started_monotonic,
            deadline_s=deadline_s,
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
            deadline_s=deadline_s,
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

    # Внешний вызов LLM строго вне транзакции БД.
    queue_wait_ms = 0
    resolved_model_id: str | None = None
    model_requests_cnt = 0
    try:
        remaining_wait = deadline_s - (time.monotonic() - started_monotonic)
        if remaining_wait <= 0:
            raise TimeoutError("Истёк дедлайн хода")

        wait_cap = min(settings.llm_queue_wait_cap_s, remaining_wait)
        wait_started = time.monotonic()
        try:
            async with asyncio.timeout(wait_cap):
                await locks.llm_semaphore.acquire()
        except TimeoutError as exc:
            queue_wait_ms = int((time.monotonic() - wait_started) * 1000)
            raise AppError(
                code="LLM_BUSY",
                message="Сервис ИИ-тренера временно перегружен, повторите позже",
                status_code=429,
                headers={"Retry-After": "5"},
                details={
                    "accepted": True,
                    "dialog_id": dialog_id,
                    "user_message_id": user_msg_id,
                },
            ) from exc

        queue_wait_ms = int((time.monotonic() - wait_started) * 1000)
        remaining_gen = deadline_s - (time.monotonic() - started_monotonic)
        if remaining_gen <= 0:
            locks.llm_semaphore.release()
            raise TimeoutError("Истёк дедлайн хода")

        async with asyncio.timeout(remaining_gen):
            try:
                model_requests_cnt = 1
                llm_result: LLMResult = await llm_provider.generate(llm_request)
            finally:
                locks.llm_semaphore.release()

        resolved_model_id = llm_result.model_id
        envelope = parse_and_validate_envelope(
            raw_text=llm_result.raw_text,
            requested_mode=norm_mode,
            read_source_codes=llm_result.read_source_codes,
            current_artifact_data=current_artifact_data,
        )
        draft_id = generate_uuid() if envelope.draft is not None else None
        sanitized_steps = _sanitize_agent_steps(llm_result.agent_steps, draft_id)
    except asyncio.CancelledError:
        await _abort_turn(
            session_factory=session_factory,
            locks=locks,
            turn_id=turn_id,
            started_monotonic=started_monotonic,
            deadline_s=deadline_s,
            provider=provider_name,
            outcome="cancelled",
            error_code="LLM_CANCELLED",
            queue_wait_ms=queue_wait_ms,
            model_id=resolved_model_id,
            model_requests_cnt=model_requests_cnt,
        )
        raise
    except TimeoutError as exc:
        await _abort_turn(
            session_factory=session_factory,
            locks=locks,
            turn_id=turn_id,
            started_monotonic=started_monotonic,
            deadline_s=deadline_s,
            provider=provider_name,
            outcome="failed",
            error_code="LLM_TIMEOUT",
            queue_wait_ms=queue_wait_ms,
            model_id=resolved_model_id,
            model_requests_cnt=model_requests_cnt,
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
            deadline_s=deadline_s,
            provider=provider_name,
            outcome="failed",
            error_code=exc.code,
            queue_wait_ms=queue_wait_ms,
            model_id=resolved_model_id,
            model_requests_cnt=model_requests_cnt,
        )
        raise
    except Exception as exc:
        await _abort_turn(
            session_factory=session_factory,
            locks=locks,
            turn_id=turn_id,
            started_monotonic=started_monotonic,
            deadline_s=deadline_s,
            provider=provider_name,
            outcome="failed",
            error_code="LLM_PROVIDER_ERROR",
            queue_wait_ms=queue_wait_ms,
            model_id=resolved_model_id,
            model_requests_cnt=model_requests_cnt,
        )
        raise AppError(
            code="LLM_PROVIDER_ERROR",
            message="Ошибка при обращении к провайдеру ИИ-тренера",
            status_code=502,
        ) from exc

    # Фаза 2: перепроверка членства, условный перевод running -> succeeded и запись ответа.
    remaining_final = deadline_s - (time.monotonic() - started_monotonic)
    if remaining_final <= 0:
        await _abort_turn(
            session_factory=session_factory,
            locks=locks,
            turn_id=turn_id,
            started_monotonic=started_monotonic,
            deadline_s=deadline_s,
            provider=provider_name,
            outcome="failed",
            error_code="LLM_TIMEOUT",
            queue_wait_ms=queue_wait_ms,
            model_id=resolved_model_id,
            model_requests_cnt=model_requests_cnt,
        )
        raise AppError(
            code="LLM_TIMEOUT",
            message="Превышено время ожидания ответа ИИ-тренера",
            status_code=504,
        )

    try:
        async with (
            asyncio.timeout(remaining_final),
            begin_immediate(
                session_factory,
                max_attempts=1 if remaining_final < 1.0 else 5,
                busy_timeout_ms=min(5000, max(1, int(remaining_final * 1000))),
            ) as session,
        ):
            if not await is_project_member(session, project_id, owner_id):
                raise _MembershipRevokedError()

            total_duration_ms = int((time.monotonic() - started_monotonic) * 1000)
            now_phase2 = utc_now()
            update_stmt = (
                update(AgentRun)
                .where(AgentRun.turn_id == turn_id, AgentRun.status == "running")
                .values(
                    status="succeeded",
                    model_id=llm_result.model_id,
                    prompt_version=llm_result.prompt_version,
                    model_requests_cnt=1,
                    queue_wait_ms=queue_wait_ms,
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
            session.add(assistant_msg)
            await session.flush()

            draft_row: AiDraft | None = None
            if envelope.draft is not None and draft_id is not None:
                draft_row = AiDraft(
                    id=draft_id,
                    project_id=project_id,
                    dialog_id=dialog_id,
                    message_id=assistant_msg_id,
                    mode=norm_mode,
                    artifact_type=envelope.draft.artifact_type,
                    draft_scope=envelope.draft.scope,
                    target_field=envelope.draft.target_field,
                    target_label=envelope.draft.target_label,
                    summary=envelope.draft.summary,
                    base_revisions_json=copy.deepcopy(base_revisions),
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

            phase2_duration_ms = total_duration_ms
            phase2_response = SendMessageResponse(
                user_message=user_msg_out,
                assistant_message=to_assistant_message_out(assistant_msg, draft_row),
            )
    except _MembershipRevokedError as exc:
        # Откат begin_immediate уже выполнен; фиксируем сбой отдельно, чтобы не залип running.
        await _abort_turn(
            session_factory=session_factory,
            locks=locks,
            turn_id=turn_id,
            started_monotonic=started_monotonic,
            deadline_s=deadline_s,
            provider=provider_name,
            outcome="failed",
            error_code="NOT_FOUND",
            queue_wait_ms=queue_wait_ms,
            model_id=resolved_model_id,
            model_requests_cnt=model_requests_cnt,
        )
        raise AppError(code="NOT_FOUND", message="Проект не найден", status_code=404) from exc
    except AppError as exc:
        _log_trainer_turn(
            turn_id=turn_id,
            outcome="failed",
            duration_ms=int((time.monotonic() - started_monotonic) * 1000),
            queue_wait_ms=queue_wait_ms,
            provider=provider_name,
            model_id=resolved_model_id,
            error_code=exc.code,
            model_requests_cnt=model_requests_cnt,
        )
        raise
    except asyncio.CancelledError:
        await _abort_turn(
            session_factory=session_factory,
            locks=locks,
            turn_id=turn_id,
            started_monotonic=started_monotonic,
            deadline_s=deadline_s,
            provider=provider_name,
            outcome="cancelled",
            error_code="LLM_CANCELLED",
            queue_wait_ms=queue_wait_ms,
            model_id=resolved_model_id,
            model_requests_cnt=model_requests_cnt,
        )
        raise
    except TimeoutError as exc:
        await _abort_turn(
            session_factory=session_factory,
            locks=locks,
            turn_id=turn_id,
            started_monotonic=started_monotonic,
            deadline_s=deadline_s,
            provider=provider_name,
            outcome="failed",
            error_code="LLM_TIMEOUT",
            queue_wait_ms=queue_wait_ms,
            model_id=resolved_model_id,
            model_requests_cnt=model_requests_cnt,
        )
        raise AppError(
            code="LLM_TIMEOUT",
            message="Превышено время ожидания ответа ИИ-тренера",
            status_code=504,
        ) from exc
    except Exception as exc:
        await _abort_turn(
            session_factory=session_factory,
            locks=locks,
            turn_id=turn_id,
            started_monotonic=started_monotonic,
            deadline_s=deadline_s,
            provider=provider_name,
            outcome="failed",
            error_code="INTERNAL_ERROR",
            queue_wait_ms=queue_wait_ms,
            model_id=resolved_model_id,
            model_requests_cnt=model_requests_cnt,
        )
        raise AppError(
            code="INTERNAL_ERROR",
            message="Не удалось сохранить ответ ИИ-тренера",
            status_code=500,
        ) from exc

    _log_trainer_turn(
        turn_id=turn_id,
        outcome="succeeded",
        duration_ms=phase2_duration_ms,
        queue_wait_ms=queue_wait_ms,
        provider=provider_name,
        model_id=llm_result.model_id,
        model_requests_cnt=model_requests_cnt,
    )
    return phase2_response
