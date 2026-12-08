"""Шлюз, транспорты, парсер и mock-провайдер ИИ-тренера."""

from app.llm.base import (
    AgentTurnResult,
    BeforePhysicalSendHook,
    ChatCompletionRequest,
    ChatCompletionResponse,
    ChatToolCall,
    ChatTransport,
    FinishReason,
    FunctionCallMode,
    InsufficientRemainingTimeError,
    LLMRequest,
    MaterialCatalogItem,
    OnCompletionsHttpHook,
    TokenUsage,
    TurnTelemetry,
)
from app.llm.gateway import LLMGateway
from app.llm.gigachat import GigaChatProvider
from app.llm.mock import MockLLMProvider
from app.llm.parser import parse_and_validate_envelope

__all__ = [
    "AgentTurnResult",
    "BeforePhysicalSendHook",
    "ChatCompletionRequest",
    "ChatCompletionResponse",
    "ChatToolCall",
    "ChatTransport",
    "FinishReason",
    "FunctionCallMode",
    "GigaChatProvider",
    "InsufficientRemainingTimeError",
    "LLMGateway",
    "LLMRequest",
    "MaterialCatalogItem",
    "MockLLMProvider",
    "OnCompletionsHttpHook",
    "TokenUsage",
    "TurnTelemetry",
    "parse_and_validate_envelope",
]
