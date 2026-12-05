"""Шлюз, парсер и mock-провайдер ИИ-тренера."""

from app.llm.base import LLMProvider, LLMRequest, LLMResult, MaterialCatalogItem
from app.llm.mock import MockLLMProvider
from app.llm.parser import parse_and_validate_envelope

__all__ = [
    "LLMProvider",
    "LLMRequest",
    "LLMResult",
    "MaterialCatalogItem",
    "MockLLMProvider",
    "parse_and_validate_envelope",
]
