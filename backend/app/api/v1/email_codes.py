"""Маршруты доставки и подтверждения одноразовых кодов аккаунта."""

from typing import Any

from fastapi import APIRouter, BackgroundTasks, Request, status

from app.api.deps import LocksDep, RateLimiterDep, SessionFactoryDep, SettingsDep
from app.config import Settings
from app.core.errors import COMMON_ERROR_RESPONSES, AppError, ErrorResponse
from app.core.rate_limit import extract_client_ip
from app.core.security import CurrentUserDep
from app.schemas.auth import (
    AuthTokenResponse,
    EmailChangeRequest,
    PasswordResetConfirm,
    PasswordResetRequest,
    VerificationCodeRequest,
)
from app.services.accounts import confirm_password
from app.services.email_codes import (
    confirm_profile_code,
    issue_profile_code,
    issue_reset_code,
    require_email_codes,
    reset_password,
    send_code,
)

_EMAIL_ERROR_RESPONSES: dict[int | str, dict[str, Any]] = {
    **COMMON_ERROR_RESPONSES,
    503: {"model": ErrorResponse, "description": "Сервис отправки email-кодов недоступен"},
}

router = APIRouter(prefix="/api/v1/auth", tags=["auth"], responses=_EMAIL_ERROR_RESPONSES)


def _send_profile_code(
    tasks: BackgroundTasks, settings: Settings, code: tuple[str, str, str] | None
) -> None:
    if code is None:
        raise AppError(
            "EMAIL_CODE_COOLDOWN",
            "Подождите 90 секунд перед запросом нового кода",
            429,
            headers={"Retry-After": "90"},
        )
    tasks.add_task(send_code, settings, *code)


@router.post("/password-reset/request", status_code=status.HTTP_202_ACCEPTED)
async def request_password_reset(
    payload: PasswordResetRequest,
    request: Request,
    tasks: BackgroundTasks,
    factory: SessionFactoryDep,
    settings: SettingsDep,
    limiter: RateLimiterDep,
) -> dict[str, bool]:
    require_email_codes(settings)
    limiter.check_ip_limit("reset_request", extract_client_ip(request), 6, enabled=True)
    code = await issue_reset_code(factory, payload.email, settings)
    if code:
        tasks.add_task(send_code, settings, *code)
    return {"accepted": True}


@router.post("/password-reset/confirm")
async def confirm_password_reset(
    payload: PasswordResetConfirm,
    request: Request,
    factory: SessionFactoryDep,
    settings: SettingsDep,
    limiter: RateLimiterDep,
    locks: LocksDep,
) -> dict[str, bool]:
    require_email_codes(settings)
    limiter.check_ip_limit("reset_confirm", extract_client_ip(request), 20, enabled=True)
    await reset_password(factory, payload, settings, locks)
    return {"updated": True}


@router.post("/me/email-verification/request", status_code=status.HTTP_202_ACCEPTED)
async def request_email_verification(
    tasks: BackgroundTasks,
    user: CurrentUserDep,
    factory: SessionFactoryDep,
    settings: SettingsDep,
    limiter: RateLimiterDep,
) -> dict[str, bool]:
    require_email_codes(settings)
    limiter.check_ip_limit("verify_request", user.id, 4, enabled=True)
    if user.email_verified_at is None:
        _send_profile_code(tasks, settings, await issue_profile_code(factory, user, None, settings))
    return {"accepted": True}


@router.post("/me/email-verification/confirm")
async def confirm_email_verification(
    payload: VerificationCodeRequest,
    user: CurrentUserDep,
    factory: SessionFactoryDep,
    settings: SettingsDep,
    limiter: RateLimiterDep,
) -> AuthTokenResponse:
    require_email_codes(settings)
    limiter.check_ip_limit("verify_confirm", user.id, 20, enabled=True)
    return await confirm_profile_code(factory, user, "verify", payload.code, settings)


@router.post("/me/email-change/request", status_code=status.HTTP_202_ACCEPTED)
async def request_email_change(
    payload: EmailChangeRequest,
    tasks: BackgroundTasks,
    user: CurrentUserDep,
    factory: SessionFactoryDep,
    settings: SettingsDep,
    limiter: RateLimiterDep,
    locks: LocksDep,
) -> dict[str, bool]:
    require_email_codes(settings)
    limiter.check_ip_limit("email_change_request", user.id, 4, enabled=True)
    await confirm_password(user, payload.current_password, settings, locks)
    _send_profile_code(
        tasks, settings, await issue_profile_code(factory, user, payload.email, settings)
    )
    return {"accepted": True}


@router.post("/me/email-change/confirm")
async def confirm_email_change(
    payload: VerificationCodeRequest,
    user: CurrentUserDep,
    factory: SessionFactoryDep,
    settings: SettingsDep,
    limiter: RateLimiterDep,
) -> AuthTokenResponse:
    require_email_codes(settings)
    limiter.check_ip_limit("email_change_confirm", user.id, 20, enabled=True)
    return await confirm_profile_code(factory, user, "change", payload.code, settings)
