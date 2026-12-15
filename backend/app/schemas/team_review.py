"""Pydantic-схемы встреч команды (daily, demo, retro) и AI-патча team_review."""

from __future__ import annotations

from datetime import UTC, date, datetime
from typing import Annotated, Any, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, WithJsonSchema, field_validator, model_validator

TeamReviewKind = Literal["daily", "demo", "retro"]
ImprovementStatus = Literal["open", "done"]


def _drop_default(schema: dict[str, Any]) -> None:
    """Убирает поле default из JSON Schema для полей partial update."""
    schema.pop("default", None)


def _drop_default_and_null(schema: dict[str, Any]) -> None:
    """Убирает default и ветку null из JSON Schema для non-null $ref-полей partial update."""
    schema.pop("default", None)
    any_of = schema.get("anyOf")
    if isinstance(any_of, list):
        non_null = [branch for branch in any_of if branch != {"type": "null"}]
        if len(non_null) == 1 and isinstance(non_null[0], dict):
            schema.pop("anyOf")
            only_branch = non_null[0]
            if "$ref" in only_branch:
                schema.clear()
                schema.update(only_branch)
            else:
                schema.update(only_branch)


def _normalize_utc(value: datetime) -> datetime:
    """Гарантирует tzinfo=UTC при сериализации дат в JSON."""
    if value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value.astimezone(UTC)


def _validate_iso_date(value: str | None, *, field_label: str) -> str | None:
    """Проверяет строгий формат календарной даты YYYY-MM-DD."""
    if value is None:
        return None
    cleaned = value.strip()
    if not cleaned:
        return None
    if len(cleaned) != 10:
        raise ValueError(f"Поле {field_label} должно быть датой в формате YYYY-MM-DD")
    try:
        date.fromisoformat(cleaned)
    except ValueError as exc:
        raise ValueError(f"Поле {field_label} должно быть корректной датой YYYY-MM-DD") from exc
    return cleaned


def _clean_review_lines(values: list[str], *, field_label: str) -> list[str]:
    """Обрезает пункты встречи команды и ограничивает длину строки 500 символами."""
    cleaned: list[str] = []
    for raw in values:
        item = raw.strip()
        if not item:
            raise ValueError(f"Список {field_label} не должен содержать пустых строк")
        if len(item) > 500:
            raise ValueError(f"Элемент {field_label} не должен превышать 500 символов")
        cleaned.append(item)
    return cleaned


