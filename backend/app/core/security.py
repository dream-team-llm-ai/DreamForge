"""Хэширование паролей Argon2, JWT-токены и зависимость текущего пользователя."""

import asyncio
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from typing import Annotated, Any

import jwt
from fastapi import Depends, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pwdlib import PasswordHash
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from starlette.concurrency import run_in_threadpool

from app.config import Settings
from app.core.concurrency import RuntimeLocks, track_shielded
from app.core.errors import AppError
from app.storage.models import User, utc_now

_password_hash = PasswordHash.recommended()
_bearer_scheme = HTTPBearer(auto_error=False)
_WWW_AUTH_HEADERS = {"WWW-Authenticate": "Bearer"}


async def _run_argon2[T](
    locks: RuntimeLocks,
    timeout_s: float,
    fn: Callable[..., T],
    *args: Any,
) -> T:
    """Выполняет CPU-операцию Argon2 в общем слоте конкурентности с защитой от отмены."""
    try:
        async with asyncio.timeout(timeout_s):
            await locks.argon2_semaphore.acquire()
    except TimeoutError as exc:
        raise AppError(
            code="AUTH_BUSY",
            message="Сервис аутентификации временно перегружен, повторите позже",
            status_code=429,
            headers={"Retry-After": "2"},
        ) from exc

    return await track_shielded(
        locks,
        run_in_threadpool(fn, *args),
        on_finally=locks.argon2_semaphore.release,
    )


async def hash_password(
    password: str,
    *,
    locks: RuntimeLocks | None = None,
    timeout_s: float = 2.0,
) -> str:
    """Хэширует пароль через Argon2 в пуле потоков без блокировки event loop."""
    if locks is None:
        return await run_in_threadpool(_password_hash.hash, password)
    return await _run_argon2(locks, timeout_s, _password_hash.hash, password)


async def verify_password(
    password: str,
    password_hash: str,
    *,
    locks: RuntimeLocks | None = None,
    timeout_s: float = 2.0,
) -> bool:
    """Проверяет пароль по Argon2-хэшу в пуле потоков."""
    if locks is None:
        return await run_in_threadpool(_password_hash.verify, password, password_hash)
    return await _run_argon2(locks, timeout_s, _password_hash.verify, password, password_hash)


def create_access_token(user_id: str, settings: Settings, auth_version: int = 0) -> str:
    """Создаёт подписанный HS256 JWT с идентификатором пользователя в sub."""
    now = datetime.now(UTC)
    payload = {
        "sub": user_id,
        "iat": now,
        "version": auth_version,
        "exp": now + timedelta(hours=settings.jwt_expire_hours),
    }
    return jwt.encode(payload, settings.jwt_secret, algorithm="HS256")


def _decode_session(token: str, settings: Settings) -> tuple[str, int]:
    try:
        payload = jwt.decode(
            token,
            settings.jwt_secret,
            algorithms=["HS256"],
            options={"require": ["sub", "exp"]},
        )
    except jwt.ExpiredSignatureError as exc:
        raise AppError(
            code="AUTH_TOKEN_EXPIRED",
            message="Срок действия токена истёк",
            status_code=401,
            headers=_WWW_AUTH_HEADERS,
        ) from exc
    except jwt.InvalidTokenError as exc:
        raise AppError(
            code="AUTH_INVALID_CREDENTIALS",
            message="Недействительный токен доступа",
            status_code=401,
            headers=_WWW_AUTH_HEADERS,
        ) from exc

    user_id = payload.get("sub")
    version = payload.get("version", 0)
    if not isinstance(user_id, str) or not user_id or type(version) is not int:
        raise AppError(
            code="AUTH_INVALID_CREDENTIALS",
            message="Недействительный токен доступа",
            status_code=401,
            headers=_WWW_AUTH_HEADERS,
        )
    return user_id, version


def decode_access_token(token: str, settings: Settings) -> str:
    """Возвращает владельца валидного JWT."""
    return _decode_session(token, settings)[0]


def check_account_ban(user: User) -> None:
    if user.banned_until is not None and user.banned_until > utc_now():
        raise AppError(
            code="ACCOUNT_BANNED",
            message=(
                f"Аккаунт временно заблокирован до {user.banned_until:%d.%m.%Y %H:%M} UTC. "
                f"{user.ban_reason or ''}"
            ).strip(),
            status_code=403,
            details={"until": user.banned_until.isoformat(), "reason": user.ban_reason},
        )


async def get_current_user(
    request: Request,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer_scheme)],
) -> User:
    """Загружает текущего пользователя в короткой сессии БД, закрываемой до сервиса."""
    if credentials is None or credentials.scheme.lower() != "bearer" or not credentials.credentials:
        raise AppError(
            code="AUTH_INVALID_CREDENTIALS",
            message="Требуется аутентификация",
            status_code=401,
            headers=_WWW_AUTH_HEADERS,
        )

    settings: Settings = request.app.state.settings
    user_id, auth_version = _decode_session(credentials.credentials, settings)

    session_factory: async_sessionmaker[AsyncSession] = request.app.state.session_factory
    # Сессия закрывается сразу после чтения пользователя до входа в сервисный слой.
    async with session_factory() as session:
        user = await session.scalar(select(User).where(User.id == user_id))

    if user is None:
        raise AppError(
            code="AUTH_INVALID_CREDENTIALS",
            message="Пользователь не найден",
            status_code=401,
            headers=_WWW_AUTH_HEADERS,
        )
    check_account_ban(user)
    if user.auth_version != auth_version:
        raise AppError(
            code="AUTH_TOKEN_EXPIRED",
            message="Сессия завершена. Войдите повторно.",
            status_code=401,
            headers=_WWW_AUTH_HEADERS,
        )
    return user


CurrentUserDep = Annotated[User, Depends(get_current_user)]
