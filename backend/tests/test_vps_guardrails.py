"""TDD-тесты VPS guardrails: Argon2-слот, дневной бюджет ходов и JSON-логи."""

import asyncio
import io
import json
import logging
import threading
from collections.abc import Callable
from datetime import timedelta
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select

from app.config import Settings
from app.core import security
from app.core.errors import ErrorResponse
from app.core.logging import _MANAGED_HANDLERS, configure_logging
from app.llm.base import (
    BeforePhysicalSendHook,
    ChatCompletionRequest,
    ChatCompletionResponse,
    OnCompletionsHttpHook,
)
from app.llm.mock import MockLLMProvider
from app.storage.database import begin_immediate
from app.storage.models import AgentRun, Message, generate_uuid, utc_now
from tests.conftest import ClientOpener


def test_settings_guardrails_defaults_and_empty_limits(
    test_settings_factory: Callable[..., Settings],
) -> None:
    """Проверяет дефолты guardrails и отключение дневных лимитов пустой строкой из env."""
    base = test_settings_factory()
    assert base.llm_queue_wait_cap_s == 10.0
    assert base.auth_argon2_max_concurrency == 1
    assert base.auth_argon2_wait_timeout_s == 2.0
    assert base.daily_turn_limit_per_user == 100
    assert base.daily_turn_limit_global == 500
    assert base.log_format == "text"

    disabled = Settings(  # type: ignore[call-arg]
        _env_file=None,
        jwt_secret=base.jwt_secret,
        database_url=base.database_url,
        daily_turn_limit_per_user="",  # type: ignore[arg-type]
        daily_turn_limit_global="   ",  # type: ignore[arg-type]
    )
    assert disabled.daily_turn_limit_per_user is None
    assert disabled.daily_turn_limit_global is None


