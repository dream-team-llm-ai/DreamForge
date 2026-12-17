"""Pydantic-схемы бэклога продукта (92:842), AI-патча upsert_items и чистые хелперы."""

from __future__ import annotations

import math
import re
import statistics
import urllib.parse
from collections.abc import Mapping, Sequence
from datetime import UTC, datetime
from typing import Annotated, Any, Literal, Protocol, Self

from pydantic import (
    AliasChoices,
    BaseModel,
    ConfigDict,
    Field,
    WithJsonSchema,
    field_validator,
    model_validator,
)

from app.schemas.project import (
    BacklogCycleTimeOut as BacklogCycleTimeOut,
)
from app.schemas.project import (
    OverviewModuleStatus,
)

BacklogItemType = Literal["story", "task", "bug", "improvement"]
BacklogPriority = Literal["low", "medium", "high", "critical"]
BacklogStatus = Literal["todo", "in_progress", "done"]
BacklogExecutor = Literal["human", "agent"]

_WHITESPACE_RE = re.compile(r"\s+")


def _drop_default(schema: dict[str, Any]) -> None:
    """Убирает поле default из JSON Schema для полей partial update."""
    schema.pop("default", None)


def _normalize_utc(value: datetime) -> datetime:
    """Гарантирует tzinfo=UTC при сериализации дат в JSON."""
    if value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value.astimezone(UTC)


def _normalize_optional_utc(value: datetime | None) -> datetime | None:
    """Гарантирует tzinfo=UTC для необязательных меток времени."""
    if value is None:
        return None
    return _normalize_utc(value)


def _validate_result_url(value: str | None) -> str | None:
    """Проверяет ссылку результата задачи: строго http/https с непустым хостом."""
    if value is None:
        return None
    cleaned = value.strip()
    if not cleaned:
        return None
    if len(cleaned) > 500:
        raise ValueError("Длина result_url не должна превышать 500 символов")
    if any(ord(ch) < 32 or ch.isspace() for ch in cleaned):
        raise ValueError("Поле result_url не должно содержать пробелы и управляющие символы")
    if not cleaned.lower().startswith(("http://", "https://")):
        raise ValueError("Поле result_url должно быть корректной ссылкой http:// или https://")
    parsed = urllib.parse.urlsplit(cleaned)
    try:
        _ = parsed.port
    except ValueError as exc:
        raise ValueError("Поле result_url содержит некорректный порт") from exc
    if parsed.scheme.lower() not in {"http", "https"} or not parsed.hostname:
        raise ValueError("Поле result_url должно быть корректной ссылкой http:// или https://")
    return cleaned


def _validate_non_bool_float(value: Any, *, field_label: str) -> float | None:
    """Запрещает bool и NaN/Inf для числовой оценки времени."""
    if value is None:
        return None
    if isinstance(value, bool):
        raise ValueError(f"Поле {field_label} не может быть логическим значением")
    try:
        numeric = float(value)
    except (TypeError, ValueError, OverflowError) as exc:
        raise ValueError(f"Поле {field_label} должно быть числом") from exc
    if not math.isfinite(numeric):
        raise ValueError(f"Поле {field_label} должно быть конечным числом")
    return numeric


def _validate_non_bool_int(value: Any, *, field_label: str) -> int | None:
    """Запрещает bool и нецелые значения для оценки в story points."""
    if value is None:
        return None
    if isinstance(value, bool):
        raise ValueError(f"Поле {field_label} не может быть логическим значением")
    if isinstance(value, float):
        if not math.isfinite(value) or not value.is_integer():
            raise ValueError(f"Поле {field_label} должно быть целым числом")
        return int(value)
    try:
        return int(value)
    except (TypeError, ValueError, OverflowError) as exc:
        raise ValueError(f"Поле {field_label} должно быть целым числом") from exc


