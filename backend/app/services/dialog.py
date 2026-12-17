"""Сервисный слой чтения, создания и детальной истории диалогов проекта."""

import copy
from datetime import UTC, timedelta
from typing import Literal, cast

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.config import Settings
from app.core.errors import AppError
from app.schemas.dialog import (
    AgentStepOut,
    AssistantMessageOut,
    DialogCreateRequest,
    DialogDetailOut,
    DialogModule,
    DialogOut,
    DraftArtifactType,
    DraftOut,
    DraftTargetKind,
    EvidenceQuote,
    TrainerMode,
    TurnOut,
    UserMessageOut,
)
from app.services.membership import get_accessible_project
from app.storage.database import begin_immediate as begin_immediate
from app.storage.database import begin_read_snapshot
from app.storage.models import AgentRun, AiDraft, Dialog, Message, User, utc_now

_DEFAULT_DIALOG_TITLES: dict[str, str] = {
    "ikr": "Диалог: ИКР",
    "research_plan": "Диалог: План исследования",
    "research_analysis": "Диалог: Анализ исследований",
    "smarter": "Диалог: SMARTER",
    "canvas": "Диалог: Lean Canvas",
    "story_map": "Диалог: User Story Map",
    "backlog": "Диалог: Бэклог продукта",
    "sprint": "Диалог: Спринт",
    "team_review": "Диалог: Встреча команды",
}


def default_dialog_title(module_type: DialogModule | None) -> str:
    """Возвращает человекочитаемый заголовок диалога по умолчанию."""
    if module_type is None:
        return "Свободный чат с ИИ-тренером"
    return _DEFAULT_DIALOG_TITLES.get(module_type, "Новый диалог")


def to_dialog_out(dialog: Dialog) -> DialogOut:
    """Преобразует ORM Dialog в DTO ответа API."""
    return DialogOut(
        id=dialog.id,
        project_id=dialog.project_id,
        module_type=cast(DialogModule | None, dialog.module_type),
        title=dialog.title,
        last_activity_at=dialog.last_activity_at,
        created_at=dialog.created_at,
        updated_at=dialog.updated_at,
    )


def to_user_message_out(message: Message, author_name: str | None = None) -> UserMessageOut:
    """Преобразует пользовательский Message в UserMessageOut."""
    meta = message.meta_json or {}
    raw_materials = meta.get("material_ids") or []
    raw_target = meta.get("target_id")
    return UserMessageOut(
        id=message.id,
        client_message_id=message.client_message_id or "",
        author_user_id=message.author_user_id,
        author_name=author_name,
        content=message.content,
        mode=cast(TrainerMode, message.mode),
        active_field=meta.get("active_field"),
        target_id=str(raw_target) if isinstance(raw_target, str) and raw_target else None,
        material_ids=list(raw_materials) if isinstance(raw_materials, list) else [],
        created_at=message.created_at,
    )


def to_draft_out(draft: AiDraft) -> DraftOut:
    """Преобразует ORM AiDraft в DTO черновика."""
    rationale = (
        (draft.applied_ref_json or {}).get("rationale") if draft.status == "applied" else None
    )
    return DraftOut(
        id=draft.id,
        status=draft.status,
        artifact_type=cast(DraftArtifactType, draft.artifact_type),
        target_kind=cast(DraftTargetKind, draft.target_kind),
        target_id=draft.target_id,
        scope=cast(Literal["full", "field"], draft.draft_scope),
        target_field=draft.target_field,
        target_label=draft.target_label,
        summary=draft.summary,
        patch=copy.deepcopy(draft.patch_json),
        base_revisions=copy.deepcopy(draft.base_revisions_json),
        cited_source_ids=list(draft.cited_source_ids_json),
        applied_rationale=rationale if isinstance(rationale, str) else None,
    )


def to_assistant_message_out(
    message: Message,
    draft: AiDraft | None,
) -> AssistantMessageOut:
    """Преобразует ответный Message и связанный AiDraft в AssistantMessageOut."""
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
        draft=to_draft_out(draft) if draft is not None else None,
        created_at=message.created_at,
    )