async def test_argon2_slot_returns_429_auth_busy_on_timeout(
    app_client_factory: ClientOpener,
    test_settings_factory: Callable[..., Settings],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """При занятом Argon2-слоте второй запрос /register или /login получает 429 AUTH_BUSY."""
    settings = test_settings_factory(
        db_name="argon2_busy.sqlite",
        auth_argon2_max_concurrency=1,
        auth_argon2_wait_timeout_s=0.05,
    )
    async with app_client_factory(settings=settings) as (_app, client):
        # Сначала создадим пользователя для проверки /login.
        seed_resp = await client.post(
            "/api/v1/auth/register",
            json={
                "name": "Seed",
                "email": "seed@example.com",
                "password": "strong-password-123",
            },
        )
        assert seed_resp.status_code == 201

        orig_hash = security._password_hash.hash
        orig_verify = security._password_hash.verify

        hash_started = threading.Event()
        hash_release = threading.Event()

        def _slow_hash(password: Any) -> str:
            hash_started.set()
            hash_release.wait(timeout=5.0)
            return orig_hash(password)

        monkeypatch.setattr(security._password_hash, "hash", _slow_hash)

        reg_task = asyncio.create_task(
            client.post(
                "/api/v1/auth/register",
                json={
                    "name": "First",
                    "email": "first@example.com",
                    "password": "strong-password-123",
                },
            )
        )
        assert await asyncio.to_thread(hash_started.wait, 2.0)

        busy_reg = await client.post(
            "/api/v1/auth/register",
            json={
                "name": "Second",
                "email": "second@example.com",
                "password": "strong-password-123",
            },
        )
        assert busy_reg.status_code == 429
        assert ErrorResponse.model_validate(busy_reg.json()).error.code == "AUTH_BUSY"
        assert busy_reg.headers.get("retry-after") == "2"

        busy_login = await client.post(
            "/api/v1/auth/login",
            json={"email": "seed@example.com", "password": "strong-password-123"},
        )
        assert busy_login.status_code == 429
        assert ErrorResponse.model_validate(busy_login.json()).error.code == "AUTH_BUSY"
        assert busy_login.headers.get("retry-after") == "2"

        hash_release.set()
        first_resp = await reg_task
        assert first_resp.status_code == 201

        # Теперь удерживаем слот внутри /login (verify).
        monkeypatch.setattr(security._password_hash, "hash", orig_hash)
        verify_started = threading.Event()
        verify_release = threading.Event()

        def _slow_verify(password: Any, password_hash: Any) -> bool:
            verify_started.set()
            verify_release.wait(timeout=5.0)
            return orig_verify(password, password_hash)

        monkeypatch.setattr(security._password_hash, "verify", _slow_verify)

        login_task = asyncio.create_task(
            client.post(
                "/api/v1/auth/login",
                json={"email": "seed@example.com", "password": "strong-password-123"},
            )
        )
        assert await asyncio.to_thread(verify_started.wait, 2.0)

        busy_login_2 = await client.post(
            "/api/v1/auth/login",
            json={"email": "seed@example.com", "password": "strong-password-123"},
        )
        assert busy_login_2.status_code == 429
        assert ErrorResponse.model_validate(busy_login_2.json()).error.code == "AUTH_BUSY"
        assert busy_login_2.headers.get("retry-after") == "2"

        verify_release.set()
        ok_login = await login_task
        assert ok_login.status_code == 200


async def test_argon2_slot_cancellation_keeps_slot_held_until_thread_finishes(
    app_client_factory: ClientOpener,
    test_settings_factory: Callable[..., Settings],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Отмена HTTP-запроса при Argon2 не освобождает слот до завершения задачи в пуле потоков."""
    settings = test_settings_factory(
        db_name="argon2_cancel.sqlite",
        auth_argon2_max_concurrency=1,
        auth_argon2_wait_timeout_s=0.05,
    )
    async with app_client_factory(settings=settings) as (test_app, client):
        orig_hash = security._password_hash.hash
        started = threading.Event()
        release = threading.Event()

        def _blocking_hash(password: Any) -> str:
            started.set()
            release.wait(timeout=5.0)
            return orig_hash(password)

        monkeypatch.setattr(security._password_hash, "hash", _blocking_hash)

        cancelled_task = asyncio.create_task(
            client.post(
                "/api/v1/auth/register",
                json={
                    "name": "Cancelled",
                    "email": "cancelled@example.com",
                    "password": "strong-password-123",
                },
            )
        )
        assert await asyncio.to_thread(started.wait, 2.0)

        cancelled_task.cancel()
        await asyncio.gather(cancelled_task, return_exceptions=True)

        # Пока поток ещё работает, слот должен оставаться занятым.
        assert len(test_app.state.locks.shielded_tasks) == 1
        busy_resp: AsyncClient | Any = await client.post(
            "/api/v1/auth/login",
            json={"email": "cancelled@example.com", "password": "strong-password-123"},
        )
        assert busy_resp.status_code == 429
        assert ErrorResponse.model_validate(busy_resp.json()).error.code == "AUTH_BUSY"

        # Разблокируем поток и восстанавливаем быстрый hash -> слот освобождается чисто.
        monkeypatch.setattr(security._password_hash, "hash", orig_hash)
        release.set()
        for _ in range(200):
            if not test_app.state.locks.shielded_tasks:
                break
            await asyncio.sleep(0.01)
        assert not test_app.state.locks.shielded_tasks

        next_resp = await client.post(
            "/api/v1/auth/register",
            json={
                "name": "Next",
                "email": "next@example.com",
                "password": "strong-password-123",
            },
        )
        assert next_resp.status_code == 201


async def _setup_user_project_dialog(
    client: AsyncClient,
    *,
    email: str,
    name: str = "User",
) -> tuple[str, str, str, str]:
    """Создаёт пользователя, проект и диалог; возвращает (token, user_id, project_id, dialog_id)."""
    reg = await client.post(
        "/api/v1/auth/register",
        json={"name": name, "email": email, "password": "strong-password-123"},
    )
    assert reg.status_code == 201, reg.text
    reg_data = reg.json()
    token: str = reg_data["access_token"]
    user_id: str = reg_data["user"]["id"]
    headers = {"Authorization": f"Bearer {token}"}

    proj = await client.post(
        "/api/v1/projects",
        headers=headers,
        json={"title": f"Проект {name}", "description": "Описание проекта"},
    )
    assert proj.status_code == 201, proj.text
    project_id: str = proj.json()["id"]

    dlg = await client.post(
        f"/api/v1/projects/{project_id}/dialogs",
        headers=headers,
        json={"module_type": None},
    )
    assert dlg.status_code == 201, dlg.text
    dialog_id: str = dlg.json()["id"]
    return token, user_id, project_id, dialog_id


async def test_daily_budget_per_user_blocks_third_turn_without_db_writes(
    app_client_factory: ClientOpener,
    test_settings_factory: Callable[..., Settings],
) -> None:
    """Лимит daily_turn_limit_per_user=2 пропускает 2 хода, 3-й получает 429 без записей в БД."""
    settings = test_settings_factory(
        db_name="budget_user.sqlite",
        daily_turn_limit_per_user=2,
        daily_turn_limit_global=100,
    )
    async with app_client_factory(settings=settings) as (test_app, client):
        token, _user_id, project_id, dialog_id = await _setup_user_project_dialog(
            client, email="budget1@example.com"
        )
        headers = {"Authorization": f"Bearer {token}"}
        url = f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages"

        for idx in (1, 2):
            resp = await client.post(
                url,
                headers=headers,
                json={
                    "client_message_id": f"cm-ok-{idx}",
                    "content": f"Ход номер {idx}",
                    "mode": "general",
                },
            )
            assert resp.status_code == 200, resp.text

        async with test_app.state.session_factory() as session:
            msg_count_before = await session.scalar(select(func.count(Message.id)))
            run_count_before = await session.scalar(select(func.count(AgentRun.turn_id)))

        blocked = await client.post(
            url,
            headers=headers,
            json={
                "client_message_id": "cm-over-limit",
                "content": "Третий ход сверх лимита",
                "mode": "general",
            },
        )
        assert blocked.status_code == 429
        assert ErrorResponse.model_validate(blocked.json()).error.code == "LLM_BUDGET_EXCEEDED"
        retry_after = int(blocked.headers["retry-after"])
        assert 1 <= retry_after <= 86400

        async with test_app.state.session_factory() as session:
            msg_count_after = await session.scalar(select(func.count(Message.id)))
            run_count_after = await session.scalar(select(func.count(AgentRun.turn_id)))
            assert msg_count_after == msg_count_before
            assert run_count_after == run_count_before


async def test_daily_budget_counts_failed_runs_with_model_requests(
    app_client_factory: ClientOpener,
    test_settings_factory: Callable[..., Settings],
) -> None:
    """S1: failed-ходы с model_requests_cnt > 0 (#timeout / #badjson) расходуют дневной бюджет."""
    settings = test_settings_factory(
        db_name="budget_failed.sqlite",
        daily_turn_limit_per_user=2,
        daily_turn_limit_global=2,
    )
    async with app_client_factory(settings=settings) as (test_app, client):
        token, _user_id, project_id, dialog_id = await _setup_user_project_dialog(
            client, email="failedruns@example.com"
        )
        headers = {"Authorization": f"Bearer {token}"}
        url = f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages"

        timeout_resp = await client.post(
            url,
            headers=headers,
            json={
                "client_message_id": "cm-timeout",
                "content": "Проверка #timeout",
                "mode": "general",
            },
        )
        assert timeout_resp.status_code == 504

        badjson_resp = await client.post(
            url,
            headers=headers,
            json={
                "client_message_id": "cm-badjson",
                "content": "Проверка #badjson",
                "mode": "general",
            },
        )
        assert badjson_resp.status_code == 502

        async with test_app.state.session_factory() as session:
            runs = (await session.scalars(select(AgentRun))).all()
            assert len(runs) == 2
            by_cmid = {run.client_message_id: run for run in runs}
            assert by_cmid["cm-timeout"].status == "failed"
            assert by_cmid["cm-timeout"].model_requests_cnt == 1
            assert by_cmid["cm-badjson"].status == "failed"
            assert by_cmid["cm-badjson"].model_requests_cnt == 3

        # Лимит 2 уже исчерпан двумя failed-обращениями к модели -> 429 LLM_BUDGET_EXCEEDED.
        blocked_resp = await client.post(
            url,
            headers=headers,
            json={
                "client_message_id": "cm-real-ok",
                "content": "Обычный запрос после сбоев",
                "mode": "general",
            },
        )
        assert blocked_resp.status_code == 429
        assert ErrorResponse.model_validate(blocked_resp.json()).error.code == "LLM_BUDGET_EXCEEDED"


async def test_daily_budget_ignores_pre_llm_failed_runs(
    app_client_factory: ClientOpener,
    test_settings_factory: Callable[..., Settings],
) -> None:
    """S1: сбои до вызова модели (model_requests_cnt == 0) не расходуют бюджет."""
    settings = test_settings_factory(
        db_name="budget_prellm.sqlite",
        daily_turn_limit_per_user=1,
        daily_turn_limit_global=1,
    )
    async with app_client_factory(settings=settings) as (test_app, client):
        token, user_id, project_id, dialog_id = await _setup_user_project_dialog(
            client, email="prellm@example.com"
        )
        async with begin_immediate(test_app.state.session_factory) as session:
            session.add(
                AgentRun(
                    turn_id=generate_uuid(),
                    project_id=project_id,
                    dialog_id=dialog_id,
                    owner_id=user_id,
                    client_message_id="cm-pre-llm-busy",
                    attempt_no=1,
                    active_stage="general",
                    provider="mock",
                    model_id="pending",
                    prompt_version="v2",
                    status="failed",
                    model_requests_cnt=0,
                    error_code="LLM_BUSY",
                )
            )

        ok_resp = await client.post(
            f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
            headers={"Authorization": f"Bearer {token}"},
            json={
                "client_message_id": "cm-after-prellm",
                "content": "Запрос после pre-LLM сбоя",
                "mode": "general",
            },
        )
        assert ok_resp.status_code == 200


async def test_daily_budget_allows_idempotent_replay_and_returns_409_for_running(
    app_client_factory: ClientOpener,
    test_settings_factory: Callable[..., Settings],
) -> None:
    """При исчерпанном бюджете повтор succeeded возвращает 200, а активный running — 409."""
    settings = test_settings_factory(
        db_name="budget_replay.sqlite",
        daily_turn_limit_per_user=1,
        daily_turn_limit_global=100,
    )
    async with app_client_factory(settings=settings) as (test_app, client):
        token, user_id, project_id, dialog_id = await _setup_user_project_dialog(
            client, email="replay@example.com"
        )
        headers = {"Authorization": f"Bearer {token}"}
        url = f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages"

        ok_resp = await client.post(
            url,
            headers=headers,
            json={
                "client_message_id": "cm-done",
                "content": "Первый успешный ход",
                "mode": "general",
            },
        )
        assert ok_resp.status_code == 200

        # Бюджет исчерпан, но идемпотентный повтор должен вернуть 200.
        replay_resp = await client.post(
            url,
            headers=headers,
            json={
                "client_message_id": "cm-done",
                "content": "Первый успешный ход",
                "mode": "general",
            },
        )
        assert replay_resp.status_code == 200
        assert replay_resp.json() == ok_resp.json()

        # Активный running-ход должен вернуть 409 GENERATION_IN_PROGRESS при исчерпанном бюджете.
        running_msg_id = generate_uuid()
        async with begin_immediate(test_app.state.session_factory) as session:
            session.add(
                Message(
                    id=running_msg_id,
                    dialog_id=dialog_id,
                    author_user_id=user_id,
                    role="user",
                    mode="general",
                    content="В процессе",
                    meta_json={"active_field": None, "material_ids": []},
                    client_message_id="cm-running",
                )
            )
            session.add(
                AgentRun(
                    turn_id=generate_uuid(),
                    project_id=project_id,
                    dialog_id=dialog_id,
                    owner_id=user_id,
                    client_message_id="cm-running",
                    attempt_no=1,
                    active_stage="general",
                    provider="mock",
                    model_id="pending",
                    prompt_version="v2",
                    status="running",
                    created_at=utc_now(),
                )
            )

        running_resp = await client.post(
            url,
            headers=headers,
            json={
                "client_message_id": "cm-running",
                "content": "В процессе",
                "mode": "general",
            },
        )
        assert running_resp.status_code == 409
        assert (
            ErrorResponse.model_validate(running_resp.json()).error.code == "GENERATION_IN_PROGRESS"
        )


async def test_daily_budget_global_race_allows_strictly_one_user(
    app_client_factory: ClientOpener,
    test_settings_factory: Callable[..., Settings],
) -> None:
    """При daily_turn_limit_global=1 два пользователя конкурентно дают один 200 и один 429."""
    settings = test_settings_factory(
        db_name="budget_global_race.sqlite",
        daily_turn_limit_per_user=10,
        daily_turn_limit_global=1,
    )
    async with app_client_factory(settings=settings) as (_test_app, client):
        tok_a, _uid_a, proj_a, dlg_a = await _setup_user_project_dialog(
            client, email="race_a@example.com", name="UserA"
        )
        tok_b, _uid_b, proj_b, dlg_b = await _setup_user_project_dialog(
            client, email="race_b@example.com", name="UserB"
        )

        resp_a, resp_b = await asyncio.gather(
            client.post(
                f"/api/v1/projects/{proj_a}/dialogs/{dlg_a}/messages",
                headers={"Authorization": f"Bearer {tok_a}"},
                json={
                    "client_message_id": "cm-race-a",
                    "content": "Запрос А",
                    "mode": "general",
                },
            ),
            client.post(
                f"/api/v1/projects/{proj_b}/dialogs/{dlg_b}/messages",
                headers={"Authorization": f"Bearer {tok_b}"},
                json={
                    "client_message_id": "cm-race-b",
                    "content": "Запрос Б",
                    "mode": "general",
                },
            ),
        )
        statuses = sorted([resp_a.status_code, resp_b.status_code])
        assert statuses == [200, 429]
        rejected = resp_a if resp_a.status_code == 429 else resp_b
        assert ErrorResponse.model_validate(rejected.json()).error.code == "LLM_BUDGET_EXCEEDED"


async def test_daily_budget_utc_day_boundary_and_none_disables_limit(
    app_client_factory: ClientOpener,
    test_settings_factory: Callable[..., Settings],
) -> None:
    """Вчерашние запуски (< 00:00 UTC) не считаются, а None полностью отключает лимиты."""
    settings_limited = test_settings_factory(
        db_name="budget_utc_day.sqlite",
        daily_turn_limit_per_user=1,
        daily_turn_limit_global=1,
    )
    async with app_client_factory(settings=settings_limited) as (test_app, client):
        token, user_id, project_id, dialog_id = await _setup_user_project_dialog(
            client, email="utcday@example.com"
        )
        yesterday_ts = utc_now().replace(hour=0, minute=0, second=0, microsecond=0) - timedelta(
            seconds=1
        )
        async with begin_immediate(test_app.state.session_factory) as session:
            session.add(
                AgentRun(
                    turn_id=generate_uuid(),
                    project_id=project_id,
                    dialog_id=dialog_id,
                    owner_id=user_id,
                    client_message_id="cm-yesterday",
                    attempt_no=1,
                    active_stage="general",
                    provider="mock",
                    model_id="mock-trainer-v2",
                    prompt_version="v2",
                    status="succeeded",
                    created_at=yesterday_ts,
                    finished_at=yesterday_ts,
                )
            )

        resp = await client.post(
            f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
            headers={"Authorization": f"Bearer {token}"},
            json={
                "client_message_id": "cm-today",
                "content": "Сегодняшний ход",
                "mode": "general",
            },
        )
        assert resp.status_code == 200

    settings_unlimited = test_settings_factory(
        db_name="budget_none.sqlite",
        daily_turn_limit_per_user=None,
        daily_turn_limit_global=None,
    )
    async with app_client_factory(settings=settings_unlimited) as (_app, client):
        token, _uid, project_id, dialog_id = await _setup_user_project_dialog(
            client, email="unlimited@example.com"
        )
        for idx in range(3):
            resp = await client.post(
                f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
                headers={"Authorization": f"Bearer {token}"},
                json={
                    "client_message_id": f"cm-unlim-{idx}",
                    "content": f"Безлимитный ход {idx}",
                    "mode": "general",
                },
            )
            assert resp.status_code == 200


class _SlowMockProvider(MockLLMProvider):
    """Тестовый провайдер с контролируемой задержкой для проверки конкурентности 3 аккаунтов."""

    def __init__(self, delay_s: float) -> None:
        self._delay_s = delay_s

    async def complete(
        self,
        request: ChatCompletionRequest,
        *,
        deadline: float,
        before_physical_send: BeforePhysicalSendHook | None = None,
        on_completions_http: OnCompletionsHttpHook | None = None,
    ) -> ChatCompletionResponse:
        await asyncio.sleep(self._delay_s)
        return await super().complete(
            request,
            deadline=deadline,
            before_physical_send=before_physical_send,
            on_completions_http=on_completions_http,
        )


async def test_three_accounts_concurrent_slow_provider_llm_busy_clean_db(
    app_client_factory: ClientOpener,
    test_settings_factory: Callable[..., Settings],
) -> None:
    """3 аккаунта с медленным провайдером отрабатывают Semaphore(1) и 429 LLM_BUSY без зависших."""
    settings = test_settings_factory(
        db_name="three_accounts_slow.sqlite",
        llm_turn_deadline_s=15,
        llm_queue_wait_cap_s=0.1,
        stale_run_seconds=25,
        log_format="json",
    )
    provider = _SlowMockProvider(delay_s=0.4)
    async with app_client_factory(settings=settings, llm_provider=provider) as (test_app, client):
        logger = logging.getLogger("dreamforge")
        handler = [h for h in logger.handlers if h in _MANAGED_HANDLERS][0]
        assert isinstance(handler, logging.StreamHandler)
        buf = io.StringIO()
        old_stream = handler.setStream(buf)
        try:
            accounts = [
                await _setup_user_project_dialog(
                    client, email=f"acc{i}@example.com", name=f"Acc{i}"
                )
                for i in range(3)
            ]

            responses = await asyncio.gather(
                *[
                    client.post(
                        f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
                        headers={"Authorization": f"Bearer {token}"},
                        json={
                            "client_message_id": f"cm-slow-{idx}",
                            "content": "Медленный ход тренера",
                            "mode": "general",
                        },
                    )
                    for idx, (token, _uid, project_id, dialog_id) in enumerate(accounts)
                ]
            )
        finally:
            handler.setStream(old_stream)
            configure_logging(log_format="text")

        statuses = sorted(r.status_code for r in responses)
        assert statuses == [200, 429, 429]
        for r in responses:
            if r.status_code == 429:
                assert ErrorResponse.model_validate(r.json()).error.code == "LLM_BUSY"
                assert r.headers.get("retry-after") == "5"

        turn_logs = [
            json.loads(line)
            for line in buf.getvalue().splitlines()
            if line.strip() and '"trainer_turn"' in line
        ]
        busy_logs = [rec for rec in turn_logs if rec.get("error_code") == "LLM_BUSY"]
        assert len(busy_logs) == 2
        for rec in busy_logs:
            assert int(rec.get("queue_wait_ms", 0)) >= 50
            assert rec.get("model_requests_cnt") == 0

        async with test_app.state.session_factory() as session:
            runs = (await session.scalars(select(AgentRun))).all()
            assert len(runs) == 3
            assert sum(1 for run in runs if run.status == "succeeded") == 1
            assert (
                sum(1 for run in runs if run.status == "failed" and run.error_code == "LLM_BUSY")
                == 2
            )
            assert sum(1 for run in runs if run.status == "running") == 0


_ALLOWED_JSON_LOG_KEYS = frozenset(
    {
        "ts",
        "level",
        "logger",
        "event",
        "message",
        "route",
        "status_code",
        "error_code",
        "duration_ms",
        "turn_id",
        "outcome",
        "provider",
        "model_id",
        "queue_wait_ms",
        "model_requests_cnt",
        "precached_prompt_tokens",
        "repair_triggered",
        "injection_flagged",
        "exception",
    }
)


def test_json_logging_allowlist_and_secret_redaction() -> None:
    """JSON-логгер пишет 1 JSON на строку, применяет allowlist и маскирует секреты."""
    configure_logging(log_format="text")
    logger = configure_logging(log_format="json")
    managed = [h for h in logger.handlers if h in _MANAGED_HANDLERS]
    assert len(managed) == 1
    handler = managed[0]
    assert isinstance(handler, logging.StreamHandler)
    buf = io.StringIO()
    old_stream = handler.setStream(buf)
    try:
        try:
            raise ValueError("Authorization: Bearer tok123 password=mysecretpass")
        except ValueError:
            logger.exception(
                "Сбой с Bearer msgsecret и password=leakvalue",
                extra={
                    "event": "trainer_turn",
                    "route": "/api/v1/test",
                    "status_code": 500,
                    "error_code": "Bearer errsecret",
                    "duration_ms": 42,
                    "turn_id": "t-1",
                    "outcome": "failed",
                    "provider": "mock",
                    "model_id": "mock-v2",
                    "queue_wait_ms": 3,
                    "model_requests_cnt": 1,
                    "email": "leak@example.com",
                    "request_body": '{"password": "secret"}',
                    "prompt": "Секретный промпт",
                },
            )
    finally:
        handler.setStream(old_stream)
        configure_logging(log_format="text")

    lines = [line for line in buf.getvalue().splitlines() if line.strip()]
    assert len(lines) == 1
    parsed = json.loads(lines[0])
    assert set(parsed.keys()).issubset(_ALLOWED_JSON_LOG_KEYS)
    for forbidden in ("email", "request_body", "prompt"):
        assert forbidden not in parsed
    assert parsed["event"] == "trainer_turn"
    assert parsed["duration_ms"] == 42
    assert parsed["turn_id"] == "t-1"
    for secret in ("tok123", "mysecretpass", "msgsecret", "leakvalue", "errsecret"):
        assert secret not in lines[0]
    assert "[REDACTED]" in parsed["message"]
    assert "[REDACTED]" in parsed["error_code"]
    assert "[REDACTED]" in parsed["exception"]


async def test_json_logging_early_429_and_trainer_turn_outcomes(
    app_client_factory: ClientOpener,
    test_settings_factory: Callable[..., Settings],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Ранние 429 (AUTH_BUSY, LLM_BUDGET_EXCEEDED) и trainer_turn пишутся в JSON-логи."""
    settings = test_settings_factory(
        db_name="json_logs_http.sqlite",
        auth_argon2_max_concurrency=1,
        auth_argon2_wait_timeout_s=0.05,
        daily_turn_limit_per_user=2,
        daily_turn_limit_global=100,
        log_format="json",
    )
    async with app_client_factory(settings=settings) as (_test_app, client):
        logger = logging.getLogger("dreamforge")
        managed = [h for h in logger.handlers if h in _MANAGED_HANDLERS]
        assert len(managed) == 1
        handler = managed[0]
        assert isinstance(handler, logging.StreamHandler)
        buf = io.StringIO()
        old_stream = handler.setStream(buf)
        try:
            token, _uid, project_id, dialog_id = await _setup_user_project_dialog(
                client, email="jsonlog@example.com"
            )
            headers = {"Authorization": f"Bearer {token}"}
            url = f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages"

            # 1. AUTH_BUSY 429
            orig_hash = security._password_hash.hash
            started = threading.Event()
            release = threading.Event()

            def _slow_hash(password: Any) -> str:
                started.set()
                release.wait(timeout=5.0)
                return orig_hash(password)

            monkeypatch.setattr(security._password_hash, "hash", _slow_hash)
            t1 = asyncio.create_task(
                client.post(
                    "/api/v1/auth/register",
                    json={
                        "name": "Holder",
                        "email": "holder@example.com",
                        "password": "strong-password-123",
                    },
                )
            )
            assert await asyncio.to_thread(started.wait, 2.0)
            busy = await client.post(
                "/api/v1/auth/register",
                json={
                    "name": "Busy",
                    "email": "busy@example.com",
                    "password": "strong-password-123",
                },
            )
            assert busy.status_code == 429
            release.set()
            assert (await t1).status_code == 201
            monkeypatch.setattr(security._password_hash, "hash", orig_hash)

            # 2. Failed trainer_turn (#timeout -> 504)
            timeout_resp = await client.post(
                url,
                headers=headers,
                json={
                    "client_message_id": "cm-json-timeout",
                    "content": "Проверка #timeout",
                    "mode": "general",
                },
            )
            assert timeout_resp.status_code == 504

            # 3. Succeeded trainer_turn (200)
            ok_resp = await client.post(
                url,
                headers=headers,
                json={
                    "client_message_id": "cm-json-ok",
                    "content": "Успешный ход",
                    "mode": "general",
                },
            )
            assert ok_resp.status_code == 200

            # 4. Early 429 LLM_BUDGET_EXCEEDED
            budget_resp = await client.post(
                url,
                headers=headers,
                json={
                    "client_message_id": "cm-json-budget",
                    "content": "Сверх бюджета",
                    "mode": "general",
                },
            )
            assert budget_resp.status_code == 429
        finally:
            handler.setStream(old_stream)
            configure_logging(log_format="text")

    records = [json.loads(line) for line in buf.getvalue().splitlines() if line.strip()]
    assert records
    for rec in records:
        assert set(rec.keys()).issubset(_ALLOWED_JSON_LOG_KEYS)

    assert any(
        r.get("status_code") == 429
        and r.get("error_code") == "AUTH_BUSY"
        and r.get("route") == "/api/v1/auth/register"
        for r in records
    )
    assert any(
        r.get("status_code") == 429
        and r.get("error_code") == "LLM_BUDGET_EXCEEDED"
        and r.get("route") == "/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages"
        for r in records
    )
    assert any(
        r.get("event") == "trainer_turn"
        and r.get("outcome") == "failed"
        and r.get("error_code") == "LLM_TIMEOUT"
        and r.get("provider") == "mock"
        and r.get("model_requests_cnt") == 1
        and isinstance(r.get("duration_ms"), int)
        and isinstance(r.get("turn_id"), str)
        for r in records
    )
    assert any(
        r.get("event") == "trainer_turn"
        and r.get("outcome") == "succeeded"
        and r.get("provider") == "mock"
        and r.get("model_id") == "mock-trainer-v2"
        and r.get("model_requests_cnt") == 1
        and isinstance(r.get("queue_wait_ms"), int)
        and isinstance(r.get("duration_ms"), int)
        and isinstance(r.get("turn_id"), str)
        for r in records
    )
