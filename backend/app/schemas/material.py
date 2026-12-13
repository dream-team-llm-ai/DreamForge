"""Pydantic-схемы проектных материалов (заметки, интервью, опросы и статусы проведения)."""

from datetime import UTC, datetime
from typing import Annotated, Any, Literal, Self

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    WithJsonSchema,
    field_validator,
    model_validator,
)

MaterialKind = Literal["note", "interview", "survey"]
MaterialStatus = Literal["planned", "conducted"]


def _normalize_utc(value: datetime | None) -> datetime | None:
    """Приводит время к UTC, если оно передано без часового пояса или с offset."""
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value.astimezone(UTC)


def _drop_default(schema: dict[str, Any]) -> None:
    """Убирает default=null из OpenAPI-схемы необязательных PATCH-полей."""
    schema.pop("default", None)


class MaterialCreate(BaseModel):
    """Запрос на добавление материала проекта (extra='ignore' для совместимости тестов)."""

    title: str = Field(min_length=1, max_length=255)
    kind: MaterialKind = "note"
    status: MaterialStatus = "conducted"
    content: str = Field(default="", max_length=100_000)
    conducted_at: datetime | None = None
    plan_action_ref: str | None = Field(default=None, max_length=255)

    @field_validator("title", "plan_action_ref", mode="before")
    @classmethod
    def strip_text_fields(cls, value: object) -> object:
        """Удаляет крайние пробелы у строковых полей до проверки длины."""
        return value.strip() if isinstance(value, str) else value

    @field_validator("conducted_at", mode="after")
    @classmethod
    def ensure_conducted_at_utc(cls, value: datetime | None) -> datetime | None:
        """Нормализует дату проведения к часовому поясу UTC."""
        return _normalize_utc(value)

    @model_validator(mode="after")
    def validate_status_rules(self) -> Self:
        """Требует непустой content при conducted и запрещает conducted_at при planned."""
        if self.status == "conducted" and not self.content.strip():
            raise ValueError("Содержимое проведённого материала не должно быть пустым")
        if self.status == "planned" and self.conducted_at is not None:
            raise ValueError("Запланированный материал не может иметь дату проведения")
        return self


class MaterialUpdate(BaseModel):
    """Частичное обновление материала проекта (extra='forbid', non-null защита)."""

    model_config = ConfigDict(extra="forbid")

    expected_updated_at: datetime | None = Field(default=None, json_schema_extra=_drop_default)
    title: Annotated[
        str | None,
        WithJsonSchema({"type": "string", "minLength": 1, "maxLength": 255, "title": "Title"}),
    ] = Field(default=None, min_length=1, max_length=255, json_schema_extra=_drop_default)
    kind: Annotated[
        MaterialKind | None,
        WithJsonSchema(
            {"type": "string", "enum": ["note", "interview", "survey"], "title": "Kind"}
        ),
    ] = Field(default=None, json_schema_extra=_drop_default)
    status: Annotated[
        MaterialStatus | None,
        WithJsonSchema({"type": "string", "enum": ["planned", "conducted"], "title": "Status"}),
    ] = Field(default=None, json_schema_extra=_drop_default)
    content: Annotated[
        str | None,
        WithJsonSchema({"type": "string", "maxLength": 100_000, "title": "Content"}),
    ] = Field(default=None, max_length=100_000, json_schema_extra=_drop_default)
    conducted_at: datetime | None = Field(default=None, json_schema_extra=_drop_default)
    plan_action_ref: str | None = Field(
        default=None, max_length=255, json_schema_extra=_drop_default
    )

    @field_validator("title", "plan_action_ref", mode="before")
    @classmethod
    def strip_text_fields(cls, value: object) -> object:
        """Удаляет крайние пробелы у строковых полей."""
        return value.strip() if isinstance(value, str) else value

    @field_validator("conducted_at", "expected_updated_at", mode="after")
    @classmethod
    def ensure_conducted_at_utc(cls, value: datetime | None) -> datetime | None:
        """Нормализует дату проведения к часовому поясу UTC."""
        return _normalize_utc(value)

    @model_validator(mode="after")
    def reject_explicit_nulls(self) -> Self:
        """Запрещает явную передачу null для обязательных в БД строковых полей."""
        for field_name in ("title", "kind", "status", "content"):
            if field_name in self.model_fields_set and getattr(self, field_name) is None:
                raise ValueError(f"Поле {field_name} не может быть null")
        return self


class MaterialOut(BaseModel):
    """Сохранённый материал проекта с серверным кодом Mxx/Rxx и метаданными проведения."""

    model_config = ConfigDict(from_attributes=True)

    id: str
    project_id: str
    code: str
    title: str
    kind: MaterialKind
    status: MaterialStatus = "conducted"
    conducted_at: datetime | None = None
    plan_action_ref: str | None = None
    created_by: str | None = None
    content: str
    created_at: datetime
    updated_at: datetime | None = None

    @field_validator("conducted_at", "created_at", "updated_at", mode="after")
    @classmethod
    def normalize_timestamps(cls, value: datetime | None) -> datetime | None:
        """Гарантирует tzinfo=UTC у всех дат ответа API."""
        return _normalize_utc(value)
