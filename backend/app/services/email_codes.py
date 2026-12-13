"""Подтверждение почты и восстановление доступа по одноразовому коду."""

import hashlib
import hmac
import logging
import secrets
from datetime import datetime, timedelta
from typing import Literal
from uuid import uuid4

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.config import Settings
from app.core.concurrency import RuntimeLocks
from app.core.errors import AppError
from app.core.security import hash_password
from app.schemas.auth import AuthTokenResponse, PasswordResetConfirm
from app.services.accounts import _reload_account
from app.services.auth import account_session, check_email_domain
from app.storage.database import begin_immediate
from app.storage.models import EmailCode, User, utc_now

Purpose = Literal["verify", "change", "reset"]
_LIFETIME = timedelta(minutes=10)
_RESEND_DELAY = timedelta(seconds=90)
_MAX_ATTEMPTS = 5
_logger = logging.getLogger("dreamforge.email")


def _invalid_code() -> AppError:
    return AppError("EMAIL_CODE_INVALID", "Код неверен, истёк или уже использован", 400)


def require_email_codes(settings: Settings) -> None:
    if not settings.email_codes_enabled:
        raise AppError("EMAIL_UNAVAILABLE", "Отправка кодов сейчас недоступна", 503)


def _digest(settings: Settings, nonce: str, code: str) -> str:
    message = f"dreamforge-email-code:{nonce}:{code}".encode()
    return hmac.new(settings.jwt_secret.encode(), message, hashlib.sha256).hexdigest()


async def send_code(settings: Settings, email: str, nonce: str, code: str) -> None:
    key = settings.resend_api_key
    if key is None or settings.resend_from_email is None:
        return
    try:
        async with httpx.AsyncClient(timeout=10.0, trust_env=False) as client:
            response = await client.post(
                "https://api.resend.com/emails",
                headers={
                    "Authorization": f"Bearer {key.get_secret_value()}",
                    "Idempotency-Key": nonce,
                },
                json={
                    "from": settings.resend_from_email,
                    "to": [email],
                    "subject": "Код DreamForge",
                    "text": f"Ваш код DreamForge: {code}. Он действует 10 минут. "
                    "Если вы не запрашивали код, проигнорируйте письмо.",
                },
            )
        if not response.is_success:
            _logger.warning("Resend отклонил запрос: HTTP %s", response.status_code)
    except httpx.HTTPError as error:
        _logger.warning("Ошибка доставки через Resend: %s", type(error).__name__)


async def _issue(
    session: AsyncSession, user: User, purpose: Purpose, email: str, settings: Settings
) -> tuple[str, str, str] | None:
    now = utc_now()
    record = await session.get(EmailCode, (user.id, purpose))
    if record and now - record.created_at < _RESEND_DELAY:
        return None
    if record is None:
        record = EmailCode(user_id=user.id, purpose=purpose)
        session.add(record)
    code = f"{secrets.randbelow(1_000_000):06d}"
    record.nonce = str(uuid4())
    record.email = email
    record.digest = _digest(settings, record.nonce, code)
    record.auth_version = user.auth_version
    record.attempts = 0
    record.created_at = now
    record.expires_at = now + _LIFETIME
    return email, record.nonce, code


async def issue_profile_code(
    factory: async_sessionmaker[AsyncSession], user: User, email: str | None, settings: Settings
) -> tuple[str, str, str] | None:
    async with begin_immediate(factory) as session:
        fresh = await _reload_account(session, user)
        if email is None:
            if fresh.email_verified_at is not None:
                return None
            return await _issue(session, fresh, "verify", fresh.email, settings)
        check_email_domain(email, settings)
        if await session.scalar(select(User.id).where(User.email == email)):
            raise AppError("EMAIL_ALREADY_EXISTS", "Этот адрес уже используется", 409)
        return await _issue(session, fresh, "change", email, settings)


async def issue_reset_code(
    factory: async_sessionmaker[AsyncSession], email: str, settings: Settings
) -> tuple[str, str, str] | None:
    async with begin_immediate(factory) as session:
        user = await session.scalar(
            select(User).where(User.email == email, User.email_verified_at.is_not(None))
        )
        if user is None:
            return None
        return await _issue(session, user, "reset", email, settings)


def _matches(
    record: EmailCode | None, user: User, code: str, settings: Settings, now: datetime
) -> bool:
    if (
        record is None
        or record.expires_at <= now
        or record.attempts >= _MAX_ATTEMPTS
        or record.auth_version != user.auth_version
    ):
        return False
    if hmac.compare_digest(record.digest, _digest(settings, record.nonce, code)):
        return True
    record.attempts += 1
    return False


async def confirm_profile_code(
    factory: async_sessionmaker[AsyncSession],
    user: User,
    purpose: Literal["verify", "change"],
    code: str,
    settings: Settings,
) -> AuthTokenResponse:
    async with begin_immediate(factory) as session:
        fresh = await _reload_account(session, user)
        record = await session.get(EmailCode, (fresh.id, purpose))
        now = utc_now()
        if record and _matches(record, fresh, code, settings, now):
            if purpose == "verify" and record.email != fresh.email:
                raise _invalid_code()
            if purpose == "change":
                check_email_domain(record.email, settings)
                if await session.scalar(select(User.id).where(User.email == record.email)):
                    raise AppError("EMAIL_ALREADY_EXISTS", "Этот адрес уже используется", 409)
                fresh.email = record.email
                fresh.auth_version += 1
            fresh.email_verified_at = now
            await session.delete(record)
            return account_session(fresh, settings)
    raise _invalid_code()


async def _matched_reset_code(
    session: AsyncSession, payload: PasswordResetConfirm, settings: Settings
) -> tuple[User, EmailCode] | None:
    user = await session.scalar(
        select(User).where(User.email == payload.email, User.email_verified_at.is_not(None))
    )
    if user is None:
        return None
    record = await session.get(EmailCode, (user.id, "reset"))
    if (
        record
        and record.email == user.email
        and _matches(record, user, payload.code, settings, utc_now())
    ):
        return user, record
    return None


async def reset_password(
    factory: async_sessionmaker[AsyncSession],
    payload: PasswordResetConfirm,
    settings: Settings,
    locks: RuntimeLocks,
) -> None:
    async with begin_immediate(factory) as session:
        match = await _matched_reset_code(session, payload, settings)
    if match is None:
        raise _invalid_code()
    password_hash = await hash_password(
        payload.new_password, locks=locks, timeout_s=settings.auth_argon2_wait_timeout_s
    )
    async with begin_immediate(factory) as session:
        valid = await _matched_reset_code(session, payload, settings)
        if valid and valid[1].nonce == match[1].nonce:
            user, record = valid
            user.password_hash = password_hash
            user.auth_version += 1
            await session.delete(record)
            return
    raise _invalid_code()
