"""Pydantic-схемы проектов, онбординга, обзора фаз PDLC и чистого расчёта needs_review."""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Annotated, Any, Final, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, WithJsonSchema, field_validator, model_validator

OverviewModuleStatus = Literal["not_started", "in_progress", "done"]
ProjectStatus = Literal["not_started", "in_progress", "completed"]
RecapActionKind = Literal["backlog", "retro_improvement"]
RecapTargetTool = Literal["backlog", "team_reviews"]

ARTIFACT_REVIEW_CHAIN: Final[tuple[str, ...]] = (
    "ikr",
    "research_plan",
    "research_analysis",
    "smarter",
    "canvas",
    "story_map",
)

_OVERVIEW_MODULE_ORDER: Final[tuple[str, ...]] = (
    "ikr",
    "research_plan",
    "smarter",
    "canvas",
    "story_map",
    "backlog",
    "sprint",
)

_RECOMMENDED_STEP_LABELS: Final[dict[str, str]] = {
    "ikr": "Сформулировать ИКР",
    "research_plan": "Составить план исследования",
    "smarter": "Оформить цель SMARTER",
    "canvas": "Заполнить Lean Canvas",
    "story_map": "Построить User Story Map",
    "backlog": "Сформировать бэклог продукта",
    "sprint": "Спланировать спринт",
}


@dataclass(frozen=True, slots=True)
class ArtifactSnapshot:
    """Плоский снимок артефакта без зависимости от ORM для чистого расчёта обзора."""

    module_type: str
    status: str
    version: int
    updated_at: datetime | None


def _normalize_snapshot_utc(value: datetime | None) -> datetime | None:
    """Приводит метку времени артефакта к UTC перед сравнением."""
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value.astimezone(UTC)


def normalize_module_status(raw_status: str | None) -> OverviewModuleStatus:
    """Приводит строковый статус артефакта к допустимому перечислению обзора."""
    if raw_status == "done":
        return "done"
    if raw_status == "in_progress":
        return "in_progress"
    return "not_started"


def compute_review_trigger_map(
    snapshots: Sequence[ArtifactSnapshot],
) -> dict[str, str | None]:
    """Возвращает ключ самого свежего upstream-модуля цепочки, вызвавшего needs_review."""
    by_module = {snap.module_type: snap for snap in snapshots}
    triggers: dict[str, str | None] = {}
    max_upstream_ts: datetime | None = None
    max_upstream_module: str | None = None

    for module_name in ARTIFACT_REVIEW_CHAIN:
        snap = by_module.get(module_name)
        if (
            snap is None
            or snap.status == "not_started"
            or snap.version <= 0
            or snap.updated_at is None
        ):
            triggers[module_name] = None
            continue

        cur_ts = _normalize_snapshot_utc(snap.updated_at)
        if cur_ts is None:
            triggers[module_name] = None
            continue

        if max_upstream_ts is not None and max_upstream_ts > cur_ts:
            triggers[module_name] = max_upstream_module
        else:
            triggers[module_name] = None

        if max_upstream_ts is None or cur_ts >= max_upstream_ts:
            max_upstream_ts = cur_ts
            max_upstream_module = module_name

    return triggers


def compute_needs_review_map(snapshots: Sequence[ArtifactSnapshot]) -> dict[str, bool]:
    """Вычисляет needs_review вдоль цепочки ikr -> research_plan -> ... -> story_map."""
    triggers = compute_review_trigger_map(snapshots)
    return {module_name: triggers[module_name] is not None for module_name in ARTIFACT_REVIEW_CHAIN}


def build_related_artifacts_summary(
    snapshots: Sequence[ArtifactSnapshot],
    *,
    exclude_mode: str,
) -> list[dict[str, Any]]:
    """Собирает компактную сводку начатых смежных артефактов без текстов для LLM."""
    by_module = {snap.module_type: snap for snap in snapshots}
    needs_review_map = compute_needs_review_map(snapshots)
    summary: list[dict[str, Any]] = []

    for module_name in ARTIFACT_REVIEW_CHAIN:
        if module_name == exclude_mode:
            continue
        snap = by_module.get(module_name)
        if snap is None or snap.status == "not_started":
            continue
        summary.append(
            {
                "module": module_name,
                "status": normalize_module_status(snap.status),
                "version": int(snap.version),
                "needs_review": bool(needs_review_map.get(module_name, False)),
            }
        )
    return summary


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
    needs_review: bool = False
    review_trigger: str | None = None


class OverviewPhaseOut(BaseModel):
    """Сводка одной фазы PDLC со счётчиком завершённых модулей."""

    key: str
    title: str
    done: int
    total: int
    modules: list[OverviewModuleOut]


class BacklogCycleTimeOut(BaseModel):
    """Серверная медиана времени выполнения задач бэклога in_progress -> done."""

    median_hours: float | None = None
    sample_size: int = Field(default=0, ge=0)


class ProjectOverviewOut(BaseModel):
    """Вычисляемый обзор проекта с тремя фазами, статусом и рекомендованным шагом."""

    project_id: str
    title: str
    onboarding_completed: bool
    recommended_step: str
    current_stage: str | None = None
    project_status: ProjectStatus = "not_started"
    phases: list[OverviewPhaseOut]
    cycle_time: BacklogCycleTimeOut = Field(
        default_factory=lambda: BacklogCycleTimeOut(median_hours=None, sample_size=0)
    )


class RecapDecisionOut(BaseModel):
    """Подтверждённое решение коллеги по артефакту для персонального recap."""

    module: str
    version: int
    author_user_id: str
    author_name: str | None = None
    source: str
    summary: str | None = None
    rationale: str | None = None
    cited_source_ids: list[str] = Field(default_factory=list)
    created_at: datetime


