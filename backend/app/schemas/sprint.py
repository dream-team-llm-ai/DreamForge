"""Pydantic-схемы спринтов (92:1052), доступности команды и расчёта ёмкости."""

from __future__ import annotations

import math
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime
from decimal import ROUND_HALF_UP, Decimal
from typing import Annotated, Any, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, WithJsonSchema, field_validator, model_validator

from app.schemas.backlog import BacklogExecutor, BacklogItemOut
from app.schemas.project import OverviewModuleStatus

SprintStatus = Literal["draft", "active", "completed"]
CapacityUnit = Literal["hours", "sp"]

_CAPACITY_EPSILON = 1e-9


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


def _validate_non_bool_float(
    value: Any,
    *,
    field_label: str,
    allow_none: bool = False,
) -> float | None:
    """Запрещает bool и NaN/Inf для числовых полей спринта."""
    if value is None:
        if allow_none:
            return None
        raise ValueError(f"Поле {field_label} не может быть null")
    if isinstance(value, bool):
        raise ValueError(f"Поле {field_label} не может быть логическим значением")
    try:
        numeric = float(value)
    except (TypeError, ValueError, OverflowError) as exc:
        raise ValueError(f"Поле {field_label} должно быть числом") from exc
    if not math.isfinite(numeric):
        raise ValueError(f"Поле {field_label} должно быть конечным числом")
    return numeric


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


def _validate_date_range(start_date: str | None, end_date: str | None) -> None:
    """Гарантирует, что end_date не предшествует start_date."""
    if (
        start_date is not None
        and end_date is not None
        and date.fromisoformat(end_date) < date.fromisoformat(start_date)
    ):
        raise ValueError("Дата окончания спринта end_date не может быть раньше start_date")


def _validate_unique_id_list(values: list[str], *, field_label: str) -> list[str]:
    """Проверяет непустоту и уникальность списка строковых идентификаторов."""
    cleaned: list[str] = []
    seen: set[str] = set()
    for raw in values:
        item_id = raw.strip()
        if not item_id:
            raise ValueError(f"Список {field_label} не должен содержать пустых id")
        if item_id in seen:
            raise ValueError(f"Список {field_label} содержит дублирующийся id '{item_id}'")
        seen.add(item_id)
        cleaned.append(item_id)
    return cleaned


