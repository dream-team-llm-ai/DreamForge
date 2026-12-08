"""Маршруты аутентификации: регистрация, вход и профиль текущего пользователя."""

from fastapi import APIRouter, Request, status

from app.api.deps import LocksDep, RateLimiterDep, SessionFactoryDep, SettingsDep
from app.core.errors import COMMON_ERROR_RESPONSES
from app.core.rate_limit import extract_client_ip
from app.core.security import CurrentUserDep
from app.schemas.auth import AuthTokenResponse, LoginRequest, RegisterRequest, UserOut
from app.services.auth import login_user, register_user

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


@router.get("/me")
async def me(current_user: CurrentUserDep) -> UserOut:
    """Возвращает профиль аутентифицированного пользователя."""
    return UserOut.model_validate(current_user)