class RecapActionItemOut(BaseModel):
    """Активная задача бэклога или открытое улучшение ретро для текущего участника."""

    kind: RecapActionKind
    id: str
    title: str
    target_tool: RecapTargetTool
    status: str
    priority: str | None = None
    due_date: str | None = None
    review_id: str | None = None


class RecapFirstStepOut(BaseModel):
    """Конкретный первый шаг для персонального блока «Что изменилось для меня»."""

    target_tool: RecapTargetTool
    item_kind: RecapActionKind
    item_id: str
    item_title: str
    label: str


class ProjectRecapOut(BaseModel):
    """Персональная сводка «Что изменилось для меня» без истории визитов и LLM."""

    project_id: str
    has_personal_updates: bool
    recent_team_decisions: list[RecapDecisionOut] = Field(default_factory=list)
    my_action_items: list[RecapActionItemOut] = Field(default_factory=list)
    first_step: RecapFirstStepOut | None = None


def build_project_overview(
    *,
    project_id: str,
    title: str,
    onboarding_completed: bool,
    onboarding_json: Mapping[str, Any],
    snapshots: Sequence[ArtifactSnapshot],
    extra_statuses: Mapping[str, OverviewModuleStatus] | None = None,
    cycle_time: BacklogCycleTimeOut | None = None,
) -> ProjectOverviewOut:
    """Собирает 3 фазы (2+3+2=7), needs_review, current_stage и project_status."""
    statuses: dict[str, OverviewModuleStatus] = {
        snap.module_type: normalize_module_status(snap.status) for snap in snapshots
    }
    if extra_statuses is not None:
        for mod_key, mod_status in extra_statuses.items():
            statuses[mod_key] = mod_status

    review_triggers = compute_review_trigger_map(snapshots)

    phase_1_modules = [
        OverviewModuleOut(
            key="ikr",
            title="ИКР",
            status=statuses.get("ikr", "not_started"),
            needs_review=review_triggers.get("ikr") is not None,
            review_trigger=review_triggers.get("ikr"),
        ),
        OverviewModuleOut(
            key="research_plan",
            title="План исследования",
            status=statuses.get("research_plan", "not_started"),
            needs_review=review_triggers.get("research_plan") is not None,
            review_trigger=review_triggers.get("research_plan"),
        ),
    ]
    phase_2_modules = [
        OverviewModuleOut(
            key="smarter",
            title="SMARTER",
            status=statuses.get("smarter", "not_started"),
            needs_review=review_triggers.get("smarter") is not None,
            review_trigger=review_triggers.get("smarter"),
        ),
        OverviewModuleOut(
            key="canvas",
            title="Lean Canvas",
            status=statuses.get("canvas", "not_started"),
            needs_review=review_triggers.get("canvas") is not None,
            review_trigger=review_triggers.get("canvas"),
        ),
        OverviewModuleOut(
            key="story_map",
            title="User Story Map",
            status=statuses.get("story_map", "not_started"),
            needs_review=review_triggers.get("story_map") is not None,
            review_trigger=review_triggers.get("story_map"),
        ),
    ]
    phase_3_modules = [
        OverviewModuleOut(
            key="backlog",
            title="Бэклог",
            status=statuses.get("backlog", "not_started"),
            needs_review=False,
            review_trigger=None,
        ),
        OverviewModuleOut(
            key="sprint",
            title="Спринт",
            status=statuses.get("sprint", "not_started"),
            needs_review=False,
            review_trigger=None,
        ),
    ]

    phases = [
        OverviewPhaseOut(
            key="research",
            title="Исследование",
            done=sum(1 for mod in phase_1_modules if mod.status == "done"),
            total=2,
            modules=phase_1_modules,
        ),
        OverviewPhaseOut(
            key="design",
            title="Проектирование",
            done=sum(1 for mod in phase_2_modules if mod.status == "done"),
            total=3,
            modules=phase_2_modules,
        ),
        OverviewPhaseOut(
            key="implementation",
            title="Разработка",
            done=sum(1 for mod in phase_3_modules if mod.status == "done"),
            total=2,
            modules=phase_3_modules,
        ),
    ]

    if onboarding_json.get("needs_idea_help") is True and statuses.get("ikr") != "done":
        current_stage: str | None = "general"
        recommended_step = "Разобрать идею"
    else:
        next_stage = next(
            (
                mod_key
                for mod_key in _OVERVIEW_MODULE_ORDER
                if statuses.get(mod_key, "not_started") != "done"
            ),
            None,
        )
        current_stage = next_stage
        recommended_step = (
            _RECOMMENDED_STEP_LABELS[next_stage]
            if next_stage is not None
            else "Уточнить цели проекта"
        )

    if all(statuses.get(mod_key, "not_started") == "done" for mod_key in _OVERVIEW_MODULE_ORDER):
        project_status: ProjectStatus = "completed"
    elif all(
        statuses.get(mod_key, "not_started") == "not_started"
        for mod_key in (*_OVERVIEW_MODULE_ORDER, "research_analysis")
    ):
        project_status = "not_started"
    else:
        project_status = "in_progress"

    return ProjectOverviewOut(
        project_id=project_id,
        title=title,
        onboarding_completed=onboarding_completed,
        recommended_step=recommended_step,
        current_stage=current_stage,
        project_status=project_status,
        phases=phases,
        cycle_time=cycle_time or BacklogCycleTimeOut(median_hours=None, sample_size=0),
    )
