"""Шлюз конкурентности, дедлайнов и failover-цепочки для вызовов ChatTransport."""

from __future__ import annotations

import asyncio
import logging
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
from app.llm.registry import ProviderChainTransport, ProviderEntry

__all__ = ["LLMGateway"]

logger = logging.getLogger("dreamforge.llm.gateway")

_FAILOVER_MIN_REMAINING_S = 6.0
_FAILOVER_HTTP_STATUSES: frozenset[int] = frozenset({401, 403, 404, 429, 500, 502, 503, 504})
_FAILOVER_ERROR_CODES: frozenset[str] = frozenset({"LLM_BUSY", "LLM_PROVIDER_ERROR"})


def _is_failover_app_error(exc: AppError) -> bool:
    """Определяет, допускает ли ошибка AppError автоматический переход к резервному провайдеру."""
    return exc.status_code in _FAILOVER_HTTP_STATUSES or exc.code in _FAILOVER_ERROR_CODES


class LLMGateway:
    """Координирует OAuth, per-provider семафоры, cooldown, дедлайны и failover-цепочку."""

    def __init__(
        self,
        transport: ChatTransport,
        locks: RuntimeLocks,
        settings: Settings,
    ) -> None:
        self._transport = transport
        self._locks = locks
        self._settings = settings
        self._failed_in_turn: set[str] = set()
        self._is_chain = isinstance(transport, ProviderChainTransport)
        if isinstance(transport, ProviderChainTransport):
            self._entries: tuple[ProviderEntry, ...] = transport.entries
        else:
            self._entries = (
                ProviderEntry(
                    name=transport.provider_name,
                    transport=transport,
                    model="",
                    max_concurrency=1,
                ),
            )

    @property
    def provider_name(self) -> str:
        """Возвращает идентификатор основного подключённого транспорта провайдера."""
        return self._transport.provider_name

    async def prepare_auth(self, *, deadline: float) -> None:
        """Фаза A: проактивно подготавливает авторизацию основного провайдера до входа в семафор."""
        first = self._entries[0]
        if len(self._entries) == 1:
            async with asyncio.timeout_at(deadline):
                await first.transport.prepare_auth(deadline=deadline)
            return

        loop = asyncio.get_running_loop()
        auth_deadline = min(deadline, loop.time() + 10.0)
        try:
            async with asyncio.timeout_at(auth_deadline):
                await first.transport.prepare_auth(deadline=auth_deadline)
        except (AppError, TimeoutError) as exc:
            logger.warning(
                "Сбой prepare_auth у основного провайдера %s (%s), остаётся резерв %s",
                first.name,
                type(exc).__name__,
                self._entries[1].name,
            )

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
        """Выполняет вызов по иерархии провайдеров с per-provider очередью и failover."""
        loop = asyncio.get_running_loop()
        remaining_before_wait = deadline - loop.time()
        if remaining_before_wait <= 0:
            raise TimeoutError("Истёк дедлайн хода до входа в очередь LLM")
        if remaining_before_wait < min_remaining_s:
            raise InsufficientRemainingTimeError()

        physical_send_started = False

        def _scoped_before_send(req: ChatCompletionRequest, is_retry: bool) -> None:
            nonlocal physical_send_started
            if before_physical_send is None:
                return
            effective_retry = is_retry or physical_send_started
            before_physical_send(req, effective_retry)
            physical_send_started = True

        last_error: BaseException | None = None
        candidates = tuple(
            entry for entry in self._entries if entry.name not in self._failed_in_turn
        )
        if not candidates:
            candidates = self._entries
        total = len(candidates)

        for idx, entry in enumerate(candidates):
            has_next = idx + 1 < total
            remaining_now = deadline - loop.time()
            if remaining_now <= 0:
                if last_error is not None:
                    raise last_error
                raise TimeoutError("Истёк дедлайн хода перед попыткой провайдера LLM")

            if idx > 0 and remaining_now < _FAILOVER_MIN_REMAINING_S:
                if last_error is not None:
                    raise last_error
                raise TimeoutError("Недостаточно оставшегося времени для резервного провайдера LLM")

            if has_next and remaining_now > 20.0:
                attempt_deadline = min(deadline, loop.time() + max(15.0, remaining_now * 0.55))
            else:
                attempt_deadline = deadline

            use_legacy_slot = (not self._is_chain) or entry.name == "gigachat"

            try:
                if idx > 0:
                    async with asyncio.timeout_at(attempt_deadline):
                        await entry.transport.prepare_auth(deadline=attempt_deadline)

                response = await self._call_single_entry(
                    entry=entry,
                    request=request,
                    attempt_deadline=attempt_deadline,
                    telemetry=telemetry,
                    accept_meta=accept_meta,
                    before_physical_send=_scoped_before_send,
                    use_legacy_slot=use_legacy_slot,
                )
            except InsufficientRemainingTimeError:
                raise
            except AppError as exc:
                last_error = exc
                if (
                    has_next
                    and _is_failover_app_error(exc)
                    and (deadline - loop.time()) >= _FAILOVER_MIN_REMAINING_S
                ):
                    self._failed_in_turn.add(entry.name)
                    logger.warning(
                        "LLM failover: from=%s to=%s code=%s status=%d",
                        entry.name,
                        candidates[idx + 1].name,
                        exc.code,
                        exc.status_code,
                    )
                    continue
                raise
            except TimeoutError as exc:
                last_error = exc
                if has_next and (deadline - loop.time()) >= _FAILOVER_MIN_REMAINING_S:
                    self._failed_in_turn.add(entry.name)
                    logger.warning(
                        "LLM failover: from=%s to=%s reason=TimeoutError",
                        entry.name,
                        candidates[idx + 1].name,
                    )
                    continue
                raise

            telemetry.prompt_tokens += response.usage.prompt_tokens
            telemetry.completion_tokens += response.usage.completion_tokens
            telemetry.precached_prompt_tokens += response.usage.precached_prompt_tokens
            if response.model_id:
                telemetry.model_id = response.model_id
            return response

        if last_error is not None:
            raise last_error
        raise RuntimeError("Цепочка ИИ-провайдеров пуста")

    async def _call_single_entry(
        self,
        *,
        entry: ProviderEntry,
        request: ChatCompletionRequest,
        attempt_deadline: float,
        telemetry: TurnTelemetry,
        accept_meta: dict[str, Any] | None,
        before_physical_send: BeforePhysicalSendHook,
        use_legacy_slot: bool,
    ) -> ChatCompletionResponse:
        """Выполняет Фазу B (очередь + cooldown) и Фазу C (complete) для одного провайдера."""
        loop = asyncio.get_running_loop()
        semaphore = self._locks.get_provider_semaphore(
            entry.name,
            entry.max_concurrency,
            use_legacy_slot=use_legacy_slot,
        )
        wait_started = loop.time()
        wait_end = min(attempt_deadline, wait_started + float(self._settings.llm_queue_wait_cap_s))
        acquired = False
        wait_recorded = False
        cooldown_armed = False

        try:
            try:
                async with asyncio.timeout_at(wait_end):
                    await semaphore.acquire()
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

            remaining_after_acquire = attempt_deadline - loop.time()
            if remaining_after_acquire <= 0:
                raise TimeoutError("Истёк дедлайн хода сразу после захвата семафора")

            cooldown_until = self._locks.get_provider_cooldown_until(
                entry.name,
                use_legacy_slot=use_legacy_slot,
            )
            cooldown_left = cooldown_until - loop.time()
            if cooldown_left > 0.0:
                if cooldown_left >= remaining_after_acquire:
                    raise TimeoutError("Остаток дедлайна меньше обязательного cooldown провайдера")
                try:
                    async with asyncio.timeout_at(wait_end):
                        await asyncio.sleep(cooldown_left)
                except TimeoutError as exc:
                    telemetry.queue_wait_ms += max(0, int((loop.time() - wait_started) * 1000))
                    wait_recorded = True
                    if loop.time() >= attempt_deadline:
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

            if attempt_deadline - loop.time() <= 0:
                raise TimeoutError("Истёк дедлайн хода перед вызовом транспорта модели")

            def _on_completions_http(active: bool) -> None:
                nonlocal cooldown_armed
                cooldown_armed = active

            try:
                async with asyncio.timeout_at(attempt_deadline):
                    return await entry.transport.complete(
                        request,
                        deadline=attempt_deadline,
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
                if cooldown_armed and entry.transport.cancel_cooldown_s > 0.0:
                    target_until = loop.time() + float(entry.transport.cancel_cooldown_s)
                    self._locks.update_provider_cooldown_until(
                        entry.name,
                        target_until,
                        use_legacy_slot=use_legacy_slot,
                    )
                semaphore.release()
