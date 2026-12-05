"""Сервисный слой регистрации и входа пользователей."""

from pwdlib import PasswordHash
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.config import Settings
from app.core.concurrency import RuntimeLocks
from app.core.errors import AppError
from app.core.security import create_access_token, hash_password, verify_password
from app.schemas.auth import AuthTokenResponse, LoginRequest, RegisterRequest, UserOut
from app.storage.database import begin_immediate
from app.storage.models import User

# Фиктивный хэш выравнивает время ответа при входе с несуществующим email.
_DUMMY_PASSWORD_HASH = PasswordHash.recommended().hash("dummy-timing-shield-password")


async def register_user(
    session_factory: async_sessionmaker[AsyncSession],
    settings: Settings,
    payload: RegisterRequest,
    locks: RuntimeLocks | None = None,
) -> AuthTokenResponse:
    """Регистрирует пользователя, вычисляя Argon2-хэш до открытия транзакции записи."""
    normalized_email = payload.email.strip().lower()
    # Хэширование Argon2 выполняется до BEGIN IMMEDIATE, чтобы не держать блокировку записи.
    password_hash = await hash_password(
        payload.password,
        locks=locks,
        timeout_s=settings.auth_argon2_wait_timeout_s,
    )

    async with begin_immediate(session_factory) as session:
        existing_id = await session.scalar(select(User.id).where(User.email == normalized_email))
        if existing_id is not None:
            raise AppError(
                code="EMAIL_ALREADY_EXISTS",
                message="Пользователь с таким email уже зарегистрирован",
                status_code=409,
            )

        user = User(
            name=payload.name,
            email=normalized_email,
            password_hash=password_hash,
        )
        session.add(user)
        try:
            await session.flush()
        except IntegrityError as exc:
            raise AppError(
                code="EMAIL_ALREADY_EXISTS",
                message="Пользователь с таким email уже зарегистрирован",
                status_code=409,
            ) from exc

    access_token = create_access_token(user.id, settings)
    return AuthTokenResponse(
        access_token=access_token,
        token_type="bearer",
        user=UserOut.model_validate(user),
    )


async def login_user(
    session_factory: async_sessionmaker[AsyncSession],
    settings: Settings,
    payload: LoginRequest,
    locks: RuntimeLocks | None = None,
) -> AuthTokenResponse:
    """Аутентифицирует пользователя, закрывая read-сессию до CPU-проверки Argon2."""
    normalized_email = payload.email.strip().lower()
    async with session_factory() as session:
        user = await session.scalar(select(User).where(User.email == normalized_email))
    target_hash = user.password_hash if user is not None else _DUMMY_PASSWORD_HASH
    password_ok = await verify_password(
        payload.password,
        target_hash,
        locks=locks,
        timeout_s=settings.auth_argon2_wait_timeout_s,
    )
    if user is None or not password_ok:
        raise AppError(
            code="AUTH_INVALID_CREDENTIALS",
            message="Неверный email или пароль",
            status_code=401,
            headers={"WWW-Authenticate": "Bearer"},
        )

    access_token = create_access_token(user.id, settings)
    return AuthTokenResponse(
        access_token=access_token,
        token_type="bearer",
        user=UserOut.model_validate(user),
    )
