"""Pydantic-схемы диалогов ИИ-тренера, JSON-конверта модели и черновиков."""

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator

from app.schemas.artifact import ArtifactModule

TrainerMode = Literal["general", "ikr", "research_plan", "smarter"]


class EvidenceQuote(BaseModel):
    """Цитата из проектного материала с привязкой к коду источника."""

    source_id: str
    quote: str


class DraftPayload(BaseModel):
    """Предлагаемый ИИ-тренером черновик изменения артефакта."""

    artifact_type: ArtifactModule
    scope: Literal["full", "field"]
    target_field: str | None = None
    target_label: str | None = None
    summary: str
    patch: dict[str, Any]


class AIEnvelope(BaseModel):
    """Единый структурированный JSON-конверт ответа ИИ-тренера."""

    mode: TrainerMode
    reply: str = Field(min_length=1)
    questions: list[str] = Field(default_factory=list, max_length=3)
    quick_replies: list[str] = Field(default_factory=list, max_length=3)
    cited_source_ids: list[str] = Field(default_factory=list)
    evidence_quotes: list[EvidenceQuote] = Field(default_factory=list)
    draft: DraftPayload | None = None


class DialogCreateRequest(BaseModel):
    """Запрос на создание нового диалога с ИИ-тренером."""

    module_type: ArtifactModule | None = None
    title: str | None = Field(default=None, max_length=255)


class DialogOut(BaseModel):
    """Краткое представление диалога."""

    id: str
    project_id: str
    module_type: ArtifactModule | None = None
    title: str
    created_at: datetime
    updated_at: datetime


class SendMessageRequest(BaseModel):
    """Запрос на отправку сообщения в диалог ИИ-тренера."""

    client_message_id: str = Field(min_length=1, max_length=64)
    content: str = Field(min_length=1, max_length=4000)
    mode: TrainerMode
    active_field: str | None = None
    material_ids: list[str] | None = Field(default=None, max_length=20)

    @field_validator("client_message_id", "content")
    @classmethod
    def ensure_non_blank(cls, value: str) -> str:
        """Отклоняет строки, состоящие только из пробельных символов."""
        if not value.strip():
            raise ValueError("Поле не должно быть пустым")
        return value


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
    artifact_type: ArtifactModule
    scope: Literal["full", "field"]
    target_field: str | None = None
    target_label: str | None = None
    summary: str
    patch: dict[str, Any]
    base_revisions: dict[str, Any]
    cited_source_ids: list[str]


class UserMessageOut(BaseModel):
    """Сообщение пользователя в ходе диалога."""

    id: str
    client_message_id: str
    content: str
    mode: TrainerMode
    active_field: str | None = None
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
    module_type: ArtifactModule | None = None
    turns: list[TurnOut] = Field(default_factory=list)


class DraftApplyResponse(BaseModel):
    """Результат атомарного применения черновика к целевому артефакту."""

    draft_status: Literal["applied"] = "applied"
    target: dict[str, str]
    artifact_version: int | None = None
    updated_data: dict[str, Any]


class DraftDismissResponse(BaseModel):
    """Результат отклонения черновика пользователем."""

    draft_status: Literal["dismissed"] = "dismissed"
    id: str
