"""Unit-тесты расширяемой иерархии ИИ-провайдеров, OpenAI-адаптера и failover-шлюза."""

from __future__ import annotations

import asyncio
import json
from collections.abc import Callable
from pathlib import Path
from typing import Any

import httpx
import pytest
from httpx import ASGITransport, AsyncClient
from pydantic import ValidationError

from app.config import Settings
from app.core.concurrency import RuntimeLocks
from app.core.errors import AppError
from app.llm.base import (
    BeforePhysicalSendHook,
    ChatCompletionRequest,
    ChatCompletionResponse,
    OnCompletionsHttpHook,
    TurnTelemetry,
)
from app.llm.gateway import LLMGateway
from app.llm.gigachat import GigaChatProvider
from app.llm.mock import MockLLMProvider
from app.llm.openai_compat import OpenAICompatibleProvider
from app.llm.registry import ProviderChainTransport, ProviderEntry, build_llm_transport
from app.main import create_app

_TEST_JWT_SECRET = "test-secret-key-with-at-least-32-bytes-for-providers"


def _make_settings(**overrides: object) -> Settings:
    """Создаёт изолированный Settings без чтения локального backend/.env."""
    params: dict[str, object] = {
        "_env_file": None,
        "jwt_secret": _TEST_JWT_SECRET,
    }
    params.update(overrides)
    return Settings(**params)  # type: ignore[arg-type]


class _StubTransport:
    """Управляемый транспорт для проверки failover, конкурентности и списания шагов."""

    def __init__(
        self,
        *,
        provider_name: str,
        cancel_cooldown_s: float = 0.0,
        prepare_impl: Callable[[float], Any] | None = None,
        complete_impl: Callable[
            [
                ChatCompletionRequest,
                float,
                BeforePhysicalSendHook | None,
                OnCompletionsHttpHook | None,
            ],
            Any,
        ]
        | None = None,
    ) -> None:
        self.provider_name = provider_name
        self.cancel_cooldown_s = cancel_cooldown_s
        self._prepare_impl = prepare_impl
        self._complete_impl = complete_impl
        self.closed = False
        self.calls = 0

    async def prepare_auth(self, *, deadline: float) -> None:
        if self._prepare_impl is not None:
            res = self._prepare_impl(deadline)
            if asyncio.iscoroutine(res):
                await res

    async def complete(
        self,
        request: ChatCompletionRequest,
        *,
        deadline: float,
        before_physical_send: BeforePhysicalSendHook | None = None,
        on_completions_http: OnCompletionsHttpHook | None = None,
    ) -> ChatCompletionResponse:
        self.calls += 1
        if self._complete_impl is not None:
            res = self._complete_impl(request, deadline, before_physical_send, on_completions_http)
            if asyncio.iscoroutine(res):
                return await res  # type: ignore[no-any-return]
            return res  # type: ignore[no-any-return]
        if before_physical_send is not None:
            before_physical_send(request, False)
        return ChatCompletionResponse(
            finish_reason="stop",
            model_id=f"{self.provider_name}-model",
            text='{"reply": "ok"}',
        )

    async def aclose(self) -> None:
        self.closed = True


