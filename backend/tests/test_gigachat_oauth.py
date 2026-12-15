"""TDD-тесты транспорта GigaChat PERS и менеджера OAuth-токенов (httpx.MockTransport)."""

from __future__ import annotations

import asyncio
import gzip
import json
import logging
import ssl
import time
import urllib.parse
import uuid
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

import httpx
import pytest

from app.config import Settings
from app.core.errors import AppError
from app.core.logging import configure_logging
from app.llm.base import (
    ChatCompletionRequest,
    ChatTransport,
    InsufficientRemainingTimeError,
)
from app.llm.gigachat import GigaChatProvider, TokenManager

_TEST_JWT_SECRET = "test-secret-key-with-at-least-32-bytes-for-settings"
_OAUTH_URL = "https://ngw.devices.sberbank.ru:9443/api/v2/oauth"
_BASE_URL = "https://api.giga.chat/v1"
_MAX_STREAM_BYTES = 131_072


class _ChunkedByteStream(httpx.AsyncByteStream):
    """Потоковый AsyncByteStream без Content-Length для проверки лимита чтения."""

    def __init__(self, chunks: list[bytes]) -> None:
        self._chunks = chunks

    async def __aiter__(self) -> AsyncIterator[bytes]:
        for chunk in self._chunks:
            await asyncio.sleep(0)
            yield chunk


def _make_settings(**overrides: object) -> Settings:
    """Создаёт изолированный Settings без чтения backend/.env."""
    params: dict[str, object] = {
        "_env_file": None,
        "jwt_secret": _TEST_JWT_SECRET,
        "llm_provider": "gigachat",
        "gigachat_auth_key": "Basic c2VjcmV0LWtleS1mb3ItdGVzdHM=",
        "gigachat_scope": "GIGACHAT_API_PERS",
        "gigachat_model": "GigaChat-2-Pro",
        "gigachat_oauth_url": _OAUTH_URL,
        "gigachat_base_url": _BASE_URL,
        "gigachat_cancel_cooldown_sec": 2.0,
    }
    params.update(overrides)
    return Settings(**params)  # type: ignore[arg-type]


def _oauth_ok_response(
    *,
    access_token: str = "tok-initial-secret-1",
    expires_at: int | float | None = None,
) -> httpx.Response:
    """Формирует успешный OAuth-ответ GigaChat с expires_at в миллисекундах по умолчанию."""
    exp = int((time.time() + 1800) * 1000) if expires_at is None else expires_at
    return httpx.Response(
        200,
        json={"access_token": access_token, "expires_at": exp},
    )


def _completions_ok_response(
    *,
    content: str = '{"mode":"general","reply":"Привет"}',
    finish_reason: str = "stop",
    model: str = "GigaChat-2-Pro:2.2.25.3",
    function_call: dict[str, Any] | None = None,
    functions_state_id: str | None = None,
    precached_prompt_tokens: int = 120,
) -> httpx.Response:
    """Формирует корректный JSON-ответ /chat/completions GigaChat."""
    message: dict[str, Any] = {
        "role": "assistant",
        "content": content,
    }
    if function_call is not None:
        message["function_call"] = function_call
    if functions_state_id is not None:
        message["functions_state_id"] = functions_state_id

    return httpx.Response(
        200,
        json={
            "choices": [
                {
                    "message": message,
                    "index": 0,
                    "finish_reason": finish_reason,
                }
            ],
            "model": model,
            "usage": {
                "prompt_tokens": 50,
                "completion_tokens": 20,
                "total_tokens": 70,
                "precached_prompt_tokens": precached_prompt_tokens,
            },
        },
    )


def _make_request(
    *,
    function_call: str = "auto",
    functions: list[dict[str, Any]] | None = None,
    response_format: dict[str, Any] | None = None,
) -> ChatCompletionRequest:
    """Создаёт минимальный ChatCompletionRequest для тестов транспорта."""
    fc_mode: Any = function_call
    return ChatCompletionRequest(
        messages=[
            {"role": "system", "content": "Системная инструкция"},
            {"role": "user", "content": "Сделай разбор"},
        ],
        session_id="proj-1:dlg-1",
        function_call=fc_mode,
        functions=functions if functions is not None else [],
        max_tokens=1500,
        response_format=response_format,
    )


