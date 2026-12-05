"""Сервис диалогов ИИ-тренера, идемпотентности ходов, гонок и применения черновиков."""

import asyncio
import contextlib
import copy
import logging
import time
from datetime import UTC, timedelta
from typing import Any, Literal, cast

from sqlalchemy import func, select, update
from sqlalchemy.engine import CursorResult
from sqlalchemy.exc import TimeoutError as SQLAlchemyTimeoutError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from sqlalchemy.orm import aliased

from app.config import Settings
from app.core.concurrency import RuntimeLocks
from app.core.errors import AppError
from app.llm.base import LLMProvider, LLMRequest, MaterialCatalogItem
from app.llm.parser import parse_and_validate_envelope
from app.schemas.artifact import (
    ARTIFACT_TOP_LEVEL_KEYS,
    ArtifactModule,
)
from app.schemas.dialog import (
    AgentStepOut,
    AssistantMessageOut,
    DialogCreateRequest,
    DialogDetailOut,
    DialogOut,
    DraftApplyResponse,
    DraftDismissResponse,
    DraftOut,
    EvidenceQuote,
    SendMessageRequest,
    SendMessageResponse,
    TrainerMode,
    TurnOut,
    UserMessageOut,
)
from app.services.artifact import persist_artifact_version
from app.storage.database import (
    begin_immediate,
    begin_read_snapshot,
    get_owned_project,
    reap_stale_runs,
)
from app.storage.models import (
    AgentRun,
    AiDraft,
    Artifact,
    Dialog,
    Material,
    Message,
    generate_uuid,
    utc_now,
)

_logger = logging.getLogger("dreamforge")

_DEFAULT_DIALOG_TITLES: dict[ArtifactModule, str] = {
    "ikr": "Диалог: ИКР",
    "research_plan": "Диалог: План исследования",
    "smarter": "Диалог: SMARTER",
}


def _default_dialog_title(module_type: ArtifactModule | None) -> str:
    if module_type is None:
        return "Свободный чат с ИИ-тренером"
    return _DEFAULT_DIALOG_TITLES.get(module_type, "Новый диалог")


def _to_dialog_out(dialog: Dialog) -> DialogOut:
    return DialogOut(
        id=dialog.id,
        project_id=dialog.project_id,
        module_type=cast(ArtifactModule | None, dialog.module_type),
        title=dialog.title,
        created_at=dialog.created_at,
        updated_at=dialog.updated_at,
    )


def _to_user_message_out(message: Message) -> UserMessageOut:
    meta = message.meta_json or {}
    raw_materials = meta.get("material_ids") or []
    return UserMessageOut(
        id=message.id,
        client_message_id=message.client_message_id or "",
        content=message.content,
        mode=cast(TrainerMode, message.mode),
        active_field=meta.get("active_field"),
        material_ids=list(raw_materials) if isinstance(raw_materials, list) else [],
        created_at=message.created_at,
    )


def _to_draft_out(draft: AiDraft) -> DraftOut:
    return DraftOut(
        id=draft.id,
        status=draft.status,
        artifact_type=cast(ArtifactModule, draft.artifact_type),
        scope=cast(Literal["full", "field"], draft.draft_scope),
        target_field=draft.target_field,
        target_label=draft.target_label,
        summary=draft.summary,
        patch=copy.deepcopy(draft.patch_json),
        base_revisions=copy.deepcopy(draft.base_revisions_json),
        cited_source_ids=list(draft.cited_source_ids_json),
    )


