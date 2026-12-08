"""Централизованные FastAPI-зависимости для извлечения состояния приложения и БД."""

from typing import Annotated, cast

from fastapi import Depends, Request

from app.config import Settings
from app.core.concurrency import RuntimeLocks
from app.core.rate_limit import RateLimiter
from app.llm.base import ChatTransport
from app.storage.database import DbSessionDep, SessionFactoryDep


def _get_settings(request: Request) -> Settings:
    """Извлекает конфигурацию приложения из app.state."""
    return cast(Settings, request.app.state.settings)


def _get_locks(request: Request) -> RuntimeLocks:
    """Извлекает контейнер блокировок приложения из app.state."""
    return cast(RuntimeLocks, request.app.state.locks)


def _get_llm_provider(request: Request) -> ChatTransport:
    """Извлекает транспорт LLM из app.state."""
    return cast(ChatTransport, request.app.state.llm_provider)


def _get_rate_limiter(request: Request) -> RateLimiter:
    """Извлекает limiter/backoff-трекер приложения из app.state."""
    return cast(RateLimiter, request.app.state.rate_limiter)


SettingsDep = Annotated[Settings, Depends(_get_settings)]
LocksDep = Annotated[RuntimeLocks, Depends(_get_locks)]
LLMProviderDep = Annotated[ChatTransport, Depends(_get_llm_provider)]
RateLimiterDep = Annotated[RateLimiter, Depends(_get_rate_limiter)]

__all__ = [
    "DbSessionDep",
    "LLMProviderDep",
    "LocksDep",
    "RateLimiterDep",
    "SessionFactoryDep",
    "SettingsDep",
]
