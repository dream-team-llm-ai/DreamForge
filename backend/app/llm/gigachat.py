"""Адаптер прямого REST API GigaChat PERS поверх httpx.AsyncClient."""

from __future__ import annotations

import asyncio
import json
import logging
import math
import re
import ssl
import time
import uuid
from typing import Any, cast

import httpx

from app.config import Settings
from app.core.errors import AppError
from app.llm.base import (
    BeforePhysicalSendHook,
    ChatCompletionRequest,
    ChatCompletionResponse,
    ChatToolCall,
    FinishReason,
    OnCompletionsHttpHook,
    TokenUsage,
)

__all__ = ["GigaChatProvider", "TokenManager"]

logger = logging.getLogger("dreamforge.llm.gigachat")

_MAX_RESPONSE_BYTES = 131_072
_STREAM_CHUNK_SIZE = 8192
_OAUTH_REFRESH_LEEWAY_S = 90.0
_OAUTH_REQUEST_TIMEOUT_S = 10.0
_MODEL_ID_RE = re.compile(r"^[A-Za-z0-9._:-]{1,64}$")
_VALID_FINISH_REASONS: frozenset[str] = frozenset(
    {"stop", "function_call", "length", "blacklist", "error"}
)
_TRANSIENT_HTTP_STATUSES: frozenset[int] = frozenset({502, 503, 504})
_TRANSIENT_RETRY_BACKOFF_S = 1.5
_TRANSIENT_RETRY_MIN_REMAINING_S = 12.0
_TRANSIENT_NETWORK_ERRORS = (httpx.ConnectError, httpx.ReadError, httpx.RemoteProtocolError)


class _TransientRetryableError(Exception):
    """Временный сбой /chat/completions (502/503/504 или сетевой обрыв), допускающий 1 retry."""

    def __init__(self, app_error: AppError) -> None:
        super().__init__(app_error.message)
        self.app_error = app_error


def _sanitize_retry_after(raw: str | None) -> str:
    """Валидирует заголовок Retry-After (целое 1..60), иначе возвращает '5'."""
    if raw is None:
        return "5"
    cleaned = raw.strip()
    if not cleaned.isascii() or not cleaned.isdigit():
        return "5"
    value = int(cleaned)
    if 1 <= value <= 60:
        return str(value)
    return "5"


def _sanitize_model_id(raw: Any, fallback: str) -> str:
    """Проверяет model_id из ответа провайдера по allowlist и подставляет фолбэк."""
    if isinstance(raw, str):
        cleaned = raw.strip()
        if _MODEL_ID_RE.fullmatch(cleaned):
            return cleaned
    return fallback


def _as_nonneg_int(value: Any) -> int:
    """Безопасно извлекает неотрицательное целое число из поля статистики токенов."""
    if isinstance(value, int) and not isinstance(value, bool) and value >= 0:
        return value
    return 0


async def _read_limited_bytes(response: httpx.Response) -> bytes:
    """Читает потоковый ответ в пределах 128 КБ и запрещает сжатие отличное от identity."""
    content_encoding = response.headers.get("content-encoding", "").strip().lower()
    if content_encoding not in {"", "identity"}:
        raise AppError(
            code="LLM_PROVIDER_ERROR",
            message="Провайдер LLM вернул неподдерживаемое сжатие ответа",
            status_code=502,
        )

    buffer = bytearray()
    total_bytes = 0
    async for chunk in response.aiter_bytes(chunk_size=_STREAM_CHUNK_SIZE):
        total_bytes += len(chunk)
        if total_bytes > _MAX_RESPONSE_BYTES:
            raise AppError(
                code="LLM_PROVIDER_ERROR",
                message="Размер ответа провайдера LLM превышает лимит 128 КБ",
                status_code=502,
            )
        buffer.extend(chunk)
    return bytes(buffer)


def _decode_json_object(raw: bytes) -> dict[str, Any]:
    """Декодирует UTF-8 JSON-объект ответа провайдера без утечки сырого тела."""
    try:
        parsed = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise AppError(
            code="LLM_PROVIDER_ERROR",
            message="Некорректный JSON-ответ провайдера LLM",
            status_code=502,
        ) from exc
    if not isinstance(parsed, dict):
        raise AppError(
            code="LLM_PROVIDER_ERROR",
            message="Некорректная структура ответа провайдера LLM",
            status_code=502,
        )
    return parsed