def _normalize_criteria_list(values: list[str]) -> list[str]:
    """Удаляет пустые критерии приёмки и проверяет длину каждой строки."""
    cleaned: list[str] = []
    for raw in values:
        item = raw.strip()
        if not item:
            raise ValueError("Критерий приёмки не должен быть пустым")
        if len(item) > 500:
            raise ValueError("Длина одного критерия приёмки не должна превышать 500 символов")
        cleaned.append(item)
    return cleaned


def _validate_non_blank_title(value: str) -> str:
    """Обрезает пробелы и запрещает пустой заголовок задачи бэклога."""
    cleaned = value.strip()
    if not cleaned:
        raise ValueError("Поле title не должно быть пустым")
    return cleaned


def normalize_backlog_title(title: str) -> str:
    """Нормализует заголовок задачи для детерминированного поиска возможных дублей."""
    return _WHITESPACE_RE.sub(" ", title.strip().casefold())


class BacklogItemCreate(BaseModel):
    """Запрос на создание новой задачи в бэклоге продукта."""

    model_config = ConfigDict(extra="forbid")

    title: str = Field(min_length=1, max_length=255)
    item_type: BacklogItemType = "story"
    priority: BacklogPriority = "medium"
    status: BacklogStatus = "todo"
    epic: str = Field(default="", max_length=200)
    assignee_user_id: str | None = Field(default=None, max_length=36)
    executor: BacklogExecutor = "human"
    executor_reason: str = Field(default="", max_length=1000)
    estimate_hours: float | None = Field(default=None, ge=0.0, le=10000.0)
    story_points: int | None = Field(default=None, ge=0, le=1000)
    result_url: str | None = Field(default=None, max_length=500)
    acceptance_criteria: list[str] = Field(default_factory=list, max_length=20)

    @field_validator("title")
    @classmethod
    def check_title(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return _validate_non_blank_title(value)

    @field_validator("epic", "executor_reason")
    @classmethod
    def strip_text(cls, value: str) -> str:
        return value.strip()

    @field_validator("assignee_user_id")
    @classmethod
    def normalize_assignee(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @field_validator("estimate_hours", mode="before")
    @classmethod
    def check_estimate_hours(cls, value: Any) -> float | None:
        return _validate_non_bool_float(value, field_label="estimate_hours")

    @field_validator("story_points", mode="before")
    @classmethod
    def check_story_points(cls, value: Any) -> int | None:
        return _validate_non_bool_int(value, field_label="story_points")

    @field_validator("result_url", mode="before")
    @classmethod
    def check_result_url(cls, value: Any) -> Any:
        if not isinstance(value, str):
            return value
        return _validate_result_url(value)

    @field_validator("acceptance_criteria")
    @classmethod
    def check_acceptance_criteria(cls, value: list[str]) -> list[str]:
        return _normalize_criteria_list(value)


class BacklogItemUpdate(BaseModel):
    """Частичное обновление задачи бэклога с оптимистичной блокировкой по версии."""

    model_config = ConfigDict(extra="forbid")

    expected_version: int = Field(ge=1)
    title: Annotated[
        str | None,
        WithJsonSchema({"type": "string", "minLength": 1, "maxLength": 255, "title": "Title"}),
    ] = Field(
        default=None,
        min_length=1,
        max_length=255,
        json_schema_extra=_drop_default,
    )
    item_type: Annotated[
        BacklogItemType | None,
        WithJsonSchema(
            {
                "type": "string",
                "enum": ["story", "task", "bug", "improvement"],
                "title": "Item Type",
            }
        ),
    ] = Field(default=None, json_schema_extra=_drop_default)
    priority: Annotated[
        BacklogPriority | None,
        WithJsonSchema(
            {
                "type": "string",
                "enum": ["low", "medium", "high", "critical"],
                "title": "Priority",
            }
        ),
    ] = Field(default=None, json_schema_extra=_drop_default)
    status: Annotated[
        BacklogStatus | None,
        WithJsonSchema(
            {"type": "string", "enum": ["todo", "in_progress", "done"], "title": "Status"}
        ),
    ] = Field(default=None, json_schema_extra=_drop_default)
    epic: Annotated[
        str | None,
        WithJsonSchema({"type": "string", "maxLength": 200, "title": "Epic"}),
    ] = Field(default=None, max_length=200, json_schema_extra=_drop_default)
    assignee_user_id: str | None = Field(
        default=None, max_length=36, json_schema_extra=_drop_default
    )
    executor: Annotated[
        BacklogExecutor | None,
        WithJsonSchema({"type": "string", "enum": ["human", "agent"], "title": "Executor"}),
    ] = Field(default=None, json_schema_extra=_drop_default)
    executor_reason: Annotated[
        str | None,
        WithJsonSchema({"type": "string", "maxLength": 1000, "title": "Executor Reason"}),
    ] = Field(default=None, max_length=1000, json_schema_extra=_drop_default)
    estimate_hours: float | None = Field(
        default=None, ge=0.0, le=10000.0, json_schema_extra=_drop_default
    )
    story_points: int | None = Field(default=None, ge=0, le=1000, json_schema_extra=_drop_default)
    result_url: str | None = Field(default=None, max_length=500, json_schema_extra=_drop_default)
    acceptance_criteria: Annotated[
        list[str] | None,
        WithJsonSchema(
            {
                "type": "array",
                "maxItems": 20,
                "items": {"type": "string"},
                "title": "Acceptance Criteria",
            }
        ),
    ] = Field(default=None, max_length=20, json_schema_extra=_drop_default)

    @field_validator("title")
    @classmethod
    def check_title(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return _validate_non_blank_title(value)

    @field_validator("epic", "executor_reason")
    @classmethod
    def strip_text(cls, value: str | None) -> str | None:
        return value.strip() if isinstance(value, str) else value

    @field_validator("assignee_user_id")
    @classmethod
    def normalize_assignee(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @field_validator("estimate_hours", mode="before")
    @classmethod
    def check_estimate_hours(cls, value: Any) -> float | None:
        return _validate_non_bool_float(value, field_label="estimate_hours")

    @field_validator("story_points", mode="before")
    @classmethod
    def check_story_points(cls, value: Any) -> int | None:
        return _validate_non_bool_int(value, field_label="story_points")

    @field_validator("result_url", mode="before")
    @classmethod
    def check_result_url(cls, value: Any) -> Any:
        if not isinstance(value, str):
            return value
        return _validate_result_url(value)

    @field_validator("acceptance_criteria")
    @classmethod
    def check_acceptance_criteria(cls, value: list[str] | None) -> list[str] | None:
        if value is None:
            return None
        return _normalize_criteria_list(value)

    @model_validator(mode="after")
    def reject_explicit_nulls(self) -> Self:
        """Запрещает передачу null для обязательных не-null полей элемента бэклога."""
        for field_name in (
            "title",
            "item_type",
            "priority",
            "status",
            "epic",
            "executor",
            "executor_reason",
            "acceptance_criteria",
        ):
            if field_name in self.model_fields_set and getattr(self, field_name) is None:
                raise ValueError(f"Поле {field_name} не может быть null")
        return self


class BacklogReorderRequest(BaseModel):
    """Атомарная перестановка элемента бэклога относительно другой карточки."""

    model_config = ConfigDict(extra="forbid")

    item_id: str = Field(min_length=1, max_length=64)
    after_item_id: str | None = Field(default=None, max_length=64)
    backlog_version: int = Field(ge=0)

    @field_validator("item_id")
    @classmethod
    def check_item_id(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Поле item_id не должно быть пустым")
        return cleaned

    @field_validator("after_item_id")
    @classmethod
    def normalize_after_item_id(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @model_validator(mode="after")
    def ensure_distinct_items(self) -> Self:
        """Запрещает ставить карточку сразу после самой себя."""
        if self.after_item_id is not None and self.after_item_id == self.item_id:
            raise ValueError("Поле after_item_id не может совпадать с item_id")
        return self


class BacklogItemOut(BaseModel):
    """Элемент бэклога продукта в ответах REST API."""

    model_config = ConfigDict(from_attributes=True)

    id: str
    project_id: str
    title: str
    item_type: BacklogItemType
    priority: BacklogPriority
    status: BacklogStatus
    epic: str
    assignee_user_id: str | None = None
    executor: BacklogExecutor
    executor_reason: str
    estimate_hours: float | None = None
    story_points: int | None = None
    result_url: str | None = None
    acceptance_criteria: list[str] = Field(
        validation_alias=AliasChoices("acceptance_criteria", "acceptance_criteria_json")
    )
    position: int
    version: int
    started_at: datetime | None = None
    completed_at: datetime | None = None
    created_at: datetime
    updated_at: datetime

    @field_validator("started_at", "completed_at")
    @classmethod
    def normalize_optional_utc_timestamps(cls, value: datetime | None) -> datetime | None:
        return _normalize_optional_utc(value)

    @field_validator("created_at", "updated_at")
    @classmethod
    def normalize_utc_timestamps(cls, value: datetime) -> datetime:
        return _normalize_utc(value)


class BacklogListResponse(BaseModel):
    """Список задач бэклога с текущей ревизией проекта."""

    backlog_version: int
    items: list[BacklogItemOut]
    cycle_time: BacklogCycleTimeOut = Field(
        default_factory=lambda: BacklogCycleTimeOut(median_hours=None, sample_size=0)
    )


class AgentBriefOut(BaseModel):
    """Детерминированное ТЗ для исполнителя/ИИ-агента без вызова LLM."""

    item_id: str
    executor: BacklogExecutor
    title: str
    result_url: str | None = None
    brief_markdown: str
    acceptance_criteria: list[str]
    context_summary: str


class BacklogDraftItem(BaseModel):
    """Элемент AI-патча upsert_items для создания или обновления карточки по id."""

    model_config = ConfigDict(extra="forbid")

    id: str | None = Field(default=None, max_length=64)
    title: str | None = Field(default=None, min_length=1, max_length=255)
    item_type: BacklogItemType = "story"
    priority: BacklogPriority = "medium"
    status: BacklogStatus = "todo"
    epic: str = Field(default="", max_length=200)
    assignee_user_id: str | None = Field(default=None, max_length=36)
    executor: BacklogExecutor = "human"
    executor_reason: str = Field(default="", max_length=1000)
    estimate_hours: float | None = Field(default=None, ge=0.0, le=10000.0)
    story_points: int | None = Field(default=None, ge=0, le=1000)
    acceptance_criteria: list[str] = Field(default_factory=list, max_length=20)

    @field_validator("id", "assignee_user_id")
    @classmethod
    def strip_optional_id(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @field_validator("title")
    @classmethod
    def check_title(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return _validate_non_blank_title(value)

    @field_validator("epic", "executor_reason")
    @classmethod
    def strip_text(cls, value: str) -> str:
        return value.strip()

    @field_validator("estimate_hours", mode="before")
    @classmethod
    def check_estimate_hours(cls, value: Any) -> float | None:
        return _validate_non_bool_float(value, field_label="estimate_hours")

    @field_validator("story_points", mode="before")
    @classmethod
    def check_story_points(cls, value: Any) -> int | None:
        return _validate_non_bool_int(value, field_label="story_points")

    @field_validator("acceptance_criteria")
    @classmethod
    def check_acceptance_criteria(cls, value: list[str]) -> list[str]:
        return _normalize_criteria_list(value)

    @model_validator(mode="after")
    def validate_partial_or_new_fields(self) -> Self:
        """Требует title для новых задач и запрещает null для не-null полей."""
        for field_name in (
            "title",
            "item_type",
            "priority",
            "status",
            "epic",
            "executor",
            "executor_reason",
            "acceptance_criteria",
        ):
            if field_name in self.model_fields_set and getattr(self, field_name) is None:
                raise ValueError(f"Поле {field_name} не может быть null")
        if self.id is None and self.title is None:
            raise ValueError("Поле title обязательно при создании новой задачи")
        return self


class BacklogDuplicateWarning(BaseModel):
    """Предупреждение о возможном дубле заголовка при добавлении новой задачи ИИ."""

    model_config = ConfigDict(extra="forbid")

    title: str = Field(min_length=1, max_length=255)
    existing_item_id: str = Field(min_length=1, max_length=64)
    message: str = Field(min_length=1, max_length=500)


class BacklogDraftPatch(BaseModel):
    """Канонический AI-патч бэклога (строго upsert_items без молчаливой перезаписи)."""

    model_config = ConfigDict(extra="forbid")

    operation: Literal["upsert_items"] = "upsert_items"
    base_item_versions: dict[str, int] = Field(default_factory=dict)
    items: list[BacklogDraftItem] = Field(min_length=1, max_length=50)
    duplicate_warnings: list[BacklogDuplicateWarning] = Field(default_factory=list)

    @model_validator(mode="after")
    def ensure_unique_item_ids(self) -> Self:
        """Запрещает дублирующиеся непустые id карточек внутри одного патча."""
        seen: set[str] = set()
        for item in self.items:
            if item.id is None:
                continue
            if item.id in seen:
                raise ValueError(f"Повторяющийся id '{item.id}' в патче бэклога")
            seen.add(item.id)
        return self


def find_duplicate_title_warnings(
    incoming_items: Sequence[BacklogDraftItem | Mapping[str, Any]],
    existing_items: Sequence[Mapping[str, Any]],
) -> list[BacklogDuplicateWarning]:
    """Ищет совпадения заголовков новых задач (id=None) с существующим бэклогом."""
    existing_by_norm: dict[str, str] = {}
    for row in existing_items:
        raw_id = row.get("id")
        raw_title = row.get("title")
        if not isinstance(raw_id, str) or not isinstance(raw_title, str):
            continue
        norm = normalize_backlog_title(raw_title)
        if norm and norm not in existing_by_norm:
            existing_by_norm[norm] = raw_id

    warnings: list[BacklogDuplicateWarning] = []
    for item in incoming_items:
        item_id = item.id if isinstance(item, BacklogDraftItem) else item.get("id")
        if item_id is not None:
            continue
        raw_title = item.title if isinstance(item, BacklogDraftItem) else item.get("title")
        if not isinstance(raw_title, str):
            continue
        norm = normalize_backlog_title(raw_title)
        existing_id = existing_by_norm.get(norm)
        if existing_id is None:
            continue
        warnings.append(
            BacklogDuplicateWarning(
                title=raw_title.strip(),
                existing_item_id=existing_id,
                message=(
                    f"Задача «{raw_title.strip()}» по названию совпадает с существующей "
                    f"карточкой {existing_id}."
                ),
            )
        )
    return warnings


def compute_backlog_overview_status(
    estimates: Sequence[tuple[float | None, int | None]],
) -> OverviewModuleStatus:
    """Вычисляет статус раздела backlog в обзоре проекта без зависимости от ORM."""
    if not estimates:
        return "not_started"
    if any(est_h is not None or sp is not None for est_h, sp in estimates):
        return "done"
    return "in_progress"


class _CycleTimeItem(Protocol):
    @property
    def status(self) -> str: ...

    @property
    def started_at(self) -> datetime | None: ...

    @property
    def completed_at(self) -> datetime | None: ...


def compute_backlog_cycle_time(items: Sequence[_CycleTimeItem]) -> BacklogCycleTimeOut:
    """Вычисляет медиану длительности выполнения задач in_progress -> done в часах."""
    durations_hours: list[float] = []
    for item in items:
        if item.status != "done" or item.started_at is None or item.completed_at is None:
            continue
        started = _normalize_utc(item.started_at)
        completed = _normalize_utc(item.completed_at)
        seconds = (completed - started).total_seconds()
        if seconds < 0.0:
            continue
        durations_hours.append(seconds / 3600.0)

    if not durations_hours:
        return BacklogCycleTimeOut(median_hours=None, sample_size=0)
    median_hours = float(statistics.median(durations_hours))
    precision = 4 if median_hours < 1.0 else 2
    return BacklogCycleTimeOut(
        median_hours=round(median_hours, precision),
        sample_size=len(durations_hours),
    )