class ReviewImprovementItem(BaseModel):
    """Договорённость об улучшении по итогам ретроспективы или демо."""

    model_config = ConfigDict(extra="forbid")

    action: str = Field(min_length=1, max_length=500)
    owner_user_id: str | None = Field(default=None, max_length=64)
    due_date: str | None = Field(default=None, max_length=32)
    status: ImprovementStatus = "open"
    outcome_note: str | None = Field(default=None, max_length=1000)
    verified_in_review_id: str | None = Field(default=None, max_length=64)
    verified_at: str | None = Field(default=None, max_length=32)

    @field_validator("action")
    @classmethod
    def check_action(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Поле action не должно быть пустым")
        return cleaned

    @field_validator("owner_user_id", "outcome_note", "verified_in_review_id")
    @classmethod
    def strip_optional_text(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @field_validator("due_date")
    @classmethod
    def check_due_date(cls, value: str | None) -> str | None:
        return _validate_iso_date(value, field_label="due_date")

    @field_validator("verified_at")
    @classmethod
    def check_verified_at(cls, value: str | None) -> str | None:
        return _validate_iso_date(value, field_label="verified_at")


class TeamReviewItemsData(BaseModel):
    """Структурированные секции заметки по встрече команды."""

    model_config = ConfigDict(extra="forbid")

    completed: list[str] = Field(default_factory=list, max_length=30)
    planned: list[str] = Field(default_factory=list, max_length=30)
    blockers: list[str] = Field(default_factory=list, max_length=30)
    demonstrated: list[str] = Field(default_factory=list, max_length=30)
    feedback: list[str] = Field(default_factory=list, max_length=30)
    improvements: list[ReviewImprovementItem] = Field(default_factory=list, max_length=30)

    @field_validator("completed", "planned", "blockers", "demonstrated", "feedback")
    @classmethod
    def check_string_lists(cls, value: list[str], info: Any) -> list[str]:
        return _clean_review_lines(value, field_label=str(info.field_name or "items"))


class TeamReviewCreate(BaseModel):
    """Запрос на создание записи встречи команды."""

    model_config = ConfigDict(extra="forbid")

    kind: TeamReviewKind
    sprint_id: str | None = Field(default=None, max_length=64)
    review_date: str | None = Field(default=None, max_length=32)
    summary: str = Field(default="", max_length=4000)
    items: TeamReviewItemsData = Field(default_factory=TeamReviewItemsData)

    @field_validator("sprint_id")
    @classmethod
    def strip_sprint_id(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @field_validator("review_date")
    @classmethod
    def check_review_date(cls, value: str | None) -> str | None:
        return _validate_iso_date(value, field_label="review_date")

    @field_validator("summary")
    @classmethod
    def strip_summary(cls, value: str) -> str:
        return value.strip()


class TeamReviewUpdate(BaseModel):
    """Частичное обновление записи встречи команды с оптимистичной блокировкой."""

    model_config = ConfigDict(extra="forbid")

    expected_version: int = Field(ge=1)
    kind: Annotated[
        TeamReviewKind | None,
        WithJsonSchema({"type": "string", "enum": ["daily", "demo", "retro"], "title": "Kind"}),
    ] = Field(default=None, json_schema_extra=_drop_default)
    sprint_id: str | None = Field(default=None, max_length=64, json_schema_extra=_drop_default)
    review_date: Annotated[
        str | None,
        WithJsonSchema({"type": "string", "maxLength": 32, "title": "Review Date"}),
    ] = Field(default=None, max_length=32, json_schema_extra=_drop_default)
    summary: Annotated[
        str | None,
        WithJsonSchema({"type": "string", "maxLength": 4000, "title": "Summary"}),
    ] = Field(default=None, max_length=4000, json_schema_extra=_drop_default)
    items: TeamReviewItemsData | None = Field(
        default=None, json_schema_extra=_drop_default_and_null
    )

    @field_validator("sprint_id")
    @classmethod
    def strip_sprint_id(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @field_validator("review_date")
    @classmethod
    def check_review_date(cls, value: str | None) -> str | None:
        return _validate_iso_date(value, field_label="review_date")

    @field_validator("summary")
    @classmethod
    def strip_summary(cls, value: str | None) -> str | None:
        return value.strip() if isinstance(value, str) else value

    @model_validator(mode="after")
    def reject_explicit_nulls(self) -> Self:
        """Запрещает передачу null для non-null полей записи встречи."""
        for field_name in ("kind", "review_date", "summary", "items"):
            if field_name in self.model_fields_set and getattr(self, field_name) is None:
                raise ValueError(f"Поле {field_name} не может быть null")
        return self


class TeamReviewOut(BaseModel):
    """Запись встречи команды в ответах REST API."""

    id: str
    project_id: str
    sprint_id: str | None = None
    kind: TeamReviewKind
    review_date: str
    author_user_id: str | None = None
    version: int
    summary: str
    items: TeamReviewItemsData
    created_at: datetime
    updated_at: datetime

    @field_validator("created_at", "updated_at")
    @classmethod
    def normalize_utc_timestamps(cls, value: datetime) -> datetime:
        return _normalize_utc(value)


class TeamReviewDraftPatch(BaseModel):
    """Канонический AI-патч фасилитации встречи команды (§5.4 п.9)."""

    model_config = ConfigDict(extra="forbid")

    kind: TeamReviewKind
    sprint_id: str | None = Field(default=None, max_length=64)
    review_date: str | None = Field(default=None, max_length=32)
    summary: str = Field(default="", max_length=4000)
    items: TeamReviewItemsData = Field(default_factory=TeamReviewItemsData)

    @field_validator("sprint_id")
    @classmethod
    def strip_sprint_id(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @field_validator("review_date")
    @classmethod
    def check_review_date(cls, value: str | None) -> str | None:
        return _validate_iso_date(value, field_label="review_date")

    @field_validator("summary")
    @classmethod
    def strip_summary(cls, value: str) -> str:
        return value.strip()