def _parse_completion_response(
    payload: dict[str, Any],
    *,
    fallback_model: str,
) -> ChatCompletionResponse:
    """Преобразует JSON-ответ GigaChat /chat/completions в ChatCompletionResponse."""
    choices = payload.get("choices")
    if not isinstance(choices, list) or not choices or not isinstance(choices[0], dict):
        raise AppError(
            code="LLM_PROVIDER_ERROR",
            message="Ответ провайдера LLM не содержит вариантов генерации",
            status_code=502,
        )

    choice = choices[0]
    raw_reason = choice.get("finish_reason")
    if not isinstance(raw_reason, str) or raw_reason not in _VALID_FINISH_REASONS:
        raise AppError(
            code="LLM_PROVIDER_ERROR",
            message="Неизвестный статус завершения ответа провайдера LLM",
            status_code=502,
        )
    finish_reason = cast(FinishReason, raw_reason)

    raw_message = choice.get("message")
    message: dict[str, Any] = raw_message if isinstance(raw_message, dict) else {}

    raw_content = message.get("content")
    text = raw_content if isinstance(raw_content, str) else None

    raw_state_id = message.get("functions_state_id")
    if not isinstance(raw_state_id, str) or not raw_state_id:
        choice_state_id = choice.get("functions_state_id")
        raw_state_id = (
            choice_state_id if isinstance(choice_state_id, str) and choice_state_id else None
        )
    functions_state_id = raw_state_id if isinstance(raw_state_id, str) and raw_state_id else None

    tool_call: ChatToolCall | None = None
    raw_fc = message.get("function_call")
    if isinstance(raw_fc, dict):
        fc_name = raw_fc.get("name")
        if isinstance(fc_name, str) and fc_name:
            raw_args = raw_fc.get("arguments")
            arguments: dict[str, Any] | str = raw_args if isinstance(raw_args, (dict, str)) else {}
            tool_call = ChatToolCall(
                name=fc_name,
                arguments=arguments,
                state_id=functions_state_id,
            )

    raw_usage = payload.get("usage")
    usage_dict: dict[str, Any] = raw_usage if isinstance(raw_usage, dict) else {}
    usage = TokenUsage(
        prompt_tokens=_as_nonneg_int(usage_dict.get("prompt_tokens")),
        completion_tokens=_as_nonneg_int(usage_dict.get("completion_tokens")),
        total_tokens=_as_nonneg_int(usage_dict.get("total_tokens")),
        precached_prompt_tokens=_as_nonneg_int(usage_dict.get("precached_prompt_tokens")),
    )

    return ChatCompletionResponse(
        finish_reason=finish_reason,
        model_id=_sanitize_model_id(payload.get("model"), fallback_model),
        text=text,
        tool_call=tool_call,
        usage=usage,
        functions_state_id=functions_state_id,
    )


