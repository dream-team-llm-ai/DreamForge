"""Реестр ИИ-провайдеров и фабрика иерархической failover-цепочки."""

from __future__ import annotations

from dataclasses import dataclass

from app.config import Settings
from app.llm.base import (
    BeforePhysicalSendHook,
    ChatCompletionRequest,
    ChatCompletionResponse,
    ChatTransport,
    OnCompletionsHttpHook,
)
from app.llm.gigachat import GigaChatProvider
from app.llm.mock import MockLLMProvider
from app.llm.openai_compat import OpenAICompatibleProvider

__all__ = [
    "ProviderChainTransport",
    "ProviderEntry",
    "build_llm_transport",
]


@dataclass(frozen=True, slots=True)
class ProviderEntry:
    """Элемент иерархии провайдеров с собственным транспортом и лимитом конкурентности."""

    name: str
    transport: ChatTransport
    model: str
    max_concurrency: int = 1


class ProviderChainTransport:
    """Обёртка цепочки провайдеров (ChatTransport) для автоматического failover в LLMGateway."""

    def __init__(self, entries: tuple[ProviderEntry, ...]) -> None:
        if not entries:
            raise ValueError("Цепочка ИИ-провайдеров не может быть пустой")
        self.entries = entries
        self.provider_name = entries[0].name
        self.cancel_cooldown_s = entries[0].transport.cancel_cooldown_s

    async def prepare_auth(self, *, deadline: float) -> None:
        """Готовит авторизацию для первого (основного) провайдера цепочки."""
        await self.entries[0].transport.prepare_auth(deadline=deadline)

    async def complete(
        self,
        request: ChatCompletionRequest,
        *,
        deadline: float,
        before_physical_send: BeforePhysicalSendHook | None = None,
        on_completions_http: OnCompletionsHttpHook | None = None,
    ) -> ChatCompletionResponse:
        """Прямой вызов делегирует первому провайдеру; полный failover ведёт LLMGateway."""
        return await self.entries[0].transport.complete(
            request,
            deadline=deadline,
            before_physical_send=before_physical_send,
            on_completions_http=on_completions_http,
        )

    async def aclose(self) -> None:
        """Закрывает сетевые клиенты всех провайдеров цепочки даже при ошибке одного из них."""
        first_exc: Exception | None = None
        for entry in self.entries:
            try:
                await entry.transport.aclose()
            except Exception as exc:
                if first_exc is None:
                    first_exc = exc
        if first_exc is not None:
            raise first_exc


def _build_entry(provider_id: str, settings: Settings) -> ProviderEntry:
    """Создаёт ProviderEntry по идентификатору провайдера и настройкам приложения."""
    if provider_id == "mock":
        return ProviderEntry(
            name="mock",
            transport=MockLLMProvider(),
            model="mock",
            max_concurrency=4,
        )

    if provider_id == "gigachat":
        return ProviderEntry(
            name="gigachat",
            transport=GigaChatProvider(settings),
            model=settings.gigachat_model,
            max_concurrency=1,
        )

    if provider_id == "cloudru":
        api_key = (
            settings.cloudru_api_key.get_secret_value().strip()
            if settings.cloudru_api_key is not None
            else ""
        )
        if not api_key:
            raise RuntimeError("CLOUDRU_API_KEY обязателен при использовании провайдера cloudru")
        return ProviderEntry(
            name="cloudru",
            transport=OpenAICompatibleProvider(
                provider_name="cloudru",
                base_url=settings.cloudru_base_url,
                api_key=api_key,
                model=settings.cloudru_model,
                timeout_s=float(settings.llm_turn_deadline_s),
            ),
            model=settings.cloudru_model,
            max_concurrency=settings.cloudru_max_concurrency,
        )

    if provider_id == "openrouter":
        api_key = (
            settings.openrouter_api_key.get_secret_value().strip()
            if settings.openrouter_api_key is not None
            else ""
        )
        if not api_key:
            raise RuntimeError(
                "OPENROUTER_API_KEY обязателен при использовании провайдера openrouter"
            )
        extra_headers: dict[str, str] = {"X-Title": settings.openrouter_app_title}
        if settings.openrouter_site_url:
            extra_headers["HTTP-Referer"] = settings.openrouter_site_url
        return ProviderEntry(
            name="openrouter",
            transport=OpenAICompatibleProvider(
                provider_name="openrouter",
                base_url=settings.openrouter_base_url,
                api_key=api_key,
                model=settings.openrouter_model,
                timeout_s=float(settings.llm_turn_deadline_s),
                extra_headers=extra_headers,
            ),
            model=settings.openrouter_model,
            max_concurrency=settings.openrouter_max_concurrency,
        )

    extra_cfg = settings.extra_llm_providers.get(provider_id)
    if extra_cfg is not None:
        return ProviderEntry(
            name=extra_cfg.id,
            transport=OpenAICompatibleProvider(
                provider_name=extra_cfg.id,
                base_url=extra_cfg.base_url,
                api_key=extra_cfg.api_key.get_secret_value(),
                model=extra_cfg.model,
                timeout_s=float(settings.llm_turn_deadline_s),
                extra_headers=extra_cfg.headers,
            ),
            model=extra_cfg.model,
            max_concurrency=extra_cfg.max_concurrency,
        )

    raise ValueError(f"Неизвестный ИИ-провайдер: '{provider_id}'")


def build_llm_transport(settings: Settings) -> ChatTransport:
    """Строит транспорт или failover-цепочку транспортов согласно активной конфигурации."""
    chain = settings.resolved_provider_chain
    if chain == ("mock",):
        return MockLLMProvider()
    if chain == ("gigachat",):
        return GigaChatProvider(settings)
    entries = tuple(_build_entry(provider_id, settings) for provider_id in chain)
    return ProviderChainTransport(entries)
