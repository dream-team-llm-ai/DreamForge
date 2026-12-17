"""Маршруты диалогов с ИИ-тренером, ленивого first-message и отправки сообщений."""

import asyncio
import contextlib
import inspect
from collections.abc import Coroutine
from typing import Annotated, Any

from fastapi import APIRouter, Query, Request, status

from app.api.deps import (
    DbSessionDep,
    LLMProviderDep,
    LocksDep,
    RateLimiterDep,
    SessionFactoryDep,
    SettingsDep,
)
from app.core.errors import COMMON_ERROR_RESPONSES, AppError
from app.core.rate_limit import extract_client_ip
from app.core.security import CurrentUserDep
from app.schemas.dialog import (
    DialogCreateRequest,
    DialogDetailOut,
    DialogModule,
    DialogOut,
    FirstMessageRequest,
    SendMessageRequest,
    SendMessageResponse,
)
from app.services import dialog as dialog_service
from app.services import trainer as trainer_service

router = APIRouter(prefix="/api/v1", tags=["dialogs"], responses=COMMON_ERROR_RESPONSES)

_DISCONNECT_POLL_INTERVAL_S = 0.25


async def _is_client_disconnected(request: Request) -> bool:
    checker = getattr(request, "is_disconnected", None)
    if not callable(checker):
        return False
    res = checker()
    if inspect.isawaitable(res):
        return bool(await res)
    return bool(res)


async def _run_with_disconnect_cancel[T](
    request: Request,
    coro: Coroutine[Any, Any, T],
) -> T:
    """Выполняет корутину хода тренера и отменяет задачу при отключении клиента."""
    task = asyncio.create_task(coro)
    try:
        while not task.done():
            done, _ = await asyncio.wait({task}, timeout=_DISCONNECT_POLL_INTERVAL_S)
            if done:
                break
            if await _is_client_disconnected(request):
                task.cancel()
                try:
                    return await task
                except asyncio.CancelledError:
                    raise AppError(
                        code="LLM_CANCELLED",
                        message="Запрос отменён клиентом",
                        status_code=499,
                    ) from None
        return await task
    except asyncio.CancelledError:
        if not task.done():
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await task
        raise


@router.get("/projects/{project_id}/dialogs")
async def list_project_dialogs(
    project_id: str,
    user: CurrentUserDep,
    session: DbSessionDep,
) -> list[DialogOut]:
    """Возвращает список диалогов проекта в порядке последней активности."""
    return await dialog_service.list_dialogs(session, project_id, user.id)


@router.post("/projects/{project_id}/dialogs", status_code=status.HTTP_201_CREATED)
async def create_project_dialog(
    project_id: str,
    payload: DialogCreateRequest,
    user: CurrentUserDep,
    session_factory: SessionFactoryDep,
    settings: SettingsDep,
) -> DialogOut:
    """Создаёт новый диалог с ИИ-тренером в проекте."""
    return await dialog_service.create_dialog(
        session_factory,
        project_id,
        user.id,
        payload,
        settings=settings,
    )


@router.get("/projects/{project_id}/dialogs/{dialog_id}")
async def get_project_dialog_detail(
    project_id: str,
    dialog_id: str,
    user: CurrentUserDep,
    session_factory: SessionFactoryDep,
    settings: SettingsDep,
    limit: Annotated[int | None, Query(ge=1, le=200)] = None,
) -> DialogDetailOut:
    """Возвращает историю ходов диалога из снимка чтения с учётом протухания running."""
    return await dialog_service.get_dialog_detail(
        session_factory,
        project_id,
        user.id,
        dialog_id,
        stale_run_seconds=settings.stale_run_seconds,
        limit=limit,
    )


@router.get("/projects/{project_id}/modules/{module}/dialog")
async def get_or_create_project_module_dialog(
    project_id: str,
    module: DialogModule,
    user: CurrentUserDep,
    session_factory: SessionFactoryDep,
    settings: SettingsDep,
) -> DialogOut:
    """Возвращает существующий или создаёт новый диалог для выбранного модуля."""
    return await dialog_service.get_or_create_module_dialog(
        session_factory,
        project_id,
        user.id,
        module,
        settings=settings,
    )


@router.post("/projects/{project_id}/dialogs/first-message")
async def send_first_dialog_message(
    project_id: str,
    request: Request,
    payload: FirstMessageRequest,
    user: CurrentUserDep,
    session_factory: SessionFactoryDep,
    settings: SettingsDep,
    locks: LocksDep,
    llm_provider: LLMProviderDep,
    rate_limiter: RateLimiterDep,
) -> SendMessageResponse:
    """Атомарно создаёт диалог (320:3) и выполняет первый ход ИИ-тренера."""
    rate_limiter.check_ip_limit(
        "trainer_message",
        extract_client_ip(request),
        settings.trainer_message_rate_limit_per_min,
        enabled=settings.rate_limit_enabled,
    )
    return await _run_with_disconnect_cancel(
        request,
        trainer_service.send_first_message(
            session_factory=session_factory,
            settings=settings,
            locks=locks,
            llm_provider=llm_provider,
            project_id=project_id,
            owner_id=user.id,
            payload=payload,
        ),
    )


@router.post("/projects/{project_id}/dialogs/{dialog_id}/messages")
async def send_dialog_message(
    project_id: str,
    dialog_id: str,
    request: Request,
    payload: SendMessageRequest,
    user: CurrentUserDep,
    session_factory: SessionFactoryDep,
    settings: SettingsDep,
    locks: LocksDep,
    llm_provider: LLMProviderDep,
    rate_limiter: RateLimiterDep,
) -> SendMessageResponse:
    """Отправляет сообщение ИИ-тренеру и возвращает ответ с шагами агента и черновиком."""
    rate_limiter.check_ip_limit(
        "trainer_message",
        extract_client_ip(request),
        settings.trainer_message_rate_limit_per_min,
        enabled=settings.rate_limit_enabled,
    )
    return await _run_with_disconnect_cancel(
        request,
        trainer_service.send_message(
            session_factory=session_factory,
            settings=settings,
            locks=locks,
            llm_provider=llm_provider,
            project_id=project_id,
            owner_id=user.id,
            dialog_id=dialog_id,
            payload=payload,
        ),
    )