class TeamMemberAvailability(BaseModel):
    """Числовая доступность одного участника команды на спринт в часах."""

    model_config = ConfigDict(extra="forbid")

    user_id: str = Field(min_length=1, max_length=64)
    hours: float = Field(ge=0.0, le=1000.0)

    @field_validator("user_id")
    @classmethod
    def check_user_id(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Поле user_id не должно быть пустым")
        return cleaned

    @field_validator("hours", mode="before")
    @classmethod
    def check_hours(cls, value: Any) -> float:
        checked = _validate_non_bool_float(value, field_label="hours", allow_none=False)
        assert checked is not None
        return checked


class TeamAvailability(BaseModel):
    """Суммарная доступность команды и резерв на непредвиденные задачи."""

    model_config = ConfigDict(extra="forbid")

    members: list[TeamMemberAvailability] = Field(default_factory=list, max_length=20)
    reserve_hours: float = Field(default=0.0, ge=0.0, le=1000.0)
    notes: str = Field(default="", max_length=2000)

    @field_validator("reserve_hours", mode="before")
    @classmethod
    def check_reserve_hours(cls, value: Any) -> float:
        checked = _validate_non_bool_float(value, field_label="reserve_hours", allow_none=False)
        assert checked is not None
        return checked

    @field_validator("notes")
    @classmethod
    def strip_notes(cls, value: str) -> str:
        return value.strip()

    @model_validator(mode="after")
    def ensure_unique_members(self) -> Self:
        """Запрещает дублирующиеся записи доступности для одного user_id."""
        seen: set[str] = set()
        for member in self.members:
            if member.user_id in seen:
                raise ValueError(f"Повторяющийся участник '{member.user_id}' в team_availability")
            seen.add(member.user_id)
        return self


class ImplementationPlanItem(BaseModel):
    """Шаг плана реализации спринта (кто, что и к какому сроку делает)."""

    model_config = ConfigDict(extra="forbid")

    action: str = Field(min_length=1, max_length=500)
    executor: BacklogExecutor = "human"
    assignee_user_id: str | None = Field(default=None, max_length=64)
    deadline: str | None = Field(default=None, max_length=32)

    @field_validator("action")
    @classmethod
    def check_action(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Поле action не должно быть пустым")
        return cleaned

    @field_validator("assignee_user_id")
    @classmethod
    def strip_assignee(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @field_validator("deadline")
    @classmethod
    def check_deadline(cls, value: str | None) -> str | None:
        return _validate_iso_date(value, field_label="deadline")


class SprintCapacitySummary(BaseModel):
    """Детерминированная сводка ёмкости и перегруза спринта."""

    capacity_unit: CapacityUnit
    capacity_limit: float
    raw_member_hours: float
    available_hours: float
    reserve_hours: float
    planned_total: float
    remaining_capacity: float
    over_capacity: bool
    unestimated_item_ids: list[str]
    unestimated_count: int


class SprintCreate(BaseModel):
    """Запрос на создание черновика спринта в проекте."""

    model_config = ConfigDict(extra="forbid")

    title: str = Field(min_length=1, max_length=255)
    goal: str = Field(default="", max_length=2000)
    start_date: str | None = Field(default=None, max_length=32)
    end_date: str | None = Field(default=None, max_length=32)
    team_availability: TeamAvailability = Field(default_factory=TeamAvailability)
    capacity_unit: CapacityUnit = "hours"
    capacity_limit: float | None = Field(default=None, ge=0.0, le=10000.0)
    implementation_plan: list[ImplementationPlanItem] = Field(default_factory=list, max_length=50)
    definition_of_done: str = Field(default="", max_length=2000)
    backlog_item_ids: list[str] = Field(default_factory=list, max_length=200)

    @field_validator("title")
    @classmethod
    def check_title(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Поле title не должно быть пустым")
        return cleaned

    @field_validator("goal", "definition_of_done")
    @classmethod
    def strip_text(cls, value: str) -> str:
        return value.strip()

    @field_validator("start_date")
    @classmethod
    def check_start_date(cls, value: str | None) -> str | None:
        return _validate_iso_date(value, field_label="start_date")

    @field_validator("end_date")
    @classmethod
    def check_end_date(cls, value: str | None) -> str | None:
        return _validate_iso_date(value, field_label="end_date")

    @field_validator("capacity_limit", mode="before")
    @classmethod
    def check_capacity_limit(cls, value: Any) -> float | None:
        return _validate_non_bool_float(value, field_label="capacity_limit", allow_none=True)

    @field_validator("backlog_item_ids")
    @classmethod
    def check_backlog_ids(cls, value: list[str]) -> list[str]:
        return _validate_unique_id_list(value, field_label="backlog_item_ids")

    @model_validator(mode="after")
    def validate_sprint_invariants(self) -> Self:
        """Проверяет даты спринта и обязательность capacity_limit в режиме sp."""
        _validate_date_range(self.start_date, self.end_date)
        if self.capacity_unit == "sp" and self.capacity_limit is None:
            raise ValueError("При capacity_unit='sp' необходимо явно задать capacity_limit")
        return self


class SprintUpdate(BaseModel):
    """Частичное обновление спринта (кроме completed) с проверкой версии."""

    model_config = ConfigDict(extra="forbid")

    expected_version: int = Field(ge=1)
    title: Annotated[
        str | None,
        WithJsonSchema({"type": "string", "minLength": 1, "maxLength": 255, "title": "Title"}),
    ] = Field(default=None, min_length=1, max_length=255, json_schema_extra=_drop_default)
    goal: Annotated[
        str | None,
        WithJsonSchema({"type": "string", "maxLength": 2000, "title": "Goal"}),
    ] = Field(default=None, max_length=2000, json_schema_extra=_drop_default)
    start_date: str | None = Field(default=None, max_length=32, json_schema_extra=_drop_default)
    end_date: str | None = Field(default=None, max_length=32, json_schema_extra=_drop_default)
    team_availability: TeamAvailability | None = Field(
        default=None, json_schema_extra=_drop_default_and_null
    )
    capacity_unit: Annotated[
        CapacityUnit | None,
        WithJsonSchema({"type": "string", "enum": ["hours", "sp"], "title": "Capacity Unit"}),
    ] = Field(default=None, json_schema_extra=_drop_default)
    capacity_limit: float | None = Field(
        default=None, ge=0.0, le=10000.0, json_schema_extra=_drop_default
    )
    implementation_plan: list[ImplementationPlanItem] | None = Field(
        default=None, max_length=50, json_schema_extra=_drop_default_and_null
    )
    definition_of_done: Annotated[
        str | None,
        WithJsonSchema({"type": "string", "maxLength": 2000, "title": "Definition Of Done"}),
    ] = Field(default=None, max_length=2000, json_schema_extra=_drop_default)

    @field_validator("title")
    @classmethod
    def check_title(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Поле title не должно быть пустым")
        return cleaned

    @field_validator("goal", "definition_of_done")
    @classmethod
    def strip_text(cls, value: str | None) -> str | None:
        return value.strip() if isinstance(value, str) else value

    @field_validator("start_date")
    @classmethod
    def check_start_date(cls, value: str | None) -> str | None:
        return _validate_iso_date(value, field_label="start_date")

    @field_validator("end_date")
    @classmethod
    def check_end_date(cls, value: str | None) -> str | None:
        return _validate_iso_date(value, field_label="end_date")

    @field_validator("capacity_limit", mode="before")
    @classmethod
    def check_capacity_limit(cls, value: Any) -> float | None:
        return _validate_non_bool_float(value, field_label="capacity_limit", allow_none=True)

    @model_validator(mode="after")
    def reject_explicit_nulls(self) -> Self:
        """Запрещает null на non-null полях спринта; даты и capacity_limit могут быть null."""
        for field_name in (
            "title",
            "goal",
            "team_availability",
            "capacity_unit",
            "implementation_plan",
            "definition_of_done",
        ):
            if field_name in self.model_fields_set and getattr(self, field_name) is None:
                raise ValueError(f"Поле {field_name} не может быть null")
        _validate_date_range(self.start_date, self.end_date)
        return self


class SprintItemsReplaceRequest(BaseModel):
    """Полная замена состава задач спринта с проверкой версии."""

    model_config = ConfigDict(extra="forbid")

    expected_version: int = Field(ge=1)
    backlog_item_ids: list[str] = Field(default_factory=list, max_length=200)

    @field_validator("backlog_item_ids")
    @classmethod
    def check_backlog_ids(cls, value: list[str]) -> list[str]:
        return _validate_unique_id_list(value, field_label="backlog_item_ids")


class SprintOut(BaseModel):
    """Краткое представление спринта с текущей сводкой ёмкости."""

    id: str
    project_id: str
    number: int
    title: str
    status: SprintStatus
    goal: str
    start_date: str | None = None
    end_date: str | None = None
    team_availability: TeamAvailability
    capacity_unit: CapacityUnit
    capacity_limit: float
    implementation_plan: list[ImplementationPlanItem]
    definition_of_done: str
    version: int
    capacity_summary: SprintCapacitySummary
    created_at: datetime
    updated_at: datetime

    @field_validator("created_at", "updated_at")
    @classmethod
    def normalize_utc_timestamps(cls, value: datetime) -> datetime:
        return _normalize_utc(value)


class SprintDetailOut(SprintOut):
    """Детальное представление спринта со списком включённых задач бэклога."""

    items: list[BacklogItemOut]


class SprintDraftPatch(BaseModel):
    """Канонический AI-патч планирования спринта (§5.4 п.8)."""

    model_config = ConfigDict(extra="forbid")

    sprint_title: str = Field(min_length=1, max_length=255)
    goal: str = Field(default="", max_length=2000)
    start_date: str | None = Field(default=None, max_length=32)
    end_date: str | None = Field(default=None, max_length=32)
    team_availability: TeamAvailability = Field(default_factory=TeamAvailability)
    capacity_unit: CapacityUnit = "hours"
    capacity_limit: float | None = Field(default=None, ge=0.0, le=10000.0)
    backlog_item_ids: list[str] = Field(default_factory=list, max_length=200)
    implementation_plan: list[ImplementationPlanItem] = Field(default_factory=list, max_length=50)
    definition_of_done: str = Field(default="", max_length=2000)

    @field_validator("sprint_title")
    @classmethod
    def check_sprint_title(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Поле sprint_title не должно быть пустым")
        return cleaned

    @field_validator("goal", "definition_of_done")
    @classmethod
    def strip_text(cls, value: str) -> str:
        return value.strip()

    @field_validator("start_date")
    @classmethod
    def check_start_date(cls, value: str | None) -> str | None:
        return _validate_iso_date(value, field_label="start_date")

    @field_validator("end_date")
    @classmethod
    def check_end_date(cls, value: str | None) -> str | None:
        return _validate_iso_date(value, field_label="end_date")

    @field_validator("capacity_limit", mode="before")
    @classmethod
    def check_capacity_limit(cls, value: Any) -> float | None:
        return _validate_non_bool_float(value, field_label="capacity_limit", allow_none=True)

    @field_validator("backlog_item_ids")
    @classmethod
    def check_backlog_ids(cls, value: list[str]) -> list[str]:
        return _validate_unique_id_list(value, field_label="backlog_item_ids")

    @model_validator(mode="after")
    def validate_patch_invariants(self) -> Self:
        """Проверяет диапазон дат и обязательный capacity_limit при capacity_unit='sp'."""
        _validate_date_range(self.start_date, self.end_date)
        if self.capacity_unit == "sp" and self.capacity_limit is None:
            raise ValueError("При capacity_unit='sp' необходимо явно задать capacity_limit")
        return self


@dataclass(frozen=True, slots=True)
class SprintItemCapacityInput:
    """Плоский вход задачи для детерминированного расчёта ёмкости спринта."""

    id: str
    estimate_hours: float | None
    story_points: int | None


def _round2(value: float) -> float:
    """Округляет число до 2 знаков по правилу ROUND_HALF_UP (1.125 -> 1.13)."""
    rounded = float(Decimal(str(value)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))
    return 0.0 if rounded == 0.0 else rounded


def compute_sprint_capacity(
    *,
    capacity_unit: CapacityUnit,
    capacity_limit: float | None,
    team_availability: TeamAvailability,
    items: Sequence[SprintItemCapacityInput],
) -> SprintCapacitySummary:
    """Единый чистый расчёт доступной ёмкости, суммы оценок, перегруза и задач без оценки."""
    raw_member_hours = _round2(sum(member.hours for member in team_availability.members))
    reserve_hours = _round2(team_availability.reserve_hours)
    available_hours = _round2(max(0.0, raw_member_hours - reserve_hours))

    if capacity_limit is not None:
        effective_limit = _round2(float(capacity_limit))
    elif capacity_unit == "hours":
        effective_limit = available_hours
    else:
        raise ValueError("Для capacity_unit='sp' требуется явный capacity_limit")

    planned_raw = 0.0
    unestimated_item_ids: list[str] = []
    for item in items:
        estimate = item.estimate_hours if capacity_unit == "hours" else item.story_points
        if estimate is None:
            unestimated_item_ids.append(item.id)
        else:
            planned_raw += float(estimate)

    planned_total = _round2(planned_raw)
    remaining_capacity = _round2(effective_limit - planned_total)
    over_capacity = (planned_total - effective_limit) > _CAPACITY_EPSILON

    return SprintCapacitySummary(
        capacity_unit=capacity_unit,
        capacity_limit=effective_limit,
        raw_member_hours=raw_member_hours,
        available_hours=available_hours,
        reserve_hours=reserve_hours,
        planned_total=planned_total,
        remaining_capacity=remaining_capacity,
        over_capacity=over_capacity,
        unestimated_item_ids=unestimated_item_ids,
        unestimated_count=len(unestimated_item_ids),
    )


def compute_sprint_overview_status(statuses: Sequence[str]) -> OverviewModuleStatus:
    """Вычисляет статус раздела sprint в обзоре проекта по статусам существующих спринтов."""
    if any(status in {"active", "completed"} for status in statuses):
        return "done"
    if any(status == "draft" for status in statuses):
        return "in_progress"
    return "not_started"
