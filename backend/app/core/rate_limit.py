"""Ограничение частоты запросов по IP и экспоненциальный backoff по email для защиты периметра."""

import math
import time
from collections import OrderedDict, deque
from dataclasses import dataclass

from fastapi import Request

from app.core.errors import AppError

_WINDOW_SECONDS = 60.0
_LOGIN_FAILURE_RESET_SECONDS = 900.0
_MAX_BACKOFF_SECONDS = 300.0


def extract_client_ip(request: Request) -> str:
    """Извлекает клиентский IP (Uvicorn с --proxy-headers уже учитывает FORWARDED_ALLOW_IPS)."""
    if request.client is not None and request.client.host:
        return request.client.host
    return "unknown"


@dataclass(slots=True)
class _LoginFailureState:
    fail_count: int
    last_fail_ts: float
    blocked_until_ts: float = 0.0


class RateLimiter:
    """In-process ограничитель частоты запросов с ограниченной памятью для 1 воркера."""

    def __init__(self, *, max_keys: int = 10_000) -> None:
        self._max_keys = max(1, max_keys)
        self._ip_windows: OrderedDict[tuple[str, str], deque[float]] = OrderedDict()
        self._login_failures: OrderedDict[str, _LoginFailureState] = OrderedDict()

    def _evict_oldest[K, V](self, mapping: OrderedDict[K, V]) -> None:
        while len(mapping) >= self._max_keys:
            mapping.popitem(last=False)

    def check_ip_limit(
        self,
        scope: str,
        ip: str,
        limit_per_min: int,
        *,
        enabled: bool = True,
    ) -> None:
        """Проверяет скользящее минутное окно запросов по паре (scope, ip)."""
        if not enabled:
            return
        now = time.monotonic()
        cutoff = now - _WINDOW_SECONDS
        key = (scope, ip)

        bucket = self._ip_windows.get(key)
        if bucket is None:
            self._evict_oldest(self._ip_windows)
            bucket = deque()
            self._ip_windows[key] = bucket
        else:
            self._ip_windows.move_to_end(key)

        while bucket and bucket[0] <= cutoff:
            bucket.popleft()

        if len(bucket) >= limit_per_min:
            retry_after = max(1, math.ceil(_WINDOW_SECONDS - (now - bucket[0])))
            raise AppError(
                code="RATE_LIMITED",
                message="Слишком много запросов с вашего адреса, повторите позже",
                status_code=429,
                headers={"Retry-After": str(retry_after)},
            )
        bucket.append(now)

    def check_login_backoff(self, email: str, *, enabled: bool = True) -> None:
        """Отклоняет попытку входа для email в активном окне экспоненциальной блокировки."""
        if not enabled:
            return
        state = self._login_failures.get(email)
        if state is None:
            return
        now = time.monotonic()
        expired = now - state.last_fail_ts > _LOGIN_FAILURE_RESET_SECONDS
        if expired and now >= state.blocked_until_ts:
            self._login_failures.pop(email, None)
            return
        self._login_failures.move_to_end(email)
        if now < state.blocked_until_ts:
            retry_after = max(1, math.ceil(state.blocked_until_ts - now))
            raise AppError(
                code="AUTH_RATE_LIMITED",
                message="Слишком много неудачных попыток входа, повторите позже",
                status_code=429,
                headers={"Retry-After": str(retry_after)},
            )

    def record_login_failure(
        self,
        email: str,
        *,
        threshold: int = 5,
        enabled: bool = True,
    ) -> None:
        """Фиксирует неудачный вход и рассчитывает экспоненциальную задержку после порога."""
        if not enabled:
            return
        now = time.monotonic()
        state = self._login_failures.get(email)
        if state is None or now - state.last_fail_ts > _LOGIN_FAILURE_RESET_SECONDS:
            if state is None:
                self._evict_oldest(self._login_failures)
            state = _LoginFailureState(fail_count=0, last_fail_ts=now)
            self._login_failures[email] = state
        else:
            self._login_failures.move_to_end(email)

        state.fail_count += 1
        state.last_fail_ts = now
        if state.fail_count >= threshold:
            exponent = min(16, state.fail_count - threshold + 1)
            delay_s = min(_MAX_BACKOFF_SECONDS, float(2**exponent))
            state.blocked_until_ts = now + delay_s

    def reset_login_failures(self, email: str) -> None:
        """Сбрасывает счётчик неудачных попыток после успешной аутентификации."""
        self._login_failures.pop(email, None)
