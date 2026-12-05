"""Pydantic-схемы проектов, онбординга и обзора фаз PDLC."""

from datetime import datetime
from typing import Annotated, Any, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, WithJsonSchema, field_validator, model_validator

OverviewModuleStatus = Literal["not_started", "in_progress", "done"]


class OnboardingPayload(BaseModel):
    """Входные данные анкеты онбординга проекта."""

    idea_summary: str = Field(default="", max_length=2000)
    needs_idea_help: bool = False
    team_info: str = Field(default="", max_length=500)
    experience_level: str = Field(default="", max_length=1000)


class OnboardingOut(BaseModel):
    """Сохранённые ответы онбординга проекта."""

    idea_summary: str = ""
    needs_idea_help: bool = False
    team_info: str = ""
    experience_level: str = ""


class ProjectCreate(BaseModel):
    """Запрос на создание нового проекта."""

    title: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=500)

    @field_validator("title", mode="before")
    @classmethod
    def strip_title(cls, value: object) -> object:
        """Удаляет крайние пробелы у названия до проверки непустоты."""
        return value.strip() if isinstance(value, str) else value


def _drop_default(schema: dict[str, Any]) -> None:
    """Убирает default=null из OpenAPI-схемы необязательных non-null PATCH-полей."""
    schema.pop("default", None)


class ProjectUpdate(BaseModel):
    """Частичное обновление названия и описания проекта без затирания отсутствующих полей."""

    model_config = ConfigDict(extra="forbid")

    title: Annotated[
        str | None,
        WithJsonSchema({"type": "string", "minLength": 1, "maxLength": 200, "title": "Title"}),
    ] = Field(
        default=None,
        min_length=1,
        max_length=200,
        json_schema_extra=_drop_default,
    )
    description: Annotated[
        str | None,
        WithJsonSchema({"type": "string", "maxLength": 500, "title": "Description"}),
    ] = Field(
        default=None,
        max_length=500,
        json_schema_extra=_drop_default,
    )

    @field_validator("title", mode="before")
    @classmethod
    def strip_title(cls, value: object) -> object:
        """Удаляет крайние пробелы у переданного названия до проверки непустоты."""
        return value.strip() if isinstance(value, str) else value

    @model_validator(mode="after")
    def reject_explicit_nulls(self) -> Self:
        """Запрещает явную передачу null для полей, которые не могут быть пустыми в БД."""
        if "title" in self.model_fields_set and self.title is None:
            raise ValueError("Поле title не может быть null")
        if "description" in self.model_fields_set and self.description is None:
            raise ValueError("Поле description не может быть null")
        return self


class ProjectOut(BaseModel):
    """Представление проекта в ответах REST API."""

    id: str
    title: str
    description: str
    onboarding_completed: bool
    onboarding: OnboardingOut
    backlog_version: int
    created_at: datetime
    updated_at: datetime


class OverviewModuleOut(BaseModel):
    """Состояние отдельного модуля в карточке фазы на экране обзора."""

    key: str
    title: str
    status: OverviewModuleStatus


class OverviewPhaseOut(BaseModel):
    """Сводка одной фазы PDLC со счётчиком завершённых модулей."""

    key: str
    title: str
    done: int
    total: int
    modules: list[OverviewModuleOut]


class ProjectOverviewOut(BaseModel):
    """Вычисляемый обзор проекта с тремя фазами и рекомендованным шагом."""

    project_id: str
    title: str
    onboarding_completed: bool
    recommended_step: str
    phases: list[OverviewPhaseOut]
