"""Тесты нагрузочного скрипта: AUTH_BUSY retry, --mode general и --shared-project."""

import asyncio
from collections.abc import Callable
from typing import Any

import httpx
import pytest

import scripts.load_test_3_accounts as load_mod
from app.config import Settings
from tests.conftest import ClientOpener


def test_load_script_cli_validation() -> None:
    """Проверяет новые флаги --invite-code, --email-domain и --shared-project (> 7 отклонён)."""
    args = load_mod._parse_args(
        [
            "--accounts",
            "7",
            "--mode",
            "general",
            "--shared-project",
            "--email-domain",
            "urfu.ru",
        ]
    )
    assert args.accounts == 7
    assert args.mode == "general"
    assert args.shared_project is True
    assert args.email_domain == "urfu.ru"

    with pytest.raises(SystemExit):
        load_mod._parse_args(["--accounts", "8", "--shared-project"])


async def test_load_script_register_retry_and_shared_project(
    app_client_factory: ClientOpener,
    test_settings_factory: Callable[..., Settings],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Проверяет ретрай AUTH_BUSY, --invite-code, --mode general и --shared-project."""
    settings = test_settings_factory(
        db_name="load_script.sqlite",
        registration_invite_code="TEAM-INVITE",
        rate_limit_enabled=False,
        llm_queue_wait_cap_s=0.1,
    )
    async with app_client_factory(settings=settings) as (_test_app, client):
        # Имитируем 429 AUTH_BUSY на 1-й попытке POST /auth/register поверх ASGI client.
        orig_post = client.post
        reg_attempts = 0

        async def _flaky_post(url: str, *args: Any, **kwargs: Any) -> httpx.Response:
            nonlocal reg_attempts
            if url.endswith("/api/v1/auth/register"):
                reg_attempts += 1
                if reg_attempts == 1:
                    return httpx.Response(
                        429,
                        headers={"Retry-After": "0.01"},
                        json={"error": {"code": "AUTH_BUSY", "message": "busy"}},
                        request=httpx.Request("POST", url),
                    )
            return await orig_post(url, *args, **kwargs)

        monkeypatch.setattr(client, "post", _flaky_post)

        # 1. Тест _register_with_retry переживает 429 AUTH_BUSY и передаёт invite_code.
        reg_data = await load_mod._register_with_retry(
            client,
            "http://test",
            email="retry@example.com",
            name="Retry User",
            invite_code="TEAM-INVITE",
            reg_semaphore=asyncio.Semaphore(2),
        )
        assert reg_attempts == 2
        assert reg_data["access_token"]

        # 2. Тест _setup_shared_project_accounts + --email-domain + --mode research_plan.
        contexts = await load_mod._setup_shared_project_accounts(
            client,
            "http://test",
            run_id="r1",
            accounts=3,
            mode="research_plan",
            invite_code="TEAM-INVITE",
            email_domain="urfu.ru",
            reg_semaphore=asyncio.Semaphore(2),
        )
        assert len(contexts) == 3
        assert all(c.email.endswith("@urfu.ru") for c in contexts)
        assert len({c.project_id for c in contexts}) == 1
        assert len({c.dialog_id for c in contexts}) == 1

        burst = list(
            await asyncio.gather(
                *(
                    load_mod._run_burst_turn(client, "http://test", ctx, "research_plan")
                    for ctx in contexts
                )
            )
        )
        await asyncio.gather(
            *(
                load_mod._verify_replay_and_apply(
                    client,
                    "http://test",
                    ctx,
                    res,
                    shared_project=True,
                )
                for ctx, res in zip(contexts, burst, strict=True)
            )
        )
        summary, passed = load_mod._build_summary(
            "http://test",
            3,
            burst,
            require_draft=True,
            shared_project=True,
        )
        assert passed is True
        assert summary["replay_ok"] is True
        assert summary["apply_ok"] is True
        assert summary["shared_project"] is True