async def test_openai_compat_tool_translation_and_response_parsing() -> None:
    """Проверяет трансляцию tools/tool_calls, model_id со слэшем и кэш-токены."""
    captured_payloads: list[dict[str, Any]] = []
    captured_headers: list[dict[str, str]] = []

    def _handler(request: httpx.Request) -> httpx.Response:
        captured_headers.append({k.lower(): v for k, v in request.headers.items()})
        body = json.loads(request.content.decode("utf-8"))
        captured_payloads.append(body)
        if len(captured_payloads) == 1:
            return httpx.Response(
                200,
                json={
                    "model": "GigaChat/GigaChat-4-708B-A41",
                    "choices": [
                        {
                            "finish_reason": "tool_calls",
                            "message": {
                                "role": "assistant",
                                "content": None,
                                "tool_calls": [
                                    {
                                        "id": "call_abc1",
                                        "type": "function",
                                        "function": {
                                            "name": "get_artifact",
                                            "arguments": '{"target":"ikr"}',
                                        },
                                    }
                                ],
                            },
                        }
                    ],
                    "usage": {
                        "prompt_tokens": 120,
                        "completion_tokens": 15,
                        "total_tokens": 135,
                        "prompt_tokens_details": {"cached_tokens": 40},
                    },
                },
            )
        return httpx.Response(
            200,
            json={
                "model": "openrouter/free",
                "choices": [
                    {
                        "finish_reason": "stop",
                        "message": {"role": "assistant", "content": '{"reply": "done"}'},
                    }
                ],
                "usage": {"prompt_tokens": 80, "completion_tokens": 20, "total_tokens": 100},
            },
        )

    client = httpx.AsyncClient(transport=httpx.MockTransport(_handler))
    provider = OpenAICompatibleProvider(
        provider_name="cloudru",
        base_url="https://foundation-models.api.cloud.ru/v1",
        api_key="test-cloudru-secret",
        model="GigaChat/GigaChat-4-708B-A41",
        extra_headers={"X-Title": "DreamForge"},
        client=client,
    )
    try:
        loop = asyncio.get_running_loop()
        fn_def = [
            {
                "name": "get_artifact",
                "description": "Read artifact",
                "parameters": {"type": "object", "properties": {"target": {"type": "string"}}},
            }
        ]
        req1 = ChatCompletionRequest(
            messages=[
                {"role": "system", "content": "sys"},
                {"role": "user", "content": "hi"},
            ],
            session_id="p:d",
            function_call="auto",
            functions=fn_def,
            max_tokens=1000,
        )
        resp1 = await provider.complete(req1, deadline=loop.time() + 10.0)
        assert resp1.finish_reason == "function_call"
        assert resp1.model_id == "GigaChat/GigaChat-4-708B-A41"
        assert resp1.tool_call is not None
        assert resp1.tool_call.name == "get_artifact"
        assert resp1.tool_call.state_id == "call_abc1"
        assert resp1.usage.precached_prompt_tokens == 40
        assert captured_payloads[0]["tool_choice"] == "auto"
        assert captured_payloads[0]["tools"][0]["function"]["name"] == "get_artifact"
        assert captured_headers[0]["authorization"] == "Bearer test-cloudru-secret"
        assert captured_headers[0]["x-title"] == "DreamForge"

        # 2-й вызов с историей assistant.function_call + role="function" и function_call="none"
        req2 = ChatCompletionRequest(
            messages=[
                {"role": "system", "content": "sys"},
                {"role": "user", "content": "hi"},
                {
                    "role": "assistant",
                    "content": "",
                    "function_call": {"name": "get_artifact", "arguments": {"target": "ikr"}},
                    "functions_state_id": "call_abc1",
                },
                {"role": "function", "name": "get_artifact", "content": '{"ok": true}'},
            ],
            session_id="p:d",
            function_call="none",
            functions=fn_def,
        )
        resp2 = await provider.complete(req2, deadline=loop.time() + 10.0)
        assert resp2.finish_reason == "stop"
        assert resp2.model_id == "openrouter/free"
        assert resp2.text == '{"reply": "done"}'
        sent_msgs = captured_payloads[1]["messages"]
        assert sent_msgs[2]["role"] == "assistant"
        assert sent_msgs[2]["tool_calls"][0]["id"] == "call_abc1"
        assert isinstance(sent_msgs[2]["tool_calls"][0]["function"]["arguments"], str)
        assert sent_msgs[3] == {
            "role": "tool",
            "tool_call_id": "call_abc1",
            "content": '{"ok": true}',
        }
        assert captured_payloads[1]["tool_choice"] == "none"
    finally:
        await client.aclose()


