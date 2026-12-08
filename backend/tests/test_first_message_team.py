"""TDD-тесты Среза E: first-message, общие диалоги команды, S1 бюджет, S4 лимиты и гонки."""

import asyncio
import json
import re
import uuid
from collections.abc import Callable
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import select

from app.config import Settings
from app.core.errors import ErrorResponse
from app.llm.base import (
    BeforePhysicalSendHook,
    ChatCompletionRequest,
    ChatCompletionResponse,
    OnCompletionsHttpHook,
    TokenUsage,
)
from app.llm.mock import MockLLMProvider, _unwrap_raw_nonce_text
from app.storage.models import AgentRun, Dialog
from tests.conftest import ClientOpener


def _auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


async def _register(client: AsyncClient, name: str, email: str) -> tuple[str, str]:
    resp = await client.post(
        "/api/v1/auth/register",
        json={"name": name, "email": email, "password": "strong-password-123"},
    )
    assert resp.status_code == 201, resp.text
    data = resp.json()
    return str(data["access_token"]), str(data["user"]["id"])


async def test_first_message_atomic_create_rollback_sort_and_limit(
    app_client_factory: ClientOpener,
    test_settings_factory: Callable[..., Settings],
) -> None:
    """Проверяет POST /dialogs/first-message, откат при ошибке, сортировку и ?limit=."""
    settings = test_settings_factory(
        db_name="first_msg.sqlite",
        max_dialogs_per_project=2,
        rate_limit_enabled=False,
    )
    async with app_client_factory(settings=settings) as (test_app, client):
        tok1, uid1 = await _register(client, "Основатель", "fm1@example.com")
        p1 = (
            await client.post("/api/v1/projects", headers=_auth(tok1), json={"title": "P1"})
        ).json()["id"]
        p2 = (
            await client.post("/api/v1/projects", headers=_auth(tok1), json={"title": "P2"})
        ).json()["id"]
        await client.post(
            f"/api/v1/projects/{p1}/materials",
            headers=_auth(tok1),
            json={"title": "Заметка", "kind": "note", "content": "Подписки по 299 ₽."},
        )

        # 1. Ошибка валидации до создания диалога не создаёт пустой Dialog в БД.
        bad_dlg_id = str(uuid.uuid4())
        bad_fm = await client.post(
            f"/api/v1/projects/{p1}/dialogs/first-message",
            headers=_auth(tok1),
            json={
                "dialog_id": bad_dlg_id,
                "module_type": "ikr",
                "client_message_id": "cm-bad",
                "content": "Привет",
                "mode": "ikr",
                "active_field": "nonexistent_field",
            },
        )
        assert bad_fm.status_code == 422
        async with test_app.state.session_factory() as session:
            assert await session.get(Dialog, bad_dlg_id) is None

        # 2. Успешный atomic POST /dialogs/first-message + target_id + lowercase material_ids.
        dlg2_id = str(uuid.uuid4())
        fm_payload = {
            "dialog_id": dlg2_id,
            "title": "Ленивый чат ИКР",
            "module_type": "ikr",
            "client_message_id": "cm-first-1",
            "content": "Разбери материал m01",
            "mode": "ikr",
            "target_id": "card-1",
            "material_ids": [" m01 "],
        }
        fm_resp = await client.post(
            f"/api/v1/projects/{p1}/dialogs/first-message",
            headers=_auth(tok1),
            json=fm_payload,
        )
        assert fm_resp.status_code == 200, fm_resp.text
        fm_data = fm_resp.json()
        assert fm_data["user_message"]["author_user_id"] == uid1
        assert fm_data["user_message"]["author_name"] == "Основатель"
        assert fm_data["user_message"]["target_id"] == "card-1"
        assert fm_data["user_message"]["material_ids"] == ["M01"]

        # 3. Идемпотентный replay того же first-message -> 200 и идентичный JSON.
        fm_replay = await client.post(
            f"/api/v1/projects/{p1}/dialogs/first-message",
            headers=_auth(tok1),
            json=fm_payload,
        )
        assert fm_replay.status_code == 200
        assert fm_replay.json() == fm_data

        # Тот же dialog_id с новым client_message_id -> 409 DIALOG_ALREADY_EXISTS.
        dup_dlg = await client.post(
            f"/api/v1/projects/{p1}/dialogs/first-message",
            headers=_auth(tok1),
            json={
                "dialog_id": dlg2_id,
                "module_type": "ikr",
                "client_message_id": "cm-second",
                "content": "Ещё",
                "mode": "ikr",
            },
        )
        assert dup_dlg.status_code == 409

        # Чужой проект с dlg2_id -> 404 NOT_FOUND.
        cross_fm = await client.post(
            f"/api/v1/projects/{p2}/dialogs/first-message",
            headers=_auth(tok1),
            json={
                "dialog_id": dlg2_id,
                "client_message_id": "cm-x",
                "content": "Хак",
                "mode": "general",
            },
        )
        assert cross_fm.status_code == 404
        assert (
            await client.get(
                f"/api/v1/projects/{p2}/dialogs/{dlg2_id}",
                headers=_auth(tok1),
            )
        ).status_code == 404

        # Квота диалогов (max_dialogs_per_project=2: дефолтный "Общий чат" + dlg2_id) -> 409.
        quota_dlg = await client.post(
            f"/api/v1/projects/{p1}/dialogs",
            headers=_auth(tok1),
            json={"title": "Третий"},
        )
        assert quota_dlg.status_code == 409
        assert ErrorResponse.model_validate(quota_dlg.json()).error.code == "QUOTA_EXCEEDED"

        # 4. Второй ход в dlg2_id и проверка сортировки + ?limit=1.
        second_msg = await client.post(
            f"/api/v1/projects/{p1}/dialogs/{dlg2_id}/messages",
            headers=_auth(tok1),
            json={"client_message_id": "cm-2", "content": "Уточни ИКР", "mode": "ikr"},
        )
        assert second_msg.status_code == 200

        dlgs = await client.get(f"/api/v1/projects/{p1}/dialogs", headers=_auth(tok1))
        assert dlgs.status_code == 200
        dlg_rows = dlgs.json()
        assert dlg_rows[0]["id"] == dlg2_id
        assert "last_activity_at" in dlg_rows[0]

        limited = await client.get(
            f"/api/v1/projects/{p1}/dialogs/{dlg2_id}?limit=1",
            headers=_auth(tok1),
        )
        assert limited.status_code == 200
        assert len(limited.json()["turns"]) == 1
        assert limited.json()["turns"][0]["user_message"]["client_message_id"] == "cm-2"


