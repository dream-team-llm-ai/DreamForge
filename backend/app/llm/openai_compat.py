"""Универсальный OpenAI-совместимый адаптер транспорта LLM поверх httpx.AsyncClient."""

from __future__ import annotations

import asyncio
import json
import logging
import re
from collections import deque
from typing import Any

import httpx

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

__all__ = ["OpenAICompatibleProvider"]

logger = logging.getLogger("dreamforge.llm.openai_compat")

_MAX_RESPONSE_BYTES = 131_072
_STREAM_CHUNK_SIZE = 8192
_MODEL_ID_RE = re.compile(r"^[A-Za-z0-9._:/-]{1,128}$")
_TRANSIENT_HTTP_STATUSES: frozenset[int] = frozenset({502, 503, 504})
_TRANSIENT_RETRY_BACKOFF_S = 1.0
_TRANSIENT_RETRY_MIN_REMAINING_S = 10.0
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
    """Проверяет model_id ответа (включая префиксы provider/model) по allowlist."""
    if isinstance(raw, str):
        cleaned = raw.strip()
        if _MODEL_ID_RE.fullmatch(cleaned):
            return cleaned
    return fallback


def _as_nonneg_int(value: Any) -> int:
    """Безопасно извлекает неотрицательное целое число из статистики токенов."""
    if isinstance(value, int) and not isinstance(value, bool) and value >= 0:
        return value
    return 0


def _stringify_arguments(raw_args: Any) -> str:
    """Сериализует аргументы вызова инструмента в JSON-строку для OpenAI tool_calls."""
    if isinstance(raw_args, str):
        stripped = raw_args.strip()
        return stripped if stripped else "{}"
    if isinstance(raw_args, dict):
        return json.dumps(raw_args, ensure_ascii=False)
    return "{}"