async def get_accessible_dialog(
    session: AsyncSession,
    project_id: str,
    dialog_id: str,
    user_id: str,
) -> Dialog:
    """Проверяет участие пользователя в проекте и наличие диалога внутри этого проекта."""
    await get_accessible_project(session, project_id, user_id)
    stmt = select(Dialog).where(Dialog.id == dialog_id, Dialog.project_id == project_id)
    dialog = await session.scalar(stmt)
    if dialog is None:
        raise AppError(code="NOT_FOUND", message="Диалог не найден", status_code=404)
    return dialog


async def enforce_dialog_quota(
    session: AsyncSession,
    project_id: str,
    settings: Settings | None,
) -> None:
    """Проверяет лимит диалогов в проекте (Storage DoS защита)."""
    if settings is None:
        return
    current_count = int(
        (await session.scalar(select(func.count(Dialog.id)).where(Dialog.project_id == project_id)))
        or 0
    )
    if current_count >= settings.max_dialogs_per_project:
        raise AppError(
            code="QUOTA_EXCEEDED",
            message="Превышен лимит количества диалогов в одном проекте",
            status_code=409,
            details={"resource": "dialogs", "limit": settings.max_dialogs_per_project},
        )


async def list_dialogs(
    session: AsyncSession,
    project_id: str,
    user_id: str,
) -> list[DialogOut]:
    """Возвращает диалоги проекта в порядке последней активности (last_activity_at DESC)."""
    await get_accessible_project(session, project_id, user_id)
    stmt = (
        select(Dialog)
        .where(Dialog.project_id == project_id)
        .order_by(Dialog.last_activity_at.desc(), Dialog.id.desc())
    )
    dialogs = (await session.scalars(stmt)).all()
    return [to_dialog_out(dialog) for dialog in dialogs]


async def create_dialog(
    session_factory: async_sessionmaker[AsyncSession],
    project_id: str,
    user_id: str,
    payload: DialogCreateRequest,
    settings: Settings | None = None,
) -> DialogOut:
    """Создаёт новый диалог в проекте (общий или привязанный к модулю)."""
    async with begin_immediate(session_factory) as session:
        await get_accessible_project(session, project_id, user_id)
        await enforce_dialog_quota(session, project_id, settings)
        resolved_title = (
            payload.title.strip()
            if payload.title is not None and payload.title.strip()
            else default_dialog_title(payload.module_type)
        )
        now = utc_now()
        dialog = Dialog(
            project_id=project_id,
            module_type=payload.module_type,
            title=resolved_title,
            last_activity_at=now,
        )
        session.add(dialog)
        await session.flush()
        return to_dialog_out(dialog)


async def get_or_create_module_dialog(
    session_factory: async_sessionmaker[AsyncSession],
    project_id: str,
    user_id: str,
    module: DialogModule,
    settings: Settings | None = None,
) -> DialogOut:
    """Read-first поиск диалога модуля; открывает BEGIN IMMEDIATE только при отсутствии."""
    stmt = (
        select(Dialog)
        .where(Dialog.project_id == project_id, Dialog.module_type == module)
        .order_by(Dialog.last_activity_at.desc(), Dialog.id.desc())
        .limit(1)
    )
    async with session_factory() as read_session:
        await get_accessible_project(read_session, project_id, user_id)
        existing = await read_session.scalar(stmt)
        if existing is not None:
            return to_dialog_out(existing)

    async with begin_immediate(session_factory) as session:
        await get_accessible_project(session, project_id, user_id)
        dialog = await session.scalar(stmt)
        if dialog is None:
            await enforce_dialog_quota(session, project_id, settings)
            now = utc_now()
            dialog = Dialog(
                project_id=project_id,
                module_type=module,
                title=default_dialog_title(module),
                last_activity_at=now,
            )
            session.add(dialog)
            await session.flush()
        return to_dialog_out(dialog)


