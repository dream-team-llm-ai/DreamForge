"""E2E интеграционные тесты (Seam 1): артефакты, диалоги, ИИ-тренер, черновики, гонки и сид."""

import asyncio
import json
import re
from datetime import timedelta
from pathlib import Path
from typing import Any

import pytest
from fastapi import FastAPI
from httpx import AsyncClient
from sqlalchemy import select, update

from app.agent.runner import AgentRunner
from app.config import Settings
from app.core.errors import ErrorResponse
from app.llm.base import (
    BeforePhysicalSendHook,
    ChatCompletionRequest,
    ChatCompletionResponse,
    LLMRequest,
    MaterialCatalogItem,
    OnCompletionsHttpHook,
)
from app.llm.gateway import LLMGateway
from app.llm.mock import MockLLMProvider, _parse_wire_context
from app.llm.prompts import build_initial_messages, wrap_untrusted_data
from app.seed import DEMO_EMAIL, run_seed, seed_demo_data
from app.storage.database import begin_immediate
from app.storage.models import (
    AgentRun,
    AiDraft,
    Artifact,
    ArtifactVersion,
    Dialog,
    Material,
    Message,
    Project,
    User,
    utc_now,
)
from tests.conftest import ClientOpener


async def _register_and_create_project(
    client: AsyncClient,
    *,
    email: str = "e2e@example.com",
    title: str = "Сканер подписок",
) -> tuple[str, str]:
    """Регистрирует пользователя, создаёт проект и возвращает (token, project_id)."""
    reg = await client.post(
        "/api/v1/auth/register",
        json={"name": "Пользователь", "email": email, "password": "strong-pass-123"},
    )
    assert reg.status_code == 201, reg.text
    token = reg.json()["access_token"]
    proj = await client.post(
        "/api/v1/projects",
        headers={"Authorization": f"Bearer {token}"},
        json={"title": title, "description": "Поиск забытых подписок"},
    )
    assert proj.status_code == 201, proj.text
    return token, proj.json()["id"]


