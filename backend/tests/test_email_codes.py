"""Подтверждение почты, атомарное восстановление пароля и ограничения кодов."""

import asyncio
from collections.abc import Callable
from contextlib import AbstractAsyncContextManager
from datetime import timedelta

import pytest
from fastapi import FastAPI
from httpx import AsyncClient
from pydantic import SecretStr
from sqlalchemy import select

from app.api.v1 import email_codes
from app.config import Settings
from app.storage.database import begin_immediate
from app.storage.models import EmailCode, User, utc_now

_AUTH = "/api/v1/auth"
_ADDRESS = "student@example.com"
_PASSWORD = "ExistingPassword1"
_NEW_PASSWORD = "UpdatedPassword2"


@pytest.fixture
def email_settings(test_settings_factory: Callable[..., Settings]) -> Settings:
    return test_settings_factory().model_copy(
        update={
            "resend_api_key": SecretStr("unit-test"),
            "resend_from_email": "no-reply@example.com",
        }
    )


@pytest.fixture
def outbox(monkeypatch: pytest.MonkeyPatch) -> list[tuple[str, str]]:
    messages: list[tuple[str, str]] = []

    async def send(settings: Settings, address: str, nonce: str, code: str) -> None:
        messages.append((address, code))

    monkeypatch.setattr(email_codes, "send_code", send)
    return messages


async def _register(client: AsyncClient) -> tuple[dict[str, str], str]:
    result = await client.post(
        f"{_AUTH}/register", json={"email": _ADDRESS, "password": _PASSWORD, "name": "Student"}
    )
    assert result.status_code == 201
    data = result.json()
    assert data["user"]["email_codes_enabled"] and not data["user"]["email_verified"]
    return {"Authorization": f"Bearer {data['access_token']}"}, data["user"]["id"]


async def _verify(
    client: AsyncClient, headers: dict[str, str], outbox: list[tuple[str, str]]
) -> None:
    path = f"{_AUTH}/me/email-verification"
    assert (await client.post(f"{path}/request", headers=headers)).status_code == 202
    address, code = outbox[-1]
    assert address == _ADDRESS and len(code) == 6 and code.isascii() and code.isdigit()
    checked = await client.post(f"{path}/confirm", headers=headers, json={"code": code})
    assert checked.status_code == 200 and checked.json()["user"]["email_verified"]
    assert (
        await client.post(f"{path}/confirm", headers=headers, json={"code": code})
    ).status_code == 400


async def test_verified_reset_is_generic_atomic_and_revokes_sessions(
    app_client_factory: Callable[..., AbstractAsyncContextManager[tuple[FastAPI, AsyncClient]]],
    email_settings: Settings,
    outbox: list[tuple[str, str]],
) -> None:
    async with app_client_factory(settings=email_settings) as (_, client):
        headers, _ = await _register(client)
        path = f"{_AUTH}/password-reset"
        request = await client.post(f"{path}/request", json={"email": _ADDRESS})
        unknown = await client.post(f"{path}/request", json={"email": "unknown@example.com"})
        assert request.status_code == unknown.status_code == 202
        assert request.json() == unknown.json() and not outbox
        await _verify(client, headers, outbox)
        assert (await client.post(f"{path}/request", json={"email": _ADDRESS})).status_code == 202
        assert (await client.post(f"{path}/request", json={"email": _ADDRESS})).status_code == 202
        assert len(outbox) == 2
        payload = {"email": _ADDRESS, "code": outbox[-1][1], "new_password": _NEW_PASSWORD}
        results = await asyncio.gather(
            client.post(f"{path}/confirm", json=payload),
            client.post(f"{path}/confirm", json=payload),
        )
        assert sorted(result.status_code for result in results) == [200, 400]
        assert (await client.get(f"{_AUTH}/me", headers=headers)).status_code == 401
        assert (
            await client.post(f"{_AUTH}/login", json={"email": _ADDRESS, "password": _NEW_PASSWORD})
        ).status_code == 200


async def test_email_change_requires_code_and_keeps_moderation(
    app_client_factory: Callable[..., AbstractAsyncContextManager[tuple[FastAPI, AsyncClient]]],
    email_settings: Settings,
    outbox: list[tuple[str, str]],
) -> None:
    async with app_client_factory(settings=email_settings) as (app, client):
        headers, user_id = await _register(client)
        new_address = "student-new@example.com"
        data = {"email": new_address, "current_password": _PASSWORD}
        direct = await client.patch(
            f"{_AUTH}/me", headers=headers, json={**data, "name": "Student"}
        )
        assert direct.status_code == 409
        path = f"{_AUTH}/me/email-change"
        assert (await client.post(f"{path}/request", headers=headers, json=data)).status_code == 202
        assert outbox[-1][0] == new_address
        code = outbox[-1][1]
        assert (await client.post(f"{path}/request", headers=headers, json=data)).status_code == 429
        result = await client.post(f"{path}/confirm", headers=headers, json={"code": code})
        assert result.status_code == 200
        assert (
            result.json()["user"]["email"] == new_address
            and result.json()["user"]["email_verified"]
        )
        assert (await client.get(f"{_AUTH}/me", headers=headers)).status_code == 401

        async with begin_immediate(app.state.session_factory) as session:
            user = await session.get(User, user_id)
            assert user is not None
            user.banned_until = utc_now() + timedelta(days=1)
            user.ban_reason = "Проверка"
        reset = f"{_AUTH}/password-reset"
        assert (
            await client.post(f"{reset}/request", json={"email": new_address})
        ).status_code == 202
        payload = {"email": new_address, "code": outbox[-1][1], "new_password": _NEW_PASSWORD}
        assert (await client.post(f"{reset}/confirm", json=payload)).status_code == 200
        banned = await client.post(
            f"{_AUTH}/login", json={"email": new_address, "password": _NEW_PASSWORD}
        )
        assert banned.status_code == 403 and banned.json()["error"]["code"] == "ACCOUNT_BANNED"


