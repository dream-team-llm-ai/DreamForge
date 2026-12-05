"""Сервисный слой регистрации и входа пользователей с защитой от DoS на Argon2 и перебора."""

import hmac

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.config import Settings
from app.core.concurrency import RuntimeLocks
from app.core.errors import AppError
from app.core.rate_limit import RateLimiter
from app.core.security import create_access_token, hash_password, verify_password
from app.schemas.auth import AuthTokenResponse, LoginRequest, RegisterRequest, UserOut
from app.storage.database import begin_immediate
from app.storage.models import User

_DUMMY_HASH_HOLDER: list[str] = []


async def _get_dummy_password_hash(
    *,
    locks: RuntimeLocks | None = None,
    timeout_s: float = 2.0,
) -> str:
    """Лениво вычисляет фиктивный Argon2-хэш через общий семафор без блокировки event loop."""
    if not _DUMMY_HASH_HOLDER:
        computed = await hash_password(
            "dummy-timing-shield-password",
            locks=locks,
            timeout_s=timeout_s,
        )
        if not _DUMMY_HASH_HOLDER:
            _DUMMY_HASH_HOLDER.append(computed)
    return _DUMMY_HASH_HOLDER[0]


def _check_registration_gate(
    normalized_email: str,
    invite_code: str | None,
    settings: Settings,
) -> None:
    """Проверяет инвайт-код и allowlist доменов строго до вызова Argon2."""
    expected_invite = settings.registration_invite_code
    if expected_invite is not None:
        provided = invite_code or ""
        if not hmac.compare_digest(provided.encode("utf-8"), expected_invite.encode("utf-8")):
            raise AppError(
                code="REGISTRATION_INVITE_REQUIRED",
                message="Для регистрации требуется действительный инвайт-код",
                status_code=403,
            )

    allowed_domains = settings.allowed_email_domain_set
    if allowed_domains:
        domain = normalized_email.partition("@")[2].lower()
        if domain not in allowed_domains:
            raise AppError(
                code="REGISTRATION_DOMAIN_NOT_ALLOWED",
                message="Регистрация для данного почтового домена недоступна",
                status_code=403,
            )


async def register_user(
    session_factory: async_sessionmaker[AsyncSession],
    settings: Settings,
    payload: RegisterRequest,
    locks: RuntimeLocks | None = None,
) -> AuthTokenResponse:
    """Регистрирует пользователя: проверяет инвайт/домен и дубль email до Argon2."""
    normalized_email = payload.email.strip().lower()
    _check_registration_gate(normalized_email, payload.invite_code, settings)

    # Быстрая read-проверка дубля до тяжёлого Argon2, чтобы не вешать слот перебором email.
    async with session_factory() as read_session:
        precheck_id = await read_session.scalar(
            select(User.id).where(User.email == normalized_email)
        )
    if precheck_id is not None:
        raise AppError(
            code="EMAIL_ALREADY_EXISTS",
            message="Пользователь с таким email уже зарегистрирован",
            status_code=409,
        )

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
    rate_limiter: RateLimiter | None = None,
) -> AuthTokenResponse:
    """Аутентифицирует пользователя с per-email backoff до Argon2."""
    normalized_email = payload.email.strip().lower()
    if rate_limiter is not None:
        rate_limiter.check_login_backoff(normalized_email, enabled=settings.rate_limit_enabled)

    async with session_factory() as session:
        user = await session.scalar(select(User).where(User.email == normalized_email))
    target_hash = (
        user.password_hash
        if user is not None
        else await _get_dummy_password_hash(
            locks=locks,
            timeout_s=settings.auth_argon2_wait_timeout_s,
        )
    )
    password_ok = await verify_password(
        payload.password,
        target_hash,
        locks=locks,
        timeout_s=settings.auth_argon2_wait_timeout_s,
    )
    if user is None or not password_ok:
        if rate_limiter is not None:
            rate_limiter.record_login_failure(
                normalized_email,
                threshold=settings.auth_login_backoff_threshold,
                enabled=settings.rate_limit_enabled,
            )
        raise AppError(
            code="AUTH_INVALID_CREDENTIALS",
            message="Неверный email или пароль",
            status_code=401,
            headers={"WWW-Authenticate": "Bearer"},
        )

    if rate_limiter is not None:
        rate_limiter.reset_login_failures(normalized_email)

    access_token = create_access_token(user.id, settings)
    return AuthTokenResponse(
        access_token=access_token,
        token_type="bearer",
        user=UserOut.model_validate(user),
    )
