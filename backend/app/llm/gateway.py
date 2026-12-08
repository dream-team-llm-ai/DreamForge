"""Шлюз конкурентности и дедлайнов для вызовов ChatTransport (Фазы A/B/C)."""

from __future__ import annotations

import asyncio
from typing import Any

from app.config import Settings
from app.core.concurrency import RuntimeLocks
from app.core.errors import AppError
from app.llm.base import (
    BeforePhysicalSendHook,
    ChatCompletionRequest,
    ChatCompletionResponse,
    ChatTransport,
    InsufficientRemainingTimeError,
    TurnTelemetry,
)

__all__ = ["LLMGateway"]


class LLMGateway:
    """Координирует OAuth, Semaphore(1), cooldown и абсолютный дедлайн одного хода."""

    def __init__(
        self,
        transport: ChatTransport,
        locks: RuntimeLocks,
        settings: Settings,
    ) -> None:
        self._transport = transport
        self._locks = locks
        self._settings = settings

    @property
    def provider_name(self) -> str:
        """Возвращает идентификатор подключённого транспорта провайдера."""
        return self._transport.provider_name

    async def prepare_auth(self, *, deadline: float) -> None:
        """Фаза A: проактивно подготавливает OAuth-токен до входа в семафор."""
        async with asyncio.timeout_at(deadline):
            await self._transport.prepare_auth(deadline=deadline)

    async def call_model(
        self,
        request: ChatCompletionRequest,
        *,
        deadline: float,
        min_remaining_s: float,
        telemetry: TurnTelemetry,
        accept_meta: dict[str, Any] | None = None,
        before_physical_send: BeforePhysicalSendHook | None = None,
    ) -> ChatCompletionResponse:
        """Выполняет Фазу B (очередь + cooldown) и Фазу C (transport.complete) под Semaphore(1)."""
        loop = asyncio.get_running_loop()
        remaining_before_wait = deadline - loop.time()
        if remaining_before_wait <= 0:
            raise TimeoutError("Истёк дедлайн хода до входа в очередь LLM")
        if remaining_before_wait < min_remaining_s:
            raise InsufficientRemainingTimeError()

        wait_started = loop.time()
        wait_end = min(deadline, wait_started + float(self._settings.llm_queue_wait_cap_s))
        acquired = False
        wait_recorded = False
        cooldown_armed = False

        try:
            try:
                async with asyncio.timeout_at(wait_end):
                    await self._locks.llm_semaphore.acquire()
                    acquired = True
            except TimeoutError as exc:
                telemetry.queue_wait_ms += max(0, int((loop.time() - wait_started) * 1000))
                wait_recorded = True
                raise AppError(
                    code="LLM_BUSY",
                    message="Сервис ИИ-тренера временно перегружен, повторите позже",
                    status_code=429,
                    headers={"Retry-After": "5"},
                    details=dict(accept_meta) if accept_meta else None,
                ) from exc

            remaining_after_acquire = deadline - loop.time()
            if remaining_after_acquire <= 0:
                raise TimeoutError("Истёк дедлайн хода сразу после захвата семафора")

            cooldown_left = self._locks.llm_cooldown_until - loop.time()
            if cooldown_left > 0.0:
                if cooldown_left >= remaining_after_acquire:
                    raise TimeoutError("Остаток дедлайна меньше обязательного cooldown провайдера")
                try:
                    async with asyncio.timeout_at(wait_end):
                        await asyncio.sleep(cooldown_left)
                except TimeoutError as exc:
                    telemetry.queue_wait_ms += max(0, int((loop.time() - wait_started) * 1000))
                    wait_recorded = True
                    if loop.time() >= deadline:
                        raise TimeoutError(
                            "Истёк дедлайн хода во время cooldown провайдера"
                        ) from exc
                    raise AppError(
                        code="LLM_BUSY",
                        message="Сервис ИИ-тренера временно перегружен, повторите позже",
                        status_code=429,
                        headers={"Retry-After": "5"},
                        details=dict(accept_meta) if accept_meta else None,
                    ) from exc

            telemetry.queue_wait_ms += max(0, int((loop.time() - wait_started) * 1000))
            wait_recorded = True

            if deadline - loop.time() <= 0:
                raise TimeoutError("Истёк дедлайн хода перед вызовом транспорта модели")

            def _on_completions_http(active: bool) -> None:
                nonlocal cooldown_armed
                cooldown_armed = active

            try:
                async with asyncio.timeout_at(deadline):
                    response = await self._transport.complete(
                        request,
                        deadline=deadline,
                        before_physical_send=before_physical_send,
                        on_completions_http=_on_completions_http,
                    )
            except AppError as exc:
                if exc.status_code == 429 and accept_meta:
                    merged_details = dict(exc.details) if isinstance(exc.details, dict) else {}
                    merged_details.update(accept_meta)
                    raise AppError(
                        code=exc.code,
                        message=exc.message,
                        status_code=exc.status_code,
                        details=merged_details,
                        headers=dict(exc.headers) if exc.headers else {"Retry-After": "5"},
                    ) from exc
                raise
        finally:
            if not wait_recorded:
                telemetry.queue_wait_ms += max(0, int((loop.time() - wait_started) * 1000))
            if acquired:
                if cooldown_armed and self._transport.cancel_cooldown_s > 0.0:
                    target_until = loop.time() + float(self._transport.cancel_cooldown_s)
                    if target_until > self._locks.llm_cooldown_until:
                        self._locks.llm_cooldown_until = target_until
                self._locks.llm_semaphore.release()

        telemetry.prompt_tokens += response.usage.prompt_tokens
        telemetry.completion_tokens += response.usage.completion_tokens
        telemetry.precached_prompt_tokens += response.usage.precached_prompt_tokens
        if response.model_id:
            telemetry.model_id = response.model_id
        return response
