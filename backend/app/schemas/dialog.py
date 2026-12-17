"""Pydantic-схемы диалогов ИИ-тренера, JSON-конверта модели и черновиков."""

from datetime import datetime
from typing import Annotated, Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

TrainerMode = Literal[
    "general",
    "ikr",
    "research_plan",
    "research_analysis",
    "smarter",
    "canvas",
    "story_map",
    "backlog",
    "sprint",
    "team_review",
]
DraftArtifactType = Literal[
    "ikr",
    "research_plan",
    "research_analysis",
    "smarter",
    "canvas",
    "story_map",
    "backlog",
    "sprint",
    "team_review",
]
DialogModule = DraftArtifactType
DraftTargetKind = Literal["artifact", "backlog", "sprint", "team_review"]
TrainerStyle = Literal["autonomous", "coach", "consultant"]


class EvidenceQuote(BaseModel):
    """Цитата из проектного материала с привязкой к коду источника."""

    model_config = ConfigDict(extra="forbid")

    source_id: str = Field(min_length=1, max_length=32)
    quote: str = Field(min_length=1, max_length=1000)


class DraftPayload(BaseModel):
    """Предлагаемый ИИ-тренером черновик изменения артефакта или домена."""

    model_config = ConfigDict(extra="forbid")

    artifact_type: DraftArtifactType
    target_kind: DraftTargetKind | None = None
    target_id: str | None = Field(default=None, max_length=64)
    scope: Literal["full", "field"]
    target_field: str | None = Field(default=None, max_length=100)
    target_label: str | None = Field(default=None, max_length=200)
    summary: str = Field(min_length=1, max_length=1000)
    patch: dict[str, Any]

    @field_validator("target_id")
    @classmethod
    def strip_optional_target_id(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class AIEnvelope(BaseModel):
    """Единый структурированный JSON-конверт ответа ИИ-тренера."""

    model_config = ConfigDict(extra="forbid")

    mode: TrainerMode
    reply: str = Field(min_length=1, max_length=8000)
    questions: list[Annotated[str, Field(max_length=500)]] = Field(
        default_factory=list, max_length=3
    )
    quick_replies: list[Annotated[str, Field(max_length=200)]] = Field(
        default_factory=list, max_length=3
    )
    cited_source_ids: list[Annotated[str, Field(max_length=32)]] = Field(
        default_factory=list, max_length=20
    )
    evidence_quotes: list[EvidenceQuote] = Field(default_factory=list, max_length=20)
    draft: DraftPayload | None = None

    @field_validator("reply")
    @classmethod
    def ensure_non_blank_reply(cls, value: str) -> str:
        """Отклоняет пустой после trim ответ модели."""
        if not value.strip():
            raise ValueError("Ответ модели reply не должен быть пустым")
        return value


class DialogCreateRequest(BaseModel):
    """Запрос на создание нового диалога с ИИ-тренером."""

    module_type: DialogModule | None = None
    title: str | None = Field(default=None, max_length=255)


class DialogOut(BaseModel):
    """Краткое представление диалога."""

    id: str
    project_id: str
    module_type: DialogModule | None = None
    title: str
    last_activity_at: datetime
    created_at: datetime
    updated_at: datetime


class SendMessageRequest(BaseModel):
    """Запрос на отправку сообщения в диалог ИИ-тренера."""

    client_message_id: str = Field(min_length=1, max_length=64)
    content: str = Field(min_length=1, max_length=4000)
    mode: TrainerMode
    active_field: str | None = Field(default=None, max_length=100)
    target_id: str | None = Field(default=None, max_length=64)
    material_ids: list[Annotated[str, Field(max_length=32)]] | None = Field(
        default=None, max_length=20
    )
    style: TrainerStyle = "coach"

    @field_validator("client_message_id", "content")
    @classmethod
    def ensure_non_blank(cls, value: str) -> str:
        """Отклоняет строки, состоящие только из пробельных символов."""
        if not value.strip():
            raise ValueError("Поле не должно быть пустым")
        return value


class FirstMessageRequest(SendMessageRequest):
    """Запрос на ленивое создание диалога (320:3) и отправку первого сообщения."""

    dialog_id: str = Field(min_length=1, max_length=64)
    title: str | None = Field(default=None, max_length=255)
    module_type: DialogModule | None = None

    @field_validator("dialog_id")
    @classmethod
    def validate_dialog_uuid(cls, value: str) -> str:
        """Проверяет, что dialog_id — корректный UUID, и нормализует регистр."""
        try:
            return str(UUID(value.strip()))
        except ValueError as exc:
            raise ValueError("dialog_id должен быть корректным UUID") from exc


class AgentStepOut(BaseModel):
    """Публичный шаг выполнения агента после Redaction."""

    type: str
    seq: int
    kind: str | None = None
    label_ru: str | None = None
    tool_name: str | None = None
    status: str | None = None
    source_codes: list[str] | None = None
    duration_ms: int | None = None
    draft_id: str | None = None


class DraftOut(BaseModel):
    """Представление черновика ИИ в ответе диалога."""

    id: str
    status: str
    artifact_type: DraftArtifactType
    target_kind: DraftTargetKind = "artifact"
    target_id: str | None = None
    scope: Literal["full", "field"]
    target_field: str | None = None
    target_label: str | None = None
    summary: str
    patch: dict[str, Any]
    base_revisions: dict[str, Any]
    cited_source_ids: list[str]
    applied_rationale: str | None = None


class UserMessageOut(BaseModel):
    """Сообщение пользователя в ходе диалога."""

    id: str
    client_message_id: str
    author_user_id: str | None = None
    author_name: str | None = None
    content: str
    mode: TrainerMode
    active_field: str | None = None
    target_id: str | None = None
    material_ids: list[str] = Field(default_factory=list)
    created_at: datetime


class AssistantMessageOut(BaseModel):
    """Ответ ассистента с шагами агента и опциональным черновиком."""

    id: str
    turn_id: str
    reply_to_id: str
    reply: str
    questions: list[str] = Field(default_factory=list)
    quick_replies: list[str] = Field(default_factory=list)
    cited_source_ids: list[str] = Field(default_factory=list)
    evidence_quotes: list[EvidenceQuote] = Field(default_factory=list)
    agent_steps: list[AgentStepOut] = Field(default_factory=list)
    draft: DraftOut | None = None
    created_at: datetime


class TurnOut(BaseModel):
    """Пара «запрос пользователя — ответ тренера» в истории диалога."""

    user_message: UserMessageOut
    assistant_message: AssistantMessageOut | None = None
    run_status: Literal["running", "succeeded", "failed"] | None = None


class SendMessageResponse(BaseModel):
    """Ответ на завершённый ход ИИ-тренера."""

    user_message: UserMessageOut
    assistant_message: AssistantMessageOut


class DialogDetailOut(BaseModel):
    """Детальное состояние диалога со всеми ходами."""

    id: str
    title: str
    module_type: DialogModule | None = None
    turns: list[TurnOut] = Field(default_factory=list)


class DraftApplyRequest(BaseModel):
    """Опциональное тело при применении черновика пользователем (однократный rationale)."""

    model_config = ConfigDict(extra="forbid")

    rationale: str | None = Field(default=None, max_length=2000)

    @field_validator("rationale")
    @classmethod
    def normalize_rationale(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class DraftApplyResponse(BaseModel):
    """Результат атомарного применения черновика к целевому артефакту или домену."""

    draft_status: Literal["applied"] = "applied"
    target: dict[str, str]
    artifact_version: int | None = None
    updated_data: dict[str, Any]
    rationale: str | None = None


class DraftDismissResponse(BaseModel):
    """Результат отклонения черновика пользователем."""

    draft_status: Literal["dismissed"] = "dismissed"
    id: str