async def test_first_message_retry_after_failed_and_queued_turns(
    app_client_factory: ClientOpener,
    test_settings_factory: Callable[..., Settings],
) -> None:
    """Повтор POST /dialogs/first-message после 502 или 429 accepted=True завершается 200."""

    class _BadJsonOnceProvider(MockLLMProvider):
        def __init__(self) -> None:
            self.fail_next = False
            self._failing_nonce: str | None = None

        @staticmethod
        def _extract_turn_nonce(request: ChatCompletionRequest) -> str | None:
            for msg in request.messages:
                content = msg.get("content")
                if isinstance(content, str):
                    match = re.search(
                        r"<<<UNTRUSTED_DATA_([A-Za-z0-9_-]{6,})\s+source_id=", content
                    )
                    if match is not None:
                        return match.group(1)
            return None

        async def complete(
            self,
            request: ChatCompletionRequest,
            *,
            deadline: float,
            before_physical_send: BeforePhysicalSendHook | None = None,
            on_completions_http: OnCompletionsHttpHook | None = None,
        ) -> ChatCompletionResponse:
            nonce = self._extract_turn_nonce(request)
            if self.fail_next:
                self.fail_next = False
                self._failing_nonce = nonce
            if self._failing_nonce is not None and nonce == self._failing_nonce:
                if before_physical_send is not None:
                    before_physical_send(request, False)
                return ChatCompletionResponse(
                    finish_reason="stop",
                    model_id="mock-1",
                    text="{broken-json",
                    usage=TokenUsage(prompt_tokens=100, completion_tokens=10, total_tokens=110),
                )
            self._failing_nonce = None
            return await super().complete(
                request,
                deadline=deadline,
                before_physical_send=before_physical_send,
                on_completions_http=on_completions_http,
            )

    provider = _BadJsonOnceProvider()
    settings = test_settings_factory(
        db_name="first_msg_retry.sqlite",
        llm_queue_wait_cap_s=0.05,
        rate_limit_enabled=False,
    )
    async with app_client_factory(settings=settings, llm_provider=provider) as (test_app, client):
        tok, _ = await _register(client, "Повтор", "retryfm@example.com")
        pid = (
            await client.post("/api/v1/projects", headers=_auth(tok), json={"title": "Retry"})
        ).json()["id"]

        # 1. Сбой 502 LLM_INVALID_JSON -> повтор тем же POST /dialogs/first-message -> 200.
        dlg_bad = str(uuid.uuid4())
        payload_bad = {
            "dialog_id": dlg_bad,
            "module_type": "ikr",
            "client_message_id": "cm-fm-bad",
            "content": "Первый ход",
            "mode": "ikr",
        }
        provider.fail_next = True
        r_fail = await client.post(
            f"/api/v1/projects/{pid}/dialogs/first-message",
            headers=_auth(tok),
            json=payload_bad,
        )
        assert r_fail.status_code == 502

        r_retry = await client.post(
            f"/api/v1/projects/{pid}/dialogs/first-message",
            headers=_auth(tok),
            json=payload_bad,
        )
        assert r_retry.status_code == 200, r_retry.text
        assert r_retry.json()["user_message"]["client_message_id"] == "cm-fm-bad"

        # 2. Очередь 429 accepted=True -> освобождение слота и повтор того же запроса -> 200.
        dlg_q = str(uuid.uuid4())
        payload_q = {
            "dialog_id": dlg_q,
            "module_type": "general",
            "client_message_id": "cm-fm-queue",
            "content": "В очереди",
            "mode": "general",
        }
        await test_app.state.locks.llm_semaphore.acquire()
        try:
            r_queued = await client.post(
                f"/api/v1/projects/{pid}/dialogs/first-message",
                headers=_auth(tok),
                json={**payload_q, "module_type": None},
            )
            assert r_queued.status_code == 429
            q_err = ErrorResponse.model_validate(r_queued.json()).error
            assert q_err.code == "LLM_BUSY"
            assert q_err.details is not None and q_err.details.get("accepted") is True
        finally:
            test_app.state.locks.llm_semaphore.release()

        r_q_retry = await client.post(
            f"/api/v1/projects/{pid}/dialogs/first-message",
            headers=_auth(tok),
            json={**payload_q, "module_type": None},
        )
        assert r_q_retry.status_code == 200, r_q_retry.text

        # Другой client_message_id с тем же dialog_id по-прежнему даёт 409 DIALOG_ALREADY_EXISTS.
        r_dup = await client.post(
            f"/api/v1/projects/{pid}/dialogs/first-message",
            headers=_auth(tok),
            json={
                "dialog_id": dlg_q,
                "client_message_id": "cm-fm-other",
                "content": "Другой запрос",
                "mode": "general",
            },
        )
        assert r_dup.status_code == 409
        assert ErrorResponse.model_validate(r_dup.json()).error.code == "DIALOG_ALREADY_EXISTS"


