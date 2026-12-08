"""Маршруты персонального рабочего пространства 320:3 и пользовательских настроек."""

from fastapi import APIRouter

from app.api.deps import DbSessionDep, SessionFactoryDep
from app.core.errors import COMMON_ERROR_RESPONSES
from app.core.security import CurrentUserDep
from app.schemas.workspace import (
    UserPreferencesOut,
    UserPreferencesPutRequest,
    WorkspaceOut,
    WorkspacePutRequest,
)
from app.services.workspace import (
    get_user_preferences,
    get_workspace,
    put_user_preferences,
    put_workspace,
)

router = APIRouter(prefix="/api/v1", responses=COMMON_ERROR_RESPONSES)


@router.get("/projects/{project_id}/workspace", tags=["workspace"])
async def get_project_workspace(
    project_id: str,
    current_user: CurrentUserDep,
    session: DbSessionDep,
) -> WorkspaceOut:
    """Возвращает состояние раскладки 320:3 для текущего пользователя в проекте."""
    return await get_workspace(session, project_id, current_user.id)


@router.put("/projects/{project_id}/workspace", tags=["workspace"])
async def put_project_workspace(
    project_id: str,
    payload: WorkspacePutRequest,
    current_user: CurrentUserDep,
    session_factory: SessionFactoryDep,
) -> WorkspaceOut:
    """Сохраняет состояние раскладки 320:3 с проверкой ревизии и лимитов вкладок."""
    return await put_workspace(session_factory, project_id, current_user.id, payload)


@router.get("/users/me/preferences", tags=["preferences"])
async def get_me_preferences(
    current_user: CurrentUserDep,
    session: DbSessionDep,
) -> UserPreferencesOut:
    """Возвращает глобальные флаги показа теории пользователя."""
    return await get_user_preferences(session, current_user.id)


@router.put("/users/me/preferences", tags=["preferences"])
async def put_me_preferences(
    payload: UserPreferencesPutRequest,
    current_user: CurrentUserDep,
    session_factory: SessionFactoryDep,
) -> UserPreferencesOut:
    """Обновляет глобальные флаги показа теории с серверным монотонным объединением."""
    return await put_user_preferences(session_factory, current_user.id, payload)
