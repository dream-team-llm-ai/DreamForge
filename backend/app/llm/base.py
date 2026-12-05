"""Базовые типы, DTO и протокол провайдера ИИ-тренера."""

from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import Any, Protocol

from app.schemas.dialog import TrainerMode


@dataclass(slots=True)
class MaterialCatalogItem:
    """Лёгкий элемент каталога материалов проекта без полного текста."""

    code: str
    title: str
    kind: str
    chars: int


@dataclass(slots=True)
class LLMRequest:
    """Входной контекст для одного логического хода ИИ-тренера."""

    project_id: str
    dialog_id: str
    mode: TrainerMode
    user_message: str
    active_field: str | None = None
    requested_material_ids: list[str] = field(default_factory=list)
    available_materials: list[MaterialCatalogItem] = field(default_factory=list)
    # Используется только провайдером при имитации чтения get_materials, не для системного промпта.
    materials_by_code: dict[str, str] = field(default_factory=dict)
    load_materials: Callable[[list[str]], Awaitable[dict[str, str]]] | None = None
    current_artifact_data: dict[str, Any] = field(default_factory=dict)
    current_artifact_version: int = 0
    history: list[dict[str, str]] = field(default_factory=list)
    project_title: str = ""
    project_description: str = ""
    onboarding: dict[str, Any] = field(default_factory=dict)


@dataclass(slots=True)
class LLMResult:
    """Сырой результат выполнения хода провайдером LLM."""

    raw_text: str
    model_id: str
    prompt_version: str
    read_source_codes: set[str] = field(default_factory=set)
    agent_steps: list[dict[str, Any]] = field(default_factory=list)


class LLMProvider(Protocol):
    """Единый интерфейс адаптеров LLM-провайдеров (mock, gigachat, openai_compat)."""

    provider_name: str

    async def generate(self, request: LLMRequest) -> LLMResult:
        """Генерирует сырой JSON-ответ модели и безопасную трассу шагов."""
        ...