async def get_dialog_detail(
    session_factory: async_sessionmaker[AsyncSession],
    project_id: str,
    user_id: str,
    dialog_id: str,
    *,
    stale_run_seconds: int = 75,
    limit: int | None = None,
) -> DialogDetailOut:
    """Возвращает ходы общего диалога с авторами и статусами из снимка чтения WAL."""
    async with begin_read_snapshot(session_factory) as session:
        dialog = await get_accessible_dialog(session, project_id, dialog_id, user_id)
        if limit is not None and limit > 0:
            user_messages = list(
                reversed(
                    (
                        await session.scalars(
                            select(Message)
                            .where(Message.dialog_id == dialog_id, Message.role == "user")
                            .order_by(Message.created_at.desc(), Message.id.desc())
                            .limit(limit)
                        )
                    ).all()
                )
            )
            user_ids = [msg.id for msg in user_messages]
            assistant_messages = (
                list(
                    (
                        await session.scalars(
                            select(Message).where(
                                Message.dialog_id == dialog_id,
                                Message.role == "assistant",
                                Message.reply_to_id.in_(user_ids),
                            )
                        )
                    ).all()
                )
                if user_ids
                else []
            )
        else:
            all_messages = (
                await session.scalars(
                    select(Message)
                    .where(Message.dialog_id == dialog_id)
                    .order_by(Message.created_at.asc(), Message.id.asc())
                )
            ).all()
            user_messages = [msg for msg in all_messages if msg.role == "user"]
            assistant_messages = [msg for msg in all_messages if msg.role == "assistant"]

        assistant_msg_ids = [msg.id for msg in assistant_messages]
        drafts = (
            (
                await session.scalars(
                    select(AiDraft).where(
                        AiDraft.dialog_id == dialog_id,
                        AiDraft.message_id.in_(assistant_msg_ids),
                    )
                )
            ).all()
            if assistant_msg_ids
            else []
        )

        selected_client_msg_ids = {
            msg.client_message_id for msg in user_messages if msg.client_message_id
        }
        runs = (
            (
                await session.scalars(
                    select(AgentRun)
                    .where(
                        AgentRun.dialog_id == dialog_id,
                        or_(
                            AgentRun.client_message_id.in_(selected_client_msg_ids),
                            AgentRun.status == "running",
                        ),
                    )
                    .order_by(AgentRun.attempt_no.desc(), AgentRun.created_at.desc())
                )
            ).all()
            if selected_client_msg_ids
            else []
        )

        author_ids = {
            msg.author_user_id
            for msg in (*user_messages, *assistant_messages)
            if msg.author_user_id is not None
        }
        author_names: dict[str, str] = {}
        if author_ids:
            user_rows = (
                await session.execute(select(User.id, User.name).where(User.id.in_(author_ids)))
            ).all()
            author_names = {uid: name for uid, name in user_rows}

        stale_cutoff = utc_now() - timedelta(seconds=stale_run_seconds)
        drafts_by_msg: dict[str, AiDraft] = {draft.message_id: draft for draft in drafts}
        latest_run_status: dict[
            tuple[str | None, str], Literal["running", "succeeded", "failed"]
        ] = {}
        for run in runs:
            run_key = (run.owner_id, run.client_message_id)
            if run_key not in latest_run_status and run.status in {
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
                latest_run_status[run_key] = effective_status

        assistant_by_reply_to: dict[str, Message] = {}
        for msg in assistant_messages:
            if msg.reply_to_id is not None:
                assistant_by_reply_to[msg.reply_to_id] = msg

        turns: list[TurnOut] = []
        for msg in user_messages:
            assistant_msg = assistant_by_reply_to.get(msg.id)
            assistant_out = (
                to_assistant_message_out(assistant_msg, drafts_by_msg.get(assistant_msg.id))
                if assistant_msg is not None
                else None
            )
            run_status: Literal["running", "succeeded", "failed"] | None = (
                latest_run_status.get((msg.author_user_id, msg.client_message_id))
                if msg.client_message_id
                else None
            )
            if run_status is None and assistant_out is not None:
                run_status = "succeeded"
            turns.append(
                TurnOut(
                    user_message=to_user_message_out(
                        msg,
                        author_names.get(msg.author_user_id)
                        if msg.author_user_id is not None
                        else ("Удалённый участник" if msg.author_erased else None),
                    ),
                    assistant_message=assistant_out,
                    run_status=run_status,
                )
            )

        return DialogDetailOut(
            id=dialog.id,
            title=dialog.title,
            module_type=cast(DialogModule | None, dialog.module_type),
            turns=turns,
        )
