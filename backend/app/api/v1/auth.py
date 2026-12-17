"""Маршруты аутентификации: регистрация, вход и профиль текущего пользователя."""

from fastapi import APIRouter, Request, Response, status

from app.api.deps import LocksDep, RateLimiterDep, SessionFactoryDep, SettingsDep
from app.core.errors import COMMON_ERROR_RESPONSES
from app.core.rate_limit import extract_client_ip
from app.core.security import CurrentUserDep
from app.schemas.auth import (
    AuthTokenResponse,
    LoginRequest,
    PasswordChange,
    PasswordConfirmation,
    ProfileUpdate,
    RegisterRequest,
    UserOut,
)
from app.services.accounts import change_password, delete_own_account, update_profile
from app.services.auth import account_profile, login_user, logout_user, register_user

router = APIRouter(prefix="/api/v1/auth", tags=["auth"], responses=COMMON_ERROR_RESPONSES)


@router.post("/register", status_code=status.HTTP_201_CREATED)
async def register(
    request: Request,
    payload: RegisterRequest,
    session_factory: SessionFactoryDep,
    settings: SettingsDep,
    locks: LocksDep,
    rate_limiter: RateLimiterDep,
) -> AuthTokenResponse:
    """Регистрирует нового пользователя и выдаёт JWT-токен доступа."""
    rate_limiter.check_ip_limit(
        "auth_register",
        extract_client_ip(request),
        settings.auth_register_rate_limit_per_min,
        enabled=settings.rate_limit_enabled,
    )
    return await register_user(
        session_factory=session_factory,
        settings=settings,
        payload=payload,
        locks=locks,
    )


@router.post("/login")
async def login(
    request: Request,
    payload: LoginRequest,
    session_factory: SessionFactoryDep,
    settings: SettingsDep,
    locks: LocksDep,
    rate_limiter: RateLimiterDep,
) -> AuthTokenResponse:
    """Проверяет учётные данные пользователя и выдаёт JWT-токен доступа."""
    rate_limiter.check_ip_limit(
        "auth_login",
        extract_client_ip(request),
        settings.auth_login_rate_limit_per_min,
        enabled=settings.rate_limit_enabled,
    )
    return await login_user(
        session_factory=session_factory,
        settings=settings,
        payload=payload,
        locks=locks,
        rate_limiter=rate_limiter,
    )


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
async def logout(
    current_user: CurrentUserDep,
    session_factory: SessionFactoryDep,
) -> Response:
    """Завершает сессию и отзывает ранее выданные JWT пользователя инкрементом auth_version."""
    await logout_user(session_factory=session_factory, user=current_user)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/me")
async def me(current_user: CurrentUserDep, settings: SettingsDep) -> UserOut:
    """Возвращает профиль аутентифицированного пользователя."""
    return account_profile(current_user, settings)


def _limit_account_write(
    user: CurrentUserDep, settings: SettingsDep, limiter: RateLimiterDep
) -> None:
    limiter.check_ip_limit("account_write", user.id, 12, enabled=settings.rate_limit_enabled)


@router.patch("/me")
async def patch_me(
    payload: ProfileUpdate,
    current_user: CurrentUserDep,
    factory: SessionFactoryDep,
    settings: SettingsDep,
    locks: LocksDep,
    limiter: RateLimiterDep,
) -> AuthTokenResponse:
    _limit_account_write(current_user, settings, limiter)
    return await update_profile(factory, current_user, payload, settings, locks)


@router.post("/me/password")
async def change_my_password(
    payload: PasswordChange,
    current_user: CurrentUserDep,
    factory: SessionFactoryDep,
    settings: SettingsDep,
    locks: LocksDep,
    limiter: RateLimiterDep,
) -> AuthTokenResponse:
    _limit_account_write(current_user, settings, limiter)
    return await change_password(
        factory, current_user, payload.current_password, payload.new_password, settings, locks
    )


@router.delete("/me", status_code=status.HTTP_204_NO_CONTENT)
async def delete_me(
    payload: PasswordConfirmation,
    current_user: CurrentUserDep,
    factory: SessionFactoryDep,
    settings: SettingsDep,
    locks: LocksDep,
    limiter: RateLimiterDep,
) -> Response:
    _limit_account_write(current_user, settings, limiter)
    await delete_own_account(factory, current_user, payload.current_password, settings, locks)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