def _translate_tools(functions: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Преобразует описания функций формата GigaChat в массив OpenAI tools."""
    tools: list[dict[str, Any]] = []
    for fn in functions:
        name = fn.get("name")
        if not isinstance(name, str) or not name:
            continue
        function_def: dict[str, Any] = {"name": name}
        desc = fn.get("description")
        if isinstance(desc, str) and desc:
            function_def["description"] = desc
        params = fn.get("parameters")
        if isinstance(params, dict):
            function_def["parameters"] = params
        else:
            function_def["parameters"] = {"type": "object", "properties": {}}
        tools.append({"type": "function", "function": function_def})
    return tools


def _translate_messages(messages: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], bool]:
    """Преобразует историю сообщений (assistant.function_call / role=function) в OpenAI tools."""
    translated: list[dict[str, Any]] = []
    pending_call_ids: deque[str] = deque()
    has_tool_history = False

    for idx, msg in enumerate(messages):
        role = str(msg.get("role") or "")
        if role == "assistant" and isinstance(msg.get("function_call"), dict):
            fc = msg["function_call"]
            fc_name = str(fc.get("name") or "")
            raw_state = msg.get("functions_state_id")
            call_id = (
                raw_state.strip()
                if isinstance(raw_state, str) and raw_state.strip()
                else f"call_{idx}"
            )
            pending_call_ids.append(call_id)
            has_tool_history = True
            translated.append(
                {
                    "role": "assistant",
                    "content": msg.get("content") or None,
                    "tool_calls": [
                        {
                            "id": call_id,
                            "type": "function",
                            "function": {
                                "name": fc_name,
                                "arguments": _stringify_arguments(fc.get("arguments")),
                            },
                        }
                    ],
                }
            )
            continue

        if role == "function":
            call_id = pending_call_ids.popleft() if pending_call_ids else f"call_orphan_{idx}"
            has_tool_history = True
            raw_content = msg.get("content")
            content_str = (
                raw_content
                if isinstance(raw_content, str)
                else json.dumps(raw_content if raw_content is not None else {}, ensure_ascii=False)
            )
            translated.append(
                {
                    "role": "tool",
                    "tool_call_id": call_id,
                    "content": content_str,
                }
            )
            continue

        content = msg.get("content")
        translated.append(
            {
                "role": role,
                "content": content if isinstance(content, str) else "",
            }
        )

    return translated, has_tool_history


async def _read_limited_bytes(response: httpx.Response) -> bytes:
    """Читает потоковый ответ в пределах 128 КБ с защитой от чрезмерного объёма."""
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


def _extract_tool_call(message: dict[str, Any]) -> ChatToolCall | None:
    """Извлекает первый tool_call (OpenAI tool_calls или legacy function_call) из ответа."""
    raw_tool_calls = message.get("tool_calls")
    if isinstance(raw_tool_calls, list) and raw_tool_calls:
        first = raw_tool_calls[0]
        if isinstance(first, dict):
            fn = first.get("function")
            if isinstance(fn, dict):
                fn_name = fn.get("name")
                if isinstance(fn_name, str) and fn_name:
                    raw_args = fn.get("arguments")
                    arguments: dict[str, Any] | str = (
                        raw_args if isinstance(raw_args, (dict, str)) else {}
                    )
                    raw_id = first.get("id")
                    state_id = (
                        raw_id.strip() if isinstance(raw_id, str) and raw_id.strip() else None
                    )
                    return ChatToolCall(name=fn_name, arguments=arguments, state_id=state_id)

    raw_fc = message.get("function_call")
    if isinstance(raw_fc, dict):
        fc_name = raw_fc.get("name")
        if isinstance(fc_name, str) and fc_name:
            raw_args = raw_fc.get("arguments")
            arguments = raw_args if isinstance(raw_args, (dict, str)) else {}
            return ChatToolCall(name=fc_name, arguments=arguments, state_id=None)

    return None


def _map_finish_reason(raw_reason: Any, *, has_tool_call: bool, has_text: bool) -> FinishReason:
    """Приводит OpenAI finish_reason к внутреннему FinishReason."""
    if has_tool_call:
        return "function_call"
    reason = str(raw_reason or "").strip().lower()
    if reason in {"tool_calls", "function_call"}:
        return "function_call"
    if reason in {"content_filter", "blacklist"}:
        return "blacklist"
    if reason == "length":
        return "length"
    if reason in {"stop", "end_turn"}:
        return "stop"
    if reason == "error":
        return "error"
    return "stop" if has_text else "error"


def _parse_openai_response(
    payload: dict[str, Any],
    *,
    fallback_model: str,
) -> ChatCompletionResponse:
    """Преобразует JSON-ответ OpenAI-совместимого /chat/completions в ChatCompletionResponse."""
    choices = payload.get("choices")
    if not isinstance(choices, list) or not choices or not isinstance(choices[0], dict):
        raise AppError(
            code="LLM_PROVIDER_ERROR",
            message="Ответ провайдера LLM не содержит вариантов генерации",
            status_code=502,
        )

    choice = choices[0]
    raw_message = choice.get("message")
    message: dict[str, Any] = raw_message if isinstance(raw_message, dict) else {}

    raw_content = message.get("content")
    text = raw_content if isinstance(raw_content, str) else None
    tool_call = _extract_tool_call(message)
    has_text = bool(text and text.strip())
    finish_reason = _map_finish_reason(
        choice.get("finish_reason"),
        has_tool_call=tool_call is not None,
        has_text=has_text,
    )

    raw_usage = payload.get("usage")
    usage_dict: dict[str, Any] = raw_usage if isinstance(raw_usage, dict) else {}
    details = usage_dict.get("prompt_tokens_details")
    cached_tokens = _as_nonneg_int(details.get("cached_tokens")) if isinstance(details, dict) else 0
    usage = TokenUsage(
        prompt_tokens=_as_nonneg_int(usage_dict.get("prompt_tokens")),
        completion_tokens=_as_nonneg_int(usage_dict.get("completion_tokens")),
        total_tokens=_as_nonneg_int(usage_dict.get("total_tokens")),
        precached_prompt_tokens=cached_tokens,
    )

    return ChatCompletionResponse(
        finish_reason=finish_reason,
        model_id=_sanitize_model_id(payload.get("model"), fallback_model),
        text=text,
        tool_call=tool_call,
        usage=usage,
        functions_state_id=tool_call.state_id if tool_call is not None else None,
    )


class OpenAICompatibleProvider:
    """Адаптер любого OpenAI-совместимого /chat/completions провайдера (Cloud.ru, OpenRouter)."""

    def __init__(
        self,
        *,
        provider_name: str,
        base_url: str,
        api_key: str,
        model: str,
        timeout_s: float = 60.0,
        extra_headers: dict[str, str] | None = None,
        cancel_cooldown_s: float = 0.0,
        verify_ssl: bool = True,
        client: httpx.AsyncClient | None = None,
    ) -> None:
        cleaned_key = api_key.strip()
        if not cleaned_key:
            raise ValueError(f"API key обязателен для провайдера {provider_name}")
        cleaned_base = base_url.strip().rstrip("/")
        if not cleaned_base.startswith(("https://", "http://")):
            raise ValueError(f"Некорректный base_url для провайдера {provider_name}")
        cleaned_model = model.strip()
        if not cleaned_model:
            raise ValueError(f"Идентификатор модели обязателен для провайдера {provider_name}")

        self.provider_name = provider_name
        self.cancel_cooldown_s = float(cancel_cooldown_s)
        self._model = cleaned_model
        self._api_key = cleaned_key
        self._completions_url = f"{cleaned_base}/chat/completions"
        self._extra_headers = {
            k.strip(): v.strip()
            for k, v in (extra_headers or {}).items()
            if k.strip() and v.strip()
        }
        self._owns_client = client is None
        self._client = client or httpx.AsyncClient(
            verify=verify_ssl,
            trust_env=False,
            timeout=httpx.Timeout(
                connect=10.0,
                read=max(5.0, float(timeout_s)),
                write=10.0,
                pool=10.0,
            ),
        )

    async def prepare_auth(self, *, deadline: float) -> None:
        """Для Bearer API-ключа предварительный OAuth-обмен не требуется."""
        _ = deadline

    async def complete(
        self,
        request: ChatCompletionRequest,
        *,
        deadline: float,
        before_physical_send: BeforePhysicalSendHook | None = None,
        on_completions_http: OnCompletionsHttpHook | None = None,
    ) -> ChatCompletionResponse:
        """Отправляет /chat/completions в OpenAI-формате с до 1 транзиентного retry."""
        loop = asyncio.get_running_loop()
        transient_retries = 0
        async with asyncio.timeout_at(deadline):
            while True:
                is_retry = transient_retries > 0
                if loop.time() >= deadline:
                    raise TimeoutError("Истёк дедлайн перед вызовом before_physical_send")
                if before_physical_send is not None:
                    before_physical_send(request, is_retry)
                if loop.time() >= deadline:
                    raise TimeoutError("Истёк дедлайн перед отправкой /chat/completions")

                try:
                    return await self._send_completions_once(
                        request=request,
                        is_retry=is_retry,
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

    def _build_wire_payload(self, request: ChatCompletionRequest) -> dict[str, Any]:
        """Формирует OpenAI-совместимый payload с трансляцией tool-calling."""
        translated_messages, has_tool_history = _translate_messages(request.messages)
        target_model = (
            request.model.strip()
            if isinstance(request.model, str) and request.model.strip()
            else self._model
        )
        payload: dict[str, Any] = {
            "model": target_model,
            "messages": translated_messages,
            "max_tokens": request.max_tokens,
        }
        tools = _translate_tools(request.functions) if request.functions else []
        if request.function_call == "auto" and tools:
            payload["tools"] = tools
            payload["tool_choice"] = "auto"
        elif request.function_call == "none" and has_tool_history and tools:
            payload["tools"] = tools
            payload["tool_choice"] = "none"

        if request.response_format is not None:
            payload["response_format"] = request.response_format
        if request.temperature is not None:
            payload["temperature"] = request.temperature
        return payload

    async def _send_completions_once(
        self,
        *,
        request: ChatCompletionRequest,
        is_retry: bool,
        on_completions_http: OnCompletionsHttpHook | None,
    ) -> ChatCompletionResponse:
        """Выполняет один HTTP-запрос /chat/completions без утечки секретов и сырых тел."""
        loop = asyncio.get_running_loop()
        started = loop.time()
        headers: dict[str, str] = {
            "Content-Type": "application/json",
            "Accept": "application/json",
            "Authorization": f"Bearer {self._api_key}",
            **self._extra_headers,
        }
        wire_payload = self._build_wire_payload(request)
        status_code: int | None = None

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

                if status_code == 429:
                    retry_after = _sanitize_retry_after(response.headers.get("retry-after"))
                    logger.warning(
                        "%s вернул 429: status=%s is_retry=%s duration_ms=%d",
                        self.provider_name,
                        status_code,
                        is_retry,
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
                        "Транзиентная ошибка %s completions: status=%s is_retry=%s duration_ms=%d",
                        self.provider_name,
                        status_code,
                        is_retry,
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
                        "Ошибка %s completions: status=%s is_retry=%s duration_ms=%d",
                        self.provider_name,
                        status_code,
                        is_retry,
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
                "Таймаут %s completions: exc=%s status=%s is_retry=%s duration_ms=%d",
                self.provider_name,
                type(exc).__name__,
                status_code,
                is_retry,
                duration_ms,
            )
            raise TimeoutError(f"Превышен таймаут ожидания ответа {self.provider_name}") from exc
        except _TRANSIENT_NETWORK_ERRORS as exc:
            duration_ms = int((loop.time() - started) * 1000)
            logger.warning(
                "Транзиентный сетевой сбой %s completions: exc=%s is_retry=%s duration_ms=%d",
                self.provider_name,
                type(exc).__name__,
                is_retry,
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
                "Сетевая ошибка %s completions: exc=%s is_retry=%s duration_ms=%d",
                self.provider_name,
                type(exc).__name__,
                is_retry,
                duration_ms,
            )
            raise AppError(
                code="LLM_PROVIDER_ERROR",
                message="Ошибка соединения с провайдером LLM",
                status_code=502,
            ) from exc

        duration_ms = int((loop.time() - started) * 1000)
        logger.info(
            "%s completions завершён: status=%s is_retry=%s duration_ms=%d",
            self.provider_name,
            status_code,
            is_retry,
            duration_ms,
        )
        decoded = _decode_json_object(raw_body)
        return _parse_openai_response(
            decoded,
            fallback_model=str(wire_payload["model"]),
        )

    async def aclose(self) -> None:
        """Закрывает внутренний HTTP-клиент при остановке приложения."""
        if self._owns_client:
            await self._client.aclose()