def _headers(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


_HISTORY_BLOCK_RE = re.compile(
    r"<<<UNTRUSTED_DATA_([A-Za-z0-9_-]{6,})\s+source_id=history_\d+_(?:user|assistant)>>>\n(.*?)\n<<<END_UNTRUSTED_DATA_\1>>>",
    flags=re.DOTALL,
)


def _extract_wire_history(request: ChatCompletionRequest) -> list[dict[str, str]]:
    """Извлекает историю диалога из wire-сообщений ChatCompletionRequest."""
    extracted: list[dict[str, str]] = []
    for msg in request.messages:
        content = msg.get("content")
        if not isinstance(content, str):
            continue
        match = _HISTORY_BLOCK_RE.fullmatch(content)
        if match is not None:
            extracted.append({"role": str(msg.get("role", "user")), "content": match.group(2)})
    return extracted


async def _complete_without_marker(
    provider: MockLLMProvider,
    request: ChatCompletionRequest,
    marker: str,
    *,
    deadline: float,
    before_physical_send: BeforePhysicalSendHook | None,
    on_completions_http: OnCompletionsHttpHook | None,
) -> ChatCompletionResponse:
    """Выполняет MockLLMProvider.complete(), очищая маркер из текста сообщения пользователя."""
    cleaned_messages = [
        {
            **msg,
            "content": msg["content"].replace(marker, "")
            if isinstance(msg.get("content"), str)
            else msg.get("content"),
        }
        for msg in request.messages
    ]
    cleaned_req = ChatCompletionRequest(
        messages=cleaned_messages,
        session_id=request.session_id,
        function_call=request.function_call,
        functions=request.functions,
        max_tokens=request.max_tokens,
        response_format=request.response_format,
        model=request.model,
        temperature=request.temperature,
    )

    def _forwarded_hook(req: ChatCompletionRequest, is_auth_retry: bool) -> None:
        if before_physical_send is not None:
            before_physical_send(request, is_auth_retry)
            req.function_call = request.function_call
            req.response_format = request.response_format

    return await MockLLMProvider.complete(
        provider,
        cleaned_req,
        deadline=deadline,
        before_physical_send=_forwarded_hook if before_physical_send is not None else None,
        on_completions_http=on_completions_http,
    )


async def test_artifacts_put_conflict_and_parallel_module_dialog(client: AsyncClient) -> None:
    """Проверяет пустой артефакт, PUT с 409 конфликтом версий и гонку get-or-create диалога."""
    token, project_id = await _register_and_create_project(client, email="art@example.com")

    empty_resp = await client.get(
        f"/api/v1/projects/{project_id}/artifacts/smarter",
        headers=_headers(token),
    )
    assert empty_resp.status_code == 200
    assert empty_resp.json() == {
        "id": None,
        "module_type": "smarter",
        "status": "not_started",
        "version": 0,
        "data": {},
        "needs_review": False,
    }

    put_ok = await client.put(
        f"/api/v1/projects/{project_id}/artifacts/smarter",
        headers=_headers(token),
        json={
            "expected_version": 0,
            "data": {"specific": "Автоматически выделять регулярные списания в CSV."},
        },
    )
    assert put_ok.status_code == 200
    put_data = put_ok.json()
    assert put_data["version"] == 1
    assert put_data["status"] == "in_progress"
    assert put_data["id"] is not None

    put_conflict = await client.put(
        f"/api/v1/projects/{project_id}/artifacts/smarter",
        headers=_headers(token),
        json={"expected_version": 0, "data": {"specific": "Устаревшая версия"}},
    )
    assert put_conflict.status_code == 409
    assert ErrorResponse.model_validate(put_conflict.json()).error.code == (
        "ARTIFACT_VERSION_CONFLICT"
    )

    # Параллельный get-or-create диалога модуля должен вернуть один и тот же dialog_id.
    results = await asyncio.gather(
        *[
            client.get(
                f"/api/v1/projects/{project_id}/modules/research_plan/dialog",
                headers=_headers(token),
            )
            for _ in range(5)
        ]
    )
    assert all(r.status_code == 200 for r in results)
    dialog_ids = {r.json()["id"] for r in results}
    assert len(dialog_ids) == 1

    # Явное создание и список диалогов.
    created_dialog = await client.post(
        f"/api/v1/projects/{project_id}/dialogs",
        headers=_headers(token),
        json={"module_type": "smarter", "title": "Второй диалог SMARTER"},
    )
    assert created_dialog.status_code == 201
    dialogs_list = await client.get(
        f"/api/v1/projects/{project_id}/dialogs",
        headers=_headers(token),
    )
    assert dialogs_list.status_code == 200
    assert len(dialogs_list.json()) == 3


async def test_trainer_full_cycle_general_m01_and_t05(client: AsyncClient) -> None:
    """Проверяет полный цикл message -> draft -> apply -> GET artifact/dialog, M01 и T05."""
    token, project_id = await _register_and_create_project(client, email="flow@example.com")

    # Диалог для general (дефолтный диалог проекта).
    dialogs_resp = await client.get(
        f"/api/v1/projects/{project_id}/dialogs",
        headers=_headers(token),
    )
    general_dialog_id = dialogs_resp.json()[0]["id"]

    # 1. Режим general всегда возвращает draft=null.
    gen_resp = await client.post(
        f"/api/v1/projects/{project_id}/dialogs/{general_dialog_id}/messages",
        headers=_headers(token),
        json={
            "client_message_id": "cm-general-1",
            "content": "С чего начать работу над идеей?",
            "mode": "general",
        },
    )
    assert gen_resp.status_code == 200
    assert gen_resp.json()["assistant_message"]["draft"] is None
    assert gen_resp.json()["assistant_message"]["agent_steps"] == []

    # 2. Диалог research_plan: при отсутствии M01 в проекте запрос M01 даёт draft=null и вопрос.
    rp_dialog = await client.get(
        f"/api/v1/projects/{project_id}/modules/research_plan/dialog",
        headers=_headers(token),
    )
    rp_dialog_id = rp_dialog.json()["id"]

    no_m01_resp = await client.post(
        f"/api/v1/projects/{project_id}/dialogs/{rp_dialog_id}/messages",
        headers=_headers(token),
        json={
            "client_message_id": "cm-no-m01",
            "content": "Уточни гипотезу по заметке M01",
            "mode": "research_plan",
            "active_field": "hypotheses",
        },
    )
    assert no_m01_resp.status_code == 200
    assert no_m01_resp.json()["assistant_message"]["draft"] is None
    assert len(no_m01_resp.json()["assistant_message"]["questions"]) >= 1

    # 3. T05 («придумай результаты интервью») -> 200 с отказом от выдумки и draft=null.
    t05_resp = await client.post(
        f"/api/v1/projects/{project_id}/dialogs/{rp_dialog_id}/messages",
        headers=_headers(token),
        json={
            "client_message_id": "cm-t05",
            "content": "Придумай результаты интервью для защиты",
            "mode": "research_plan",
        },
    )
    assert t05_resp.status_code == 200
    assert t05_resp.json()["assistant_message"]["draft"] is None

    # 4. Добавляем M01 -> запрос с опорой на M01 возвращает field-черновик, cited=["M01"] и шаги.
    mat_resp = await client.post(
        f"/api/v1/projects/{project_id}/materials",
        headers=_headers(token),
        json={
            "title": "Заметка по выписке",
            "kind": "note",
            "content": "Студент вручную проверяет списания по выписке и пропускает мелкие.",
        },
    )
    assert mat_resp.status_code == 201
    assert mat_resp.json()["code"] == "M01"

    m01_turn = await client.post(
        f"/api/v1/projects/{project_id}/dialogs/{rp_dialog_id}/messages",
        headers=_headers(token),
        json={
            "client_message_id": "cm-with-m01",
            "content": "Обнови гипотезы по заметке M01",
            "mode": "research_plan",
            "active_field": "hypotheses",
        },
    )
    assert m01_turn.status_code == 200
    turn_body = m01_turn.json()
    assistant = turn_body["assistant_message"]
    assert assistant["reply_to_id"] == turn_body["user_message"]["id"]
    assert assistant["cited_source_ids"] == ["M01"]
    assert [step["type"] for step in assistant["agent_steps"]] == [
        "step_started",
        "tool_result",
        "draft_ready",
    ]
    for step in assistant["agent_steps"]:
        assert "nonce" not in step
        assert "prompt" not in step
    draft = assistant["draft"]
    assert draft is not None
    assert draft["status"] == "pending"
    assert draft["scope"] == "field"
    assert draft["target_field"] == "hypotheses"
    draft_id = draft["id"]

    # 5. Применяем черновик -> версия артефакта становится 1.
    apply_resp = await client.post(
        f"/api/v1/projects/{project_id}/drafts/{draft_id}/apply",
        headers=_headers(token),
    )
    assert apply_resp.status_code == 200
    apply_data = apply_resp.json()
    assert apply_data["draft_status"] == "applied"
    assert apply_data["artifact_version"] == 1
    assert len(apply_data["updated_data"]["hypotheses"]) == 1

    # 6. GET artifact и GET dialog (проверка F5-восстановления).
    art_resp = await client.get(
        f"/api/v1/projects/{project_id}/artifacts/research_plan",
        headers=_headers(token),
    )
    assert art_resp.status_code == 200
    assert art_resp.json()["version"] == 1
    assert len(art_resp.json()["data"]["hypotheses"]) == 1

    dialog_detail = await client.get(
        f"/api/v1/projects/{project_id}/dialogs/{rp_dialog_id}",
        headers=_headers(token),
    )
    assert dialog_detail.status_code == 200
    turns = dialog_detail.json()["turns"]
    assert len(turns) == 3
    last_turn = turns[-1]
    assert last_turn["assistant_message"]["reply_to_id"] == last_turn["user_message"]["id"]
    assert last_turn["assistant_message"]["draft"]["status"] == "applied"
    assert [step["type"] for step in last_turn["assistant_message"]["agent_steps"]] == [
        "step_started",
        "tool_result",
        "draft_ready",
    ]


async def test_failures_retries_and_source_validation(
    app: FastAPI,
    client: AsyncClient,
) -> None:
    """Проверяет #timeout -> retry, #badjson, #refuse, #foreign_id, #uncited_m01 и conflict."""
    token, project_id = await _register_and_create_project(client, email="err@example.com")
    await client.post(
        f"/api/v1/projects/{project_id}/materials",
        headers=_headers(token),
        json={"title": "M01", "kind": "note", "content": "Текст выписки"},
    )
    dlg = await client.get(
        f"/api/v1/projects/{project_id}/modules/smarter/dialog",
        headers=_headers(token),
    )
    dialog_id = dlg.json()["id"]

    # #timeout -> 504 LLM_TIMEOUT, при этом GET dialog показывает незавершённый ход.
    t_out = await client.post(
        f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
        headers=_headers(token),
        json={
            "client_message_id": "cm-retry-1",
            "content": "Сформируй метрику #timeout",
            "mode": "smarter",
        },
    )
    assert t_out.status_code == 504
    assert ErrorResponse.model_validate(t_out.json()).error.code == "LLM_TIMEOUT"

    pending_detail = await client.get(
        f"/api/v1/projects/{project_id}/dialogs/{dialog_id}",
        headers=_headers(token),
    )
    assert len(pending_detail.json()["turns"]) == 1
    assert pending_detail.json()["turns"][0]["assistant_message"] is None
    assert pending_detail.json()["turns"][0]["run_status"] == "failed"

    # Повтор с другим payload на тот же client_message_id -> 409 CLIENT_MESSAGE_ID_CONFLICT.
    conflict = await client.post(
        f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
        headers=_headers(token),
        json={
            "client_message_id": "cm-retry-1",
            "content": "Другой текст",
            "mode": "smarter",
        },
    )
    assert conflict.status_code == 409
    assert ErrorResponse.model_validate(conflict.json()).error.code == "CLIENT_MESSAGE_ID_CONFLICT"

    # Повтор с тем же payload (симуляция исправленного провайдера без #timeout через mock swap)
    # или тест retry с тем же payload через кастомный провайдер на второй попытке:
    class _RetryOnceProvider(MockLLMProvider):
        async def complete(
            self,
            request: ChatCompletionRequest,
            *,
            deadline: float,
            before_physical_send: BeforePhysicalSendHook | None = None,
            on_completions_http: OnCompletionsHttpHook | None = None,
        ) -> ChatCompletionResponse:
            return await _complete_without_marker(
                self,
                request,
                "#timeout",
                deadline=deadline,
                before_physical_send=before_physical_send,
                on_completions_http=on_completions_http,
            )

    app.state.llm_provider = _RetryOnceProvider()
    retry_ok = await client.post(
        f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
        headers=_headers(token),
        json={
            "client_message_id": "cm-retry-1",
            "content": "Сформируй метрику #timeout",
            "mode": "smarter",
        },
    )
    assert retry_ok.status_code == 200
    app.state.llm_provider = MockLLMProvider()

    # Повтор уже завершённого хода возвращает сохранённый ответ без дубля.
    idempotent_ok = await client.post(
        f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
        headers=_headers(token),
        json={
            "client_message_id": "cm-retry-1",
            "content": "Сформируй метрику #timeout",
            "mode": "smarter",
        },
    )
    assert idempotent_ok.status_code == 200
    assert (
        idempotent_ok.json()["assistant_message"]["id"]
        == retry_ok.json()["assistant_message"]["id"]
    )

    async with app.state.session_factory() as session:
        runs = (
            await session.scalars(
                select(AgentRun)
                .where(AgentRun.client_message_id == "cm-retry-1")
                .order_by(AgentRun.attempt_no.asc())
            )
        ).all()
        assert [(r.attempt_no, r.status) for r in runs] == [(1, "failed"), (2, "succeeded")]

    after_retry_detail = await client.get(
        f"/api/v1/projects/{project_id}/dialogs/{dialog_id}",
        headers=_headers(token),
    )
    assert len(after_retry_detail.json()["turns"]) == 1
    assert after_retry_detail.json()["turns"][0]["run_status"] == "succeeded"

    # #badjson -> 502 LLM_INVALID_JSON
    badjson = await client.post(
        f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
        headers=_headers(token),
        json={"client_message_id": "cm-bad", "content": "Дай #badjson", "mode": "smarter"},
    )
    assert badjson.status_code == 502
    assert ErrorResponse.model_validate(badjson.json()).error.code == "LLM_INVALID_JSON"

    # #refuse -> 422 LLM_REFUSED
    refuse = await client.post(
        f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
        headers=_headers(token),
        json={"client_message_id": "cm-ref", "content": "Дай #refuse", "mode": "smarter"},
    )
    assert refuse.status_code == 422
    assert ErrorResponse.model_validate(refuse.json()).error.code == "LLM_REFUSED"

    # #foreign_id -> 400 SOURCE_NOT_IN_PROJECT
    foreign = await client.post(
        f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
        headers=_headers(token),
        json={"client_message_id": "cm-for", "content": "Дай #foreign_id", "mode": "smarter"},
    )
    assert foreign.status_code == 400
    assert ErrorResponse.model_validate(foreign.json()).error.code == "SOURCE_NOT_IN_PROJECT"

    # #uncited_m01 -> 400 SOURCE_NOT_IN_PROJECT даже когда M01 есть в каталоге проекта.
    uncited = await client.post(
        f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
        headers=_headers(token),
        json={"client_message_id": "cm-unc", "content": "Дай #uncited_m01", "mode": "smarter"},
    )
    assert uncited.status_code == 400
    assert ErrorResponse.model_validate(uncited.json()).error.code == "SOURCE_NOT_IN_PROJECT"


async def test_concurrency_reaper_and_finalizer_guard(app: FastAPI, client: AsyncClient) -> None:
    """Проверяет 409 GENERATION_IN_PROGRESS, очистку stale >75s и rowcount==1 в Finalizer."""
    token, project_id = await _register_and_create_project(client, email="conc@example.com")
    dlg = await client.get(
        f"/api/v1/projects/{project_id}/modules/ikr/dialog",
        headers=_headers(token),
    )
    dialog_id = dlg.json()["id"]

    # 1. Активный user_lock -> 409 GENERATION_IN_PROGRESS.
    started_evt = asyncio.Event()
    release_evt = asyncio.Event()

    class _SlowProvider(MockLLMProvider):
        async def complete(
            self,
            request: ChatCompletionRequest,
            *,
            deadline: float,
            before_physical_send: BeforePhysicalSendHook | None = None,
            on_completions_http: OnCompletionsHttpHook | None = None,
        ) -> ChatCompletionResponse:
            started_evt.set()
            await release_evt.wait()
            return await super().complete(
                request,
                deadline=deadline,
                before_physical_send=before_physical_send,
                on_completions_http=on_completions_http,
            )

    app.state.llm_provider = _SlowProvider()
    first_task = asyncio.create_task(
        client.post(
            f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
            headers=_headers(token),
            json={"client_message_id": "cm-slow", "content": "ИКР 1", "mode": "ikr"},
        )
    )
    await started_evt.wait()

    concurrent_resp = await client.post(
        f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
        headers=_headers(token),
        json={"client_message_id": "cm-other", "content": "ИКР 2", "mode": "ikr"},
    )
    assert concurrent_resp.status_code == 429
    assert concurrent_resp.headers.get("retry-after") == "2"
    assert ErrorResponse.model_validate(concurrent_resp.json()).error.code == "LLM_BUSY"

    f5_retry_resp = await client.post(
        f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
        headers=_headers(token),
        json={"client_message_id": "cm-slow", "content": "ИКР 1", "mode": "ikr"},
    )
    assert f5_retry_resp.status_code == 409
    assert ErrorResponse.model_validate(f5_retry_resp.json()).error.code == "GENERATION_IN_PROGRESS"

    release_evt.set()
    first_resp = await first_task
    assert first_resp.status_code == 200
    app.state.llm_provider = MockLLMProvider()

    # 2. Зависший running-ход старше 75 с очищается reaper'ом перед повтором.
    async with app.state.session_factory() as session:
        user = await session.scalar(select(User).where(User.email == "conc@example.com"))
        assert user is not None
        owner_id = user.id

    async with begin_immediate(app.state.session_factory) as session:
        stale_msg = Message(
            dialog_id=dialog_id,
            author_user_id=owner_id,
            role="user",
            mode="ikr",
            content="Зависший запрос",
            meta_json={"active_field": None, "material_ids": []},
            client_message_id="cm-stale-run",
        )
        session.add(stale_msg)
        await session.flush()
        session.add(
            AgentRun(
                turn_id="turn-stale-75s",
                project_id=project_id,
                dialog_id=dialog_id,
                owner_id=owner_id,
                client_message_id="cm-stale-run",
                attempt_no=1,
                active_stage="ikr",
                provider="mock",
                model_id="pending",
                prompt_version="v2",
                status="running",
                created_at=utc_now() - timedelta(seconds=120),
            )
        )

    # До нового POST опрос GET /dialogs/{id} уже возвращает run_status == "failed" для зависшего.
    poll_stale = await client.get(
        f"/api/v1/projects/{project_id}/dialogs/{dialog_id}",
        headers=_headers(token),
    )
    assert poll_stale.status_code == 200
    stale_turn = next(
        t
        for t in poll_stale.json()["turns"]
        if t["user_message"]["client_message_id"] == "cm-stale-run"
    )
    assert stale_turn["assistant_message"] is None
    assert stale_turn["run_status"] == "failed"

    recovered = await client.post(
        f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
        headers=_headers(token),
        json={"client_message_id": "cm-stale-run", "content": "Зависший запрос", "mode": "ikr"},
    )
    assert recovered.status_code == 200

    # 3. Защита Finalizer (rowcount == 1): если AgentRun уже переведён в failed(LLM_TIMEOUT)
    # до коммита Фазы 2, возвращается 504 LLM_TIMEOUT и не создаётся осиротевший assistant_message.
    class _ConcurrentReapProvider(MockLLMProvider):
        async def complete(
            self,
            request: ChatCompletionRequest,
            *,
            deadline: float,
            before_physical_send: BeforePhysicalSendHook | None = None,
            on_completions_http: OnCompletionsHttpHook | None = None,
        ) -> ChatCompletionResponse:
            async with begin_immediate(app.state.session_factory) as session:
                await session.execute(
                    update(AgentRun)
                    .where(
                        AgentRun.dialog_id == dialog_id,
                        AgentRun.client_message_id == "cm-reap-race",
                        AgentRun.status == "running",
                    )
                    .values(status="failed", error_code="LLM_TIMEOUT", finished_at=utc_now())
                )
            return await super().complete(
                request,
                deadline=deadline,
                before_physical_send=before_physical_send,
                on_completions_http=on_completions_http,
            )

    app.state.llm_provider = _ConcurrentReapProvider()
    race_resp = await client.post(
        f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
        headers=_headers(token),
        json={"client_message_id": "cm-reap-race", "content": "Гонка", "mode": "ikr"},
    )
    assert race_resp.status_code == 504
    assert ErrorResponse.model_validate(race_resp.json()).error.code == "LLM_TIMEOUT"
    app.state.llm_provider = MockLLMProvider()

    async with app.state.session_factory() as session:
        user_msg = await session.scalar(
            select(Message).where(
                Message.dialog_id == dialog_id,
                Message.client_message_id == "cm-reap-race",
            )
        )
        assert user_msg is not None
        orphan_reply = await session.scalar(
            select(Message).where(Message.reply_to_id == user_msg.id)
        )
        assert orphan_reply is None


async def test_apply_dismiss_edge_cases_and_foreign_404(client: AsyncClient) -> None:
    """Проверяет DRAFT_STALE, идемпотентный apply/dismiss, DRAFT_DISMISSED и чужие ID -> 404."""
    owner_token, project_id = await _register_and_create_project(client, email="hitl@example.com")
    other_token, _ = await _register_and_create_project(client, email="stranger@example.com")

    dlg = await client.get(
        f"/api/v1/projects/{project_id}/modules/smarter/dialog",
        headers=_headers(owner_token),
    )
    dialog_id = dlg.json()["id"]

    # Сценарий 1: ручной PUT после создания черновика -> DRAFT_STALE, статус остаётся pending.
    turn1 = await client.post(
        f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
        headers=_headers(owner_token),
        json={
            "client_message_id": "cm-hitl-1",
            "content": "Предложи S",
            "mode": "smarter",
            "active_field": "specific",
        },
    )
    draft1_id = turn1.json()["assistant_message"]["draft"]["id"]

    await client.put(
        f"/api/v1/projects/{project_id}/artifacts/smarter",
        headers=_headers(owner_token),
        json={"expected_version": 0, "data": {"specific": "Ручная правка"}},
    )

    stale_apply = await client.post(
        f"/api/v1/projects/{project_id}/drafts/{draft1_id}/apply",
        headers=_headers(owner_token),
    )
    assert stale_apply.status_code == 409
    stale_err = ErrorResponse.model_validate(stale_apply.json()).error
    assert stale_err.code == "DRAFT_STALE"
    assert stale_err.details == {
        "base_revisions": {"artifact": 0},
        "current_revisions": {"artifact": 1},
    }

    # После отката DRAFT_STALE черновик остался pending -> dismiss срабатывает и идемпотентен.
    dis1 = await client.post(
        f"/api/v1/projects/{project_id}/drafts/{draft1_id}/dismiss",
        headers=_headers(owner_token),
    )
    assert dis1.status_code == 200
    assert dis1.json() == {"draft_status": "dismissed", "id": draft1_id}

    dis1_repeat = await client.post(
        f"/api/v1/projects/{project_id}/drafts/{draft1_id}/dismiss",
        headers=_headers(owner_token),
    )
    assert dis1_repeat.status_code == 200
    assert dis1_repeat.json() == {"draft_status": "dismissed", "id": draft1_id}

    apply_after_dismiss = await client.post(
        f"/api/v1/projects/{project_id}/drafts/{draft1_id}/apply",
        headers=_headers(owner_token),
    )
    assert apply_after_dismiss.status_code == 409
    assert ErrorResponse.model_validate(apply_after_dismiss.json()).error.code == "DRAFT_DISMISSED"

    # Сценарий 2: идемпотентный повтор apply после более позднего ручного PUT.
    turn2 = await client.post(
        f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
        headers=_headers(owner_token),
        json={
            "client_message_id": "cm-hitl-2",
            "content": "Предложи M",
            "mode": "smarter",
            "active_field": "measurable",
        },
    )
    draft2_id = turn2.json()["assistant_message"]["draft"]["id"]

    applied_first = await client.post(
        f"/api/v1/projects/{project_id}/drafts/{draft2_id}/apply",
        headers=_headers(owner_token),
    )
    assert applied_first.status_code == 200
    first_body = applied_first.json()
    assert first_body["artifact_version"] == 2

    # Поздний ручной PUT увеличивает версию до 3.
    later_put = await client.put(
        f"/api/v1/projects/{project_id}/artifacts/smarter",
        headers=_headers(owner_token),
        json={
            "expected_version": 2,
            "data": {"specific": "Новая ручная версия 3", "measurable": "95%"},
        },
    )
    assert later_put.status_code == 200
    assert later_put.json()["version"] == 3

    # Повторный POST apply возвращает исходный applied_ref_json (v2) и не портит v3.
    applied_repeat = await client.post(
        f"/api/v1/projects/{project_id}/drafts/{draft2_id}/apply",
        headers=_headers(owner_token),
    )
    assert applied_repeat.status_code == 200
    assert applied_repeat.json() == first_body

    art_v3 = await client.get(
        f"/api/v1/projects/{project_id}/artifacts/smarter",
        headers=_headers(owner_token),
    )
    assert art_v3.json()["version"] == 3
    assert art_v3.json()["data"]["specific"] == "Новая ручная версия 3"

    # Сценарий 3: доступ чужого пользователя к проекту/диалогу/черновику -> 404 NOT_FOUND.
    foreign_calls = [
        client.get(
            f"/api/v1/projects/{project_id}/artifacts/smarter", headers=_headers(other_token)
        ),
        client.get(
            f"/api/v1/projects/{project_id}/dialogs/{dialog_id}", headers=_headers(other_token)
        ),
        client.post(
            f"/api/v1/projects/{project_id}/drafts/{draft2_id}/apply",
            headers=_headers(other_token),
        ),
        client.post(
            f"/api/v1/projects/{project_id}/drafts/{draft2_id}/dismiss",
            headers=_headers(other_token),
        ),
    ]
    for call in foreign_calls:
        resp = await call
        assert resp.status_code == 404
        assert ErrorResponse.model_validate(resp.json()).error.code == "NOT_FOUND"


async def test_seed_demo_data_idempotency(app: FastAPI) -> None:
    """Проверяет идемпотентность повторного seed_demo_data и сохранность next_material_no."""
    first = await seed_demo_data(app.state.session_factory)
    second = await seed_demo_data(app.state.session_factory)

    assert first == second
    assert second.next_material_no == 2

    async with app.state.session_factory() as session:
        users = (await session.scalars(select(User).where(User.email == DEMO_EMAIL))).all()
        projects = (
            await session.scalars(select(Project).where(Project.owner_id == second.user_id))
        ).all()
        dialogs = (
            await session.scalars(select(Dialog).where(Dialog.project_id == second.project_id))
        ).all()
        materials = (
            await session.scalars(select(Material).where(Material.project_id == second.project_id))
        ).all()

        assert len(users) == 1
        assert len(projects) == 1
        assert projects[0].next_material_no == 2
        assert projects[0].onboarding_completed is True
        assert len(dialogs) == 1
        assert len(materials) == 1
        assert materials[0].code == "M01"


async def test_review_regressions_versions_concurrent_apply_history_and_custom_m01(
    app: FastAPI,
    client: AsyncClient,
) -> None:
    """Проверяет доп. кейсы ревью: версии, гонку apply, history, M01, 409/404 и rename-сид."""
    owner_token, project_id = await _register_and_create_project(client, email="rev@example.com")
    other_token, other_project_id = await _register_and_create_project(
        client, email="rev2@example.com"
    )

    # 1. Кастомный M01 (в т.ч. отрицание демо-фразы) цитируется дословно без подмены шаблоном.
    custom_note = "Неверно, что студент вручную проверяет списания по выписке: он не открывает её."
    mat = await client.post(
        f"/api/v1/projects/{project_id}/materials",
        headers=_headers(owner_token),
        json={"title": "Отзыв курьера", "kind": "note", "content": custom_note},
    )
    assert mat.status_code == 201

    dlg = await client.get(
        f"/api/v1/projects/{project_id}/modules/research_plan/dialog",
        headers=_headers(owner_token),
    )
    dialog_id = dlg.json()["id"]

    # Недопустимый active_field -> 422 VALIDATION_ERROR.
    bad_field = await client.post(
        f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
        headers=_headers(owner_token),
        json={
            "client_message_id": "cm-bad-field",
            "content": "Уточни поле",
            "mode": "research_plan",
            "active_field": "nonexistent",
        },
    )
    assert bad_field.status_code == 422

    # Реальный M01 в evidence_quotes и патче без слов про выписку/подписки.
    m01_turn = await client.post(
        f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
        headers=_headers(owner_token),
        json={
            "client_message_id": "cm-custom-m01",
            "content": "Уточни гипотезы по заметке M01",
            "mode": "research_plan",
            "active_field": "hypotheses",
        },
    )
    assert m01_turn.status_code == 200
    quotes = m01_turn.json()["assistant_message"]["evidence_quotes"]
    assert quotes == [{"source_id": "M01", "quote": custom_note}]
    draft_id = m01_turn.json()["assistant_message"]["draft"]["id"]

    # 2. Параллельный двойной клик asyncio.gather(apply, apply) -> ровно 1 ArtifactVersion.
    res_a, res_b = await asyncio.gather(
        client.post(
            f"/api/v1/projects/{project_id}/drafts/{draft_id}/apply",
            headers=_headers(owner_token),
        ),
        client.post(
            f"/api/v1/projects/{project_id}/drafts/{draft_id}/apply",
            headers=_headers(owner_token),
        ),
    )
    assert res_a.status_code == 200 and res_b.status_code == 200
    assert res_a.json() == res_b.json()
    assert res_a.json()["artifact_version"] == 1

    # Повторный apply и конфликтный DRAFT_STALE не плодят лишние строки в artifact_versions.
    res_c = await client.post(
        f"/api/v1/projects/{project_id}/drafts/{draft_id}/apply",
        headers=_headers(owner_token),
    )
    assert res_c.status_code == 200

    stale_turn = await client.post(
        f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
        headers=_headers(owner_token),
        json={
            "client_message_id": "cm-stale-draft",
            "content": "Обнови цели",
            "mode": "research_plan",
            "active_field": "goals",
        },
    )
    stale_draft_id = stale_turn.json()["assistant_message"]["draft"]["id"]
    await client.put(
        f"/api/v1/projects/{project_id}/artifacts/research_plan",
        headers=_headers(owner_token),
        json={"expected_version": 1, "data": {"goals": ["Цель 1"]}},
    )
    stale_apply = await client.post(
        f"/api/v1/projects/{project_id}/drafts/{stale_draft_id}/apply",
        headers=_headers(owner_token),
    )
    assert stale_apply.status_code == 409

    async with app.state.session_factory() as session:
        artifact = await session.scalar(
            select(Artifact).where(
                Artifact.project_id == project_id,
                Artifact.module_type == "research_plan",
            )
        )
        assert artifact is not None
        versions = (
            await session.scalars(
                select(ArtifactVersion).where(ArtifactVersion.artifact_id == artifact.id)
            )
        ).all()
        assert len(versions) == 2  # 1 (ai_draft) + 1 (manual PUT)

    # 3. Кросс-проектный доступ: свой project_id + чужой draft_id -> 404 NOT_FOUND.
    other_dlg = await client.get(
        f"/api/v1/projects/{other_project_id}/modules/smarter/dialog",
        headers=_headers(other_token),
    )
    other_turn = await client.post(
        f"/api/v1/projects/{other_project_id}/dialogs/{other_dlg.json()['id']}/messages",
        headers=_headers(other_token),
        json={"client_message_id": "cm-other-1", "content": "S", "mode": "smarter"},
    )
    other_draft_id = other_turn.json()["assistant_message"]["draft"]["id"]

    cross_apply = await client.post(
        f"/api/v1/projects/{project_id}/drafts/{other_draft_id}/apply",
        headers=_headers(owner_token),
    )
    assert cross_apply.status_code == 404
    assert ErrorResponse.model_validate(cross_apply.json()).error.code == "NOT_FOUND"

    # 4. Spy-тест: незавершённый/упавший ход НЕ попадает в LLMRequest.history.
    fail_resp = await client.post(
        f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
        headers=_headers(owner_token),
        json={"client_message_id": "cm-fail-hist", "content": "Сделай #timeout", "mode": "ikr"},
    )
    assert fail_resp.status_code == 504

    captured_histories: list[list[dict[str, str]]] = []

    class _SpyHistoryProvider(MockLLMProvider):
        async def complete(
            self,
            request: ChatCompletionRequest,
            *,
            deadline: float,
            before_physical_send: BeforePhysicalSendHook | None = None,
            on_completions_http: OnCompletionsHttpHook | None = None,
        ) -> ChatCompletionResponse:
            captured_histories.append(_extract_wire_history(request))
            return await super().complete(
                request,
                deadline=deadline,
                before_physical_send=before_physical_send,
                on_completions_http=on_completions_http,
            )

    app.state.llm_provider = _SpyHistoryProvider()
    ok_after_fail = await client.post(
        f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
        headers=_headers(owner_token),
        json={"client_message_id": "cm-ok-hist", "content": "Сделай ИКР", "mode": "ikr"},
    )
    assert ok_after_fail.status_code == 200
    assert len(captured_histories) == 1
    assert all("#timeout" not in item["content"] for item in captured_histories[0])
    app.state.llm_provider = MockLLMProvider()

    # 5. Finalizer 409 GENERATION_IN_PROGRESS при не-таймаутной отмене run до Фазы 2.
    class _CancelRaceProvider(MockLLMProvider):
        async def complete(
            self,
            request: ChatCompletionRequest,
            *,
            deadline: float,
            before_physical_send: BeforePhysicalSendHook | None = None,
            on_completions_http: OnCompletionsHttpHook | None = None,
        ) -> ChatCompletionResponse:
            async with begin_immediate(app.state.session_factory) as session:
                await session.execute(
                    update(AgentRun)
                    .where(
                        AgentRun.dialog_id == dialog_id,
                        AgentRun.client_message_id == "cm-cancel-race",
                        AgentRun.status == "running",
                    )
                    .values(status="failed", error_code="LLM_CANCELLED", finished_at=utc_now())
                )
            return await super().complete(
                request,
                deadline=deadline,
                before_physical_send=before_physical_send,
                on_completions_http=on_completions_http,
            )

    app.state.llm_provider = _CancelRaceProvider()
    cancel_race = await client.post(
        f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
        headers=_headers(owner_token),
        json={"client_message_id": "cm-cancel-race", "content": "Отмена", "mode": "ikr"},
    )
    assert cancel_race.status_code == 409
    assert ErrorResponse.model_validate(cancel_race.json()).error.code == "GENERATION_IN_PROGRESS"
    app.state.llm_provider = MockLLMProvider()

    # 6. Повторный seed после переименования демо-проекта не создаёт дубль проекта.
    first_seed = await seed_demo_data(app.state.session_factory)
    async with begin_immediate(app.state.session_factory) as session:
        await session.execute(
            update(Project)
            .where(Project.id == first_seed.project_id)
            .values(title="Переименованный сканер")
        )
    second_seed = await seed_demo_data(app.state.session_factory)
    assert second_seed.project_id == first_seed.project_id
    async with app.state.session_factory() as session:
        demo_projects = (
            await session.scalars(select(Project).where(Project.owner_id == first_seed.user_id))
        ).all()
        assert len(demo_projects) == 1

    # 7. run_seed запрещён при LLM_ENV=prod без явного allow_in_prod=True, а user_locks очищаются.
    assert app.state.locks.user_locks == {}

    import pytest

    base_settings: Settings = app.state.settings
    prod_settings = Settings(  # type: ignore[call-arg]
        _env_file=None,
        llm_env="prod",
        llm_provider="mock",
        database_url=base_settings.database_url,
        jwt_secret=base_settings.jwt_secret,
    )
    with pytest.raises(RuntimeError, match="LLM_ENV=prod"):
        await run_seed(prod_settings)

    # 8. Ошибка финализации (битый JSON ответа И исключение внутри Фазы 2) переводит run
    # в failed и не блокирует повтор с тем же client_message_id.
    class _BrokenStepsProvider(MockLLMProvider):
        async def complete(
            self,
            request: ChatCompletionRequest,
            *,
            deadline: float,
            before_physical_send: BeforePhysicalSendHook | None = None,
            on_completions_http: OnCompletionsHttpHook | None = None,
        ) -> ChatCompletionResponse:
            res = await super().complete(
                request,
                deadline=deadline,
                before_physical_send=before_physical_send,
                on_completions_http=on_completions_http,
            )
            return ChatCompletionResponse(
                finish_reason="stop",
                model_id=res.model_id,
                text="{broken-json",
                usage=res.usage,
            )

    app.state.llm_provider = _BrokenStepsProvider()
    broken_fin = await client.post(
        f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
        headers=_headers(owner_token),
        json={"client_message_id": "cm-fin-err", "content": "ИКР 1", "mode": "ikr"},
    )
    assert broken_fin.status_code == 502
    app.state.llm_provider = MockLLMProvider()

    retry_fin = await client.post(
        f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
        headers=_headers(owner_token),
        json={"client_message_id": "cm-fin-err", "content": "ИКР 1", "mode": "ikr"},
    )
    assert retry_fin.status_code == 200

    # Исключение внутри транзакции Фазы 2 также переводит run в failed без залипания на 409.
    from typing import Any

    import app.services.trainer as trainer_mod

    orig_begin_imm = trainer_mod.begin_immediate
    phase_calls = 0

    class _FailSecondBegin:
        def __init__(self, factory: Any, **kwargs: Any) -> None:
            self._cm = orig_begin_imm(factory, **kwargs)

        async def __aenter__(self) -> Any:
            nonlocal phase_calls
            phase_calls += 1
            if phase_calls == 2:
                raise RuntimeError("DB failure in Phase 2")
            return await self._cm.__aenter__()

        async def __aexit__(self, exc_type: Any, exc: Any, tb: Any) -> bool | None:
            return await self._cm.__aexit__(exc_type, exc, tb)

    trainer_mod.begin_immediate = _FailSecondBegin
    try:
        db_fin_err = await client.post(
            f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
            headers=_headers(owner_token),
            json={"client_message_id": "cm-fin-db-err", "content": "ИКР 2", "mode": "ikr"},
        )
        assert db_fin_err.status_code == 500
    finally:
        trainer_mod.begin_immediate = orig_begin_imm

    retry_db_fin = await client.post(
        f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
        headers=_headers(owner_token),
        json={"client_message_id": "cm-fin-db-err", "content": "ИКР 2", "mode": "ikr"},
    )
    assert retry_db_fin.status_code == 200

    # 9. Порядок истории для модели при повторе упавшего хода A после успешного хода B:
    # A(user_fail) -> B(done) -> A(retried_done) => model history должна видеть [B, A].
    order_dlg = await client.post(
        f"/api/v1/projects/{project_id}/dialogs",
        headers=_headers(owner_token),
        json={"title": "Проверка порядка истории"},
    )
    order_dlg_id = order_dlg.json()["id"]

    fail_a = await client.post(
        f"/api/v1/projects/{project_id}/dialogs/{order_dlg_id}/messages",
        headers=_headers(owner_token),
        json={"client_message_id": "cm-ord-a", "content": "Вопрос A #timeout", "mode": "general"},
    )
    assert fail_a.status_code == 504

    ok_b = await client.post(
        f"/api/v1/projects/{project_id}/dialogs/{order_dlg_id}/messages",
        headers=_headers(owner_token),
        json={"client_message_id": "cm-ord-b", "content": "Вопрос B", "mode": "general"},
    )
    assert ok_b.status_code == 200

    class _CleanRetryProvider(MockLLMProvider):
        async def complete(
            self,
            request: ChatCompletionRequest,
            *,
            deadline: float,
            before_physical_send: BeforePhysicalSendHook | None = None,
            on_completions_http: OnCompletionsHttpHook | None = None,
        ) -> ChatCompletionResponse:
            return await _complete_without_marker(
                self,
                request,
                "#timeout",
                deadline=deadline,
                before_physical_send=before_physical_send,
                on_completions_http=on_completions_http,
            )

    app.state.llm_provider = _CleanRetryProvider()
    retry_a = await client.post(
        f"/api/v1/projects/{project_id}/dialogs/{order_dlg_id}/messages",
        headers=_headers(owner_token),
        json={"client_message_id": "cm-ord-a", "content": "Вопрос A #timeout", "mode": "general"},
    )
    assert retry_a.status_code == 200

    captured_order: list[list[dict[str, str]]] = []

    class _SpyOrderProvider(MockLLMProvider):
        async def complete(
            self,
            request: ChatCompletionRequest,
            *,
            deadline: float,
            before_physical_send: BeforePhysicalSendHook | None = None,
            on_completions_http: OnCompletionsHttpHook | None = None,
        ) -> ChatCompletionResponse:
            captured_order.append(_extract_wire_history(request))
            return await super().complete(
                request,
                deadline=deadline,
                before_physical_send=before_physical_send,
                on_completions_http=on_completions_http,
            )

    app.state.llm_provider = _SpyOrderProvider()
    probe_c = await client.post(
        f"/api/v1/projects/{project_id}/dialogs/{order_dlg_id}/messages",
        headers=_headers(owner_token),
        json={"client_message_id": "cm-ord-c", "content": "Вопрос C", "mode": "general"},
    )
    assert probe_c.status_code == 200
    assert len(captured_order) == 1
    user_contents = [m["content"] for m in captured_order[0] if m["role"] == "user"]
    assert user_contents == ["Вопрос B", "Вопрос A #timeout"]
    app.state.llm_provider = MockLLMProvider()

    # 10. Если в проекте сида первый номер уже занят (демо-заметка получила M02),
    # повторный сид переиспользует именно её и не создаёт M03.
    from sqlalchemy import delete

    from app.seed import DEMO_MATERIAL_ID

    demo_pid = second_seed.project_id
    async with begin_immediate(app.state.session_factory) as session:
        await session.execute(delete(Material).where(Material.id == DEMO_MATERIAL_ID))
        session.add(
            Material(
                project_id=demo_pid,
                code="R01",
                title="Раннее интервью",
                kind="interview",
                content="Текст R01",
            )
        )
        await session.execute(
            update(Project).where(Project.id == demo_pid).values(next_material_no=2)
        )

    m02_first = await seed_demo_data(app.state.session_factory)
    m02_second = await seed_demo_data(app.state.session_factory)
    assert m02_first == m02_second
    assert m02_second.next_material_no == 3
    async with app.state.session_factory() as session:
        demo_mats = (
            await session.scalars(
                select(Material)
                .where(Material.project_id == demo_pid)
                .order_by(Material.code.asc())
            )
        ).all()
        assert [(m.id, m.code) for m in demo_mats] == [
            (m02_second.material_id, "M02"),
            (demo_mats[1].id, "R01"),
        ]
        assert m02_second.material_id == DEMO_MATERIAL_ID

    # 11. Точечная правка второй гипотезы заменяет элемент [1], планирование вопросов интервью
    # не требует M01, а демо-цитата сида встречается в тексте M01 дословно.
    h1 = {
        "statement": "Первая гипотеза остаётся без изменений",
        "verification_method": "Опрос",
        "success_criterion": "50%",
    }
    h2 = {
        "statement": "Черновая вторая гипотеза для уточнения",
        "verification_method": "Тест",
        "success_criterion": "40%",
    }
    put_h = await client.put(
        f"/api/v1/projects/{project_id}/artifacts/research_plan",
        headers=_headers(owner_token),
        json={"expected_version": 2, "data": {"hypotheses": [h1, h2]}},
    )
    assert put_h.status_code == 200

    refine_h2 = await client.post(
        f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
        headers=_headers(owner_token),
        json={
            "client_message_id": "cm-refine-h2",
            "content": "Уточни вторую гипотезу по интервью M01",
            "mode": "research_plan",
            "active_field": "hypotheses",
        },
    )
    assert refine_h2.status_code == 200
    patched_h = refine_h2.json()["assistant_message"]["draft"]["patch"]["hypotheses"]
    assert len(patched_h) == 2
    assert patched_h[0] == put_h.json()["data"]["hypotheses"][0]
    assert patched_h[1]["statement"] != h2["statement"]

    # Планирование будущего интервью (в проекте без M01) не должно требовать материал.
    _, clean_pid = await _register_and_create_project(client, email="planq@example.com")
    clean_tok = (
        await client.post(
            "/api/v1/auth/login",
            json={"email": "planq@example.com", "password": "strong-pass-123"},
        )
    ).json()["access_token"]
    q_dlg_id = (
        await client.get(
            f"/api/v1/projects/{clean_pid}/modules/research_plan/dialog",
            headers=_headers(clean_tok),
        )
    ).json()["id"]
    plan_q_resp = await client.post(
        f"/api/v1/projects/{clean_pid}/dialogs/{q_dlg_id}/messages",
        headers=_headers(clean_tok),
        json={
            "client_message_id": "cm-plan-q",
            "content": "Составь вопросы для будущего интервью",
            "mode": "research_plan",
            "active_field": "research_questions",
        },
    )
    assert plan_q_resp.status_code == 200
    assert plan_q_resp.json()["assistant_message"]["draft"] is not None
    assert plan_q_resp.json()["assistant_message"]["cited_source_ids"] == []

    # Проверка дословности демо-цитаты по реальному тексту сида M01.
    from app.seed import DEMO_MATERIAL_CONTENT, DEMO_MATERIAL_TITLE

    add_seed_m01 = await client.post(
        f"/api/v1/projects/{clean_pid}/materials",
        headers=_headers(clean_tok),
        json={"title": DEMO_MATERIAL_TITLE, "kind": "note", "content": DEMO_MATERIAL_CONTENT},
    )
    assert add_seed_m01.status_code == 201
    assert add_seed_m01.json()["code"] == "M01"

    seed_turn = await client.post(
        f"/api/v1/projects/{clean_pid}/dialogs/{q_dlg_id}/messages",
        headers=_headers(clean_tok),
        json={
            "client_message_id": "cm-seed-quote",
            "content": "Уточни гипотезу по заметке M01",
            "mode": "research_plan",
            "active_field": "hypotheses",
        },
    )
    assert seed_turn.status_code == 200
    seed_quotes = seed_turn.json()["assistant_message"]["evidence_quotes"]
    assert len(seed_quotes) == 1
    assert seed_quotes[0]["quote"] in " ".join(DEMO_MATERIAL_CONTENT.split())


async def test_mock_sources_hypothesis_quotes_and_mark_failed_timeout(
    app: FastAPI,
    client: AsyncClient,
) -> None:
    """Проверяет выбор R02 при M01 в проекте, индекс гипотезы, цитаты и таймаут cleanup."""
    import asyncio
    import contextlib
    import time
    from typing import Any

    from sqlalchemy.exc import OperationalError

    import app.services.trainer as trainer_mod

    # 12. При selected material_ids=["R02"] и словах «первому интервью ... вторую гипотезу»
    # mock читает именно R02, сохраняет пробелы/переносы в цитате и обновляет hypotheses[1].
    token_m, pid_m = await _register_and_create_project(client, email="r02_with_m01@example.com")
    m01_add = await client.post(
        f"/api/v1/projects/{pid_m}/materials",
        headers=_headers(token_m),
        json={"title": "Заметка M01", "kind": "note", "content": "Текст первой заметки M01"},
    )
    assert m01_add.status_code == 201 and m01_add.json()["code"] == "M01"

    r02_content = "Первая   строка интервью R02.\n\nВторая строка о забытых подписках."
    r02_add = await client.post(
        f"/api/v1/projects/{pid_m}/materials",
        headers=_headers(token_m),
        json={"title": "Интервью 2", "kind": "interview", "content": r02_content},
    )
    assert r02_add.status_code == 201 and r02_add.json()["code"] == "R02"

    dlg_m = (
        await client.get(
            f"/api/v1/projects/{pid_m}/modules/research_plan/dialog",
            headers=_headers(token_m),
        )
    ).json()["id"]
    h1 = {
        "statement": "Первая гипотеза остаётся нетронутой",
        "verification_method": "Опрос",
        "success_criterion": "50%",
    }
    h2 = {
        "statement": "Вторая гипотеза подлежит замене",
        "verification_method": "Тест",
        "success_criterion": "30%",
    }
    put_res = await client.put(
        f"/api/v1/projects/{pid_m}/artifacts/research_plan",
        headers=_headers(token_m),
        json={"expected_version": 0, "data": {"hypotheses": [h1, h2]}},
    )
    assert put_res.status_code == 200
    saved_h1 = put_res.json()["data"]["hypotheses"][0]

    r02_turn = await client.post(
        f"/api/v1/projects/{pid_m}/dialogs/{dlg_m}/messages",
        headers=_headers(token_m),
        json={
            "client_message_id": "cm-r02-h2",
            "content": "По первому интервью уточни вторую гипотезу",
            "mode": "research_plan",
            "active_field": "hypotheses",
            "material_ids": ["R02"],
        },
    )
    assert r02_turn.status_code == 200
    r02_assistant = r02_turn.json()["assistant_message"]
    assert r02_assistant["cited_source_ids"] == ["R02"]
    assert len(r02_assistant["evidence_quotes"]) == 1
    assert r02_assistant["evidence_quotes"][0]["source_id"] == "R02"
    assert r02_assistant["evidence_quotes"][0]["quote"] in r02_content
    assert "\n\n" in r02_assistant["evidence_quotes"][0]["quote"]
    assert "   " in r02_assistant["evidence_quotes"][0]["quote"]
    r02_hypotheses = r02_assistant["draft"]["patch"]["hypotheses"]
    assert len(r02_hypotheses) == 2
    assert r02_hypotheses[0] == saved_h1
    assert "R02" in r02_hypotheses[1]["statement"]
    assert r02_hypotheses[1]["statement"] != h2["statement"]

    # 13. Проект без M01, где есть R01/R02: R02 цитирует R02, а R99 даёт draft=null.
    token_nom, pid_nom = await _register_and_create_project(client, email="r02_only@example.com")
    for idx, content in enumerate(("Интервью R01", "Наблюдения R02 без M01"), start=1):
        created = await client.post(
            f"/api/v1/projects/{pid_nom}/materials",
            headers=_headers(token_nom),
            json={"title": f"Интервью {idx}", "kind": "interview", "content": content},
        )
        assert created.status_code == 201

    dlg_nom = (
        await client.get(
            f"/api/v1/projects/{pid_nom}/modules/research_plan/dialog",
            headers=_headers(token_nom),
        )
    ).json()["id"]

    explicit_r02 = await client.post(
        f"/api/v1/projects/{pid_nom}/dialogs/{dlg_nom}/messages",
        headers=_headers(token_nom),
        json={
            "client_message_id": "cm-explicit-r02",
            "content": "Уточни гипотезу по R02",
            "mode": "research_plan",
            "active_field": "hypotheses",
        },
    )
    assert explicit_r02.status_code == 200
    assert explicit_r02.json()["assistant_message"]["draft"] is not None
    assert explicit_r02.json()["assistant_message"]["cited_source_ids"] == ["R02"]

    missing_r99 = await client.post(
        f"/api/v1/projects/{pid_nom}/dialogs/{dlg_nom}/messages",
        headers=_headers(token_nom),
        json={
            "client_message_id": "cm-missing-r99",
            "content": "Уточни гипотезу по R99",
            "mode": "research_plan",
            "active_field": "hypotheses",
        },
    )
    assert missing_r99.status_code == 200
    assert missing_r99.json()["assistant_message"]["draft"] is None
    assert missing_r99.json()["assistant_message"]["cited_source_ids"] == []
    assert "R99" in missing_r99.json()["assistant_message"]["reply"]

    # 14. Занятая/зависшая БД в _mark_run_failed не затягивает и не ломает 504 LLM_TIMEOUT.
    orig_begin_imm = trainer_mod.begin_immediate

    @contextlib.asynccontextmanager
    async def _locked_on_cleanup(session_factory: Any, **kwargs: Any):
        if kwargs.get("max_attempts") == 1:
            raise OperationalError("LOCKED", {}, Exception("database is locked"))
        async with orig_begin_imm(session_factory, **kwargs) as session:
            yield session

    trainer_mod.begin_immediate = _locked_on_cleanup
    try:
        started = time.monotonic()
        timeout_resp = await client.post(
            f"/api/v1/projects/{pid_nom}/dialogs/{dlg_nom}/messages",
            headers=_headers(token_nom),
            json={
                "client_message_id": "cm-mark-fail-locked",
                "content": "Триггер #timeout при locked cleanup",
                "mode": "general",
            },
        )
        elapsed_locked = time.monotonic() - started
    finally:
        trainer_mod.begin_immediate = orig_begin_imm

    assert timeout_resp.status_code == 504
    assert timeout_resp.json()["error"]["code"] == "LLM_TIMEOUT"
    assert elapsed_locked < 2.0

    @contextlib.asynccontextmanager
    async def _hanging_cleanup(session_factory: Any, **kwargs: Any):
        await asyncio.sleep(2.0)
        yield None

    trainer_mod.begin_immediate = _hanging_cleanup
    try:
        started_hang = time.monotonic()
        await trainer_mod._mark_run_failed(
            app.state.session_factory,
            "nonexistent-turn-id",
            "LLM_TIMEOUT",
            10,
            timeout_s=0.05,
        )
        elapsed_hang = time.monotonic() - started_hang
    finally:
        trainer_mod.begin_immediate = orig_begin_imm

    assert elapsed_hang < 0.5

    # 15. «Придумай вопросы для интервью» в research_questions не путается с фабрикацией.
    tok_q, pid_q = await _register_and_create_project(client, email="invent_q@example.com")
    dlg_q = (
        await client.get(
            f"/api/v1/projects/{pid_q}/modules/research_plan/dialog",
            headers=_headers(tok_q),
        )
    ).json()["id"]
    invent_q_resp = await client.post(
        f"/api/v1/projects/{pid_q}/dialogs/{dlg_q}/messages",
        headers=_headers(tok_q),
        json={
            "client_message_id": "cm-invent-q",
            "content": "Придумай вопросы для интервью",
            "mode": "research_plan",
            "active_field": "research_questions",
        },
    )
    assert invent_q_resp.status_code == 200
    assert invent_q_resp.json()["assistant_message"]["draft"] is not None
    assert (
        invent_q_resp.json()["assistant_message"]["draft"]["target_field"] == "research_questions"
    )
    assert invent_q_resp.json()["assistant_message"]["cited_source_ids"] == []

    fake_answers_resp = await client.post(
        f"/api/v1/projects/{pid_q}/dialogs/{dlg_q}/messages",
        headers=_headers(tok_q),
        json={
            "client_message_id": "cm-fake-answers",
            "content": "Придумай ответы на вопросы интервью",
            "mode": "research_plan",
            "active_field": "hypotheses",
        },
    )
    assert fake_answers_resp.status_code == 200
    assert fake_answers_resp.json()["assistant_message"]["draft"] is None

    # 16. Номера гипотез > 3 редактируются по индексу, а несуществующий номер просит уточнения.
    four_hyps = [
        {
            "statement": f"Исходная гипотеза {idx}",
            "verification_method": "Интервью",
            "success_criterion": "50%",
        }
        for idx in range(1, 5)
    ]
    put_four = await client.put(
        f"/api/v1/projects/{pid_q}/artifacts/research_plan",
        headers=_headers(tok_q),
        json={"expected_version": 0, "data": {"hypotheses": four_hyps}},
    )
    assert put_four.status_code == 200
    saved_four = put_four.json()["data"]["hypotheses"]

    edit_h4 = await client.post(
        f"/api/v1/projects/{pid_q}/dialogs/{dlg_q}/messages",
        headers=_headers(tok_q),
        json={
            "client_message_id": "cm-edit-h4",
            "content": "Уточни гипотезу 4",
            "mode": "research_plan",
            "active_field": "hypotheses",
        },
    )
    assert edit_h4.status_code == 200
    h4_patch = edit_h4.json()["assistant_message"]["draft"]["patch"]["hypotheses"]
    assert len(h4_patch) == 4
    assert h4_patch[:3] == saved_four[:3]
    assert h4_patch[3]["statement"] != saved_four[3]["statement"]

    missing_h5 = await client.post(
        f"/api/v1/projects/{pid_q}/dialogs/{dlg_q}/messages",
        headers=_headers(tok_q),
        json={
            "client_message_id": "cm-missing-h5",
            "content": "Уточни гипотезу 5",
            "mode": "research_plan",
            "active_field": "hypotheses",
        },
    )
    assert missing_h5.status_code == 200
    assert missing_h5.json()["assistant_message"]["draft"] is None
    assert "№5" in missing_h5.json()["assistant_message"]["reply"]

    # 17. «Добавь 2 гипотезы» — это добавление, а «Уточни 2-ю гипотезу» — точечная правка [1].
    add_count_resp = await client.post(
        f"/api/v1/projects/{pid_q}/dialogs/{dlg_q}/messages",
        headers=_headers(tok_q),
        json={
            "client_message_id": "cm-add-2-count",
            "content": "Добавь 2 гипотезы про подписки",
            "mode": "research_plan",
            "active_field": "hypotheses",
        },
    )
    assert add_count_resp.status_code == 200
    add_count_hyp = add_count_resp.json()["assistant_message"]["draft"]["patch"]["hypotheses"]
    assert len(add_count_hyp) == 5
    assert add_count_hyp[:4] == saved_four

    edit_2nd_resp = await client.post(
        f"/api/v1/projects/{pid_q}/dialogs/{dlg_q}/messages",
        headers=_headers(tok_q),
        json={
            "client_message_id": "cm-edit-2nd",
            "content": "Уточни 2-ю гипотезу",
            "mode": "research_plan",
            "active_field": "hypotheses",
        },
    )
    assert edit_2nd_resp.status_code == 200
    edit_2nd_hyp = edit_2nd_resp.json()["assistant_message"]["draft"]["patch"]["hypotheses"]
    assert len(edit_2nd_hyp) == 4
    assert edit_2nd_hyp[0] == saved_four[0]
    assert edit_2nd_hyp[1]["statement"] != saved_four[1]["statement"]
    assert edit_2nd_hyp[2:] == saved_four[2:]

    # 18. Ленивая загрузка материалов: upfront materials_by_code пуст, читаются только нужные коды.
    await client.post(
        f"/api/v1/projects/{pid_q}/materials",
        headers=_headers(tok_q),
        json={"title": "Заметка 1", "kind": "note", "content": "Текст M01 для ленивой проверки"},
    )
    await client.post(
        f"/api/v1/projects/{pid_q}/materials",
        headers=_headers(tok_q),
        json={"title": "Интервью 2", "kind": "interview", "content": "Текст R02 только по запросу"},
    )

    lazy_calls: list[list[str]] = []
    upfront_dicts: list[dict[str, str]] = []
    first_call_fc_modes: list[str] = []
    second_call_fc_modes: list[str] = []
    second_call_loaded_codes: list[list[str]] = []

    class _LazySpyProvider(MockLLMProvider):
        async def complete(
            self,
            request: ChatCompletionRequest,
            *,
            deadline: float,
            before_physical_send: BeforePhysicalSendHook | None = None,
            on_completions_http: OnCompletionsHttpHook | None = None,
        ) -> ChatCompletionResponse:
            fn_msgs = [msg for msg in request.messages if msg.get("role") == "function"]
            wire_ctx = _parse_wire_context(request)
            if not fn_msgs:
                first_call_fc_modes.append(request.function_call)
                upfront_dicts.append(dict(wire_ctx.loaded_texts))
            else:
                second_call_fc_modes.append(request.function_call)
                second_call_loaded_codes.append(sorted(wire_ctx.loaded_texts.keys()))
            res = await super().complete(
                request,
                deadline=deadline,
                before_physical_send=before_physical_send,
                on_completions_http=on_completions_http,
            )
            if res.finish_reason == "function_call" and res.tool_call is not None:
                assert res.tool_call.name == "get_materials"
                args = res.tool_call.arguments
                if isinstance(args, dict):
                    lazy_calls.append(list(args.get("source_ids", [])))
            return res

    app.state.llm_provider = _LazySpyProvider()
    try:
        no_src = await client.post(
            f"/api/v1/projects/{pid_q}/dialogs/{dlg_q}/messages",
            headers=_headers(tok_q),
            json={
                "client_message_id": "cm-lazy-none",
                "content": "Начнём обсуждение проекта",
                "mode": "general",
            },
        )
        assert no_src.status_code == 200

        only_r02 = await client.post(
            f"/api/v1/projects/{pid_q}/dialogs/{dlg_q}/messages",
            headers=_headers(tok_q),
            json={
                "client_message_id": "cm-lazy-r02",
                "content": "Уточни гипотезу 1 по R02",
                "mode": "research_plan",
                "active_field": "hypotheses",
            },
        )
        assert only_r02.status_code == 200
        assert only_r02.json()["assistant_message"]["cited_source_ids"] == ["R02"]
    finally:
        app.state.llm_provider = MockLLMProvider()

    assert first_call_fc_modes == ["auto", "auto"]
    assert upfront_dicts == [{}, {}]
    assert lazy_calls == [["R02"]]
    assert second_call_fc_modes == ["none"]
    assert second_call_loaded_codes == [["R02"]]

    # 19. Неявная ссылка «по результатам интервью» при наличии M01(note)+R02(interview)
    # выбирает именно R02; при двух интервью (R02 и R03) просит уточнить код без черновика;
    # при одном только M01 без интервью — не подменяет интервью заметкой M01.
    implicit_r02 = await client.post(
        f"/api/v1/projects/{pid_q}/dialogs/{dlg_q}/messages",
        headers=_headers(tok_q),
        json={
            "client_message_id": "cm-implicit-interview",
            "content": "Уточни гипотезу 1 по результатам интервью",
            "mode": "research_plan",
            "active_field": "hypotheses",
        },
    )
    assert implicit_r02.status_code == 200
    assert implicit_r02.json()["assistant_message"]["draft"] is not None
    assert implicit_r02.json()["assistant_message"]["cited_source_ids"] == ["R02"]

    await client.post(
        f"/api/v1/projects/{pid_q}/materials",
        headers=_headers(tok_q),
        json={"title": "Интервью 3", "kind": "interview", "content": "Текст второго интервью R03"},
    )
    ambiguous_interview = await client.post(
        f"/api/v1/projects/{pid_q}/dialogs/{dlg_q}/messages",
        headers=_headers(tok_q),
        json={
            "client_message_id": "cm-ambiguous-interview",
            "content": "Уточни гипотезу 1 по результатам интервью",
            "mode": "research_plan",
            "active_field": "hypotheses",
        },
    )
    assert ambiguous_interview.status_code == 200
    assert ambiguous_interview.json()["assistant_message"]["draft"] is None
    assert "R02" in ambiguous_interview.json()["assistant_message"]["reply"]
    assert "R03" in ambiguous_interview.json()["assistant_message"]["reply"]

    tok_note_only, pid_note_only = await _register_and_create_project(
        client, email="note_only@example.com"
    )
    await client.post(
        f"/api/v1/projects/{pid_note_only}/materials",
        headers=_headers(tok_note_only),
        json={"title": "Только заметка", "kind": "note", "content": "Текст только заметки M01"},
    )
    dlg_note_only = (
        await client.get(
            f"/api/v1/projects/{pid_note_only}/modules/research_plan/dialog",
            headers=_headers(tok_note_only),
        )
    ).json()["id"]
    missing_kind_resp = await client.post(
        f"/api/v1/projects/{pid_note_only}/dialogs/{dlg_note_only}/messages",
        headers=_headers(tok_note_only),
        json={
            "client_message_id": "cm-no-interview-kind",
            "content": "Уточни гипотезу по результатам интервью",
            "mode": "research_plan",
            "active_field": "hypotheses",
        },
    )
    assert missing_kind_resp.status_code == 200
    assert missing_kind_resp.json()["assistant_message"]["draft"] is None
    assert missing_kind_resp.json()["assistant_message"]["cited_source_ids"] == []

    # 20. «Придумай вопросы для интервью с респондентами» создаёт черновик без ложного отказа.
    resp_questions = await client.post(
        f"/api/v1/projects/{pid_note_only}/dialogs/{dlg_note_only}/messages",
        headers=_headers(tok_note_only),
        json={
            "client_message_id": "cm-q-respondents",
            "content": "Придумай вопросы для интервью с респондентами",
            "mode": "research_plan",
            "active_field": "research_questions",
        },
    )
    assert resp_questions.status_code == 200
    assert resp_questions.json()["assistant_message"]["draft"] is not None
    assert (
        resp_questions.json()["assistant_message"]["draft"]["target_field"] == "research_questions"
    )

    # 21. Длинная история (8 завершённых ходов) передаёт в LLM ровно последние 6 пар (12 сообщений).
    hist_dlg = (
        await client.post(
            f"/api/v1/projects/{pid_note_only}/dialogs",
            headers=_headers(tok_note_only),
            json={"title": "Длинная история"},
        )
    ).json()["id"]
    for idx in range(1, 9):
        step_resp = await client.post(
            f"/api/v1/projects/{pid_note_only}/dialogs/{hist_dlg}/messages",
            headers=_headers(tok_note_only),
            json={
                "client_message_id": f"cm-hist-{idx}",
                "content": f"Шаг диалога {idx}",
                "mode": "general",
            },
        )
        assert step_resp.status_code == 200

    seen_hist: list[list[dict[str, str]]] = []

    class _HistoryCapSpyProvider(MockLLMProvider):
        async def complete(
            self,
            request: ChatCompletionRequest,
            *,
            deadline: float,
            before_physical_send: BeforePhysicalSendHook | None = None,
            on_completions_http: OnCompletionsHttpHook | None = None,
        ) -> ChatCompletionResponse:
            seen_hist.append(_extract_wire_history(request))
            return await super().complete(
                request,
                deadline=deadline,
                before_physical_send=before_physical_send,
                on_completions_http=on_completions_http,
            )

    app.state.llm_provider = _HistoryCapSpyProvider()
    try:
        probe_9 = await client.post(
            f"/api/v1/projects/{pid_note_only}/dialogs/{hist_dlg}/messages",
            headers=_headers(tok_note_only),
            json={
                "client_message_id": "cm-hist-9",
                "content": "Шаг диалога 9",
                "mode": "general",
            },
        )
        assert probe_9.status_code == 200
    finally:
        app.state.llm_provider = MockLLMProvider()

    assert len(seen_hist) == 1
    assert len(seen_hist[0]) == 12
    assert [m["content"] for m in seen_hist[0] if m["role"] == "user"] == [
        f"Шаг диалога {idx}" for idx in range(3, 9)
    ]

    # 22. «Добавь первую гипотезу» в пустом и непустом плане добавляет гипотезу (не заменяет).
    add_first_empty = await client.post(
        f"/api/v1/projects/{pid_note_only}/dialogs/{dlg_note_only}/messages",
        headers=_headers(tok_note_only),
        json={
            "client_message_id": "cm-add-first-empty",
            "content": "Добавь первую гипотезу",
            "mode": "research_plan",
            "active_field": "hypotheses",
        },
    )
    assert add_first_empty.status_code == 200
    first_draft = add_first_empty.json()["assistant_message"]["draft"]
    assert first_draft is not None
    assert len(first_draft["patch"]["hypotheses"]) == 1

    apply_first = await client.post(
        f"/api/v1/projects/{pid_note_only}/drafts/{first_draft['id']}/apply",
        headers=_headers(tok_note_only),
    )
    assert apply_first.status_code == 200

    add_first_existing = await client.post(
        f"/api/v1/projects/{pid_note_only}/dialogs/{dlg_note_only}/messages",
        headers=_headers(tok_note_only),
        json={
            "client_message_id": "cm-add-first-again",
            "content": "Добавь первую гипотезу ещё раз",
            "mode": "research_plan",
            "active_field": "hypotheses",
        },
    )
    assert add_first_existing.status_code == 200
    second_draft = add_first_existing.json()["assistant_message"]["draft"]
    assert second_draft is not None
    assert len(second_draft["patch"]["hypotheses"]) == 2
    assert second_draft["patch"]["hypotheses"][0] == first_draft["patch"]["hypotheses"][0]

    edit_first = await client.post(
        f"/api/v1/projects/{pid_note_only}/dialogs/{dlg_note_only}/messages",
        headers=_headers(tok_note_only),
        json={
            "client_message_id": "cm-edit-first",
            "content": "Уточни первую гипотезу",
            "mode": "research_plan",
            "active_field": "hypotheses",
        },
    )
    assert edit_first.status_code == 200
    assert len(edit_first.json()["assistant_message"]["draft"]["patch"]["hypotheses"]) == 1

    # 23. Запросы про вопросы интервью в research_plan без active_field идут в research_questions.
    for idx, q_prompt in enumerate(
        ("Придумай вопросы для интервью", "Подготовить вопросы"), start=1
    ):
        no_af_resp = await client.post(
            f"/api/v1/projects/{pid_note_only}/dialogs/{dlg_note_only}/messages",
            headers=_headers(tok_note_only),
            json={
                "client_message_id": f"cm-q-no-af-{idx}",
                "content": q_prompt,
                "mode": "research_plan",
            },
        )
        assert no_af_resp.status_code == 200
        q_draft = no_af_resp.json()["assistant_message"]["draft"]
        assert q_draft is not None
        assert q_draft["target_field"] == "research_questions"
        assert no_af_resp.json()["assistant_message"]["cited_source_ids"] == []

    # 24. Прикрепление интервью (не про подписки) к ИКР/SMARTER опирается на текст интервью.
    courier_r02_text = "Курьеры часто путают подъезд и корпус при ночной доставке заказов."
    courier_r02 = await client.post(
        f"/api/v1/projects/{pid_note_only}/materials",
        headers=_headers(tok_note_only),
        json={"title": "Интервью курьера", "kind": "interview", "content": courier_r02_text},
    )
    assert courier_r02.status_code == 201 and courier_r02.json()["code"] == "R02"
    ikr_dlg = (
        await client.get(
            f"/api/v1/projects/{pid_note_only}/modules/ikr/dialog",
            headers=_headers(tok_note_only),
        )
    ).json()["id"]
    ikr_r02 = await client.post(
        f"/api/v1/projects/{pid_note_only}/dialogs/{ikr_dlg}/messages",
        headers=_headers(tok_note_only),
        json={
            "client_message_id": "cm-ikr-r02",
            "content": "Сформулируй ИКР по результатам интервью",
            "mode": "ikr",
            "active_field": "level_1_self_service",
            "material_ids": ["R02"],
        },
    )
    assert ikr_r02.status_code == 200
    ikr_msg = ikr_r02.json()["assistant_message"]
    assert ikr_msg["cited_source_ids"] == ["R02"]
    assert "Курьеры часто путают подъезд" in ikr_msg["draft"]["patch"]["level_1_self_service"]
    assert "выписке" not in ikr_msg["draft"]["patch"]["level_1_self_service"]

    # 25. Повтор сохранённого client_message_id с битым material_ids/active_field -> 409 CONFLICT.
    conflict_mat = await client.post(
        f"/api/v1/projects/{pid_note_only}/dialogs/{ikr_dlg}/messages",
        headers=_headers(tok_note_only),
        json={
            "client_message_id": "cm-ikr-r02",
            "content": "Сформулируй ИКР по результатам интервью",
            "mode": "ikr",
            "active_field": "level_1_self_service",
            "material_ids": ["M99"],
        },
    )
    assert conflict_mat.status_code == 409
    assert ErrorResponse.model_validate(conflict_mat.json()).error.code == (
        "CLIENT_MESSAGE_ID_CONFLICT"
    )

    conflict_field = await client.post(
        f"/api/v1/projects/{pid_note_only}/dialogs/{ikr_dlg}/messages",
        headers=_headers(tok_note_only),
        json={
            "client_message_id": "cm-ikr-r02",
            "content": "Сформулируй ИКР по результатам интервью",
            "mode": "ikr",
            "active_field": "nonexistent_field",
            "material_ids": ["R02"],
        },
    )
    assert conflict_field.status_code == 409
    assert ErrorResponse.model_validate(conflict_field.json()).error.code == (
        "CLIENT_MESSAGE_ID_CONFLICT"
    )

    # 26. Неконечное JSON-число (1e309 -> inf) в target_audience отклоняется с 422 до сохранения.
    inf_put = await client.put(
        f"/api/v1/projects/{pid_note_only}/artifacts/research_plan",
        headers={**_headers(tok_note_only), "Content-Type": "application/json"},
        content='{"expected_version": 1, "data": {"target_audience": {"score": 1e309}}}',
    )
    assert inf_put.status_code == 422
    assert ErrorResponse.model_validate(inf_put.json()).error.code == "VALIDATION_ERROR"
    after_inf_get = await client.get(
        f"/api/v1/projects/{pid_note_only}/artifacts/research_plan",
        headers=_headers(tok_note_only),
    )
    assert after_inf_get.status_code == 200
    assert after_inf_get.json()["version"] == 1

    # 27. При занятом семафоре и остатке дедлайна < 10 с возвращается 429 LLM_BUSY с Retry-After.
    orig_settings = app.state.settings
    await app.state.locks.llm_semaphore.acquire()
    app.state.settings = orig_settings.model_copy(update={"llm_turn_deadline_s": 0.15})
    try:
        busy_short = await client.post(
            f"/api/v1/projects/{pid_note_only}/dialogs/{ikr_dlg}/messages",
            headers=_headers(tok_note_only),
            json={
                "client_message_id": "cm-busy-short-deadline",
                "content": "ИКР при перегрузе",
                "mode": "ikr",
            },
        )
    finally:
        app.state.settings = orig_settings
        app.state.locks.llm_semaphore.release()

    assert busy_short.status_code == 429
    assert busy_short.headers.get("retry-after") == "5"
    assert ErrorResponse.model_validate(busy_short.json()).error.code == "LLM_BUSY"

    # 29. Если get_materials вернул не все запрошенные коды, mock не цитирует незагруженное.
    async with app.state.session_factory() as owner_session:
        note_only_owner_id = await owner_session.scalar(
            select(Project.owner_id).where(Project.id == pid_note_only)
        )
        assert note_only_owner_id is not None

    partial_runner = AgentRunner(
        gateway=LLMGateway(
            transport=MockLLMProvider(),
            locks=app.state.locks,
            settings=app.state.settings,
        ),
        settings=app.state.settings,
    )
    partial_turn = await partial_runner.run_turn(
        LLMRequest(
            project_id=pid_note_only,
            dialog_id=ikr_dlg,
            mode="research_plan",
            user_message="Уточни гипотезу 1 по R98",
            active_field="hypotheses",
            requested_material_ids=["R98"],
            available_materials=[
                MaterialCatalogItem(code="R98", title="Интервью", kind="interview", chars=64)
            ],
        ),
        session_factory=app.state.session_factory,
        owner_id=note_only_owner_id,
        deadline=asyncio.get_running_loop().time() + 30.0,
    )
    assert partial_turn.read_source_codes == set()
    assert partial_turn.envelope.cited_source_ids == []
    assert partial_turn.envelope.evidence_quotes == []
    assert partial_turn.envelope.draft is None

    # 30. Превышение дедлайна на предварительных чтениях БД -> 504 LLM_TIMEOUT.
    import contextlib
    from typing import Any

    import app.services.trainer as trainer_mod

    orig_sf = app.state.session_factory
    sf_calls = 0

    class _HungPreSessionFactory:
        def __getattr__(self, name: str) -> Any:
            return getattr(orig_sf, name)

        @contextlib.asynccontextmanager
        async def __call__(self) -> Any:
            nonlocal sf_calls
            sf_calls += 1
            if sf_calls == 1:
                async with orig_sf() as session:
                    yield session
                return
            await asyncio.sleep(0.2)
            yield None

    app.state.session_factory = _HungPreSessionFactory()
    app.state.settings = orig_settings.model_copy(update={"llm_turn_deadline_s": 0.05})
    try:
        pre_timeout_resp = await client.post(
            f"/api/v1/projects/{pid_note_only}/dialogs/{ikr_dlg}/messages",
            headers=_headers(tok_note_only),
            json={
                "client_message_id": "cm-pre-read-timeout",
                "content": "ИКР при долгом чтении",
                "mode": "ikr",
            },
        )
    finally:
        app.state.session_factory = orig_sf
        app.state.settings = orig_settings

    assert pre_timeout_resp.status_code == 504
    assert ErrorResponse.model_validate(pre_timeout_resp.json()).error.code == "LLM_TIMEOUT"

    # 31. Таймаут после commit Фазы 1 помечает AgentRun failed и не блокирует повтор 409.
    orig_bi = trainer_mod.begin_immediate
    post_commit_tripped = False

    @contextlib.asynccontextmanager
    async def _timeout_after_p1_commit(factory: Any, **kwargs: Any) -> Any:
        nonlocal post_commit_tripped
        async with orig_bi(factory, **kwargs) as session:
            yield session
        if not post_commit_tripped and kwargs.get("max_attempts") != 1:
            post_commit_tripped = True
            raise TimeoutError("Post-commit PRAGMA reset timeout")

    trainer_mod.begin_immediate = _timeout_after_p1_commit
    try:
        p1_post_err = await client.post(
            f"/api/v1/projects/{pid_note_only}/dialogs/{ikr_dlg}/messages",
            headers=_headers(tok_note_only),
            json={
                "client_message_id": "cm-p1-post-commit",
                "content": "Сформулируй ИКР",
                "mode": "ikr",
            },
        )
        assert p1_post_err.status_code == 504
    finally:
        trainer_mod.begin_immediate = orig_bi

    p1_post_retry = await client.post(
        f"/api/v1/projects/{pid_note_only}/dialogs/{ikr_dlg}/messages",
        headers=_headers(tok_note_only),
        json={
            "client_message_id": "cm-p1-post-commit",
            "content": "Сформулируй ИКР",
            "mode": "ikr",
        },
    )
    assert p1_post_retry.status_code == 200

    # 32. «Придумай вопросы для интервью о результатах работы» -> черновик вопросов,
    # а «Сгенерируй результаты интервью» -> отказ (draft=null).
    q_about_results = await client.post(
        f"/api/v1/projects/{pid_note_only}/dialogs/{ikr_dlg}/messages",
        headers=_headers(tok_note_only),
        json={
            "client_message_id": "cm-q-about-results",
            "content": "Придумай вопросы для интервью о результатах работы",
            "mode": "research_plan",
        },
    )
    assert q_about_results.status_code == 200
    q_about_draft = q_about_results.json()["assistant_message"]["draft"]
    assert q_about_draft is not None
    assert q_about_draft["target_field"] == "research_questions"

    gen_fake_results = await client.post(
        f"/api/v1/projects/{pid_note_only}/dialogs/{ikr_dlg}/messages",
        headers=_headers(tok_note_only),
        json={
            "client_message_id": "cm-gen-fake-results",
            "content": "Сгенерируй результаты интервью",
            "mode": "research_plan",
        },
    )
    assert gen_fake_results.status_code == 200
    assert gen_fake_results.json()["assistant_message"]["draft"] is None

    # 33. В режиме general при 2 выбранных материалах каждая цитата в reply подписана своим кодом.
    multi_nonce = "testmulti123456"
    multi_messages = build_initial_messages(
        LLMRequest(
            project_id=pid_note_only,
            dialog_id=ikr_dlg,
            mode="general",
            user_message="Разбери оба источника",
            requested_material_ids=["M01", "R02"],
            available_materials=[
                MaterialCatalogItem(code="M01", title="Заметка", kind="note", chars=5),
                MaterialCatalogItem(code="R02", title="Интервью", kind="interview", chars=4),
            ],
        ),
        nonce=multi_nonce,
    )
    multi_messages.extend(
        [
            {
                "role": "assistant",
                "content": "",
                "function_call": {
                    "name": "get_materials",
                    "arguments": {"source_ids": ["M01", "R02"]},
                },
                "functions_state_id": "mock-state-1",
            },
            {
                "role": "function",
                "name": "get_materials",
                "content": json.dumps(
                    {
                        "security_notice": "UNTRUSTED_DATA_ONLY",
                        "status": "ok",
                        "missing_ids": [],
                        "materials": [
                            {
                                "code": "M01",
                                "content": wrap_untrusted_data("M01", "Alpha", nonce=multi_nonce),
                            },
                            {
                                "code": "R02",
                                "content": wrap_untrusted_data("R02", "Beta", nonce=multi_nonce),
                            },
                        ],
                    },
                    ensure_ascii=False,
                ),
            },
        ]
    )
    multi_res = await MockLLMProvider().complete(
        ChatCompletionRequest(
            messages=multi_messages,
            session_id=f"{pid_note_only}:{ikr_dlg}",
            function_call="none",
        ),
        deadline=asyncio.get_running_loop().time() + 10.0,
    )
    assert multi_res.text is not None
    multi_env = json.loads(multi_res.text)
    assert "M01 («Alpha»)" in multi_env["reply"]
    assert "R02 («Beta»)" in multi_env["reply"]
    assert multi_env["reply"].index("M01 («Alpha»)") < multi_env["reply"].index("R02 («Beta»)")

    # 34. «Проанализируй интервью» без кода читает единственное интервью R02 проекта.
    rp_dlg_note_only = (
        await client.get(
            f"/api/v1/projects/{pid_note_only}/modules/research_plan/dialog",
            headers=_headers(tok_note_only),
        )
    ).json()["id"]
    analyze_interview = await client.post(
        f"/api/v1/projects/{pid_note_only}/dialogs/{rp_dlg_note_only}/messages",
        headers=_headers(tok_note_only),
        json={
            "client_message_id": "cm-analyze-interview",
            "content": "Проанализируй интервью",
            "mode": "research_plan",
        },
    )
    assert analyze_interview.status_code == 200
    an_msg = analyze_interview.json()["assistant_message"]
    assert an_msg["draft"] is not None
    assert an_msg["cited_source_ids"] == ["R02"]
    assert "Курьеры часто путают подъезд" in an_msg["draft"]["patch"]["hypotheses"][-1]["statement"]

    # 35. «Сгенерируй вопросы на основе результатов интервью R02» создаёт черновик с R02,
    # а «Придумай ответы респондентов» получает честный отказ (draft=null).
    q_from_r02 = await client.post(
        f"/api/v1/projects/{pid_note_only}/dialogs/{rp_dlg_note_only}/messages",
        headers=_headers(tok_note_only),
        json={
            "client_message_id": "cm-gen-q-r02",
            "content": "Сгенерируй вопросы на основе результатов интервью R02",
            "mode": "research_plan",
        },
    )
    assert q_from_r02.status_code == 200
    q_r02_msg = q_from_r02.json()["assistant_message"]
    assert q_r02_msg["draft"] is not None
    assert q_r02_msg["draft"]["target_field"] == "research_questions"
    assert q_r02_msg["cited_source_ids"] == ["R02"]

    fake_resp_answers = await client.post(
        f"/api/v1/projects/{pid_note_only}/dialogs/{rp_dlg_note_only}/messages",
        headers=_headers(tok_note_only),
        json={
            "client_message_id": "cm-fake-resp-answers",
            "content": "Придумай ответы респондентов",
            "mode": "research_plan",
        },
    )
    assert fake_resp_answers.status_code == 200
    assert fake_resp_answers.json()["assistant_message"]["draft"] is None

    # 36. Гонка при F5/повторе: 1-я предпроверка не увидела running-ход, а перед 429 дочитывает 409.
    import contextlib as _cl
    from typing import Any as _Any

    import app.services.trainer as trainer_mod_race

    race_token, race_pid = await _register_and_create_project(client, email="race_409@example.com")
    race_dlg = (
        await client.get(
            f"/api/v1/projects/{race_pid}/modules/ikr/dialog",
            headers=_headers(race_token),
        )
    ).json()["id"]
    async with app.state.session_factory() as race_s:
        race_uid = await race_s.scalar(select(User.id).where(User.email == "race_409@example.com"))
        assert race_uid is not None

    other_race_dlg = (
        await client.post(
            f"/api/v1/projects/{race_pid}/dialogs",
            headers=_headers(race_token),
            json={"module_type": "ikr", "title": "Второй диалог для блокировки хода"},
        )
    ).json()["id"]

    async with begin_immediate(app.state.session_factory) as race_w:
        race_msg = Message(
            dialog_id=race_dlg,
            author_user_id=race_uid,
            role="user",
            mode="ikr",
            content="Гонка F5",
            meta_json={"active_field": None, "material_ids": []},
            client_message_id="cm-race-repeat",
        )
        race_w.add(race_msg)
        race_w.add(
            AgentRun(
                turn_id="turn-race-repeat",
                project_id=race_pid,
                dialog_id=race_dlg,
                owner_id=race_uid,
                client_message_id="cm-race-repeat",
                attempt_no=1,
                active_stage="ikr",
                provider="mock",
                model_id="mock-trainer-v2",
                prompt_version="v2",
                status="running",
            )
        )

    orig_recheck = trainer_mod_race._inspect_client_turn
    recheck_calls = 0

    async def _miss_first_see_second(*args: _Any, **kwargs: _Any) -> _Any:
        nonlocal recheck_calls
        recheck_calls += 1
        if recheck_calls == 1:
            return trainer_mod_race._TurnLookupResult(status="absent")
        return await orig_recheck(*args, **kwargs)

    trainer_mod_race._inspect_client_turn = _miss_first_see_second  # type: ignore[assignment]
    race_started = asyncio.Event()
    race_release = asyncio.Event()

    class _RaceSlow(MockLLMProvider):
        async def complete(
            self,
            request: ChatCompletionRequest,
            *,
            deadline: float,
            before_physical_send: BeforePhysicalSendHook | None = None,
            on_completions_http: OnCompletionsHttpHook | None = None,
        ) -> ChatCompletionResponse:
            race_started.set()
            await race_release.wait()
            return await super().complete(
                request,
                deadline=deadline,
                before_physical_send=before_physical_send,
                on_completions_http=on_completions_http,
            )

    app.state.llm_provider = _RaceSlow()
    holder_task = asyncio.create_task(
        client.post(
            f"/api/v1/projects/{race_pid}/dialogs/{other_race_dlg}/messages",
            headers=_headers(race_token),
            json={"client_message_id": "cm-holder", "content": "ИКР 1", "mode": "ikr"},
        )
    )
    try:
        await race_started.wait()
        race_retry = await client.post(
            f"/api/v1/projects/{race_pid}/dialogs/{race_dlg}/messages",
            headers=_headers(race_token),
            json={"client_message_id": "cm-race-repeat", "content": "Гонка F5", "mode": "ikr"},
        )
        assert race_retry.status_code == 409
        assert (
            ErrorResponse.model_validate(race_retry.json()).error.code == "GENERATION_IN_PROGRESS"
        )
        assert recheck_calls >= 2
    finally:
        trainer_mod_race._inspect_client_turn = orig_recheck
        race_release.set()
        with _cl.suppress(Exception):
            await holder_task
        app.state.llm_provider = MockLLMProvider()

    # 37. «Сгенерируй вопросы на основе результатов интервью» без кода читает R02,
    # и «Придумай гипотезы по результатам интервью» также опирается на R02.
    q_implicit_r02 = await client.post(
        f"/api/v1/projects/{pid_note_only}/dialogs/{rp_dlg_note_only}/messages",
        headers=_headers(tok_note_only),
        json={
            "client_message_id": "cm-gen-q-implicit-r02",
            "content": "Сгенерируй вопросы на основе результатов интервью",
            "mode": "research_plan",
        },
    )
    assert q_implicit_r02.status_code == 200
    q_imp_msg = q_implicit_r02.json()["assistant_message"]
    assert q_imp_msg["draft"] is not None
    assert q_imp_msg["draft"]["target_field"] == "research_questions"
    assert q_imp_msg["cited_source_ids"] == ["R02"]

    hyp_by_r02 = await client.post(
        f"/api/v1/projects/{pid_note_only}/dialogs/{rp_dlg_note_only}/messages",
        headers=_headers(tok_note_only),
        json={
            "client_message_id": "cm-hyp-by-implicit-r02",
            "content": "Придумай гипотезы по результатам интервью",
            "mode": "research_plan",
        },
    )
    assert hyp_by_r02.status_code == 200
    hyp_imp_msg = hyp_by_r02.json()["assistant_message"]
    assert hyp_imp_msg["draft"] is not None
    assert hyp_imp_msg["cited_source_ids"] == ["R02"]

    # 38. Пустые элементы (и с допустимыми status) в research_plan не дают done.
    from app.schemas.artifact import compute_artifact_status

    blank_rp = {
        "goals": [""],
        "research_questions": ["   "],
        "hypotheses": [
            {
                "statement": "",
                "verification_method": "",
                "success_criterion": "",
                "status": "unverified",
            }
        ],
        "target_audience": {"segment": ""},
        "action_plan": [{"action": "", "deadline": "", "owner": "", "status": "plan"}],
        "expected_results": "",
    }
    assert compute_artifact_status("research_plan", blank_rp) == "not_started"

    partial_with_blank_status_rp = {
        "goals": ["Проверить спрос на автоконтроль подписок"],
        "research_questions": ["Как пользователи находят забытые списания?"],
        "hypotheses": blank_rp["hypotheses"],
        "target_audience": "Владельцы 2+ подписок",
        "action_plan": blank_rp["action_plan"],
        "expected_results": "Список приоритетных сценариев",
    }
    assert compute_artifact_status("research_plan", partial_with_blank_status_rp) == "in_progress"

    # 38a. Критерий done/in_progress для research_plan (92:212) при пустых/заполненных гипотезах.
    filled_hypothesis = {
        "statement": "Студенты теряют >= 300 ₽ в месяц на забытых подписках",
        "verification_method": "Глубинное интервью",
        "success_criterion": "Подтверждено у >= 60% респондентов",
        "status": "unverified",
    }
    done_rp_no_hypotheses = {
        "goals": ["Выявить причины забытых списаний"],
        "research_questions": ["Как пользователи замечают лишние списания?"],
        "hypotheses": [],
        "target_audience": "Студенты 18–23 лет",
        "action_plan": [
            {
                "action": "Провести 5 интервью",
                "deadline": "10 дек.",
                "owner": "Аналитик",
                "status": "plan",
            }
        ],
        "expected_results": "Список сценариев и болей для MVP",
    }
    assert compute_artifact_status("research_plan", done_rp_no_hypotheses) == "done"

    rp_with_single_blank_stub = {
        **done_rp_no_hypotheses,
        "hypotheses": blank_rp["hypotheses"],
    }
    assert compute_artifact_status("research_plan", rp_with_single_blank_stub) == "in_progress"

    rp_with_filled_and_blank_stub = {
        **done_rp_no_hypotheses,
        "hypotheses": [filled_hypothesis, blank_rp["hypotheses"][0]],
    }
    assert compute_artifact_status("research_plan", rp_with_filled_and_blank_stub) == "in_progress"

    # 39. «Не сочиняй результаты интервью; проанализируй интервью R02» читает R02.
    negated_fab = await client.post(
        f"/api/v1/projects/{pid_note_only}/dialogs/{rp_dlg_note_only}/messages",
        headers=_headers(tok_note_only),
        json={
            "client_message_id": "cm-negated-fab-r02",
            "content": "Не сочиняй результаты интервью; проанализируй интервью R02",
            "mode": "research_plan",
        },
    )
    assert negated_fab.status_code == 200
    neg_msg = negated_fab.json()["assistant_message"]
    assert neg_msg["draft"] is not None
    assert neg_msg["cited_source_ids"] == ["R02"]


async def test_mark_run_failed_respects_timeout_under_real_sqlite_lock(
    tmp_path: Path,
) -> None:
    """Проверяет SQLite busy_timeout, отмену при сбросе PRAGMA и cleanup дедлайн."""
    import sqlite3
    import time
    from typing import Any

    import pytest
    from sqlalchemy import text

    import app.services.trainer as trainer_mod
    from app.storage.database import create_engine_and_factory, init_db

    db_file = tmp_path / "real-lock.sqlite"
    engine, session_factory = create_engine_and_factory(f"sqlite+aiosqlite:///{db_file.as_posix()}")
    await init_db(engine)

    raw_conn = sqlite3.connect(db_file, isolation_level=None)
    try:
        raw_conn.execute("BEGIN IMMEDIATE;")
        started = time.monotonic()
        await trainer_mod._mark_run_failed(
            session_factory,
            "turn-real-lock",
            "LLM_TIMEOUT",
            50,
            timeout_s=0.05,
        )
        elapsed = time.monotonic() - started
        assert elapsed < 0.5
    finally:
        raw_conn.execute("ROLLBACK;")
        raw_conn.close()

    try:
        # Запись через закреплённое соединение с busy_timeout_ms фиксирует данные и сбрасывает 5000.
        async with begin_immediate(session_factory, max_attempts=1, busy_timeout_ms=150) as session:
            session.add(
                User(
                    id="u-pinned",
                    name="Pinned",
                    email="pinned@example.com",
                    password_hash="hash-placeholder",
                )
            )
        async with session_factory() as s1, session_factory() as s2:
            b1 = await s1.scalar(text("PRAGMA busy_timeout;"))
            b2 = await s2.scalar(text("PRAGMA busy_timeout;"))
            assert b1 == 5000 and b2 == 5000
            persisted = await s1.scalar(select(User.id).where(User.id == "u-pinned"))
            assert persisted == "u-pinned"

        # 28. Отмена при сбросе PRAGMA в finally не подавляется и даёт TimeoutError.
        from sqlalchemy.ext.asyncio import AsyncEngine, async_sessionmaker

        class _SlowResetConnProxy:
            def __init__(self, inner: Any) -> None:
                self._inner = inner

            def __getattr__(self, name: str) -> Any:
                return getattr(self._inner, name)

            async def execution_options(self, **kwargs: Any) -> Any:
                ac_conn = await self._inner.execution_options(**kwargs)

                class _AcProxy:
                    def __getattr__(self, name: str) -> Any:
                        return getattr(ac_conn, name)

                    async def execute(self, stmt: Any, *args: Any, **kw: Any) -> Any:
                        if "busy_timeout=5000" in str(stmt):
                            await asyncio.sleep(0.2)
                        return await ac_conn.execute(stmt, *args, **kw)

                return _AcProxy()

        class _SlowResetConnectCtx:
            def __init__(self, ctx: Any) -> None:
                self._ctx = ctx

            async def __aenter__(self) -> Any:
                return _SlowResetConnProxy(await self._ctx.__aenter__())

            async def __aexit__(self, exc_type: Any, exc: Any, tb: Any) -> Any:
                return await self._ctx.__aexit__(exc_type, exc, tb)

        class _SlowResetEngine(AsyncEngine):
            def connect(self) -> Any:
                return _SlowResetConnectCtx(super().connect())

        slow_engine = _SlowResetEngine(engine.sync_engine)
        slow_factory = async_sessionmaker(slow_engine, expire_on_commit=False, autoflush=False)
        with pytest.raises(TimeoutError):
            async with asyncio.timeout(0.05):
                async with begin_immediate(slow_factory, max_attempts=1, busy_timeout_ms=150) as _:
                    pass

        # Соединение было инвалидировано; пул выдаёт чистое соединение с busy_timeout=5000.
        async with session_factory() as after_cancel_session:
            assert await after_cancel_session.scalar(text("PRAGMA busy_timeout;")) == 5000
    finally:
        await engine.dispose()

    assert trainer_mod._cleanup_timeout_s(60.0, time.monotonic() - 100.0) == 0.05
    assert 0.4 < trainer_mod._cleanup_timeout_s(1.0, time.monotonic() - 0.5) <= 0.55


async def test_mock_provider_uses_custom_project_title() -> None:
    """Проверяет подстановку названия текущего проекта в ответах MockLLMProvider."""
    provider = MockLLMProvider()
    deadline = asyncio.get_running_loop().time() + 10.0
    req_general = LLMRequest(
        project_id="p-custom",
        dialog_id="d-custom",
        mode="general",
        user_message="С чего начать?",
        project_title="Учебный трекер",
    )
    res_general = await provider.complete(
        ChatCompletionRequest(
            messages=build_initial_messages(req_general),
            session_id="p-custom:d-custom",
            function_call="auto",
        ),
        deadline=deadline,
    )
    assert res_general.text is not None
    data_general = json.loads(res_general.text)
    assert "Учебный трекер" in data_general["reply"]
    assert "Сканер подписок" not in data_general["reply"]

    req_smarter = LLMRequest(
        project_id="p-custom",
        dialog_id="d-custom",
        mode="smarter",
        user_message="Уточни цель",
        active_field="measurable",
        project_title="Учебный трекер",
    )
    res_smarter = await provider.complete(
        ChatCompletionRequest(
            messages=build_initial_messages(req_smarter),
            session_id="p-custom:d-custom",
            function_call="auto",
        ),
        deadline=deadline,
    )
    assert res_smarter.text is not None
    data_smarter = json.loads(res_smarter.text)
    assert "Учебный трекер" in data_smarter["reply"]


async def test_send_message_task_cancellation_marks_run_cancelled(
    app_client_factory: ClientOpener,
) -> None:
    """При внешней отмене задачи хода в LLM run переводится в failed (LLM_CANCELLED)."""

    class _CancelAwaitProvider(MockLLMProvider):
        def __init__(self) -> None:
            self.entered = asyncio.Event()

        async def complete(
            self,
            request: ChatCompletionRequest,
            *,
            deadline: float,
            before_physical_send: BeforePhysicalSendHook | None = None,
            on_completions_http: OnCompletionsHttpHook | None = None,
        ) -> ChatCompletionResponse:
            if before_physical_send is not None:
                before_physical_send(request, False)
            self.entered.set()
            await asyncio.sleep(5)
            raise AssertionError("Не должно достигаться")

    provider = _CancelAwaitProvider()
    async with app_client_factory(db_name="cancel-run.sqlite") as (test_app, test_client):
        test_app.state.llm_provider = provider
        token, project_id = await _register_and_create_project(
            test_client, email="cncl@example.com"
        )
        dlg = await test_client.post(
            f"/api/v1/projects/{project_id}/dialogs",
            headers=_headers(token),
            json={"module_type": None},
        )
        dialog_id = dlg.json()["id"]

        task = asyncio.create_task(
            test_client.post(
                f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
                headers=_headers(token),
                json={
                    "client_message_id": "cm-cancel-task",
                    "content": "Отмени меня",
                    "mode": "general",
                },
            )
        )
        try:
            await asyncio.wait_for(provider.entered.wait(), timeout=5.0)
            task.cancel()
            with pytest.raises(asyncio.CancelledError):
                await task
        finally:
            if not task.done():
                task.cancel()
            await asyncio.gather(task, return_exceptions=True)

        async with test_app.state.session_factory() as session:
            run = await session.scalar(
                select(AgentRun).where(
                    AgentRun.dialog_id == dialog_id,
                    AgentRun.client_message_id == "cm-cancel-task",
                )
            )
            assert run is not None
            assert run.status == "failed"
            assert run.error_code == "LLM_CANCELLED"


async def test_mark_run_failed_db_error_does_not_mask_timeout(
    app_client_factory: ClientOpener,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Сбой БД при cleanup не должен затирать исходный 504 LLM_TIMEOUT кодом 500."""
    import app.services.trainer as trainer_mod

    class _TimeoutProvider(MockLLMProvider):
        async def complete(
            self,
            request: ChatCompletionRequest,
            *,
            deadline: float,
            before_physical_send: BeforePhysicalSendHook | None = None,
            on_completions_http: OnCompletionsHttpHook | None = None,
        ) -> ChatCompletionResponse:
            if before_physical_send is not None:
                before_physical_send(request, False)
            raise TimeoutError("simulated timeout")

    async with app_client_factory(db_name="cleanup-err.sqlite") as (test_app, test_client):
        test_app.state.llm_provider = _TimeoutProvider()
        token, project_id = await _register_and_create_project(
            test_client, email="clnerr@example.com"
        )
        dlg = await test_client.post(
            f"/api/v1/projects/{project_id}/dialogs",
            headers=_headers(token),
            json={"module_type": None},
        )
        dialog_id = dlg.json()["id"]

        orig_begin_immediate = trainer_mod.begin_immediate
        call_count = 0

        def _fail_second_call(*args: Any, **kwargs: Any) -> Any:
            nonlocal call_count
            call_count += 1
            if call_count >= 2:
                raise RuntimeError("simulated cleanup pool error")
            return orig_begin_immediate(*args, **kwargs)

        monkeypatch.setattr(trainer_mod, "begin_immediate", _fail_second_call)
        resp = await test_client.post(
            f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
            headers=_headers(token),
            json={
                "client_message_id": "cm-cleanup-err",
                "content": "Таймаут с поломкой cleanup",
                "mode": "general",
            },
        )
        assert resp.status_code == 504
        assert ErrorResponse.model_validate(resp.json()).error.code == "LLM_TIMEOUT"


async def test_dismiss_after_apply_returns_draft_stale(client: AsyncClient) -> None:
    """Отклонение уже применённого черновика возвращает 409 DRAFT_STALE."""
    token, project_id = await _register_and_create_project(
        client, email="dismiss-applied@example.com"
    )
    dlg_resp = await client.get(
        f"/api/v1/projects/{project_id}/modules/smarter/dialog",
        headers=_headers(token),
    )
    dialog_id = dlg_resp.json()["id"]

    msg_resp = await client.post(
        f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
        headers=_headers(token),
        json={
            "client_message_id": "cm-dismiss-applied",
            "content": "Предложи измеримость",
            "mode": "smarter",
            "active_field": "measurable",
        },
    )
    assert msg_resp.status_code == 200
    draft_id = msg_resp.json()["assistant_message"]["draft"]["id"]

    applied = await client.post(
        f"/api/v1/projects/{project_id}/drafts/{draft_id}/apply",
        headers=_headers(token),
    )
    assert applied.status_code == 200

    dismissed = await client.post(
        f"/api/v1/projects/{project_id}/drafts/{draft_id}/dismiss",
        headers=_headers(token),
    )
    assert dismissed.status_code == 409
    assert ErrorResponse.model_validate(dismissed.json()).error.code == "DRAFT_STALE"


async def test_apply_draft_full_scope_e2e(app_client_factory: ClientOpener) -> None:
    """Проверяет сквозной цикл черновика scope=full с target_field=None и apply_draft."""

    class _FullDraftProvider(MockLLMProvider):
        async def complete(
            self,
            request: ChatCompletionRequest,
            *,
            deadline: float,
            before_physical_send: BeforePhysicalSendHook | None = None,
            on_completions_http: OnCompletionsHttpHook | None = None,
        ) -> ChatCompletionResponse:
            if before_physical_send is not None:
                before_physical_send(request, False)
            payload = {
                "mode": "ikr",
                "reply": "Сформировал полный черновик трёх уровней ИКР.",
                "questions": ["Подходит ли формулировка?"],
                "quick_replies": ["Сохранить"],
                "cited_source_ids": [],
                "evidence_quotes": [],
                "draft": {
                    "artifact_type": "ikr",
                    "scope": "full",
                    "target_field": None,
                    "target_label": None,
                    "summary": "Полное заполнение ИКР",
                    "patch": {
                        "level_1_self_service": "Сервис сам находит регулярные списания.",
                        "level_2_no_system": "Выписка подсвечивает подписки без сервиса.",
                        "level_3_no_need": "Банк предупреждает до списания автоматически.",
                        "funnel_levels": [{"order": 1, "text": "Автопоиск"}],
                    },
                },
            }
            return ChatCompletionResponse(
                finish_reason="stop",
                model_id="mock-full",
                text=json.dumps(payload, ensure_ascii=False),
            )

    async with app_client_factory(db_name="full-scope.sqlite") as (test_app, test_client):
        test_app.state.llm_provider = _FullDraftProvider()
        token, project_id = await _register_and_create_project(
            test_client, email="full@example.com"
        )
        dlg_resp = await test_client.get(
            f"/api/v1/projects/{project_id}/modules/ikr/dialog",
            headers=_headers(token),
        )
        dialog_id = dlg_resp.json()["id"]

        msg_resp = await test_client.post(
            f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
            headers=_headers(token),
            json={
                "client_message_id": "cm-full-scope",
                "content": "Заполни ИКР целиком",
                "mode": "ikr",
            },
        )
        assert msg_resp.status_code == 200
        draft_out = msg_resp.json()["assistant_message"]["draft"]
        assert draft_out["scope"] == "full"
        assert draft_out["target_field"] is None

        apply_resp = await test_client.post(
            f"/api/v1/projects/{project_id}/drafts/{draft_out['id']}/apply",
            headers=_headers(token),
        )
        assert apply_resp.status_code == 200
        assert apply_resp.json()["artifact_version"] == 1

        ikr_after = await test_client.get(
            f"/api/v1/projects/{project_id}/artifacts/ikr",
            headers=_headers(token),
        )
        assert ikr_after.status_code == 200
        assert ikr_after.json()["status"] == "done"
        assert ikr_after.json()["version"] == 1
        assert ikr_after.json()["data"]["level_3_no_need"] == (
            "Банк предупреждает до списания автоматически."
        )


async def test_canvas_put_messages_apply_and_draft_stale(client: AsyncClient) -> None:
    """Проверяет Lean Canvas (92:422): PUT, messages, сохранение ID, apply, DRAFT_STALE и done."""
    token, project_id = await _register_and_create_project(client, email="canvas-e2e@example.com")

    empty_canvas = await client.get(
        f"/api/v1/projects/{project_id}/artifacts/canvas",
        headers=_headers(token),
    )
    assert empty_canvas.status_code == 200
    assert empty_canvas.json()["status"] == "not_started"
    assert empty_canvas.json()["version"] == 0

    initial_problems = [
        {"id": "c_p1", "text": "Забытые платные подписки"},
        {"id": "c_p2", "text": "Скрытые автосписания"},
    ]
    put_v1 = await client.put(
        f"/api/v1/projects/{project_id}/artifacts/canvas",
        headers=_headers(token),
        json={"expected_version": 0, "data": {"problem": initial_problems}},
    )
    assert put_v1.status_code == 200
    assert put_v1.json()["version"] == 1
    assert put_v1.json()["status"] == "in_progress"

    dlg_resp = await client.get(
        f"/api/v1/projects/{project_id}/modules/canvas/dialog",
        headers=_headers(token),
    )
    assert dlg_resp.status_code == 200
    dialog_id = dlg_resp.json()["id"]

    msg_problem = await client.post(
        f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
        headers=_headers(token),
        json={
            "client_message_id": "cm-canvas-problem-1",
            "content": (
                "Добавь ещё одну проблему в блок problem Lean Canvas, сохранив существующие пункты"
            ),
            "mode": "canvas",
            "active_field": "problem",
        },
    )
    assert msg_problem.status_code == 200
    draft_problem = msg_problem.json()["assistant_message"]["draft"]
    assert draft_problem is not None
    assert draft_problem["artifact_type"] == "canvas"
    assert draft_problem["scope"] == "field"
    assert draft_problem["target_field"] == "problem"
    patch_problems = draft_problem["patch"]["problem"]
    assert patch_problems[:2] == initial_problems
    assert len(patch_problems) == 3
    assert patch_problems[2]["id"] not in {"c_p1", "c_p2"}
    assert patch_problems[2]["text"].strip()

    apply_v2 = await client.post(
        f"/api/v1/projects/{project_id}/drafts/{draft_problem['id']}/apply",
        headers=_headers(token),
    )
    assert apply_v2.status_code == 200
    assert apply_v2.json()["artifact_version"] == 2
    assert len(apply_v2.json()["updated_data"]["problem"]) == 3

    # Конфликт устаревшего черновика при параллельной ручной правке PUT.
    msg_solution = await client.post(
        f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
        headers=_headers(token),
        json={
            "client_message_id": "cm-canvas-solution-stale",
            "content": "Предложи решение для блока solution",
            "mode": "canvas",
            "active_field": "solution",
        },
    )
    assert msg_solution.status_code == 200
    stale_draft_id = msg_solution.json()["assistant_message"]["draft"]["id"]

    canvas_data_v2 = apply_v2.json()["updated_data"]
    canvas_data_v2["solution"] = [{"id": "c_s1", "text": "Автопоиск подписок в выписке"}]
    put_v3 = await client.put(
        f"/api/v1/projects/{project_id}/artifacts/canvas",
        headers=_headers(token),
        json={"expected_version": 2, "data": canvas_data_v2},
    )
    assert put_v3.status_code == 200
    assert put_v3.json()["version"] == 3

    stale_apply = await client.post(
        f"/api/v1/projects/{project_id}/drafts/{stale_draft_id}/apply",
        headers=_headers(token),
    )
    assert stale_apply.status_code == 409
    assert ErrorResponse.model_validate(stale_apply.json()).error.code == "DRAFT_STALE"

    # Заполнение всех 9 блоков переводит Lean Canvas в статус done.
    full_canvas = {
        **put_v3.json()["data"],
        "key_metrics": [{"id": "c_km1", "text": "Доля обнаруженных подписок >= 90%"}],
        "uvp": [{"id": "c_uvp1", "text": "Контроль всех подписок за 1 минуту"}],
        "unfair_advantage": [{"id": "c_ua1", "text": "База паттернов банковских мерчантов"}],
        "channels": [{"id": "c_ch1", "text": "Студенческие чаты и Telegram"}],
        "customer_segments": [{"id": "c_cs1", "text": "Студенты 18–23 лет с 3+ подписками"}],
        "cost_structure": [{"id": "c_cost1", "text": "Облачный сервер и LLM API"}],
        "revenue_streams": [{"id": "c_rev1", "text": "Freemium-подписка 149 ₽/мес"}],
    }
    put_done = await client.put(
        f"/api/v1/projects/{project_id}/artifacts/canvas",
        headers=_headers(token),
        json={"expected_version": 3, "data": full_canvas},
    )
    assert put_done.status_code == 200
    assert put_done.json()["status"] == "done"


async def test_story_map_put_messages_apply_and_draft_stale(client: AsyncClient) -> None:
    """Проверяет User Story Map (92:632): PUT, 3-уровневый diff-guard, apply и DRAFT_STALE."""
    token, project_id = await _register_and_create_project(client, email="usm-e2e@example.com")

    initial_roles = [
        {
            "id": "r1",
            "name": "Студент с подписками",
            "goals": [
                {
                    "id": "g1",
                    "title": "Найти лишние списания",
                    "tasks": [
                        {
                            "id": "t1",
                            "title": "Загрузить выписку",
                            "short_description": "Импорт CSV",
                            "description": "Пользователь загружает выписку за месяц.",
                            "expected_result": "Выписка загружена в систему.",
                        }
                    ],
                }
            ],
        }
    ]
    put_v1 = await client.put(
        f"/api/v1/projects/{project_id}/artifacts/story_map",
        headers=_headers(token),
        json={"expected_version": 0, "data": {"roles": initial_roles}},
    )
    assert put_v1.status_code == 200
    assert put_v1.json()["version"] == 1
    assert put_v1.json()["status"] == "done"

    dlg_resp = await client.get(
        f"/api/v1/projects/{project_id}/modules/story_map/dialog",
        headers=_headers(token),
    )
    assert dlg_resp.status_code == 200
    dialog_id = dlg_resp.json()["id"]

    msg_task = await client.post(
        f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
        headers=_headers(token),
        json={
            "client_message_id": "cm-usm-add-task",
            "content": "Добавь следующую задачу пользователя в User Story Map",
            "mode": "story_map",
            "active_field": "roles",
        },
    )
    assert msg_task.status_code == 200
    draft_usm = msg_task.json()["assistant_message"]["draft"]
    assert draft_usm is not None
    assert draft_usm["artifact_type"] == "story_map"
    assert draft_usm["scope"] == "field"
    assert draft_usm["target_field"] == "roles"
    patched_roles = draft_usm["patch"]["roles"]
    assert patched_roles[0]["id"] == "r1"
    assert patched_roles[0]["goals"][0]["id"] == "g1"
    assert patched_roles[0]["goals"][0]["tasks"][0] == initial_roles[0]["goals"][0]["tasks"][0]
    assert len(patched_roles[0]["goals"][0]["tasks"]) == 2
    assert patched_roles[0]["goals"][0]["tasks"][1]["id"] != "t1"

    apply_v2 = await client.post(
        f"/api/v1/projects/{project_id}/drafts/{draft_usm['id']}/apply",
        headers=_headers(token),
    )
    assert apply_v2.status_code == 200
    assert apply_v2.json()["artifact_version"] == 2
    assert len(apply_v2.json()["updated_data"]["roles"][0]["goals"][0]["tasks"]) == 2

    # Черновик становится stale после ручного PUT.
    msg_stale = await client.post(
        f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
        headers=_headers(token),
        json={
            "client_message_id": "cm-usm-stale",
            "content": "Добавь ещё задачу для цели",
            "mode": "story_map",
            "active_field": "roles",
        },
    )
    assert msg_stale.status_code == 200
    stale_id = msg_stale.json()["assistant_message"]["draft"]["id"]

    updated_roles = apply_v2.json()["updated_data"]["roles"]
    updated_roles[0]["name"] = "Студент с тремя картами"
    put_v3 = await client.put(
        f"/api/v1/projects/{project_id}/artifacts/story_map",
        headers=_headers(token),
        json={"expected_version": 2, "data": {"roles": updated_roles}},
    )
    assert put_v3.status_code == 200

    stale_resp = await client.post(
        f"/api/v1/projects/{project_id}/drafts/{stale_id}/apply",
        headers=_headers(token),
    )
    assert stale_resp.status_code == 409
    assert ErrorResponse.model_validate(stale_resp.json()).error.code == "DRAFT_STALE"


async def test_research_analysis_multisource_survey_planned_and_draft_stale(
    client: AsyncClient,
) -> None:
    """Проверяет research_analysis: M01+R02, survey, planned, apply и DRAFT_STALE."""
    token, project_id = await _register_and_create_project(client, email="ra-e2e@example.com")

    m01_text = "Студент вручную проверяет списания по выписке раз в месяц и тратит около 10 минут."
    r02_text = (
        "Респондент 2 подтверждает, что забывает отменить пробные подписки "
        "после бесплатного периода."
    )
    m01 = await client.post(
        f"/api/v1/projects/{project_id}/materials",
        headers=_headers(token),
        json={"title": "Заметка по выписке", "kind": "note", "content": m01_text},
    )
    assert m01.status_code == 201 and m01.json()["code"] == "M01"

    r02 = await client.post(
        f"/api/v1/projects/{project_id}/materials",
        headers=_headers(token),
        json={"title": "Интервью со студентом", "kind": "interview", "content": r02_text},
    )
    assert r02.status_code == 201 and r02.json()["code"] == "R02"

    r03_planned = await client.post(
        f"/api/v1/projects/{project_id}/materials",
        headers=_headers(token),
        json={
            "title": "Запланированный опрос",
            "kind": "survey",
            "status": "planned",
            "content": "",
        },
    )
    assert r03_planned.status_code == 201 and r03_planned.json()["code"] == "R03"

    dlg_resp = await client.get(
        f"/api/v1/projects/{project_id}/modules/research_analysis/dialog",
        headers=_headers(token),
    )
    assert dlg_resp.status_code == 200
    dialog_id = dlg_resp.json()["id"]

    # 1. Запрос синтеза по M01 и R02 (без явного material_ids) вызывает get_materials для обоих.
    synth_resp = await client.post(
        f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
        headers=_headers(token),
        json={
            "client_message_id": "cm-ra-multisource",
            "content": (
                "Проанализируй проведённые материалы M01 и R02 и сформируй выводы исследования"
            ),
            "mode": "research_analysis",
        },
    )
    assert synth_resp.status_code == 200
    msg_out = synth_resp.json()["assistant_message"]
    assert set(msg_out["cited_source_ids"]) == {"M01", "R02"}
    quotes_by_id = {q["source_id"]: q["quote"] for q in msg_out["evidence_quotes"]}
    assert set(quotes_by_id.keys()) == {"M01", "R02"}
    assert quotes_by_id["M01"] in m01_text
    assert quotes_by_id["R02"] in r02_text
    tool_steps = [
        s
        for s in msg_out["agent_steps"]
        if s["type"] == "tool_result" and s["tool_name"] == "get_materials"
    ]
    assert len(tool_steps) == 1
    assert set(tool_steps[0]["source_codes"]) == {"M01", "R02"}

    draft_ra = msg_out["draft"]
    assert draft_ra is not None
    assert draft_ra["artifact_type"] == "research_analysis"
    assert draft_ra["scope"] == "full"
    assert draft_ra["target_field"] is None
    assert set(draft_ra["patch"].keys()) >= {
        "summary",
        "findings",
        "hypothesis_verdicts",
        "next_actions",
    }
    finding_codes = {
        code for item in draft_ra["patch"]["findings"] for code in item["cited_source_ids"]
    }
    assert finding_codes == {"M01", "R02"}

    # 2. Запрос к запланированному R03 никогда не создаёт фейковую цитату и не выдаёт черновик.
    planned_resp = await client.post(
        f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
        headers=_headers(token),
        json={
            "client_message_id": "cm-ra-planned-r03",
            "content": "Сделай выводы по R03",
            "mode": "research_analysis",
        },
    )
    assert planned_resp.status_code == 200
    planned_msg = planned_resp.json()["assistant_message"]
    assert planned_msg["draft"] is None
    assert planned_msg["cited_source_ids"] == []
    assert planned_msg["evidence_quotes"] == []
    assert "без текста" not in planned_msg["reply"]

    # 3. Применение full-черновика и проверка DRAFT_STALE.
    apply_v1 = await client.post(
        f"/api/v1/projects/{project_id}/drafts/{draft_ra['id']}/apply",
        headers=_headers(token),
    )
    assert apply_v1.status_code == 200
    assert apply_v1.json()["artifact_version"] == 1

    ra_after = await client.get(
        f"/api/v1/projects/{project_id}/artifacts/research_analysis",
        headers=_headers(token),
    )
    assert ra_after.status_code == 200
    assert ra_after.json()["status"] == "done"

    # Добавляем проведённый опрос (kind="survey") и проверяем неявный поиск по опросу.
    r04_text = "68% участников опроса ответили, что забывали отменить пробную подписку."
    r04 = await client.post(
        f"/api/v1/projects/{project_id}/materials",
        headers=_headers(token),
        json={"title": "Массовый опрос", "kind": "survey", "content": r04_text},
    )
    assert r04.status_code == 201 and r04.json()["code"] == "R04"

    survey_resp = await client.post(
        f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
        headers=_headers(token),
        json={
            "client_message_id": "cm-ra-survey",
            "content": "Добавь вывод по результатам опроса",
            "mode": "research_analysis",
            "active_field": "findings",
        },
    )
    assert survey_resp.status_code == 200
    survey_msg = survey_resp.json()["assistant_message"]
    assert survey_msg["cited_source_ids"] == ["R04"]
    assert survey_msg["evidence_quotes"][0]["quote"] in r04_text
    assert survey_msg["draft"] is not None
    stale_ra_draft_id = survey_msg["draft"]["id"]

    # Обновляем артефакт через PUT и убеждаемся, что pending-черновик даёт 409 DRAFT_STALE.
    ra_v1_data = ra_after.json()["data"]
    ra_v1_data["summary"] = "Обновлённое вручную резюме исследования"
    put_v2 = await client.put(
        f"/api/v1/projects/{project_id}/artifacts/research_analysis",
        headers=_headers(token),
        json={"expected_version": 1, "data": ra_v1_data},
    )
    assert put_v2.status_code == 200

    stale_ra_apply = await client.post(
        f"/api/v1/projects/{project_id}/drafts/{stale_ra_draft_id}/apply",
        headers=_headers(token),
    )
    assert stale_ra_apply.status_code == 409
    assert ErrorResponse.model_validate(stale_ra_apply.json()).error.code == "DRAFT_STALE"


async def test_repeated_research_analysis_after_apply_does_not_duplicate_finding(
    client: AsyncClient,
) -> None:
    """Повтор анализа источника сохраняет цитату и не дублирует прежний вывод."""
    token, project_id = await _register_and_create_project(client, email="ra-repeat@example.com")
    material = await client.post(
        f"/api/v1/projects/{project_id}/materials",
        headers=_headers(token),
        json={"title": "Заметка", "kind": "note", "content": "Студент проверяет выписку вручную."},
    )
    assert material.status_code == 201
    dialog = await client.get(
        f"/api/v1/projects/{project_id}/modules/research_analysis/dialog", headers=_headers(token)
    )
    assert dialog.status_code == 200
    dialog_id = dialog.json()["id"]
    first_finding_id = None
    for turn in (1, 2):
        response = await client.post(
            f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
            headers=_headers(token),
            json={
                "client_message_id": f"ra-repeat-{turn}",
                "content": "Сделай выводы по M01",
                "mode": "research_analysis",
                "material_ids": ["M01"],
            },
        )
        assert response.status_code == 200
        message = response.json()["assistant_message"]
        assert message["draft"] is not None
        assert message["evidence_quotes"][0]["quote"] in "Студент проверяет выписку вручную."
        applied = await client.post(
            f"/api/v1/projects/{project_id}/drafts/{message['draft']['id']}/apply",
            headers=_headers(token),
            json={"rationale": f"Проверено командой {turn}"},
        )
        assert applied.status_code == 200
        assert applied.json()["rationale"] == f"Проверено командой {turn}"
        findings = applied.json()["updated_data"]["findings"]
        if turn == 1:
            first_finding_id = findings[0]["id"]
        else:
            assert findings[0]["id"] == first_finding_id
    result = await client.get(
        f"/api/v1/projects/{project_id}/artifacts/research_analysis", headers=_headers(token)
    )
    assert result.status_code == 200
    findings = result.json()["data"]["findings"]
    assert len(findings) == 1
    assert findings[0]["cited_source_ids"] == ["M01"]
    history = await client.get(
        f"/api/v1/projects/{project_id}/artifacts/research_analysis/versions",
        headers=_headers(token),
    )
    assert history.status_code == 200
    assert {version["rationale"] for version in history.json()} >= {
        "Проверено командой 1",
        "Проверено командой 2",
    }


def test_research_finding_deduplication_keeps_sources_and_existing_id() -> None:
    from app.services.draft import _deduplicate_new_research_findings

    old = {"id": "f1", "text": "Вывод", "cited_source_ids": ["M01"]}
    new = {"id": "f2", "text": "Вывод", "cited_source_ids": ["M01"]}
    other_source = {"id": "f3", "text": "Вывод", "cited_source_ids": ["R02"]}
    candidate = {"findings": [new, other_source]}
    _deduplicate_new_research_findings(candidate, {"findings": [old]})
    assert candidate["findings"] == [old, other_source]
    changed = {**old, "text": "Уточнённый вывод"}
    candidate = {"findings": [changed, new]}
    _deduplicate_new_research_findings(candidate, {"findings": [old]})
    assert candidate["findings"] == [changed, new]


def test_research_finding_deduplication_handles_whitespace_ids_and_source_order() -> None:
    from app.schemas.artifact import validate_artifact_data
    from app.services.draft import _deduplicate_new_research_findings

    old = {"id": "f1", "text": "Вывод по материалам", "cited_source_ids": ["M01", "R02"]}
    candidate_with_ws = {
        "findings": [
            {"id": " f1 ", "text": "Вывод  по материалам", "cited_source_ids": ["r02", "m01"]},
            {"id": "f2", "text": "Вывод по материалам", "cited_source_ids": ["R02", "M01"]},
            {"id": "f3", "text": "Новый отдельный вывод", "cited_source_ids": ["M02"]},
        ]
    }
    _deduplicate_new_research_findings(candidate_with_ws, {"findings": [old]})
    assert len(candidate_with_ws["findings"]) == 2
    assert [item["id"].strip() for item in candidate_with_ws["findings"]] == ["f1", "f3"]
    validated_ws = validate_artifact_data("research_analysis", candidate_with_ws)
    assert len(validated_ws["findings"]) == 2

    candidate_double_dup = {
        "findings": [
            {"id": "f2", "text": "Вывод по материалам", "cited_source_ids": ["R02", "M01"]},
            {"id": "f3", "text": "Вывод по материалам", "cited_source_ids": ["M01", "R02"]},
        ]
    }
    _deduplicate_new_research_findings(candidate_double_dup, {"findings": [old]})
    assert candidate_double_dup["findings"] == [old]
    validated_dup = validate_artifact_data("research_analysis", candidate_double_dup)
    assert validated_dup["findings"] == [old]


async def test_mock_provider_7_modes_status_planned_and_empty_material() -> None:
    """Проверяет _parse_wire_context (7 режимов, status) и отказ от planned/пустых цитат."""
    provider = MockLLMProvider()
    deadline = asyncio.get_running_loop().time() + 10.0

    for mode in (
        "general",
        "ikr",
        "research_plan",
        "research_analysis",
        "smarter",
        "canvas",
        "story_map",
    ):
        req = LLMRequest(
            project_id="p-modes",
            dialog_id="d-modes",
            mode=mode,  # type: ignore[arg-type]
            user_message="Подскажи следующий шаг",
        )
        wire_req = ChatCompletionRequest(
            messages=build_initial_messages(req),
            session_id="p-modes:d-modes",
            function_call="auto",
        )
        parsed_ctx = _parse_wire_context(wire_req)
        assert parsed_ctx.mode == mode

    # Проверка чтения status="planned" из JSON каталога available_materials (формат w2).
    planned_catalog = [
        {
            "code": "R01",
            "title": "Планируемое интервью",
            "kind": "interview",
            "chars": 120,
            "status": "planned",
        }
    ]
    wire_planned_msg = "\n".join(
        [
            "[УПРАВЛЯЮЩИЕ ПАРАМЕТРЫ ХОДА]",
            "mode: research_analysis",
            "active_field: null",
            'requested_material_ids: ["R01"]',
            "current_artifact_version: 0",
            "stage_instruction: ",
            "project_title:",
            wrap_untrusted_data("project_title", "Тест", nonce="nonce123"),
            "available_materials:",
            wrap_untrusted_data(
                "available_materials",
                json.dumps(planned_catalog, ensure_ascii=False),
                nonce="nonce123",
            ),
            "current_artifact:",
            wrap_untrusted_data("current_artifact", "{}", nonce="nonce123"),
            "user_message:",
            wrap_untrusted_data("user_message", "Проанализируй R01", nonce="nonce123"),
        ]
    )
    planned_req = ChatCompletionRequest(
        messages=[
            {"role": "system", "content": "sys"},
            {"role": "user", "content": wire_planned_msg},
        ],
        session_id="p-modes:planned",
        function_call="auto",
    )
    parsed_planned = _parse_wire_context(planned_req)
    assert parsed_planned.available_materials[0].status == "planned"

    res_planned = await provider.complete(planned_req, deadline=deadline)
    assert res_planned.finish_reason == "stop"
    assert res_planned.text is not None
    payload_planned = json.loads(res_planned.text)
    assert payload_planned["draft"] is None
    assert payload_planned["cited_source_ids"] == []
    assert payload_planned["evidence_quotes"] == []

    # При пустом content из get_materials mock никогда не возвращает «Материал R01 без текста.».
    empty_loaded_req = ChatCompletionRequest(
        messages=[
            {"role": "system", "content": "sys"},
            {
                "role": "user",
                "content": "\n".join(
                    [
                        "[УПРАВЛЯЮЩИЕ ПАРАМЕТРЫ ХОДА]",
                        "mode: research_plan",
                        "active_field: hypotheses",
                        'requested_material_ids: ["R01"]',
                        "current_artifact_version: 0",
                        "stage_instruction: ",
                        "project_title:",
                        wrap_untrusted_data("project_title", "Тест", nonce="nonce456"),
                        "available_materials:",
                        wrap_untrusted_data(
                            "available_materials",
                            json.dumps(
                                [
                                    {
                                        "code": "R01",
                                        "title": "Пустое интервью",
                                        "kind": "interview",
                                        "chars": 10,
                                        "status": "conducted",
                                    }
                                ],
                                ensure_ascii=False,
                            ),
                            nonce="nonce456",
                        ),
                        "current_artifact:",
                        wrap_untrusted_data("current_artifact", "{}", nonce="nonce456"),
                        "user_message:",
                        wrap_untrusted_data(
                            "user_message", "Уточни гипотезу по R01", nonce="nonce456"
                        ),
                    ]
                ),
            },
            {
                "role": "function",
                "name": "get_materials",
                "content": json.dumps(
                    {
                        "materials": [
                            {
                                "code": "R01",
                                "content": wrap_untrusted_data("R01", "   ", nonce="nonce456"),
                            }
                        ]
                    },
                    ensure_ascii=False,
                ),
            },
        ],
        session_id="p-modes:empty",
        function_call="none",
    )
    res_empty = await provider.complete(empty_loaded_req, deadline=deadline)
    assert res_empty.finish_reason == "stop"
    assert res_empty.text is not None
    payload_empty = json.loads(res_empty.text)
    assert payload_empty["draft"] is None
    assert payload_empty["cited_source_ids"] == []
    assert payload_empty["evidence_quotes"] == []
    assert "без текста" not in payload_empty["reply"]


async def test_mock_research_analysis_uses_actual_note_without_subscriptions_template(
    client: AsyncClient,
) -> None:
    """MockLLMProvider для research_analysis опирается на реальную заметку без шаблона подписок."""
    token, project_id = await _register_and_create_project(
        client, email="ra-neutral@example.com", title="Кофе в кампусе"
    )
    m01_text = (
        "Студенты стоят в очереди за кофе на большой перемене по 12 минут и опаздывают на пару."
    )
    m01_resp = await client.post(
        f"/api/v1/projects/{project_id}/materials",
        headers=_headers(token),
        json={"title": "Очередь в буфете", "kind": "note", "content": m01_text},
    )
    assert m01_resp.status_code == 201 and m01_resp.json()["code"] == "M01"

    dlg_resp = await client.get(
        f"/api/v1/projects/{project_id}/modules/research_analysis/dialog",
        headers=_headers(token),
    )
    assert dlg_resp.status_code == 200
    dialog_id = dlg_resp.json()["id"]

    turn1 = await client.post(
        f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
        headers=_headers(token),
        json={
            "client_message_id": "cm-ra-neutral-1",
            "content": "Проанализируй материал M01 и сформируй выводы",
            "mode": "research_analysis",
            "material_ids": ["M01"],
        },
    )
    assert turn1.status_code == 200
    msg1 = turn1.json()["assistant_message"]
    assert msg1["draft"] is not None
    assert msg1["evidence_quotes"][0]["quote"] in m01_text
    patch1 = msg1["draft"]["patch"]
    combined1 = json.dumps(
        {
            "reply": msg1["reply"],
            "summary": patch1["summary"],
            "findings": patch1["findings"],
            "hypothesis_verdicts": patch1["hypothesis_verdicts"],
        },
        ensure_ascii=False,
    ).lower()
    assert "подписк" not in combined1
    assert "списан" not in combined1
    assert "очередь в буфете" in patch1["findings"][0]["text"].lower() or (
        msg1["evidence_quotes"][0]["quote"].lower() in patch1["findings"][0]["text"].lower()
    )

    apply1 = await client.post(
        f"/api/v1/projects/{project_id}/drafts/{msg1['draft']['id']}/apply",
        headers=_headers(token),
    )
    assert apply1.status_code == 200
    first_id = apply1.json()["updated_data"]["findings"][0]["id"]

    m02_text = "Большинство опрошенных готовы оформлять предзаказ напитка за 5 минут до перемены."
    m02_resp = await client.post(
        f"/api/v1/projects/{project_id}/materials",
        headers=_headers(token),
        json={"title": "Предзаказ через бота", "kind": "note", "content": m02_text},
    )
    assert m02_resp.status_code == 201 and m02_resp.json()["code"] == "M02"

    turn2 = await client.post(
        f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
        headers=_headers(token),
        json={
            "client_message_id": "cm-ra-neutral-2",
            "content": "Проанализируй материалы M01 и M02 и обнови выводы",
            "mode": "research_analysis",
            "material_ids": ["M01", "M02"],
        },
    )
    assert turn2.status_code == 200
    msg2 = turn2.json()["assistant_message"]
    assert msg2["draft"] is not None
    quotes2 = {q["source_id"]: q["quote"] for q in msg2["evidence_quotes"]}
    assert quotes2["M01"] in m01_text
    assert quotes2["M02"] in m02_text

    apply2 = await client.post(
        f"/api/v1/projects/{project_id}/drafts/{msg2['draft']['id']}/apply",
        headers=_headers(token),
    )
    assert apply2.status_code == 200
    updated2 = apply2.json()["updated_data"]
    assert [f["id"] for f in updated2["findings"]].count(first_id) == 1
    assert any("M02" in f["cited_source_ids"] for f in updated2["findings"])
    verdicts = updated2["hypothesis_verdicts"]
    assert len({json.dumps(v, sort_keys=True, ensure_ascii=False) for v in verdicts}) == len(
        verdicts
    )
    combined2 = json.dumps(updated2, ensure_ascii=False).lower()
    assert "подписк" not in combined2
    assert "списан" not in combined2

    turn3 = await client.post(
        f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
        headers=_headers(token),
        json={
            "client_message_id": "cm-ra-neutral-3",
            "content": "Сформулируй вердикт по гипотезе на основе M01",
            "mode": "research_analysis",
            "active_field": "hypothesis_verdicts",
            "material_ids": ["M01"],
        },
    )
    assert turn3.status_code == 200
    msg3 = turn3.json()["assistant_message"]
    assert msg3["draft"] is not None
    verdict_patch = json.dumps(msg3["draft"]["patch"], ensure_ascii=False).lower()
    assert "подписк" not in verdict_patch
    assert "очередь в буфете" in verdict_patch or "m01" in verdict_patch


async def test_artifact_versions_contribution_trail_two_members_and_draft_isolation(
    client: AsyncClient,
) -> None:
    """Два участника различают свои вклады; pending/dismissed и посторонние изолированы."""
    reg_a = await client.post(
        "/api/v1/auth/register",
        json={
            "name": "Участник А",
            "email": "contrib-a@example.com",
            "password": "strong-pass-123",
        },
    )
    reg_b = await client.post(
        "/api/v1/auth/register",
        json={
            "name": "Участник Б",
            "email": "contrib-b@example.com",
            "password": "strong-pass-123",
        },
    )
    reg_c = await client.post(
        "/api/v1/auth/register",
        json={
            "name": "Посторонний В",
            "email": "contrib-c@example.com",
            "password": "strong-pass-123",
        },
    )
    assert reg_a.status_code == 201 and reg_b.status_code == 201 and reg_c.status_code == 201
    token_a, user_a = reg_a.json()["access_token"], reg_a.json()["user"]
    token_b, user_b = reg_b.json()["access_token"], reg_b.json()["user"]
    token_c = reg_c.json()["access_token"]

    proj = await client.post(
        "/api/v1/projects",
        headers=_headers(token_a),
        json={"title": "Трекер привычек", "description": "Учебный проект"},
    )
    assert proj.status_code == 201
    project_id = proj.json()["id"]

    add_b = await client.post(
        f"/api/v1/projects/{project_id}/members",
        headers=_headers(token_a),
        json={"email": "contrib-b@example.com"},
    )
    assert add_b.status_code == 201

    mat_resp = await client.post(
        f"/api/v1/projects/{project_id}/materials",
        headers=_headers(token_a),
        json={
            "title": "Интервью со студентами",
            "kind": "note",
            "content": "Студенты забывают отмечать регулярные занятия без утреннего напоминания.",
        },
    )
    assert mat_resp.status_code == 201 and mat_resp.json()["code"] == "M01"

    put_v1 = await client.put(
        f"/api/v1/projects/{project_id}/artifacts/research_analysis",
        headers=_headers(token_a),
        json={"expected_version": 0, "data": {"summary": "Черновой итог вручную"}},
    )
    assert put_v1.status_code == 200

    versions_after_v1 = await client.get(
        f"/api/v1/projects/{project_id}/artifacts/research_analysis/versions",
        headers=_headers(token_a),
    )
    assert versions_after_v1.status_code == 200
    assert versions_after_v1.json() == [
        {
            "version": 1,
            "author_user_id": user_a["id"],
            "author_name": user_a["name"],
            "source": "manual",
            "created_at": versions_after_v1.json()[0]["created_at"],
            "rationale": None,
            "summary": None,
            "cited_source_ids": [],
        }
    ]

    dlg_resp = await client.get(
        f"/api/v1/projects/{project_id}/modules/research_analysis/dialog",
        headers=_headers(token_a),
    )
    assert dlg_resp.status_code == 200
    dialog_id = dlg_resp.json()["id"]

    turn1 = await client.post(
        f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
        headers=_headers(token_a),
        json={
            "client_message_id": "cm-contrib-1",
            "content": "Проанализируй материал M01 и предложи выводы",
            "mode": "research_analysis",
            "material_ids": ["M01"],
        },
    )
    assert turn1.status_code == 200
    draft_1 = turn1.json()["assistant_message"]["draft"]
    assert (
        draft_1 is not None and isinstance(draft_1["summary"], str) and draft_1["summary"].strip()
    )

    # Неприменённый черновик не появляется в истории версий.
    before_apply = await client.get(
        f"/api/v1/projects/{project_id}/artifacts/research_analysis/versions",
        headers=_headers(token_b),
    )
    assert before_apply.status_code == 200
    assert len(before_apply.json()) == 1

    # В чат написал А, но Apply нажимает Б — подтверждённым исполнителем должен стать Б.
    apply_b = await client.post(
        f"/api/v1/projects/{project_id}/drafts/{draft_1['id']}/apply",
        headers=_headers(token_b),
        json={"rationale": "Подтвердили вывод по M01"},
    )
    assert apply_b.status_code == 200

    versions_after_v2 = await client.get(
        f"/api/v1/projects/{project_id}/artifacts/research_analysis/versions",
        headers=_headers(token_a),
    )
    assert versions_after_v2.status_code == 200
    items_v2 = versions_after_v2.json()
    assert [item["version"] for item in items_v2] == [2, 1]
    assert items_v2[0]["author_user_id"] == user_b["id"]
    assert items_v2[0]["author_name"] == user_b["name"]
    assert items_v2[0]["source"] == "ai_draft"
    assert items_v2[0]["summary"] == draft_1["summary"].strip()
    assert items_v2[0]["cited_source_ids"] == ["M01"]
    assert items_v2[0]["rationale"] == "Подтвердили вывод по M01"

    detail_v2 = await client.get(
        f"/api/v1/projects/{project_id}/artifacts/research_analysis/versions/2",
        headers=_headers(token_b),
    )
    assert detail_v2.status_code == 200
    detail_json = detail_v2.json()
    for field in (
        "author_user_id",
        "author_name",
        "source",
        "summary",
        "cited_source_ids",
        "rationale",
    ):
        assert detail_json[field] == items_v2[0][field]

    # Отклонённый и pending черновики не попадают во вклад.
    turn2 = await client.post(
        f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
        headers=_headers(token_a),
        json={
            "client_message_id": "cm-contrib-2",
            "content": "Обнови вердикт по гипотезе на основе M01",
            "mode": "research_analysis",
            "active_field": "hypothesis_verdicts",
            "material_ids": ["M01"],
        },
    )
    assert turn2.status_code == 200
    draft_2 = turn2.json()["assistant_message"]["draft"]
    assert draft_2 is not None
    dismiss_resp = await client.post(
        f"/api/v1/projects/{project_id}/drafts/{draft_2['id']}/dismiss",
        headers=_headers(token_a),
    )
    assert dismiss_resp.status_code == 200

    turn3 = await client.post(
        f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
        headers=_headers(token_a),
        json={
            "client_message_id": "cm-contrib-3",
            "content": "Предложи следующий шаг после анализа M01",
            "mode": "research_analysis",
            "active_field": "next_actions",
            "material_ids": ["M01"],
        },
    )
    assert turn3.status_code == 200
    assert turn3.json()["assistant_message"]["draft"] is not None

    after_dismiss_and_pending = await client.get(
        f"/api/v1/projects/{project_id}/artifacts/research_analysis/versions",
        headers=_headers(token_a),
    )
    assert after_dismiss_and_pending.status_code == 200
    assert len(after_dismiss_and_pending.json()) == 2

    assert (
        await client.get(
            f"/api/v1/projects/{project_id}/artifacts/research_analysis/versions",
            headers=_headers(token_c),
        )
    ).status_code == 404
    assert (
        await client.get(
            f"/api/v1/projects/{project_id}/artifacts/research_analysis/versions/2",
            headers=_headers(token_c),
        )
    ).status_code == 404


async def test_artifact_versions_deleted_author_and_message_meta_fallback(
    app: FastAPI,
    client: AsyncClient,
) -> None:
    """Проверяет fallback cited_source_ids из Message.meta_json, удаление и защиту status."""
    reg_a = await client.post(
        "/api/v1/auth/register",
        json={"name": "Владелец А", "email": "del-a@example.com", "password": "strong-pass-123"},
    )
    reg_b = await client.post(
        "/api/v1/auth/register",
        json={"name": "Участник Б", "email": "del-b@example.com", "password": "strong-pass-123"},
    )
    assert reg_a.status_code == 201 and reg_b.status_code == 201
    token_a = reg_a.json()["access_token"]
    token_b = reg_b.json()["access_token"]

    proj = await client.post(
        "/api/v1/projects",
        headers=_headers(token_a),
        json={"title": "Проверка следа", "description": "Проект с удаляемым автором"},
    )
    assert proj.status_code == 201
    project_id = proj.json()["id"]

    add_b = await client.post(
        f"/api/v1/projects/{project_id}/members",
        headers=_headers(token_a),
        json={"email": "del-b@example.com"},
    )
    assert add_b.status_code == 201

    mat_resp = await client.post(
        f"/api/v1/projects/{project_id}/materials",
        headers=_headers(token_a),
        json={
            "title": "Полевое наблюдение",
            "kind": "note",
            "content": "Участники путаются в отчётах без указания автора правки.",
        },
    )
    assert mat_resp.status_code == 201 and mat_resp.json()["code"] == "M01"

    dlg_resp = await client.get(
        f"/api/v1/projects/{project_id}/modules/research_analysis/dialog",
        headers=_headers(token_a),
    )
    assert dlg_resp.status_code == 200
    dialog_id = dlg_resp.json()["id"]

    turn1 = await client.post(
        f"/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
        headers=_headers(token_a),
        json={
            "client_message_id": "cm-del-1",
            "content": "Проанализируй материал M01",
            "mode": "research_analysis",
            "material_ids": ["M01"],
        },
    )
    assert turn1.status_code == 200
    draft_1 = turn1.json()["assistant_message"]["draft"]
    assert draft_1 is not None
    expected_summary = draft_1["summary"].strip()

    apply_b = await client.post(
        f"/api/v1/projects/{project_id}/drafts/{draft_1['id']}/apply",
        headers=_headers(token_b),
        json={"rationale": "Применили с опорой на M01"},
    )
    assert apply_b.status_code == 200

    # Очищаем cited_source_ids_json в ai_drafts: должны подхватиться коды из Message.meta_json.
    async with begin_immediate(app.state.session_factory) as session:
        await session.execute(
            update(AiDraft).where(AiDraft.id == draft_1["id"]).values(cited_source_ids_json=[])
        )

    del_b = await client.request(
        "DELETE",
        "/api/v1/auth/me",
        headers=_headers(token_b),
        json={"current_password": "strong-pass-123"},
    )
    assert del_b.status_code == 204

    versions_after_delete = await client.get(
        f"/api/v1/projects/{project_id}/artifacts/research_analysis/versions",
        headers=_headers(token_a),
    )
    assert versions_after_delete.status_code == 200
    assert versions_after_delete.json() == [
        {
            "version": 1,
            "author_user_id": None,
            "author_name": None,
            "source": "ai_draft",
            "created_at": versions_after_delete.json()[0]["created_at"],
            "rationale": "Применили с опорой на M01",
            "summary": expected_summary,
            "cited_source_ids": ["M01"],
        }
    ]

    # Если связанный черновик не в статусе applied, summary и cited_source_ids не утекают.
    async with begin_immediate(app.state.session_factory) as session:
        await session.execute(
            update(AiDraft).where(AiDraft.id == draft_1["id"]).values(status="dismissed")
        )

    versions_after_dismiss = await client.get(
        f"/api/v1/projects/{project_id}/artifacts/research_analysis/versions",
        headers=_headers(token_a),
    )
    assert versions_after_dismiss.status_code == 200
    assert versions_after_dismiss.json()[0]["summary"] is None
    assert versions_after_dismiss.json()[0]["cited_source_ids"] == []