class TokenManager:
    """Потокобезопасный single-flight менеджер OAuth-токенов GigaChat."""

    def __init__(
        self,
        client: httpx.AsyncClient,
        *,
        oauth_url: str,
        auth_key: str | None,
        scope: str = "GIGACHAT_API_PERS",
    ) -> None:
        if not auth_key or not auth_key.strip():
            raise RuntimeError("GIGACHAT_AUTH_KEY обязателен для работы TokenManager")
        self._client = client
        self._oauth_url = oauth_url
        self._auth_key = auth_key.strip()
        self._scope = scope
        self._access_token: str | None = None
        self._expires_at: float = 0.0
        self._lock = asyncio.Lock()

    def _is_token_valid(self) -> bool:
        """Проверяет актуальность кэшированного токена по wall-clock time.time() с запасом 90 с."""
        return (
            self._access_token is not None
            and (self._expires_at - _OAUTH_REFRESH_LEEWAY_S) > time.time()
        )

    async def get_token(self, deadline: float) -> str:
        """Возвращает действительный токен, выполняя single-flight обновление при необходимости."""
        cached = self._access_token
        if cached is not None and (self._expires_at - _OAUTH_REFRESH_LEEWAY_S) > time.time():
            return cached

        async with self._lock:
            if self._is_token_valid() and self._access_token is not None:
                return self._access_token
            return await self._fetch_token_locked(deadline)

    async def refresh_if_same(self, failed_token: str, deadline: float) -> str:
        """Обновляет токен после 401 только если он ещё не был обновлён другим вызовом."""
        async with self._lock:
            if (
                self._access_token is not None
                and self._access_token != failed_token
                and self._is_token_valid()
            ):
                return self._access_token
            if self._access_token == failed_token:
                self._access_token = None
                self._expires_at = 0.0
            return await self._fetch_token_locked(deadline)

    async def _fetch_token_locked(self, deadline: float) -> str:
        """Запрашивает новый OAuth-токен под _lock с контролем дедлайна и лимита 128 КБ."""
        loop = asyncio.get_running_loop()
        if loop.time() >= deadline:
            raise TimeoutError("Истёк дедлайн перед запросом OAuth-токена GigaChat")

        rquid = str(uuid.uuid4())
        started = loop.time()
        remaining = deadline - started
        headers = {
            "Content-Type": "application/x-www-form-urlencoded",
            "Accept": "application/json",
            "Accept-Encoding": "identity",
            "RqUID": rquid,
            "Authorization": f"Basic {self._auth_key}",
        }
        status_code: int | None = None

        try:
            async with (
                asyncio.timeout_at(deadline),
                self._client.stream(
                    "POST",
                    self._oauth_url,
                    headers=headers,
                    data={"scope": self._scope},
                    timeout=min(_OAUTH_REQUEST_TIMEOUT_S, max(0.01, remaining)),
                ) as response,
            ):
                status_code = response.status_code
                if status_code != 200:
                    duration_ms = int((loop.time() - started) * 1000)
                    logger.warning(
                        "Ошибка OAuth GigaChat: status=%s rquid=%s is_auth_call=%s duration_ms=%d",
                        status_code,
                        rquid,
                        True,
                        duration_ms,
                    )
                    raise AppError(
                        code="LLM_PROVIDER_ERROR",
                        message="Ошибка авторизации провайдера LLM",
                        status_code=502,
                    )
                raw_body = await _read_limited_bytes(response)
        except httpx.TimeoutException as exc:
            duration_ms = int((loop.time() - started) * 1000)
            logger.warning(
                "Таймаут OAuth GigaChat: exc=%s status=%s rquid=%s is_auth_call=%s duration_ms=%d",
                type(exc).__name__,
                status_code,
                rquid,
                True,
                duration_ms,
            )
            if loop.time() >= deadline:
                raise TimeoutError("Превышен дедлайн при получении OAuth-токена GigaChat") from exc
            raise AppError(
                code="LLM_PROVIDER_ERROR",
                message="Таймаут сервиса авторизации провайдера LLM",
                status_code=502,
            ) from exc
        except httpx.HTTPError as exc:
            duration_ms = int((loop.time() - started) * 1000)
            logger.warning(
                "Сетевая ошибка OAuth GigaChat: exc=%s rquid=%s is_auth_call=%s duration_ms=%d",
                type(exc).__name__,
                rquid,
                True,
                duration_ms,
            )
            raise AppError(
                code="LLM_PROVIDER_ERROR",
                message="Ошибка соединения с сервисом авторизации LLM",
                status_code=502,
            ) from exc

        payload = _decode_json_object(raw_body)
        token = payload.get("access_token")
        raw_expires_at = payload.get("expires_at")
        if (
            not isinstance(token, str)
            or not token.strip()
            or isinstance(raw_expires_at, bool)
            or not isinstance(raw_expires_at, (int, float))
        ):
            raise AppError(
                code="LLM_PROVIDER_ERROR",
                message="Некорректный формат OAuth-ответа провайдера LLM",
                status_code=502,
            )

        expires_at = float(raw_expires_at)
        if not math.isfinite(expires_at) or expires_at <= 0.0:
            raise AppError(
                code="LLM_PROVIDER_ERROR",
                message="Некорректное время жизни токена провайдера LLM",
                status_code=502,
            )
        if expires_at > 1e12:
            expires_at /= 1000.0

        self._access_token = token
        self._expires_at = expires_at
        duration_ms = int((loop.time() - started) * 1000)
        logger.info(
            "OAuth GigaChat выполнен: status=%s rquid=%s is_auth_call=%s duration_ms=%d",
            status_code,
            rquid,
            True,
            duration_ms,
        )
        return token


