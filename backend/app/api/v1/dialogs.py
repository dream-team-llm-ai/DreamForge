"""Маршруты диалогов с ИИ-тренером и отправки сообщений."""

from typing import Annotated, cast

from fastapi import APIRouter, Depends, Request, status

from app.config import Settings
from app.core.concurrency import RuntimeLocks
from app.core.errors import COMMON_ERROR_RESPONSES
from app.core.security import CurrentUserDep
from app.llm.base import LLMProvider
from app.llm.mock import MockLLMProvider
from app.schemas.artifact import ArtifactModule
from app.schemas.dialog import (
    DialogCreateRequest,
    DialogDetailOut,
    DialogOut,
    SendMessageRequest,
    SendMessageResponse,
)
from app.services import trainer as trainer_service
from app.storage.database import DbSessionDep, SessionFactoryDep

router = APIRouter(prefix="/api/v1", tags=["dialogs"], responses=COMMON_ERROR_RESPONSES)


def _get_settings(request: Request) -> Settings:
    """Извлекает настройки приложения из app.state."""
    return cast(Settings, request.app.state.settings)


def _get_locks(request: Request) -> RuntimeLocks:
    """Извлекает контейнер блокировок приложения из app.state."""
    return cast(RuntimeLocks, request.app.state.locks)


def _get_llm_provider(request: Request) -> LLMProvider:
    """Возвращает провайдера LLM из app.state либо MockLLMProvider по умолчанию."""
    provider = getattr(request.app.state, "llm_provider", None)
    if provider is None:
        return MockLLMProvider()
    return cast(LLMProvider, provider)


SettingsDep = Annotated[Settings, Depends(_get_settings)]
LocksDep = Annotated[RuntimeLocks, Depends(_get_locks)]
LLMProviderDep = Annotated[LLMProvider, Depends(_get_llm_provider)]


@router.get("/projects/{project_id}/dialogs")
async def list_project_dialogs(
    project_id: str,
    user: CurrentUserDep,
    session: DbSessionDep,
) -> list[DialogOut]:
    """Возвращает список диалогов проекта."""
    return await trainer_service.list_dialogs(session, project_id, user.id)


@router.post("/projects/{project_id}/dialogs", status_code=status.HTTP_201_CREATED)
async def create_project_dialog(
    project_id: str,
    payload: DialogCreateRequest,
    user: CurrentUserDep,
    session_factory: SessionFactoryDep,
) -> DialogOut:
    """Создаёт новый диалог с ИИ-тренером в проекте."""
    return await trainer_service.create_dialog(session_factory, project_id, user.id, payload)


@router.get("/projects/{project_id}/dialogs/{dialog_id}")
async def get_project_dialog_detail(
    project_id: str,
    dialog_id: str,
    user: CurrentUserDep,
    session: DbSessionDep,
) -> DialogDetailOut:
    """Возвращает историю ходов диалога, включая незавершённые запросы."""
    return await trainer_service.get_dialog_detail(session, project_id, user.id, dialog_id)


@router.get("/projects/{project_id}/modules/{module}/dialog")
async def get_or_create_project_module_dialog(
    project_id: str,
    module: ArtifactModule,
    user: CurrentUserDep,
    session_factory: SessionFactoryDep,
) -> DialogOut:
    """Возвращает существующий или создаёт новый диалог для выбранного модуля."""
    return await trainer_service.get_or_create_module_dialog(
        session_factory,
        project_id,
        user.id,
        module,
    )


@router.post("/projects/{project_id}/dialogs/{dialog_id}/messages")
async def send_dialog_message(
    project_id: str,
    dialog_id: str,
    payload: SendMessageRequest,
    user: CurrentUserDep,
    session_factory: SessionFactoryDep,
    settings: SettingsDep,
    locks: LocksDep,
    llm_provider: LLMProviderDep,
) -> SendMessageResponse:
    """Отправляет сообщение ИИ-тренеру и возвращает ответ с шагами агента и черновиком."""
    return await trainer_service.send_message(
        session_factory=session_factory,
        settings=settings,
        locks=locks,
        llm_provider=llm_provider,
        project_id=project_id,
        owner_id=user.id,
        dialog_id=dialog_id,
        payload=payload,
    )