async def test_fail_fast_without_auth_key_and_protocol_conformance() -> None:
    """Проверяет fail-fast RuntimeError без ключа и соответствие протоколу ChatTransport."""
    no_key_settings = _make_settings(gigachat_auth_key=None)
    with pytest.raises(RuntimeError):
        GigaChatProvider(no_key_settings)

    async with httpx.AsyncClient() as client:
        with pytest.raises(RuntimeError):
            TokenManager(client, oauth_url=_OAUTH_URL, auth_key=None, scope="GIGACHAT_API_PERS")

    provider = GigaChatProvider(
        _make_settings(),
        transport=httpx.MockTransport(lambda _req: _oauth_ok_response()),
    )
    try:
        transport: ChatTransport = provider
        assert transport.provider_name == "gigachat"
        assert transport.cancel_cooldown_s == 2.0
    finally:
        await provider.aclose()


async def test_ca_bundle_and_aclose_lifecycle(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Проверяет сборку SSLContext по gigachat_ca_bundle, системного CA и закрытие клиента."""
    ca_file = tmp_path / "russian_ca.pem"
    ca_file.write_text("", encoding="utf-8")

    # Проверяем ветку без ca_bundle (verify=False в dev) и явное закрытие клиента.
    dev_provider = GigaChatProvider(
        _make_settings(gigachat_verify_ssl=False, gigachat_ca_bundle=None)
    )
    assert not dev_provider._client.is_closed
    await dev_provider.aclose()
    assert dev_provider._client.is_closed

    # При verify_ssl=True без ca_bundle используется системный ssl.SSLContext, а не certifi.
    captured_verify: list[object] = []
    orig_transport_cls = httpx.AsyncHTTPTransport

    def _spy_transport(*args: Any, **kwargs: Any) -> httpx.AsyncHTTPTransport:
        captured_verify.append(kwargs.get("verify"))
        return orig_transport_cls(*args, **kwargs)

    monkeypatch.setattr(httpx, "AsyncHTTPTransport", _spy_transport)
    default_provider = GigaChatProvider(
        _make_settings(gigachat_verify_ssl=True, gigachat_ca_bundle=None)
    )
    try:
        assert len(captured_verify) == 1
        assert isinstance(captured_verify[0], ssl.SSLContext)
    finally:
        await default_provider.aclose()

    # При невалидном PEM ssl.create_default_context выбросит SSLError (cafile передан).
    with pytest.raises(ssl.SSLError):
        GigaChatProvider(_make_settings(gigachat_ca_bundle=str(ca_file)))


async def test_oauth_headers_form_body_and_expires_at_normalization() -> None:
    """Проверяет заголовки OAuth, scope в form-теле, UUIDv4 RqUID и нормализацию мс/с."""
    captured: list[httpx.Request] = []
    oauth_calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal oauth_calls
        oauth_calls += 1
        captured.append(request)
        if oauth_calls == 1:
            return _oauth_ok_response(
                access_token="tok-ms",
                expires_at=int((time.time() + 1800) * 1000),
            )
        return _oauth_ok_response(
            access_token="tok-sec",
            expires_at=int(time.time() + 1800),
        )

    provider = GigaChatProvider(
        _make_settings(gigachat_scope="GIGACHAT_API_PERS"),
        transport=httpx.MockTransport(handler),
    )
    try:
        loop = asyncio.get_running_loop()
        await provider.prepare_auth(deadline=loop.time() + 10.0)
        # Повторный вызов в пределах TTL (1800 - 90 > 0) не должен делать второй HTTP-запрос.
        await provider.prepare_auth(deadline=loop.time() + 10.0)
        assert oauth_calls == 1

        req = captured[0]
        assert req.method == "POST"
        assert str(req.url) == _OAUTH_URL
        assert req.headers["content-type"] == "application/x-www-form-urlencoded"
        assert req.headers["accept-encoding"] == "identity"
        assert req.headers["authorization"] == "Basic c2VjcmV0LWtleS1mb3ItdGVzdHM="
        parsed_rquid = uuid.UUID(req.headers["rquid"])
        assert parsed_rquid.version == 4
        form = urllib.parse.parse_qs(req.content.decode("utf-8"))
        assert form == {"scope": ["GIGACHAT_API_PERS"]}

        # Проверяем истечение за 90 с (токен за 85 с до expires_at уже требует обновления).
        provider._token_manager._expires_at = time.time() + 85.0
        await provider.prepare_auth(deadline=loop.time() + 10.0)
        assert oauth_calls == 2
        assert await provider._token_manager.get_token(loop.time() + 10.0) == "tok-sec"
        assert oauth_calls == 2
    finally:
        await provider.aclose()


async def test_oauth_single_flight_under_concurrency_and_expired_deadline_in_lock() -> None:
    """Проверяет single-flight asyncio.Lock при конкурентных get_token и refresh_if_same."""
    oauth_calls = 0

    async def handler(request: httpx.Request) -> httpx.Response:
        nonlocal oauth_calls
        oauth_calls += 1
        await asyncio.sleep(0.03)
        return _oauth_ok_response(access_token=f"tok-{oauth_calls}")

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        manager = TokenManager(
            client,
            oauth_url=_OAUTH_URL,
            auth_key="key-1",
            scope="GIGACHAT_API_PERS",
        )
        loop = asyncio.get_running_loop()
        deadline = loop.time() + 5.0

        tokens = await asyncio.gather(*(manager.get_token(deadline) for _ in range(5)))
        assert tokens == ["tok-1"] * 5
        assert oauth_calls == 1

        refreshed = await asyncio.gather(
            *(manager.refresh_if_same("tok-1", deadline) for _ in range(5))
        )
        assert refreshed == ["tok-2"] * 5
        assert oauth_calls == 2

        # Истёкший deadline до входа в HTTP-запрос под _lock -> TimeoutError без вызова OAuth.
        manager._expires_at = time.time() - 10.0
        with pytest.raises(TimeoutError):
            await manager.get_token(loop.time() - 0.01)
        assert oauth_calls == 2


@pytest.mark.parametrize("path", ["oauth", "completions"])
async def test_rejects_gzip_content_encoding_with_502(path: str) -> None:
    """Оба пути передают Accept-Encoding: identity и отклоняют Content-Encoding: gzip с 502."""
    seen_accept_encoding: list[str] = []
    compressed = gzip.compress(b'{"access_token":"tok","expires_at":9999999999999}')

    def handler(request: httpx.Request) -> httpx.Response:
        seen_accept_encoding.append(request.headers.get("accept-encoding", ""))
        if str(request.url) == _OAUTH_URL:
            if path == "oauth":
                return httpx.Response(
                    200,
                    headers={"Content-Encoding": "gzip"},
                    content=compressed,
                )
            return _oauth_ok_response()
        return httpx.Response(
            200,
            headers={"Content-Encoding": "gzip"},
            content=gzip.compress(b'{"choices":[]}'),
        )

    provider = GigaChatProvider(_make_settings(), transport=httpx.MockTransport(handler))
    try:
        loop = asyncio.get_running_loop()
        with pytest.raises(AppError) as exc_info:
            if path == "oauth":
                await provider.prepare_auth(deadline=loop.time() + 5.0)
            else:
                await provider.complete(_make_request(), deadline=loop.time() + 5.0)
        assert exc_info.value.status_code == 502
        assert exc_info.value.code == "LLM_PROVIDER_ERROR"
        assert seen_accept_encoding
        assert all(val == "identity" for val in seen_accept_encoding)
    finally:
        await provider.aclose()


@pytest.mark.parametrize("path", ["oauth", "completions"])
async def test_streaming_limit_128kb_without_content_length(path: str) -> None:
    """Потоковый ответ > 131_072 байт без Content-Length обрывается с 502 LLM_PROVIDER_ERROR."""
    oversized_chunks = [b"a" * 8192 for _ in range(16)] + [b"b"]  # 131_073 байт

    def handler(request: httpx.Request) -> httpx.Response:
        if str(request.url) == _OAUTH_URL:
            if path == "oauth":
                return httpx.Response(200, stream=_ChunkedByteStream(oversized_chunks))
            return _oauth_ok_response()
        return httpx.Response(200, stream=_ChunkedByteStream(oversized_chunks))

    provider = GigaChatProvider(_make_settings(), transport=httpx.MockTransport(handler))
    try:
        loop = asyncio.get_running_loop()
        with pytest.raises(AppError) as exc_info:
            if path == "oauth":
                await provider.prepare_auth(deadline=loop.time() + 5.0)
            else:
                await provider.complete(_make_request(), deadline=loop.time() + 5.0)
        assert exc_info.value.status_code == 502
        assert exc_info.value.code == "LLM_PROVIDER_ERROR"
    finally:
        await provider.aclose()


async def test_streaming_limit_allows_exact_128kb_boundary() -> None:
    """Ответ размером ровно 131_072 байт без Content-Length принимается без ошибки."""
    base_json = (
        b'{"choices":[{"message":{"role":"assistant","content":"ok"},'
        b'"index":0,"finish_reason":"stop"}],"model":"GigaChat-2-Pro"}'
    )
    padding = b" " * (_MAX_STREAM_BYTES - len(base_json))
    full_payload = base_json + padding
    assert len(full_payload) == _MAX_STREAM_BYTES
    chunks = [full_payload[i : i + 8192] for i in range(0, len(full_payload), 8192)]

    def handler(request: httpx.Request) -> httpx.Response:
        if str(request.url) == _OAUTH_URL:
            return _oauth_ok_response()
        return httpx.Response(200, stream=_ChunkedByteStream(chunks))

    provider = GigaChatProvider(_make_settings(), transport=httpx.MockTransport(handler))
    try:
        loop = asyncio.get_running_loop()
        resp = await provider.complete(_make_request(), deadline=loop.time() + 5.0)
        assert resp.finish_reason == "stop"
        assert resp.text == "ok"
    finally:
        await provider.aclose()


async def test_oauth_timeout_exception_maps_to_502_or_timeout_without_completions_hook() -> None:
    """httpx.TimeoutException на OAuth: 502 при < deadline, TimeoutError при >= deadline."""
    http_events: list[bool] = []
    send_calls = 0

    def handler_502(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("oauth read timeout", request=request)

    provider = GigaChatProvider(_make_settings(), transport=httpx.MockTransport(handler_502))
    try:
        loop = asyncio.get_running_loop()
        with pytest.raises(AppError) as exc_info:
            await provider.complete(
                _make_request(),
                deadline=loop.time() + 10.0,
                before_physical_send=lambda _req, _retry: None,
                on_completions_http=http_events.append,
            )
        assert exc_info.value.status_code == 502
        assert exc_info.value.code == "LLM_PROVIDER_ERROR"
        assert http_events == []
    finally:
        await provider.aclose()

    # Если при httpx.TimeoutException на OAuth deadline уже истёк -> TimeoutError.
    async def handler_deadline(request: httpx.Request) -> httpx.Response:
        await asyncio.sleep(0.05)
        raise httpx.ConnectTimeout("oauth connect timeout", request=request)

    provider2 = GigaChatProvider(_make_settings(), transport=httpx.MockTransport(handler_deadline))
    try:
        loop = asyncio.get_running_loop()
        with pytest.raises(TimeoutError):
            await provider2.complete(
                _make_request(),
                deadline=loop.time() + 0.02,
                before_physical_send=lambda _req, _retry: send_calls,  # type: ignore[arg-type, return-value]
                on_completions_http=http_events.append,
            )
        assert http_events == []
        assert send_calls == 0
    finally:
        await provider2.aclose()


async def test_401_refresh_auto_to_none_and_wire_payload() -> None:
    """401 -> refresh -> remaining < 20: перевод auto -> none на шаге 0 с сохранением functions."""
    oauth_calls = 0
    completion_bodies: list[dict[str, Any]] = []
    completion_headers: list[httpx.Headers] = []
    send_events: list[tuple[str, bool]] = []
    http_events: list[bool] = []
    tools = [
        {
            "name": "get_materials",
            "description": "Чтение материалов",
            "parameters": {"type": "object", "properties": {}},
        }
    ]

    async def handler(request: httpx.Request) -> httpx.Response:
        nonlocal oauth_calls
        if str(request.url) == _OAUTH_URL:
            oauth_calls += 1
            if oauth_calls == 2:
                # Имитируем задержку refresh, чтобы remaining опустился ниже 20 с.
                await asyncio.sleep(0.15)
            return _oauth_ok_response(access_token=f"tok-{oauth_calls}")

        completion_headers.append(request.headers)
        completion_bodies.append(json.loads(request.content.decode("utf-8")))
        if len(completion_bodies) == 1:
            return httpx.Response(401, json={"message": "Unauthorized"})
        return _completions_ok_response(
            content='{"mode":"ikr","reply":"Синтез после 401"}',
            finish_reason="stop",
            model="GigaChat-2-Pro",
            precached_prompt_tokens=493,
        )

    provider = GigaChatProvider(
        _make_settings(gigachat_use_json_schema=True),
        transport=httpx.MockTransport(handler),
    )
    try:
        loop = asyncio.get_running_loop()
        deadline = loop.time() + 20.1
        req = _make_request(function_call="auto", functions=tools)

        def before_send(current_req: ChatCompletionRequest, is_auth_retry: bool) -> None:
            remaining = deadline - loop.time()
            send_events.append((current_req.function_call, is_auth_retry))
            if remaining <= 0:
                raise TimeoutError("deadline exceeded")
            if remaining < 20.0 and current_req.function_call == "auto":
                current_req.function_call = "none"
                current_req.response_format = {"type": "json_schema", "strict": True}

        resp = await provider.complete(
            req,
            deadline=deadline,
            before_physical_send=before_send,
            on_completions_http=http_events.append,
        )

        assert oauth_calls == 2
        assert len(completion_bodies) == 2
        assert send_events == [("auto", False), ("auto", True)]
        assert http_events == [True, False, True, False]
        assert resp.finish_reason == "stop"
        assert resp.usage.precached_prompt_tokens == 493

        # Проверяем wire-тело 1-го и 2-го запросов (auto -> none с сохранением functions).
        first_body, second_body = completion_bodies
        assert first_body["function_call"] == "auto"
        assert first_body["functions"] == tools
        assert second_body["model"] == "GigaChat-2-Pro"
        assert second_body["function_call"] == "none"
        assert second_body["functions"] == tools
        assert second_body["max_tokens"] == 1500
        assert second_body["response_format"] == {"type": "json_schema", "strict": True}
        assert completion_headers[0]["authorization"] == "Bearer tok-1"
        assert completion_headers[1]["authorization"] == "Bearer tok-2"
        assert completion_headers[1]["x-session-id"] == "proj-1:dlg-1"
        assert completion_headers[1]["accept-encoding"] == "identity"
    finally:
        await provider.aclose()


async def test_401_refresh_insufficient_time_step1_and_double_401_gives_502() -> None:
    """На шаге 1 remaining < 20 -> InsufficientRemainingTimeError; двойной 401 -> 502."""
    oauth_calls = 0
    completions_calls = 0
    http_events: list[bool] = []

    async def handler_step1(request: httpx.Request) -> httpx.Response:
        nonlocal oauth_calls, completions_calls
        if str(request.url) == _OAUTH_URL:
            oauth_calls += 1
            if oauth_calls == 2:
                await asyncio.sleep(0.15)
            return _oauth_ok_response(access_token=f"tok-{oauth_calls}")
        completions_calls += 1
        return httpx.Response(401, json={"message": "expired"})

    provider = GigaChatProvider(_make_settings(), transport=httpx.MockTransport(handler_step1))
    try:
        loop = asyncio.get_running_loop()
        deadline = loop.time() + 20.1

        def before_send_step1(_req: ChatCompletionRequest, is_auth_retry: bool) -> None:
            if (deadline - loop.time()) < 20.0:
                raise InsufficientRemainingTimeError("Мало времени для шага 1")
            assert is_auth_retry is False

        with pytest.raises(InsufficientRemainingTimeError):
            await provider.complete(
                _make_request(function_call="none"),
                deadline=deadline,
                before_physical_send=before_send_step1,
                on_completions_http=http_events.append,
            )
        # Повторный HTTP /chat/completions не отправлен, cooldown сброшен до OAuth.
        assert completions_calls == 1
        assert http_events == [True, False]
    finally:
        await provider.aclose()

    # Повторный 401 после refresh -> 502 LLM_PROVIDER_ERROR без 3-го запроса.
    completions_calls = 0
    oauth_calls = 0
    http_events.clear()

    def handler_double_401(request: httpx.Request) -> httpx.Response:
        nonlocal oauth_calls, completions_calls
        if str(request.url) == _OAUTH_URL:
            oauth_calls += 1
            return _oauth_ok_response(access_token=f"tok-{oauth_calls}")
        completions_calls += 1
        return httpx.Response(401, json={"message": "still unauthorized"})

    provider2 = GigaChatProvider(
        _make_settings(),
        transport=httpx.MockTransport(handler_double_401),
    )
    try:
        loop = asyncio.get_running_loop()
        with pytest.raises(AppError) as exc_info:
            await provider2.complete(
                _make_request(),
                deadline=loop.time() + 30.0,
                on_completions_http=http_events.append,
            )
        assert exc_info.value.status_code == 502
        assert exc_info.value.code == "LLM_PROVIDER_ERROR"
        assert oauth_calls == 2
        assert completions_calls == 2
        assert http_events == [True, False, True, False]
    finally:
        await provider2.aclose()


async def test_on_completions_http_cooldown_semantics_and_429_retry_after() -> None:
    """Проверяет on_completions_http при 200, CancelledError, TimeoutException и 429 Retry-After."""
    # 1. Отмена задачи во время completions оставляет cooldown взведённым (только True).
    started = asyncio.Event()

    async def slow_handler(request: httpx.Request) -> httpx.Response:
        if str(request.url) == _OAUTH_URL:
            return _oauth_ok_response()
        started.set()
        await asyncio.sleep(5.0)
        return _completions_ok_response()

    provider = GigaChatProvider(_make_settings(), transport=httpx.MockTransport(slow_handler))
    try:
        loop = asyncio.get_running_loop()
        cancel_events: list[bool] = []
        task = asyncio.create_task(
            provider.complete(
                _make_request(),
                deadline=loop.time() + 10.0,
                on_completions_http=cancel_events.append,
            )
        )
        await started.wait()
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
        assert cancel_events == [True]
    finally:
        await provider.aclose()

    # 2. httpx.TimeoutException на completions -> TimeoutError, cooldown взведён (только True).
    def timeout_handler(request: httpx.Request) -> httpx.Response:
        if str(request.url) == _OAUTH_URL:
            return _oauth_ok_response()
        raise httpx.ReadTimeout("completions timeout", request=request)

    provider_to = GigaChatProvider(_make_settings(), transport=httpx.MockTransport(timeout_handler))
    try:
        loop = asyncio.get_running_loop()
        timeout_events: list[bool] = []
        with pytest.raises(TimeoutError):
            await provider_to.complete(
                _make_request(),
                deadline=loop.time() + 10.0,
                on_completions_http=timeout_events.append,
            )
        assert timeout_events == [True]
    finally:
        await provider_to.aclose()

    # 2b. Истечение asyncio.timeout_at(deadline) на completions -> TimeoutError, cooldown взведён.
    async def slow_deadline_handler(request: httpx.Request) -> httpx.Response:
        if str(request.url) == _OAUTH_URL:
            return _oauth_ok_response()
        await asyncio.sleep(0.2)
        return _completions_ok_response()

    provider_dl = GigaChatProvider(
        _make_settings(), transport=httpx.MockTransport(slow_deadline_handler)
    )
    try:
        loop = asyncio.get_running_loop()
        dl_events: list[bool] = []
        with pytest.raises(TimeoutError):
            await provider_dl.complete(
                _make_request(),
                deadline=loop.time() + 0.05,
                on_completions_http=dl_events.append,
            )
        assert dl_events == [True]
    finally:
        await provider_dl.aclose()

    # 3. 429 от провайдера -> 429 LLM_BUSY с валидированным Retry-After и взведённым cooldown.
    retry_cases = [
        ("12", "12"),
        ("1", "1"),
        ("60", "60"),
        ("61", "5"),
        ("0", "5"),
        ("abc", "5"),
        (None, "5"),
    ]
    for raw_header, expected_header in retry_cases:

        def handler_429(request: httpx.Request, hdr: str | None = raw_header) -> httpx.Response:
            if str(request.url) == _OAUTH_URL:
                return _oauth_ok_response()
            headers = {"Retry-After": hdr} if hdr is not None else {}
            return httpx.Response(429, headers=headers, json={"message": "too many requests"})

        provider_429 = GigaChatProvider(
            _make_settings(), transport=httpx.MockTransport(handler_429)
        )
        try:
            loop = asyncio.get_running_loop()
            events_429: list[bool] = []
            with pytest.raises(AppError) as exc_info:
                await provider_429.complete(
                    _make_request(),
                    deadline=loop.time() + 10.0,
                    on_completions_http=events_429.append,
                )
            assert exc_info.value.status_code == 429
            assert exc_info.value.code == "LLM_BUSY"
            assert exc_info.value.headers == {"Retry-After": expected_header}
            assert events_429 == [True]
        finally:
            await provider_429.aclose()


async def test_model_id_sanitization_tool_call_parsing_and_no_secret_logs() -> None:
    """Проверяет санитизацию model_id, разбор tool_call и отсутствие секретов в логах."""
    bad_model = "GigaChat\n<script>alert(1)</script>"
    auth_secret = "c2VjcmV0LWtleS1mb3ItdGVzdHM="
    oauth_token = "super-secret-oauth-bearer-token-999"

    def handler(request: httpx.Request) -> httpx.Response:
        if str(request.url) == _OAUTH_URL:
            return _oauth_ok_response(access_token=oauth_token)
        return _completions_ok_response(
            content="",
            finish_reason="function_call",
            model=bad_model,
            function_call={"name": "get_materials", "arguments": {"source_ids": ["M01"]}},
            functions_state_id="state-abc-123456",
            precached_prompt_tokens=0,
        )

    class _ListHandler(logging.Handler):
        def __init__(self) -> None:
            super().__init__()
            self.records: list[str] = []

        def emit(self, record: logging.LogRecord) -> None:
            self.records.append(self.format(record))

    list_handler = _ListHandler()
    provider = GigaChatProvider(
        _make_settings(gigachat_auth_key=f"Basic {auth_secret}", gigachat_model="GigaChat-2-Pro"),
        transport=httpx.MockTransport(handler),
    )
    try:
        dreamforge_logger = configure_logging(level=logging.DEBUG, log_format="json")
        formatter = dreamforge_logger.handlers[0].formatter
        assert formatter is not None
        list_handler.setFormatter(formatter)

        watched_loggers = [
            dreamforge_logger,
            logging.getLogger("httpx"),
            logging.getLogger("httpcore"),
        ]
        for target in watched_loggers:
            target.addHandler(list_handler)
        try:
            loop = asyncio.get_running_loop()
            await provider.prepare_auth(deadline=loop.time() + 5.0)
            resp = await provider.complete(
                _make_request(function_call="auto"),
                deadline=loop.time() + 5.0,
            )
        finally:
            for target in watched_loggers:
                target.removeHandler(list_handler)

        assert resp.model_id == "GigaChat-2-Pro"
        assert resp.finish_reason == "function_call"
        assert resp.functions_state_id == "state-abc-123456"
        assert resp.tool_call is not None
        assert resp.tool_call.name == "get_materials"
        assert resp.tool_call.arguments == {"source_ids": ["M01"]}
        assert resp.tool_call.state_id == "state-abc-123456"

        joined_logs = "\n".join(list_handler.records)
        assert auth_secret not in joined_logs
        assert oauth_token not in joined_logs
        assert "Сделай разбор" not in joined_logs
        assert "Системная инструкция" not in joined_logs
    finally:
        configure_logging(level=logging.INFO, log_format="text")
        await provider.aclose()


async def test_gigachat_http_client_disables_trust_env() -> None:
    """HTTP-клиент GigaChat отключает trust_env, чтобы не утечь через прокси окружения."""
    provider = GigaChatProvider(
        _make_settings(),
        transport=httpx.MockTransport(lambda _req: _oauth_ok_response()),
    )
    try:
        assert provider._client._trust_env is False
    finally:
        await provider.aclose()


async def test_gigachat_transient_retry_on_503_and_read_error(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Допускает до 1 retry на 503/ReadError при остатке > 12с и не ретраит 400/422/429."""
    sleep_calls: list[float] = []

    async def _fast_sleep(delay: float) -> None:
        sleep_calls.append(delay)

    monkeypatch.setattr("app.llm.gigachat.asyncio.sleep", _fast_sleep)

    # 1) Транзиентный 503 -> 1 retry -> 200 (requests_used увеличивается только 1 раз).
    calls_503 = 0
    send_flags_503: list[bool] = []

    async def _handler_503(request: httpx.Request) -> httpx.Response:
        nonlocal calls_503
        if str(request.url) == _OAUTH_URL:
            return _oauth_ok_response(access_token="tok-ok")
        calls_503 += 1
        if calls_503 == 1:
            return httpx.Response(503, json={"message": "busy"})
        return _completions_ok_response(content='{"mode":"general","reply":"ОК"}')

    provider = GigaChatProvider(_make_settings(), transport=httpx.MockTransport(_handler_503))
    try:
        loop = asyncio.get_running_loop()
        resp = await provider.complete(
            _make_request(function_call="none"),
            deadline=loop.time() + 30.0,
            before_physical_send=lambda _req, is_retry: send_flags_503.append(is_retry),
        )
        assert resp.finish_reason == "stop"
        assert calls_503 == 2
        assert send_flags_503 == [False, True]
        assert sleep_calls == [1.5]
    finally:
        await provider.aclose()

    # 2) Транзиентный httpx.ReadError -> 1 retry -> 200.
    sleep_calls.clear()
    calls_net = 0
    send_flags_net: list[bool] = []

    async def _handler_read_error(request: httpx.Request) -> httpx.Response:
        nonlocal calls_net
        if str(request.url) == _OAUTH_URL:
            return _oauth_ok_response(access_token="tok-ok")
        calls_net += 1
        if calls_net == 1:
            raise httpx.ReadError("socket reset", request=request)
        return _completions_ok_response(content='{"mode":"general","reply":"Восстановлен"}')

    provider_net = GigaChatProvider(
        _make_settings(), transport=httpx.MockTransport(_handler_read_error)
    )
    try:
        loop = asyncio.get_running_loop()
        resp_net = await provider_net.complete(
            _make_request(function_call="none"),
            deadline=loop.time() + 30.0,
            before_physical_send=lambda _req, is_retry: send_flags_net.append(is_retry),
        )
        assert resp_net.finish_reason == "stop"
        assert calls_net == 2
        assert send_flags_net == [False, True]
        assert sleep_calls == [1.5]
    finally:
        await provider_net.aclose()

    # 3) При остатке <= 12с retry не выполняется -> сразу 502.
    sleep_calls.clear()
    calls_short = 0

    async def _handler_short(request: httpx.Request) -> httpx.Response:
        nonlocal calls_short
        if str(request.url) == _OAUTH_URL:
            return _oauth_ok_response(access_token="tok-ok")
        calls_short += 1
        return httpx.Response(503, json={"message": "busy"})

    provider_short = GigaChatProvider(
        _make_settings(), transport=httpx.MockTransport(_handler_short)
    )
    try:
        loop = asyncio.get_running_loop()
        with pytest.raises(AppError) as short_exc:
            await provider_short.complete(
                _make_request(function_call="none"),
                deadline=loop.time() + 11.5,
            )
        assert short_exc.value.status_code == 502
        assert calls_short == 1
        assert sleep_calls == []
    finally:
        await provider_short.aclose()

    # 4) 400, 422, 429 никогда не ретраятся.
    for status_code, expected_http in ((400, 502), (422, 502), (429, 429)):
        sleep_calls.clear()
        calls_no_retry = 0

        async def _handler_no_retry(
            request: httpx.Request, *, code: int = status_code
        ) -> httpx.Response:
            nonlocal calls_no_retry
            if str(request.url) == _OAUTH_URL:
                return _oauth_ok_response(access_token="tok-ok")
            calls_no_retry += 1
            return httpx.Response(code, json={"message": "fail"})

        p_no = GigaChatProvider(_make_settings(), transport=httpx.MockTransport(_handler_no_retry))
        try:
            loop = asyncio.get_running_loop()
            with pytest.raises(AppError) as no_exc:
                await p_no.complete(
                    _make_request(function_call="none"),
                    deadline=loop.time() + 30.0,
                )
            assert no_exc.value.status_code == expected_http
            assert calls_no_retry == 1
            assert sleep_calls == []
        finally:
            await p_no.aclose()