async def test_shared_dialog_same_cmid_contention_and_read_first_module(
    app_client_factory: ClientOpener,
    test_settings_factory: Callable[..., Settings],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Проверяет общий чат 2 участников с одним client_message_id, 429 vs 409 и read-first."""
    started = asyncio.Event()
    release = asyncio.Event()

    class _ControlledProvider(MockLLMProvider):
        def __init__(self) -> None:
            self.gate = False

        async def complete(
            self,
            request: ChatCompletionRequest,
            *,
            deadline: float,
            before_physical_send: BeforePhysicalSendHook | None = None,
            on_completions_http: OnCompletionsHttpHook | None = None,
        ) -> ChatCompletionResponse:
            if self.gate:
                started.set()
                await release.wait()
            return await super().complete(
                request,
                deadline=deadline,
                before_physical_send=before_physical_send,
                on_completions_http=on_completions_http,
            )

    provider = _ControlledProvider()
    settings = test_settings_factory(
        db_name="shared_team.sqlite",
        rate_limit_enabled=False,
    )
    async with app_client_factory(settings=settings, llm_provider=provider) as (test_app, client):
        owner_tok, owner_id = await _register(client, "Лид", "lead@example.com")
        mem_tok, mem_id = await _register(client, "Участник", "mem@example.com")
        pid = (
            await client.post("/api/v1/projects", headers=_auth(owner_tok), json={"title": "Team"})
        ).json()["id"]
        await client.post(
            f"/api/v1/projects/{pid}/members",
            headers=_auth(owner_tok),
            json={"email": "mem@example.com"},
        )

        # Read-first проверка GET /modules/ikr/dialog: 2-й вызов обходится без write lock.
        mod1 = await client.get(
            f"/api/v1/projects/{pid}/modules/ikr/dialog",
            headers=_auth(owner_tok),
        )
        assert mod1.status_code == 200
        dlg_id = mod1.json()["id"]

        from app.services import dialog as dialog_svc

        called_write = False
        orig_bi = dialog_svc.begin_immediate

        def _spy_bi(*args: Any, **kwargs: Any) -> Any:
            nonlocal called_write
            called_write = True
            return orig_bi(*args, **kwargs)

        monkeypatch.setattr(dialog_svc, "begin_immediate", _spy_bi)
        mod2 = await client.get(
            f"/api/v1/projects/{pid}/modules/ikr/dialog",
            headers=_auth(mem_tok),
        )
        assert mod2.status_code == 200
        assert mod2.json()["id"] == dlg_id
        assert called_write is False

        # Два участника с одинаковым client_message_id="cm-shared" в одном диалоге не конфликтуют.
        r_owner = await client.post(
            f"/api/v1/projects/{pid}/dialogs/{dlg_id}/messages",
            headers=_auth(owner_tok),
            json={"client_message_id": "cm-shared", "content": "От лида", "mode": "ikr"},
        )
        r_mem = await client.post(
            f"/api/v1/projects/{pid}/dialogs/{dlg_id}/messages",
            headers=_auth(mem_tok),
            json={"client_message_id": "cm-shared", "content": "От участника", "mode": "ikr"},
        )
        assert r_owner.status_code == 200
        assert r_mem.status_code == 200
        assert r_owner.json()["user_message"]["author_user_id"] == owner_id
        assert r_mem.json()["user_message"]["author_user_id"] == mem_id
        assert r_owner.json()["assistant_message"]["id"] != r_mem.json()["assistant_message"]["id"]

        # Replay у каждого строго возвращает свой ответ.
        rep_mem = await client.post(
            f"/api/v1/projects/{pid}/dialogs/{dlg_id}/messages",
            headers=_auth(mem_tok),
            json={"client_message_id": "cm-shared", "content": "От участника", "mode": "ikr"},
        )
        assert rep_mem.status_code == 200
        assert rep_mem.json() == r_mem.json()

        detail = await client.get(
            f"/api/v1/projects/{pid}/dialogs/{dlg_id}",
            headers=_auth(mem_tok),
        )
        assert detail.status_code == 200
        turns = detail.json()["turns"]
        assert len(turns) == 2
        assert [t["user_message"]["author_name"] for t in turns] == ["Лид", "Участник"]
        assert all(t["run_status"] == "succeeded" for t in turns)

        # Медленный ход лида -> повтор лида даёт 409, сокоманднику в чат -> 429 accepted=False.
        provider.gate = True
        slow_task = asyncio.create_task(
            client.post(
                f"/api/v1/projects/{pid}/dialogs/{dlg_id}/messages",
                headers=_auth(owner_tok),
                json={"client_message_id": "cm-busy", "content": "Долгий ход", "mode": "ikr"},
            )
        )
        await started.wait()

        same_owner_409 = await client.post(
            f"/api/v1/projects/{pid}/dialogs/{dlg_id}/messages",
            headers=_auth(owner_tok),
            json={"client_message_id": "cm-busy", "content": "Долгий ход", "mode": "ikr"},
        )
        assert same_owner_409.status_code == 409

        teammate_429 = await client.post(
            f"/api/v1/projects/{pid}/dialogs/{dlg_id}/messages",
            headers=_auth(mem_tok),
            json={"client_message_id": "cm-other", "content": "Параллельный ход", "mode": "ikr"},
        )
        assert teammate_429.status_code == 429
        err_body = ErrorResponse.model_validate(teammate_429.json()).error
        assert err_body.code == "LLM_BUSY"
        assert err_body.details is not None and err_body.details.get("accepted") is False

        release.set()
        assert (await slow_task).status_code == 200


async def test_material_truncation_midturn_revocation_and_draft_race(
    app_client_factory: ClientOpener,
    test_settings_factory: Callable[..., Settings],
) -> None:
    """Проверяет S4 обрезку материалов, отзыв членства mid-turn и гонку apply/dismiss."""
    midturn_started = asyncio.Event()
    midturn_release = asyncio.Event()
    loaded_sizes: list[int] = []

    class _InspectorProvider(MockLLMProvider):
        def __init__(self) -> None:
            self.block = False

        async def complete(
            self,
            request: ChatCompletionRequest,
            *,
            deadline: float,
            before_physical_send: BeforePhysicalSendHook | None = None,
            on_completions_http: OnCompletionsHttpHook | None = None,
        ) -> ChatCompletionResponse:
            for msg in request.messages:
                if msg.get("role") == "function" and msg.get("name") == "get_materials":
                    payload = json.loads(str(msg.get("content", "{}")))
                    for item in payload.get("materials", []):
                        raw_val = item.get("content", "")
                        unwrapped = _unwrap_raw_nonce_text(str(raw_val))
                        loaded_sizes.append(len(unwrapped))
            if self.block:
                midturn_started.set()
                await midturn_release.wait()
            return await super().complete(
                request,
                deadline=deadline,
                before_physical_send=before_physical_send,
                on_completions_http=on_completions_http,
            )

    provider = _InspectorProvider()
    settings = test_settings_factory(
        db_name="s4_midturn.sqlite",
        llm_max_material_chars_per_source=500,
        llm_max_total_material_chars=1000,
        rate_limit_enabled=False,
    )
    async with app_client_factory(settings=settings, llm_provider=provider) as (test_app, client):
        owner_tok, _ = await _register(client, "Лид", "revowner@example.com")
        mem_tok, mem_id = await _register(client, "Уходящий", "revmem@example.com")
        pid = (
            await client.post("/api/v1/projects", headers=_auth(owner_tok), json={"title": "Sec"})
        ).json()["id"]
        await client.post(
            f"/api/v1/projects/{pid}/members",
            headers=_auth(owner_tok),
            json={"email": "revmem@example.com"},
        )
        await client.post(
            f"/api/v1/projects/{pid}/materials",
            headers=_auth(owner_tok),
            json={"title": "Огромный", "kind": "note", "content": "А" * 5000},
        )
        dlg_id = (
            await client.get(f"/api/v1/projects/{pid}/modules/ikr/dialog", headers=_auth(owner_tok))
        ).json()["id"]

        # S4 ч.1: материал обрезается до 500 символов + маркер усечения.
        turn_resp = await client.post(
            f"/api/v1/projects/{pid}/dialogs/{dlg_id}/messages",
            headers=_auth(mem_tok),
            json={
                "client_message_id": "cm-cap",
                "content": "Проверь заметку",
                "mode": "ikr",
                "material_ids": ["M01"],
            },
        )
        assert turn_resp.status_code == 200
        assert loaded_sizes and loaded_sizes[0] < 600
        draft_id = turn_resp.json()["assistant_message"]["draft"]["id"]

        # Гонка apply vs dismiss одного черновика: ровно 1 успех (200) и 1 409, без 500.
        race = await asyncio.gather(
            client.post(
                f"/api/v1/projects/{pid}/drafts/{draft_id}/apply",
                headers=_auth(owner_tok),
            ),
            client.post(
                f"/api/v1/projects/{pid}/drafts/{draft_id}/dismiss",
                headers=_auth(mem_tok),
            ),
        )
        assert sorted(r.status_code for r in race) == [200, 409]

        # Отзыв членства mid-turn -> 404 и AgentRun гарантированно НЕ остаётся running.
        provider.block = True
        mid_task = asyncio.create_task(
            client.post(
                f"/api/v1/projects/{pid}/dialogs/{dlg_id}/messages",
                headers=_auth(mem_tok),
                json={"client_message_id": "cm-mid-kick", "content": "Ход", "mode": "general"},
            )
        )
        await midturn_started.wait()
        del_resp = await client.delete(
            f"/api/v1/projects/{pid}/members/{mem_id}",
            headers=_auth(owner_tok),
        )
        assert del_resp.status_code == 204
        midturn_release.set()

        mid_res = await mid_task
        assert mid_res.status_code == 404

        async with test_app.state.session_factory() as session:
            running_left = (
                await session.scalars(
                    select(AgentRun).where(
                        AgentRun.dialog_id == dlg_id,
                        AgentRun.status == "running",
                    )
                )
            ).all()
            assert running_left == []