def _to_assistant_message_out(
    message: Message,
    draft: AiDraft | None,
) -> AssistantMessageOut:
    meta = message.meta_json or {}
    raw_steps = meta.get("agent_steps") or []
    steps = [AgentStepOut.model_validate(step) for step in raw_steps if isinstance(step, dict)]
    raw_quotes = meta.get("evidence_quotes") or []
    quotes = [
        EvidenceQuote.model_validate(quote) for quote in raw_quotes if isinstance(quote, dict)
    ]
    return AssistantMessageOut(
        id=message.id,
        turn_id=str(meta.get("turn_id") or ""),
        reply_to_id=message.reply_to_id or "",
        reply=message.content,
        questions=list(meta.get("questions") or []),
        quick_replies=list(meta.get("quick_replies") or []),
        cited_source_ids=list(meta.get("cited_source_ids") or []),
        evidence_quotes=quotes,
        agent_steps=steps,
        draft=_to_draft_out(draft) if draft is not None else None,
        created_at=message.created_at,
    )


async def _get_owned_dialog(
    session: AsyncSession,
    project_id: str,
    dialog_id: str,
    owner_id: str,
) -> Dialog:
    await get_owned_project(session, project_id, owner_id)
    stmt = select(Dialog).where(Dialog.id == dialog_id, Dialog.project_id == project_id)
    dialog = await session.scalar(stmt)
    if dialog is None:
        raise AppError(code="NOT_FOUND", message="Диалог не найден", status_code=404)
    return dialog


async def _get_owned_draft(
    session: AsyncSession,
    project_id: str,
    draft_id: str,
    owner_id: str,
) -> AiDraft:
    await get_owned_project(session, project_id, owner_id)
    stmt = select(AiDraft).where(AiDraft.id == draft_id, AiDraft.project_id == project_id)
    draft = await session.scalar(stmt)
    if draft is None:
        raise AppError(code="NOT_FOUND", message="Черновик не найден", status_code=404)
    return draft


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
) -> tuple[str, TrainerMode, str | None, list[str]]:
    norm_content = payload.content.strip()
    norm_mode = payload.mode
    norm_active_field = (
        payload.active_field.strip()
        if payload.active_field is not None and payload.active_field.strip()
        else None
    )
    norm_material_ids = sorted(set(payload.material_ids or []))
    return norm_content, norm_mode, norm_active_field, norm_material_ids


def _assert_same_client_payload(
    existing_user_msg: Message,
    norm_content: str,
    norm_mode: TrainerMode,
    norm_active_field: str | None,
    norm_material_ids: list[str],
) -> None:
    meta = existing_user_msg.meta_json or {}
    existing_active = meta.get("active_field")
    existing_materials = sorted(set(meta.get("material_ids") or []))
    if (
        existing_user_msg.content != norm_content
        or existing_user_msg.mode != norm_mode
        or existing_active != norm_active_field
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
) -> SendMessageResponse | None:
    assistant_stmt = select(Message).where(Message.reply_to_id == user_msg.id)
    assistant_msg = await session.scalar(assistant_stmt)
    if assistant_msg is None:
        return None
    draft_stmt = select(AiDraft).where(AiDraft.message_id == assistant_msg.id)
    draft = await session.scalar(draft_stmt)
    return SendMessageResponse(
        user_message=_to_user_message_out(user_msg),
        assistant_message=_to_assistant_message_out(assistant_msg, draft),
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
                    total_duration_ms=duration_ms,
                    finished_at=utc_now(),
                )
            )
    except Exception as exc:
        _logger.warning("Не удалось отметить сбой AgentRun %s (%s): %s", turn_id, error_code, exc)
        return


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