async def test_openai_compat_errors_503_retry_429_and_size_limit(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Проверяет 1 retry на 503, 429 -> LLM_BUSY + Retry-After и лимит ответа 128 КБ."""
    monkeypatch.setattr("app.llm.openai_compat._TRANSIENT_RETRY_BACKOFF_S", 0.01)
    monkeypatch.setattr("app.llm.openai_compat._TRANSIENT_RETRY_MIN_REMAINING_S", 1.0)
    calls = 0

    def _handler(_request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        if calls == 1:
            return httpx.Response(503, json={"error": "unavailable"})
        if calls == 2:
            return httpx.Response(
                200,
                json={
                    "model": "openrouter/free",
                    "choices": [{"finish_reason": "content_filter", "message": {"content": ""}}],
                },
            )
        if calls == 3:
            return httpx.Response(429, headers={"Retry-After": "12"}, json={"error": "rate"})
        return httpx.Response(200, content=b"x" * 132_000)

    client = httpx.AsyncClient(transport=httpx.MockTransport(_handler))
    provider = OpenAICompatibleProvider(
        provider_name="openrouter",
        base_url="https://openrouter.ai/api/v1",
        api_key="test-or-key",
        model="openrouter/free",
        client=client,
    )
    try:
        loop = asyncio.get_running_loop()
        req = ChatCompletionRequest(messages=[{"role": "user", "content": "hi"}], session_id="s")

        # 503 -> 1 retry -> 200 content_filter ("blacklist")
        resp = await provider.complete(req, deadline=loop.time() + 10.0)
        assert calls == 2
        assert resp.finish_reason == "blacklist"

        # 429 -> LLM_BUSY
        with pytest.raises(AppError) as exc429:
            await provider.complete(req, deadline=loop.time() + 10.0)
        assert exc429.value.code == "LLM_BUSY"
        assert exc429.value.status_code == 429
        assert exc429.value.headers["Retry-After"] == "12"

        # > 128 KB -> 502 LLM_PROVIDER_ERROR
        with pytest.raises(AppError) as exc_big:
            await provider.complete(req, deadline=loop.time() + 10.0)
        assert exc_big.value.code == "LLM_PROVIDER_ERROR"
        assert exc_big.value.status_code == 502
    finally:
        await client.aclose()


def test_settings_chain_extra_providers_and_prod_validation() -> None:
    """Проверяет цепочку провайдеров, JSON-расширение и prod-валидацию."""
    # Обратная совместимость mock и gigachat без LLM_PROVIDER_CHAIN.
    mock_cfg = _make_settings()
    assert mock_cfg.resolved_provider_chain == ("mock",)
    assert mock_cfg.primary_llm_provider == "mock"
    assert mock_cfg.active_llm_model == "mock"
    assert isinstance(build_llm_transport(mock_cfg), MockLLMProvider)

    gc_cfg = _make_settings(llm_provider="gigachat", gigachat_auth_key="Basic ZHVtbXk=")
    assert gc_cfg.resolved_provider_chain == ("gigachat",)
    assert isinstance(build_llm_transport(gc_cfg), GigaChatProvider)

    # Цепочка cloudru -> gigachat -> openrouter + кастомный провайдер из JSON.
    extra_json = json.dumps(
        [
            {
                "id": "together",
                "base_url": "https://api.together.xyz/v1/",
                "api_key": "test-together-key",
                "model": "meta-llama/Llama-3.3-70B-Instruct-Turbo",
                "max_concurrency": 6,
            }
        ]
    )
    chain_cfg = _make_settings(
        llm_env="prod",
        llm_provider="mock",
        llm_provider_chain="cloudru, gigachat, openrouter, together, cloudru",
        cloudru_api_key="test-cloudru-key",
        cloudru_model="GigaChat/GigaChat-4-708B-A41",
        gigachat_auth_key="dGVzdDpzZWNyZXQ=",
        openrouter_api_key="test-or-key",
        openrouter_model="openrouter/free",
        llm_extra_providers_json=extra_json,
    )
    assert chain_cfg.resolved_provider_chain == ("cloudru", "gigachat", "openrouter", "together")
    assert chain_cfg.primary_llm_provider == "cloudru"
    assert chain_cfg.active_llm_model == "GigaChat/GigaChat-4-708B-A41"

    built = build_llm_transport(chain_cfg)
    assert isinstance(built, ProviderChainTransport)
    assert [entry.name for entry in built.entries] == [
        "cloudru",
        "gigachat",
        "openrouter",
        "together",
    ]
    assert [entry.max_concurrency for entry in built.entries] == [4, 1, 4, 6]

    # В prod без ключа одного из провайдеров цепочки — ошибка валидации.
    with pytest.raises(ValidationError, match="OPENROUTER_API_KEY"):
        _make_settings(
            llm_env="prod",
            llm_provider_chain="cloudru,openrouter",
            cloudru_api_key="test-cloudru-key",
        )

    # В prod http:// для cloudru запрещён.
    with pytest.raises(ValidationError, match="https://"):
        _make_settings(
            llm_env="prod",
            llm_provider_chain="cloudru",
            cloudru_api_key="test-cloudru-key",
            cloudru_base_url="http://foundation-models.api.cloud.ru/v1",
        )


async def test_gateway_failover_single_budget_charge_and_no_circuit_breaker() -> None:
    """Проверяет failover cloudru -> gigachat -> openrouter, 1 списание шага и сброс на 1-го."""
    send_flags: list[bool] = []
    attempt_order: list[str] = []

    def _fail_429(
        request: ChatCompletionRequest,
        deadline: float,
        before_send: BeforePhysicalSendHook | None,
        on_http: OnCompletionsHttpHook | None,
    ) -> ChatCompletionResponse:
        attempt_order.append("cloudru")
        if before_send is not None:
            before_send(request, False)
        raise AppError(
            code="LLM_BUSY",
            message="cloudru busy",
            status_code=429,
            headers={"Retry-After": "3"},
        )

    def _fail_502(
        request: ChatCompletionRequest,
        deadline: float,
        before_send: BeforePhysicalSendHook | None,
        on_http: OnCompletionsHttpHook | None,
    ) -> ChatCompletionResponse:
        attempt_order.append("gigachat")
        if before_send is not None:
            before_send(request, False)
        raise AppError(code="LLM_PROVIDER_ERROR", message="gc down", status_code=502)

    cloudru_recovered = False

    def _or_or_fail(
        request: ChatCompletionRequest,
        deadline: float,
        before_send: BeforePhysicalSendHook | None,
        on_http: OnCompletionsHttpHook | None,
    ) -> ChatCompletionResponse:
        attempt_order.append("openrouter")
        if before_send is not None:
            before_send(request, False)
        return ChatCompletionResponse(
            finish_reason="stop",
            model_id="openrouter/free",
            text='{"reply": "from openrouter"}',
        )

    def _cloudru_second_turn_ok(
        request: ChatCompletionRequest,
        deadline: float,
        before_send: BeforePhysicalSendHook | None,
        on_http: OnCompletionsHttpHook | None,
    ) -> ChatCompletionResponse:
        if not cloudru_recovered:
            return _fail_429(request, deadline, before_send, on_http)
        attempt_order.append("cloudru_turn2")
        if before_send is not None:
            before_send(request, False)
        return ChatCompletionResponse(
            finish_reason="stop",
            model_id="GigaChat/GigaChat-4-708B-A41",
            text='{"reply": "from cloudru"}',
        )

    cloudru = _StubTransport(provider_name="cloudru", complete_impl=_cloudru_second_turn_ok)
    gigachat = _StubTransport(provider_name="gigachat", complete_impl=_fail_502)
    openrouter = _StubTransport(provider_name="openrouter", complete_impl=_or_or_fail)

    chain = ProviderChainTransport(
        (
            ProviderEntry(name="cloudru", transport=cloudru, model="m1", max_concurrency=4),
            ProviderEntry(name="gigachat", transport=gigachat, model="m2", max_concurrency=1),
            ProviderEntry(name="openrouter", transport=openrouter, model="m3", max_concurrency=4),
        )
    )
    gateway = LLMGateway(transport=chain, locks=RuntimeLocks(), settings=_make_settings())
    req = ChatCompletionRequest(messages=[{"role": "user", "content": "hi"}], session_id="p:d")
    loop = asyncio.get_running_loop()

    def _before_send(_req: ChatCompletionRequest, is_retry: bool) -> None:
        send_flags.append(is_retry)

    # Ход 1: cloudru (429) -> gigachat (502) -> openrouter (200); primary retry=False только 1 раз.
    resp1 = await gateway.call_model(
        req,
        deadline=loop.time() + 30.0,
        min_remaining_s=0.0,
        telemetry=TurnTelemetry(),
        before_physical_send=_before_send,
    )
    assert resp1.model_id == "openrouter/free"
    assert attempt_order == ["cloudru", "gigachat", "openrouter"]
    assert send_flags == [False, True, True]

    # Повторный шаг внутри того же хода пропускает упавшие cloudru/gigachat сразу в openrouter.
    resp_same_turn = await gateway.call_model(
        req,
        deadline=loop.time() + 30.0,
        min_remaining_s=0.0,
        telemetry=TurnTelemetry(),
    )
    assert resp_same_turn.model_id == "openrouter/free"
    assert attempt_order == ["cloudru", "gigachat", "openrouter", "openrouter"]

    # Ход 2 (новый экземпляр LLMGateway, без circuit-breaker): снова начинается с cloudru.
    cloudru_recovered = True
    gateway_turn2 = LLMGateway(transport=chain, locks=RuntimeLocks(), settings=_make_settings())
    resp2 = await gateway_turn2.call_model(
        req,
        deadline=loop.time() + 30.0,
        min_remaining_s=0.0,
        telemetry=TurnTelemetry(),
    )
    assert resp2.model_id == "GigaChat/GigaChat-4-708B-A41"
    assert attempt_order[-1] == "cloudru_turn2"


async def test_gateway_per_provider_concurrency_isolation() -> None:
    """Параллельные запросы к cloudru (4 слота) не блокируются занятым Semaphore(1) GigaChat."""
    active_cloudru = 0
    max_active_cloudru = 0
    both_running = asyncio.Event()

    async def _slow_cloudru(
        request: ChatCompletionRequest,
        deadline: float,
        before_send: BeforePhysicalSendHook | None,
        on_http: OnCompletionsHttpHook | None,
    ) -> ChatCompletionResponse:
        nonlocal active_cloudru, max_active_cloudru
        active_cloudru += 1
        max_active_cloudru = max(max_active_cloudru, active_cloudru)
        if active_cloudru >= 2:
            both_running.set()
        await asyncio.sleep(0.05)
        active_cloudru -= 1
        return ChatCompletionResponse(
            finish_reason="stop",
            model_id="GigaChat/GigaChat-4-708B-A41",
            text="ok",
        )

    locks = RuntimeLocks()
    # Имитируем занятый слот GigaChat.
    await locks.llm_semaphore.acquire()
    try:
        cloudru = _StubTransport(provider_name="cloudru", complete_impl=_slow_cloudru)
        chain = ProviderChainTransport(
            (ProviderEntry(name="cloudru", transport=cloudru, model="m1", max_concurrency=4),)
        )
        gateway = LLMGateway(transport=chain, locks=locks, settings=_make_settings())
        req = ChatCompletionRequest(messages=[{"role": "user", "content": "hi"}], session_id="s")
        loop = asyncio.get_running_loop()

        await asyncio.gather(
            gateway.call_model(
                req, deadline=loop.time() + 5.0, min_remaining_s=0.0, telemetry=TurnTelemetry()
            ),
            gateway.call_model(
                req, deadline=loop.time() + 5.0, min_remaining_s=0.0, telemetry=TurnTelemetry()
            ),
        )
        assert both_running.is_set()
        assert max_active_cloudru == 2
    finally:
        locks.llm_semaphore.release()


async def test_health_endpoint_reports_primary_chain_provider(tmp_path: Path) -> None:
    """GET /api/v1/health отражает основного провайдера и модель из LLM_PROVIDER_CHAIN."""
    settings = _make_settings(
        database_url=f"sqlite+aiosqlite:///{tmp_path / 'health_chain.sqlite'}",
        llm_provider_chain="cloudru,gigachat,openrouter",
        cloudru_api_key="test-cloudru-key",
        cloudru_model="GigaChat/GigaChat-4-708B-A41",
        gigachat_auth_key="dGVzdDpzZWNyZXQ=",
        openrouter_api_key="test-or-key",
    )
    app = create_app(settings=settings)
    async with (
        app.router.lifespan_context(app),
        AsyncClient(
            transport=ASGITransport(app=app),
            base_url="http://testserver",
        ) as client,
    ):
        res = await client.get("/api/v1/health")
    assert res.status_code == 200
    assert res.json()["llm_provider"] == "cloudru"
    assert res.json()["llm_model"] == "GigaChat/GigaChat-4-708B-A41"