@pytest.mark.parametrize("expired", [False, True])
async def test_email_code_limits(
    app_client_factory: Callable[..., AbstractAsyncContextManager[tuple[FastAPI, AsyncClient]]],
    email_settings: Settings,
    outbox: list[tuple[str, str]],
    expired: bool,
) -> None:
    async with app_client_factory(settings=email_settings) as (app, client):
        headers, _ = await _register(client)
        path = f"{_AUTH}/me/email-verification"
        assert (await client.post(f"{path}/request", headers=headers)).status_code == 202
        code = outbox[-1][1]
        if expired:
            async with begin_immediate(app.state.session_factory) as session:
                record = await session.scalar(select(EmailCode))
                assert record is not None and record.digest != code
                record.expires_at = utc_now() - timedelta(seconds=1)
        else:
            wrong_code = f"{(int(code) + 1) % 1_000_000:06d}"
            for _ in range(5):
                result = await client.post(
                    f"{path}/confirm", headers=headers, json={"code": wrong_code}
                )
                assert result.status_code == 400
        result = await client.post(f"{path}/confirm", headers=headers, json={"code": code})
        assert result.status_code == 400 and result.json()["error"]["code"] == "EMAIL_CODE_INVALID"


async def test_confirm_profile_codes_rate_limit(
    app_client_factory: Callable[..., AbstractAsyncContextManager[tuple[FastAPI, AsyncClient]]],
    email_settings: Settings,
    outbox: list[tuple[str, str]],
) -> None:
    async with app_client_factory(settings=email_settings) as (_, client):
        headers, _ = await _register(client)
        assert (
            await client.post(f"{_AUTH}/me/email-verification/request", headers=headers)
        ).status_code == 202
        for _ in range(20):
            bad = await client.post(
                f"{_AUTH}/me/email-verification/confirm",
                headers=headers,
                json={"code": "000000"},
            )
            assert bad.status_code == 400
        limited = await client.post(
            f"{_AUTH}/me/email-verification/confirm",
            headers=headers,
            json={"code": "000000"},
        )
        assert limited.status_code == 429
        assert limited.json()["error"]["code"] == "RATE_LIMITED"
        assert "Retry-After" in limited.headers

        req_change = await client.post(
            f"{_AUTH}/me/email-change/request",
            headers=headers,
            json={"email": "next@example.com", "current_password": _PASSWORD},
        )
        assert req_change.status_code == 202
        for _ in range(20):
            bad = await client.post(
                f"{_AUTH}/me/email-change/confirm",
                headers=headers,
                json={"code": "000000"},
            )
            assert bad.status_code == 400
        limited_change = await client.post(
            f"{_AUTH}/me/email-change/confirm",
            headers=headers,
            json={"code": "000000"},
        )
        assert limited_change.status_code == 429
        assert limited_change.json()["error"]["code"] == "RATE_LIMITED"
        assert "Retry-After" in limited_change.headers


async def test_confirm_email_change_rechecks_allowed_domain(
    app_client_factory: Callable[..., AbstractAsyncContextManager[tuple[FastAPI, AsyncClient]]],
    email_settings: Settings,
    outbox: list[tuple[str, str]],
) -> None:
    async with app_client_factory(settings=email_settings) as (app, client):
        headers, _ = await _register(client)
        req_change = await client.post(
            f"{_AUTH}/me/email-change/request",
            headers=headers,
            json={"email": "student-new@example.com", "current_password": _PASSWORD},
        )
        assert req_change.status_code == 202
        code = outbox[-1][1]

        app.state.settings = app.state.settings.model_copy(
            update={"registration_allowed_email_domains": "urfu.ru"}
        )
        blocked = await client.post(
            f"{_AUTH}/me/email-change/confirm",
            headers=headers,
            json={"code": code},
        )
        assert blocked.status_code == 403
        assert blocked.json()["error"]["code"] == "REGISTRATION_DOMAIN_NOT_ALLOWED"

        me = await client.get(f"{_AUTH}/me", headers=headers)
        assert me.status_code == 200
        assert me.json()["email"] == _ADDRESS