async def _enforce_daily_turn_budget(
    session: AsyncSession,
    *,
    owner_id: str,
    settings: Settings,
) -> None:
    """Проверяет дневной лимит ходов ИИ-тренера (на пользователя и глобальный) по UTC-суткам."""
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
        stmt = select(func.count(AgentRun.turn_id)).where(
            AgentRun.status.in_(("running", "succeeded")),
            AgentRun.created_at >= day_start,
            AgentRun.created_at < next_day_start,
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


async def list_dialogs(
    session: AsyncSession,
    project_id: str,
    owner_id: str,
) -> list[DialogOut]:
    """Возвращает список диалогов проекта в детерминированном порядке."""
    await get_owned_project(session, project_id, owner_id)
    stmt = (
        select(Dialog)
        .where(Dialog.project_id == project_id)
        .order_by(Dialog.created_at.asc(), Dialog.id.asc())
    )
    dialogs = (await session.scalars(stmt)).all()
    return [_to_dialog_out(dialog) for dialog in dialogs]


async def create_dialog(
    session_factory: async_sessionmaker[AsyncSession],
    project_id: str,
    owner_id: str,
    payload: DialogCreateRequest,
) -> DialogOut:
    """Создаёт новый диалог в проекте (общий или привязанный к модулю)."""
    async with begin_immediate(session_factory) as session:
        await get_owned_project(session, project_id, owner_id)
        resolved_title = (
            payload.title.strip()
            if payload.title is not None and payload.title.strip()
            else _default_dialog_title(payload.module_type)
        )
        dialog = Dialog(
            project_id=project_id,
            module_type=payload.module_type,
            title=resolved_title,
        )
        session.add(dialog)
        await session.flush()
        return _to_dialog_out(dialog)


async def get_or_create_module_dialog(
    session_factory: async_sessionmaker[AsyncSession],
    project_id: str,
    owner_id: str,
    module: ArtifactModule,
) -> DialogOut:
    """Возвращает последний диалог модуля или атомарно создаёт новый."""
    async with begin_immediate(session_factory) as session:
        await get_owned_project(session, project_id, owner_id)
        stmt = (
            select(Dialog)
            .where(Dialog.project_id == project_id, Dialog.module_type == module)
            .order_by(Dialog.created_at.desc(), Dialog.id.desc())
            .limit(1)
        )
        dialog = await session.scalar(stmt)
        if dialog is None:
            dialog = Dialog(
                project_id=project_id,
                module_type=module,
                title=_default_dialog_title(module),
            )
            session.add(dialog)
            await session.flush()
        return _to_dialog_out(dialog)


async def get_dialog_detail(
    session_factory: async_sessionmaker[AsyncSession],
    project_id: str,
    owner_id: str,
    dialog_id: str,
    *,
    stale_run_seconds: int = 75,
) -> DialogDetailOut:
    """Возвращает детальную ленту ходов диалога из единого SQLite BEGIN снимка чтения."""
    async with begin_read_snapshot(session_factory) as session:
        dialog = await _get_owned_dialog(session, project_id, dialog_id, owner_id)
        msg_stmt = (
            select(Message)
            .where(Message.dialog_id == dialog_id)
            .order_by(Message.created_at.asc(), Message.id.asc())
        )
        messages = (await session.scalars(msg_stmt)).all()

        draft_stmt = select(AiDraft).where(AiDraft.dialog_id == dialog_id)
        drafts = (await session.scalars(draft_stmt)).all()

        run_stmt = (
            select(AgentRun)
            .where(AgentRun.dialog_id == dialog_id)
            .order_by(AgentRun.attempt_no.desc(), AgentRun.created_at.desc())
        )
        runs = (await session.scalars(run_stmt)).all()

        stale_cutoff = utc_now() - timedelta(seconds=stale_run_seconds)
        drafts_by_msg: dict[str, AiDraft] = {draft.message_id: draft for draft in drafts}
        latest_run_status: dict[str, Literal["running", "succeeded", "failed"]] = {}
        for run in runs:
            if run.client_message_id not in latest_run_status and run.status in {
                "running",
                "succeeded",
                "failed",
            }:
                effective_status = cast(Literal["running", "succeeded", "failed"], run.status)
                if effective_status == "running":
                    created = (
                        run.created_at.replace(tzinfo=UTC)
                        if run.created_at.tzinfo is None
                        else run.created_at.astimezone(UTC)
                    )
                    if created < stale_cutoff:
                        effective_status = "failed"
                latest_run_status[run.client_message_id] = effective_status

        assistant_by_reply_to: dict[str, Message] = {}
        for msg in messages:
            if msg.role == "assistant" and msg.reply_to_id is not None:
                assistant_by_reply_to[msg.reply_to_id] = msg

        turns: list[TurnOut] = []
        for msg in messages:
            if msg.role != "user":
                continue
            assistant_msg = assistant_by_reply_to.get(msg.id)
            assistant_out = (
                _to_assistant_message_out(assistant_msg, drafts_by_msg.get(assistant_msg.id))
                if assistant_msg is not None
                else None
            )
            run_status: Literal["running", "succeeded", "failed"] | None = (
                latest_run_status.get(msg.client_message_id) if msg.client_message_id else None
            )
            if run_status is None and assistant_out is not None:
                run_status = "succeeded"
            turns.append(
                TurnOut(
                    user_message=_to_user_message_out(msg),
                    assistant_message=assistant_out,
                    run_status=run_status,
                )
            )

        return DialogDetailOut(
            id=dialog.id,
            title=dialog.title,
            module_type=cast(ArtifactModule | None, dialog.module_type),
            turns=turns,
        )


async def _check_existing_or_running_turn(
    session: AsyncSession,
    *,
    dialog_id: str,
    client_message_id: str,
    norm_content: str,
    norm_mode: TrainerMode,
    norm_active_field: str | None,
    norm_material_ids: list[str],
    stale_run_seconds: int,
) -> SendMessageResponse | None:
    """Проверяет конфликт client_message_id, готовый ответ или активный запуск хода."""
    existing_msg = await session.scalar(
        select(Message).where(
            Message.dialog_id == dialog_id,
            Message.client_message_id == client_message_id,
        )
    )
    if existing_msg is None:
        return None

    _assert_same_client_payload(
        existing_msg,
        norm_content,
        norm_mode,
        norm_active_field,
        norm_material_ids,
    )
    cached = await _load_existing_turn_response(session, existing_msg)
    if cached is not None:
        return cached

    stale_cutoff = utc_now() - timedelta(seconds=stale_run_seconds)
    active_run = await session.scalar(
        select(AgentRun).where(
            AgentRun.dialog_id == dialog_id,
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
    return None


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
    """Выполняет ход ИИ-тренера с идемпотентностью, блокировками и 2-фазной записью."""
    started_monotonic = time.monotonic()
    deadline_s = float(settings.llm_turn_deadline_s)
    norm_content, norm_mode, norm_active_field, norm_material_ids = _normalize_send_payload(payload)

    # Быстрый путь проверки владения, client_message_id и валидации под дедлайном.
    remaining_pre = deadline_s - (time.monotonic() - started_monotonic)
    if remaining_pre <= 0:
        raise AppError(
            code="LLM_TIMEOUT",
            message="Превышено время ожидания ответа ИИ-тренера",
            status_code=504,
        )
    try:
        async with asyncio.timeout(remaining_pre), session_factory() as session:
            await _get_owned_dialog(session, project_id, dialog_id, owner_id)
            cached = await _check_existing_or_running_turn(
                session,
                dialog_id=dialog_id,
                client_message_id=payload.client_message_id,
                norm_content=norm_content,
                norm_mode=norm_mode,
                norm_active_field=norm_active_field,
                norm_material_ids=norm_material_ids,
                stale_run_seconds=settings.stale_run_seconds,
            )
            if cached is not None:
                return cached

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
            return await _execute_locked_send_message(
                session_factory=session_factory,
                settings=settings,
                locks=locks,
                llm_provider=llm_provider,
                project_id=project_id,
                owner_id=owner_id,
                dialog_id=dialog_id,
                payload=payload,
                started_monotonic=started_monotonic,
                deadline_s=deadline_s,
                norm_content=norm_content,
                norm_mode=norm_mode,
                norm_active_field=norm_active_field,
                norm_material_ids=norm_material_ids,
            )
    except AppError as exc:
        if not lock_acquired and exc.code == "LLM_BUSY":
            # Повторно проверяем БД на случай гонки: исходный запрос мог уже записать этот ход.
            remaining_recheck = max(
                0.05, min(1.0, deadline_s - (time.monotonic() - started_monotonic))
            )
            with contextlib.suppress(TimeoutError, SQLAlchemyTimeoutError):
                async with asyncio.timeout(remaining_recheck), session_factory() as session:
                    rechecked = await _check_existing_or_running_turn(
                        session,
                        dialog_id=dialog_id,
                        client_message_id=payload.client_message_id,
                        norm_content=norm_content,
                        norm_mode=norm_mode,
                        norm_active_field=norm_active_field,
                        norm_material_ids=norm_material_ids,
                        stale_run_seconds=settings.stale_run_seconds,
                    )
                    if rechecked is not None:
                        return rechecked
        raise


async def _execute_locked_send_message(
    *,
    session_factory: async_sessionmaker[AsyncSession],
    settings: Settings,
    locks: RuntimeLocks,
    llm_provider: LLMProvider,
    project_id: str,
    owner_id: str,
    dialog_id: str,
    payload: SendMessageRequest,
    started_monotonic: float,
    deadline_s: float,
    norm_content: str,
    norm_mode: TrainerMode,
    norm_active_field: str | None,
    norm_material_ids: list[str],
) -> SendMessageResponse:
    """Выполняет ход ИИ-тренера внутри уже захваченного user_turn_lock."""
    cached_response: SendMessageResponse | None = None
    turn_id = generate_uuid()
    provider_name = getattr(llm_provider, "provider_name", settings.llm_provider)
    user_msg_id = ""
    user_msg_out: UserMessageOut | None = None
    base_revisions: dict[str, Any] = {"artifact": 0}
    current_artifact_data: dict[str, Any] = {}
    llm_request: LLMRequest | None = None

    # Фаза 1: reap зависших запусков, user_msg, AgentRun и снимок контекста (в дедлайне).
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
            project = await get_owned_project(session, project_id, owner_id)
            dialog_check = await session.scalar(
                select(Dialog.id).where(Dialog.id == dialog_id, Dialog.project_id == project_id)
            )
            if dialog_check is None:
                raise AppError(code="NOT_FOUND", message="Диалог не найден", status_code=404)

            user_msg = await session.scalar(
                select(Message).where(
                    Message.dialog_id == dialog_id,
                    Message.client_message_id == payload.client_message_id,
                )
            )
            if user_msg is not None:
                _assert_same_client_payload(
                    user_msg,
                    norm_content,
                    norm_mode,
                    norm_active_field,
                    norm_material_ids,
                )
                cached_response = await _load_existing_turn_response(session, user_msg)

            if cached_response is None:
                await _validate_project_materials(session, project_id, norm_material_ids)
                running_run = await session.scalar(
                    select(AgentRun).where(
                        AgentRun.dialog_id == dialog_id,
                        AgentRun.client_message_id == payload.client_message_id,
                        AgentRun.status == "running",
                    )
                )
                if running_run is not None:
                    raise AppError(
                        code="GENERATION_IN_PROGRESS",
                        message="Генерация ответа уже выполняется",
                        status_code=409,
                    )

                await _enforce_daily_turn_budget(session, owner_id=owner_id, settings=settings)

                if user_msg is None:
                    user_msg = Message(
                        id=generate_uuid(),
                        dialog_id=dialog_id,
                        role="user",
                        mode=norm_mode,
                        content=norm_content,
                        meta_json={
                            "active_field": norm_active_field,
                            "material_ids": norm_material_ids,
                        },
                        client_message_id=payload.client_message_id,
                    )
                    session.add(user_msg)
                    await session.flush()

                user_msg_id = user_msg.id
                user_msg_out = _to_user_message_out(user_msg)

                max_attempt = await session.scalar(
                    select(func.coalesce(func.max(AgentRun.attempt_no), 0)).where(
                        AgentRun.dialog_id == dialog_id,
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
                    provider=getattr(llm_provider, "provider_name", settings.llm_provider),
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

                async def _load_project_materials(codes: list[str]) -> dict[str, str]:
                    clean_codes = sorted({c.strip().upper() for c in codes if c.strip()})
                    if not clean_codes:
                        return {}
                    async with session_factory() as read_session:
                        rows = (
                            await read_session.execute(
                                select(Material.code, Material.content).where(
                                    Material.project_id == project_id,
                                    Material.code.in_(clean_codes),
                                )
                            )
                        ).all()
                    return {code: content for code, content in rows}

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
        elapsed_ms = int((time.monotonic() - started_monotonic) * 1000)
        if llm_request is not None:
            with contextlib.suppress(BaseException):
                await asyncio.shield(
                    _mark_run_failed(
                        session_factory,
                        turn_id,
                        "LLM_CANCELLED",
                        elapsed_ms,
                        timeout_s=_cleanup_timeout_s(deadline_s, started_monotonic),
                    )
                )
        _log_trainer_turn(
            turn_id=turn_id,
            outcome="cancelled",
            duration_ms=elapsed_ms,
            queue_wait_ms=0,
            provider=provider_name,
            error_code="LLM_CANCELLED",
        )
        raise
    except (TimeoutError, SQLAlchemyTimeoutError) as exc:
        elapsed_ms = int((time.monotonic() - started_monotonic) * 1000)
        if llm_request is not None:
            with contextlib.suppress(BaseException):
                await _mark_run_failed(
                    session_factory,
                    turn_id,
                    "LLM_TIMEOUT",
                    elapsed_ms,
                    timeout_s=_cleanup_timeout_s(deadline_s, started_monotonic),
                )
        _log_trainer_turn(
            turn_id=turn_id,
            outcome="failed",
            duration_ms=elapsed_ms,
            queue_wait_ms=0,
            provider=provider_name,
            error_code="LLM_TIMEOUT",
        )
        raise AppError(
            code="LLM_TIMEOUT",
            message="Превышено время ожидания ответа ИИ-тренера",
            status_code=504,
        ) from exc

    if cached_response is not None:
        return cached_response

    assert llm_request is not None and user_msg_out is not None

    # Внешний вызов LLM строго вне транзакции БД; таймер очереди не перекрывается генерацией.
    queue_wait_ms = 0
    resolved_model_id: str | None = None
    model_requests_cnt = 0
    try:
        remaining_wait = deadline_s - (time.monotonic() - started_monotonic)
        if remaining_wait <= 0:
            raise TimeoutError("Истёк дедлайн хода")

        wait_cap = min(10.0, remaining_wait)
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
            ) from exc

        queue_wait_ms = int((time.monotonic() - wait_started) * 1000)
        remaining_gen = deadline_s - (time.monotonic() - started_monotonic)
        if remaining_gen <= 0:
            locks.llm_semaphore.release()
            raise TimeoutError("Истёк дедлайн хода")

        async with asyncio.timeout(remaining_gen):
            try:
                model_requests_cnt = 1
                llm_result = await llm_provider.generate(llm_request)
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
        elapsed_ms = int((time.monotonic() - started_monotonic) * 1000)
        with contextlib.suppress(BaseException):
            await asyncio.shield(
                _mark_run_failed(
                    session_factory,
                    turn_id,
                    "LLM_CANCELLED",
                    elapsed_ms,
                    timeout_s=_cleanup_timeout_s(deadline_s, started_monotonic),
                )
            )
        _log_trainer_turn(
            turn_id=turn_id,
            outcome="cancelled",
            duration_ms=elapsed_ms,
            queue_wait_ms=queue_wait_ms,
            provider=provider_name,
            model_id=resolved_model_id,
            error_code="LLM_CANCELLED",
            model_requests_cnt=model_requests_cnt,
        )
        raise
    except TimeoutError as exc:
        elapsed_ms = int((time.monotonic() - started_monotonic) * 1000)
        await _mark_run_failed(
            session_factory,
            turn_id,
            "LLM_TIMEOUT",
            elapsed_ms,
            timeout_s=_cleanup_timeout_s(deadline_s, started_monotonic),
        )
        _log_trainer_turn(
            turn_id=turn_id,
            outcome="failed",
            duration_ms=elapsed_ms,
            queue_wait_ms=queue_wait_ms,
            provider=provider_name,
            model_id=resolved_model_id,
            error_code="LLM_TIMEOUT",
            model_requests_cnt=model_requests_cnt,
        )
        raise AppError(
            code="LLM_TIMEOUT",
            message="Превышено время ожидания ответа ИИ-тренера",
            status_code=504,
        ) from exc
    except AppError as exc:
        elapsed_ms = int((time.monotonic() - started_monotonic) * 1000)
        await _mark_run_failed(
            session_factory,
            turn_id,
            exc.code,
            elapsed_ms,
            timeout_s=_cleanup_timeout_s(deadline_s, started_monotonic),
        )
        _log_trainer_turn(
            turn_id=turn_id,
            outcome="failed",
            duration_ms=elapsed_ms,
            queue_wait_ms=queue_wait_ms,
            provider=provider_name,
            model_id=resolved_model_id,
            error_code=exc.code,
            model_requests_cnt=model_requests_cnt,
        )
        raise
    except Exception as exc:
        elapsed_ms = int((time.monotonic() - started_monotonic) * 1000)
        await _mark_run_failed(
            session_factory,
            turn_id,
            "LLM_PROVIDER_ERROR",
            elapsed_ms,
            timeout_s=_cleanup_timeout_s(deadline_s, started_monotonic),
        )
        _log_trainer_turn(
            turn_id=turn_id,
            outcome="failed",
            duration_ms=elapsed_ms,
            queue_wait_ms=queue_wait_ms,
            provider=provider_name,
            model_id=resolved_model_id,
            error_code="LLM_PROVIDER_ERROR",
            model_requests_cnt=model_requests_cnt,
        )
        raise AppError(
            code="LLM_PROVIDER_ERROR",
            message="Ошибка при обращении к провайдеру ИИ-тренера",
            status_code=502,
        ) from exc

    # Фаза 2: условный перевод running -> succeeded и запись ответа в оставшемся бюджете.
    remaining_final = deadline_s - (time.monotonic() - started_monotonic)
    if remaining_final <= 0:
        elapsed_ms = int((time.monotonic() - started_monotonic) * 1000)
        await _mark_run_failed(
            session_factory,
            turn_id,
            "LLM_TIMEOUT",
            elapsed_ms,
            timeout_s=_cleanup_timeout_s(deadline_s, started_monotonic),
        )
        _log_trainer_turn(
            turn_id=turn_id,
            outcome="failed",
            duration_ms=elapsed_ms,
            queue_wait_ms=queue_wait_ms,
            provider=provider_name,
            model_id=resolved_model_id,
            error_code="LLM_TIMEOUT",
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
            total_duration_ms = int((time.monotonic() - started_monotonic) * 1000)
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
                    finished_at=utc_now(),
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
                update(Dialog).where(Dialog.id == dialog_id).values(updated_at=utc_now())
            )

            phase2_duration_ms = total_duration_ms
            phase2_response = SendMessageResponse(
                user_message=user_msg_out,
                assistant_message=_to_assistant_message_out(assistant_msg, draft_row),
            )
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
        elapsed_ms = int((time.monotonic() - started_monotonic) * 1000)
        with contextlib.suppress(BaseException):
            await asyncio.shield(
                _mark_run_failed(
                    session_factory,
                    turn_id,
                    "LLM_CANCELLED",
                    elapsed_ms,
                    timeout_s=_cleanup_timeout_s(deadline_s, started_monotonic),
                )
            )
        _log_trainer_turn(
            turn_id=turn_id,
            outcome="cancelled",
            duration_ms=elapsed_ms,
            queue_wait_ms=queue_wait_ms,
            provider=provider_name,
            model_id=resolved_model_id,
            error_code="LLM_CANCELLED",
            model_requests_cnt=model_requests_cnt,
        )
        raise
    except TimeoutError as exc:
        elapsed_ms = int((time.monotonic() - started_monotonic) * 1000)
        with contextlib.suppress(BaseException):
            await _mark_run_failed(
                session_factory,
                turn_id,
                "LLM_TIMEOUT",
                elapsed_ms,
                timeout_s=_cleanup_timeout_s(deadline_s, started_monotonic),
            )
        _log_trainer_turn(
            turn_id=turn_id,
            outcome="failed",
            duration_ms=elapsed_ms,
            queue_wait_ms=queue_wait_ms,
            provider=provider_name,
            model_id=resolved_model_id,
            error_code="LLM_TIMEOUT",
            model_requests_cnt=model_requests_cnt,
        )
        raise AppError(
            code="LLM_TIMEOUT",
            message="Превышено время ожидания ответа ИИ-тренера",
            status_code=504,
        ) from exc
    except Exception as exc:
        elapsed_ms = int((time.monotonic() - started_monotonic) * 1000)
        with contextlib.suppress(BaseException):
            await _mark_run_failed(
                session_factory,
                turn_id,
                "INTERNAL_ERROR",
                elapsed_ms,
                timeout_s=_cleanup_timeout_s(deadline_s, started_monotonic),
            )
        _log_trainer_turn(
            turn_id=turn_id,
            outcome="failed",
            duration_ms=elapsed_ms,
            queue_wait_ms=queue_wait_ms,
            provider=provider_name,
            model_id=resolved_model_id,
            error_code="INTERNAL_ERROR",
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


async def apply_draft(
    session_factory: async_sessionmaker[AsyncSession],
    locks: RuntimeLocks,
    project_id: str,
    owner_id: str,
    draft_id: str,
) -> DraftApplyResponse:
    """Атомарно применяет черновик к артефакту с защитой от устаревших ревизий."""
    async with locks.apply_draft_lock, begin_immediate(session_factory) as session:
        draft = await _get_owned_draft(session, project_id, draft_id, owner_id)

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
            )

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

        current_data = copy.deepcopy(artifact.data_json) if artifact is not None else {}
        candidate_data = copy.deepcopy(current_data)
        candidate_data.update(copy.deepcopy(draft.patch_json))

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
        )
        new_version = artifact.current_version

        response = DraftApplyResponse(
            draft_status="applied",
            target={"kind": "artifact", "id": artifact.id},
            artifact_version=new_version,
            updated_data=copy.deepcopy(validated_data),
        )
        draft.status = "applied"
        draft.applied_ref_json = response.model_dump()
        return response


async def dismiss_draft(
    session_factory: async_sessionmaker[AsyncSession],
    project_id: str,
    owner_id: str,
    draft_id: str,
) -> DraftDismissResponse:
    """Отклоняет ожидающий черновик ИИ-тренера (идемпотентно для уже отклонённого)."""
    async with begin_immediate(session_factory) as session:
        draft = await _get_owned_draft(session, project_id, draft_id, owner_id)

        if draft.status == "dismissed":
            return DraftDismissResponse(draft_status="dismissed", id=draft.id)

        if draft.status == "applied":
            raise AppError(
                code="DRAFT_STALE",
                message="Уже применённый черновик нельзя отклонить",
                status_code=409,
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
            )
        return DraftDismissResponse(draft_status="dismissed", id=draft.id)