class GigaChatProvider:
    """Реализация ChatTransport для прямого REST API Sber GigaChat PERS."""

    provider_name: str = "gigachat"
    cancel_cooldown_s: float

    def __init__(
        self,
        settings: Settings,
        *,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        if not settings.gigachat_auth_key:
            raise RuntimeError("GIGACHAT_AUTH_KEY обязателен при использовании провайдера gigachat")

        self._settings = settings
        self.cancel_cooldown_s = settings.gigachat_cancel_cooldown_sec
        self._completions_url = f"{settings.gigachat_base_url}/chat/completions"
        self._client = self._build_http_client(settings, transport)
        self._token_manager = TokenManager(
            self._client,
            oauth_url=settings.gigachat_oauth_url,
            auth_key=settings.gigachat_auth_key,
            scope=settings.gigachat_scope,
        )

    @staticmethod
    def _build_http_client(
        settings: Settings,
        transport: httpx.AsyncBaseTransport | None,
    ) -> httpx.AsyncClient:
        """Создаёт долгоживущий httpx.AsyncClient с явным TLS-контекстом и retries=0."""
        resolved_transport: httpx.AsyncBaseTransport
        if transport is not None:
            resolved_transport = transport
        else:
            ssl_verify: ssl.SSLContext | bool
            if settings.gigachat_ca_bundle is not None:
                ssl_verify = ssl.create_default_context(cafile=settings.gigachat_ca_bundle)
            elif settings.gigachat_verify_ssl:
                # Системное хранилище CA (Windows/Linux) вместо голого certifi без корня Минцифры.
                ssl_verify = ssl.create_default_context()
            else:
                ssl_verify = False
            resolved_transport = httpx.AsyncHTTPTransport(
                verify=ssl_verify,
                limits=httpx.Limits(
                    max_connections=10,
                    max_keepalive_connections=5,
                    keepalive_expiry=30.0,
                ),
                retries=0,
            )

        return httpx.AsyncClient(
            transport=resolved_transport,
            trust_env=False,
            timeout=httpx.Timeout(
                connect=10.0,
                read=float(settings.llm_turn_deadline_s),
                write=10.0,
                pool=10.0,
            ),
        )

    async def prepare_auth(self, *, deadline: float) -> None:
        """Проактивно подготавливает OAuth-токен до входа в семафор."""
        async with asyncio.timeout_at(deadline):
            await self._token_manager.get_token(deadline)

    async def complete(
        self,
        request: ChatCompletionRequest,
        *,
        deadline: float,
        before_physical_send: BeforePhysicalSendHook | None = None,
        on_completions_http: OnCompletionsHttpHook | None = None,
    ) -> ChatCompletionResponse:
        """Отправляет /chat/completions с одним 401-refresh и до 1 транзиентного retry."""
        loop = asyncio.get_running_loop()
        auth_retries = 0
        transient_retries = 0
        async with asyncio.timeout_at(deadline):
            token = await self._token_manager.get_token(deadline)
            while True:
                is_retry = (auth_retries + transient_retries) > 0
                if loop.time() >= deadline:
                    raise TimeoutError("Истёк дедлайн перед вызовом before_physical_send")
                if before_physical_send is not None:
                    before_physical_send(request, is_retry)
                if loop.time() >= deadline:
                    raise TimeoutError("Истёк дедлайн перед отправкой /chat/completions")

                try:
                    result = await self._send_completions_once(
                        request=request,
                        token=token,
                        is_auth_retry=auth_retries > 0,
                        on_completions_http=on_completions_http,
                    )
                except _TransientRetryableError as exc:
                    if (
                        transient_retries >= 1
                        or (deadline - loop.time()) <= _TRANSIENT_RETRY_MIN_REMAINING_S
                    ):
                        raise exc.app_error from exc
                    transient_retries += 1
                    await asyncio.sleep(_TRANSIENT_RETRY_BACKOFF_S)
                    continue

                if result is not None:
                    return result

                if auth_retries >= 1:
                    raise AppError(
                        code="LLM_PROVIDER_ERROR",
                        message="Провайдер LLM отклонил авторизацию после обновления токена",
                        status_code=502,
                    )
                auth_retries += 1
                token = await self._token_manager.refresh_if_same(token, deadline)

    def _build_wire_payload(self, request: ChatCompletionRequest) -> dict[str, Any]:
        """Формирует JSON-тело запроса /chat/completions строго по контракту GigaChat."""
        payload: dict[str, Any] = {
            "model": request.model or self._settings.gigachat_model,
            "messages": request.messages,
            "function_call": request.function_call,
            "max_tokens": request.max_tokens,
        }
        if request.functions:
            payload["functions"] = request.functions
        if request.response_format is not None:
            payload["response_format"] = request.response_format
        if request.temperature is not None:
            payload["temperature"] = request.temperature
        return payload

    async def _send_completions_once(
        self,
        *,
        request: ChatCompletionRequest,
        token: str,
        is_auth_retry: bool,
        on_completions_http: OnCompletionsHttpHook | None,
    ) -> ChatCompletionResponse | None:
        """Выполняет один физический HTTP-запрос /chat/completions; возвращает None при 401."""
        loop = asyncio.get_running_loop()
        started = loop.time()
        headers = {
            "Content-Type": "application/json",
            "Accept": "application/json",
            "Accept-Encoding": "identity",
            "Authorization": f"Bearer {token}",
            "X-Session-ID": request.session_id,
        }
        wire_payload = self._build_wire_payload(request)
        status_code: int | None = None

        # Взводим флаг активного HTTP-запроса прямо перед отправкой; при отмене/таймауте/429
        # он не сбрасывается, чтобы LLMGateway гарантированно выдержал cancel_cooldown_s.
        if on_completions_http is not None:
            on_completions_http(True)

        try:
            async with self._client.stream(
                "POST",
                self._completions_url,
                headers=headers,
                json=wire_payload,
            ) as response:
                status_code = response.status_code
                duration_ms = int((loop.time() - started) * 1000)

                if status_code == 401:
                    if on_completions_http is not None:
                        on_completions_http(False)
                    logger.warning(
                        "GigaChat вернул 401: status=%s is_auth_call=%s duration_ms=%d",
                        status_code,
                        is_auth_retry,
                        duration_ms,
                    )
                    return None

                if status_code == 429:
                    retry_after = _sanitize_retry_after(response.headers.get("retry-after"))
                    logger.warning(
                        "GigaChat вернул 429: status=%s is_auth_call=%s duration_ms=%d",
                        status_code,
                        is_auth_retry,
                        duration_ms,
                    )
                    raise AppError(
                        code="LLM_BUSY",
                        message="Провайдер LLM временно перегружен, повторите чуть позже",
                        status_code=429,
                        headers={"Retry-After": retry_after},
                    )

                if status_code in _TRANSIENT_HTTP_STATUSES:
                    if on_completions_http is not None:
                        on_completions_http(False)
                    logger.warning(
                        "Транзиентная ошибка GigaChat completions: "
                        "status=%s is_auth_call=%s duration_ms=%d",
                        status_code,
                        is_auth_retry,
                        duration_ms,
                    )
                    raise _TransientRetryableError(
                        AppError(
                            code="LLM_PROVIDER_ERROR",
                            message="Ошибка внешнего провайдера LLM",
                            status_code=502,
                        )
                    )

                if status_code != 200:
                    if on_completions_http is not None:
                        on_completions_http(False)
                    logger.warning(
                        "Ошибка GigaChat completions: status=%s is_auth_call=%s duration_ms=%d",
                        status_code,
                        is_auth_retry,
                        duration_ms,
                    )
                    raise AppError(
                        code="LLM_PROVIDER_ERROR",
                        message="Ошибка внешнего провайдера LLM",
                        status_code=502,
                    )

                raw_body = await _read_limited_bytes(response)
                if on_completions_http is not None:
                    on_completions_http(False)
        except httpx.TimeoutException as exc:
            duration_ms = int((loop.time() - started) * 1000)
            logger.warning(
                "Таймаут GigaChat completions: exc=%s status=%s is_auth_call=%s duration_ms=%d",
                type(exc).__name__,
                status_code,
                is_auth_retry,
                duration_ms,
            )
            raise TimeoutError("Превышен таймаут ожидания ответа GigaChat") from exc
        except _TRANSIENT_NETWORK_ERRORS as exc:
            duration_ms = int((loop.time() - started) * 1000)
            logger.warning(
                "Транзиентный сетевой сбой GigaChat completions: "
                "exc=%s is_auth_call=%s duration_ms=%d",
                type(exc).__name__,
                is_auth_retry,
                duration_ms,
            )
            raise _TransientRetryableError(
                AppError(
                    code="LLM_PROVIDER_ERROR",
                    message="Ошибка соединения с провайдером LLM",
                    status_code=502,
                )
            ) from exc
        except httpx.HTTPError as exc:
            duration_ms = int((loop.time() - started) * 1000)
            logger.warning(
                "Сетевая ошибка GigaChat completions: exc=%s is_auth_call=%s duration_ms=%d",
                type(exc).__name__,
                is_auth_retry,
                duration_ms,
            )
            raise AppError(
                code="LLM_PROVIDER_ERROR",
                message="Ошибка соединения с провайдером LLM",
                status_code=502,
            ) from exc

        duration_ms = int((loop.time() - started) * 1000)
        logger.info(
            "GigaChat completions завершён: status=%s is_auth_call=%s duration_ms=%d",
            status_code,
            is_auth_retry,
            duration_ms,
        )
        decoded = _decode_json_object(raw_body)
        return _parse_completion_response(
            decoded,
            fallback_model=self._settings.gigachat_model,
        )

    async def aclose(self) -> None:
        """Закрывает долгоживущий HTTP-клиент при остановке приложения."""
        await self._client.aclose()
