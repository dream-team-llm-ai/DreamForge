"""Базовые типы, DTO и протокол транспорта ИИ-тренера."""

from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import Any, Literal, Protocol

from app.schemas.dialog import AIEnvelope, TrainerMode, TrainerStyle

FunctionCallMode = Literal["auto", "none"]
FinishReason = Literal["stop", "function_call", "length", "blacklist", "error"]


class InsufficientRemainingTimeError(Exception):
    """Остаток общего дедлайна меньше минимального порога для следующего вызова модели."""


@dataclass(slots=True)
class ChatCompletionRequest:
    """Низкоуровневый wire-запрос к транспорту модели."""

    messages: list[dict[str, Any]]
    session_id: str
    function_call: FunctionCallMode = "auto"
    functions: list[dict[str, Any]] = field(default_factory=list)
    max_tokens: int = 2200
    response_format: dict[str, Any] | None = None
    model: str | None = None
    temperature: float | None = None


BeforePhysicalSendHook = Callable[[ChatCompletionRequest, bool], None]
OnCompletionsHttpHook = Callable[[bool], None]


@dataclass(frozen=True, slots=True)
class ChatToolCall:
    """Вызов инструмента, запрошенный моделью."""

    name: str
    arguments: dict[str, Any] | str
    state_id: str | None = None


@dataclass(frozen=True, slots=True)
class TokenUsage:
    """Счётчики токенов ответа модели (для логов и eval-отчёта, не для UI)."""

    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0
    precached_prompt_tokens: int = 0


@dataclass(frozen=True, slots=True)
class ChatCompletionResponse:
    """Сырой структурированный ответ транспорта модели."""

    finish_reason: FinishReason
    model_id: str
    text: str | None = None
    tool_call: ChatToolCall | None = None
    usage: TokenUsage = field(default_factory=TokenUsage)
    functions_state_id: str | None = None


class ChatTransport(Protocol):
    """Протокол транспорта LLM (GigaChat PERS, mock) для шлюза и AgentRunner."""

    provider_name: str
    cancel_cooldown_s: float

    async def prepare_auth(self, *, deadline: float) -> None:
        """Выполняет проактивную подготовку авторизации до входа в семафор."""
        ...

    async def complete(
        self,
        request: ChatCompletionRequest,
        *,
        deadline: float,
        before_physical_send: BeforePhysicalSendHook | None = None,
        on_completions_http: OnCompletionsHttpHook | None = None,
    ) -> ChatCompletionResponse:
        """Отправляет один логический запрос /chat/completions в рамках дедлайна."""
        ...

    async def aclose(self) -> None:
        """Освобождает сетевые ресурсы транспорта при завершении приложения."""
        ...


@dataclass(slots=True)
class TurnTelemetry:
    """Серверная телеметрия выполнения хода для AgentRun и структурированных логов."""

    model_requests_cnt: int = 0
    auth_refresh_cnt: int = 0
    repair_triggered: bool = False
    injection_flagged: bool = False
    queue_wait_ms: int = 0
    prompt_tokens: int = 0
    completion_tokens: int = 0
    precached_prompt_tokens: int = 0
    model_id: str = ""
    tools_called: list[str] = field(default_factory=list)


@dataclass(slots=True)
class AgentTurnResult:
    """Валидированный результат работы AgentRunner за один ход пользователя."""

    envelope: AIEnvelope
    model_id: str
    prompt_version: str
    read_source_codes: set[str] = field(default_factory=set)
    agent_steps: list[dict[str, Any]] = field(default_factory=list)
    telemetry: TurnTelemetry = field(default_factory=TurnTelemetry)
    context_conflict: bool = False


@dataclass(slots=True)
class MaterialCatalogItem:
    """Лёгкий элемент каталога материалов проекта без полного текста."""

    code: str
    title: str
    kind: str
    chars: int
    status: str = "conducted"


@dataclass(slots=True)
class LLMRequest:
    """Входной контекст для одного логического хода ИИ-тренера."""

    project_id: str
    dialog_id: str
    mode: TrainerMode
    user_message: str
    active_field: str | None = None
    target_id: str | None = None
    requested_material_ids: list[str] = field(default_factory=list)
    available_materials: list[MaterialCatalogItem] = field(default_factory=list)
    # Используется только провайдером при имитации чтения get_materials, не для системного промпта.
    materials_by_code: dict[str, str] = field(default_factory=dict)
    load_materials: Callable[[list[str]], Awaitable[dict[str, str]]] | None = None
    current_artifact_data: dict[str, Any] = field(default_factory=dict)
    current_artifact_version: int = 0
    related_artifacts_summary: list[dict[str, Any]] = field(default_factory=list)
    confirmed_ikr: dict[str, Any] | None = None
    confirmed_smarter: dict[str, Any] | None = None
    canvas_context: dict[str, Any] | None = None
    history: list[dict[str, str]] = field(default_factory=list)
    project_title: str = ""
    project_description: str = ""
    onboarding: dict[str, Any] = field(default_factory=dict)
    smarter_consecutive_turns: int | None = None
    style: TrainerStyle = "coach"
    allowed_result_urls: tuple[str, ...] = ()
