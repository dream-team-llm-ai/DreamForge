"""Маршруты аутентификации: регистрация, вход и профиль текущего пользователя."""

from typing import Annotated, cast

from fastapi import APIRouter, Depends, Request, status

from app.config import Settings
from app.core.errors import COMMON_ERROR_RESPONSES
from app.core.security import CurrentUserDep
from app.schemas.auth import AuthTokenResponse, LoginRequest, RegisterRequest, UserOut
from app.services.auth import login_user, register_user
from app.storage.database import SessionFactoryDep

router = APIRouter(prefix="/api/v1/auth", tags=["auth"], responses=COMMON_ERROR_RESPONSES)


def _get_app_settings(request: Request) -> Settings:
    """Извлекает конфигурацию приложения из app.state."""
    return cast(Settings, request.app.state.settings)


SettingsDep = Annotated[Settings, Depends(_get_app_settings)]


@router.post("/register", status_code=status.HTTP_201_CREATED)
async def register(
    payload: RegisterRequest,
    session_factory: SessionFactoryDep,
    settings: SettingsDep,
) -> AuthTokenResponse:
    """Регистрирует нового пользователя и выдаёт JWT-токен доступа."""
    return await register_user(session_factory=session_factory, settings=settings, payload=payload)


@router.post("/login")
async def login(
    payload: LoginRequest,
    session_factory: SessionFactoryDep,
    settings: SettingsDep,
) -> AuthTokenResponse:
    """Проверяет учётные данные пользователя и выдаёт JWT-токен доступа."""
    return await login_user(session_factory=session_factory, settings=settings, payload=payload)


@router.get("/me")
async def me(current_user: CurrentUserDep) -> UserOut:
    """Возвращает профиль аутентифицированного пользователя."""
    return UserOut.model_validate(current_user)
