"""Pydantic-схемы и валидация проектных артефактов (6 модулей PDLC к 19.12)."""

import json
import math
from collections.abc import Iterable
from datetime import datetime
from typing import Annotated, Any, Literal, Self

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    ValidationError,
    field_validator,
    model_validator,
)

from app.core.errors import AppError

ArtifactModule = Literal[
    "ikr",
    "research_plan",
    "research_analysis",
    "smarter",
    "canvas",
    "story_map",
]

_MAX_ARTIFACT_JSON_BYTES = 65_536
_MAX_ARTIFACT_WALK_NODES = 5_000
_MAX_STORY_MAP_ENTITIES = 500
_MAX_TARGET_AUDIENCE_DEPTH = 16
_MAX_TARGET_AUDIENCE_NODES = 500
_MAX_TARGET_AUDIENCE_STR_LEN = 4000
_MAX_TARGET_AUDIENCE_KEY_LEN = 100
_MAX_TARGET_AUDIENCE_LIST_LEN = 100


def _ensure_non_blank_id(value: str) -> str:
    """Проверяет непустоту строкового ID элемента после обрезки пробелов."""
    cleaned = value.strip()
    if not cleaned:
        raise ValueError("Идентификатор id не должен быть пустым")
    return cleaned


def _ensure_unique_ids(ids: Iterable[str], scope_label: str) -> None:
    """Отклоняет дублирующиеся идентификаторы внутри коллекции артефакта."""
    seen: set[str] = set()
    for item_id in ids:
        if item_id in seen:
            raise ValueError(f"Повторяющийся идентификатор '{item_id}' в {scope_label}")
        seen.add(item_id)


class IkrFunnelItem(BaseModel):
    """Элемент воронки ИКР."""

    model_config = ConfigDict(extra="forbid")

    order: int = Field(ge=1, le=100)
    text: str = Field(default="", max_length=2000)


class IkrData(BaseModel):
    """Структура данных артефакта «Идеальный конечный результат»."""

    model_config = ConfigDict(extra="forbid")

    level_1_self_service: str = Field(default="", max_length=4000)
    level_2_no_system: str = Field(default="", max_length=4000)
    level_3_no_need: str = Field(default="", max_length=4000)
    funnel_levels: list[IkrFunnelItem] = Field(default_factory=list, max_length=20)


class HypothesisItem(BaseModel):
    """Элемент списка гипотез плана исследования."""

    model_config = ConfigDict(extra="forbid")

    statement: str = Field(max_length=1000)
    verification_method: str = Field(max_length=1000)
    success_criterion: str = Field(max_length=1000)
    status: Literal["unverified", "confirmed", "refuted"] | None = None


class ActionPlanItem(BaseModel):
    """Шаг плана проведения исследования."""

    model_config = ConfigDict(extra="forbid")

    action: str = Field(max_length=1000)
    deadline: str = Field(max_length=200)
    owner: str = Field(max_length=200)
    method: str | None = Field(default=None, max_length=200)
    status: Literal["plan", "in_progress", "done"] | None = None


class ResearchPlanData(BaseModel):
    """Структура данных артефакта «План исследования» (Figma 92:212)."""

    model_config = ConfigDict(extra="forbid")

    goals: list[Annotated[str, Field(max_length=500)]] = Field(default_factory=list, max_length=50)
    research_questions: list[Annotated[str, Field(max_length=500)]] = Field(
        default_factory=list, max_length=50
    )
    hypotheses: list[HypothesisItem] = Field(default_factory=list, max_length=50)
    target_audience: Annotated[str, Field(max_length=4000)] | dict[str, Any] = ""
    action_plan: list[ActionPlanItem] = Field(default_factory=list, max_length=50)
    expected_results: str = Field(default="", max_length=4000)
    methods: list[Annotated[str, Field(max_length=500)]] | None = Field(default=None, max_length=50)

    @field_validator("target_audience")
    @classmethod
    def ensure_finite_target_audience(cls, value: str | dict[str, Any]) -> str | dict[str, Any]:
        """Отклоняет NaN/Inf, глубокую вложенность и раздутые структуры в target_audience."""
        _walk_json_structure(
            value,
            max_depth=_MAX_TARGET_AUDIENCE_DEPTH,
            max_nodes=_MAX_TARGET_AUDIENCE_NODES,
            max_str_len=_MAX_TARGET_AUDIENCE_STR_LEN,
            max_key_len=_MAX_TARGET_AUDIENCE_KEY_LEN,
            max_list_len=_MAX_TARGET_AUDIENCE_LIST_LEN,
        )
        return value


class SmarterData(BaseModel):
    """Структура данных артефакта «SMARTER» (Figma 124:2)."""

    model_config = ConfigDict(extra="forbid")

    specific: str = Field(default="", max_length=4000)
    measurable: str = Field(default="", max_length=4000)
    achievable: str = Field(default="", max_length=4000)
    relevant: str = Field(default="", max_length=4000)
    time_bound: str = Field(default="", max_length=4000)
    evaluate: str = Field(default="", max_length=4000)
    reevaluate: str = Field(default="", max_length=4000)
    final_statement: str | None = Field(default=None, max_length=4000)


class CanvasItem(BaseModel):
    """Элемент одного из 9 списочных блоков Lean Canvas (Figma 92:422)."""

    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1, max_length=64)
    text: str = Field(default="", max_length=2000)

    @field_validator("id")
    @classmethod
    def validate_id(cls, value: str) -> str:
        """Проверяет непустоту идентификатора карточки Lean Canvas."""
        return _ensure_non_blank_id(value)


class CanvasData(BaseModel):
    """Структура данных артефакта «Lean Canvas» (9 списочных блоков, без open_questions)."""

    model_config = ConfigDict(extra="forbid")

    problem: list[CanvasItem] = Field(default_factory=list, max_length=50)
    solution: list[CanvasItem] = Field(default_factory=list, max_length=50)
    key_metrics: list[CanvasItem] = Field(default_factory=list, max_length=50)
    uvp: list[CanvasItem] = Field(default_factory=list, max_length=50)
    unfair_advantage: list[CanvasItem] = Field(default_factory=list, max_length=50)
    channels: list[CanvasItem] = Field(default_factory=list, max_length=50)
    customer_segments: list[CanvasItem] = Field(default_factory=list, max_length=50)
    cost_structure: list[CanvasItem] = Field(default_factory=list, max_length=50)
    revenue_streams: list[CanvasItem] = Field(default_factory=list, max_length=50)

    @model_validator(mode="after")
    def validate_unique_block_ids(self) -> Self:
        """Гарантирует уникальность id внутри каждого блока Lean Canvas."""
        for block_name in CanvasData.model_fields:
            items: list[CanvasItem] = getattr(self, block_name)
            _ensure_unique_ids((item.id for item in items), f"блоке canvas.{block_name}")
        return self


class UsmTask(BaseModel):
    """Задача нижнего уровня User Story Map (Figma 92:632)."""

    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1, max_length=64)
    title: str = Field(default="", max_length=300)
    short_description: str = Field(default="", max_length=500)
    description: str = Field(default="", max_length=2000)
    expected_result: str = Field(default="", max_length=2000)

    @field_validator("id")
    @classmethod
    def validate_id(cls, value: str) -> str:
        """Проверяет непустоту идентификатора задачи USM."""
        return _ensure_non_blank_id(value)


class UsmGoal(BaseModel):
    """Цель второго уровня User Story Map."""

    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1, max_length=64)
    title: str = Field(default="", max_length=300)
    tasks: list[UsmTask] = Field(default_factory=list, max_length=50)

    @field_validator("id")
    @classmethod
    def validate_id(cls, value: str) -> str:
        """Проверяет непустоту идентификатора цели USM."""
        return _ensure_non_blank_id(value)


class UsmRole(BaseModel):
    """Роль верхнего уровня User Story Map."""

    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1, max_length=64)
    name: str = Field(default="", max_length=300)
    goals: list[UsmGoal] = Field(default_factory=list, max_length=30)

    @field_validator("id")
    @classmethod
    def validate_id(cls, value: str) -> str:
        """Проверяет непустоту идентификатора роли USM."""
        return _ensure_non_blank_id(value)


class StoryMapData(BaseModel):
    """Структура данных артефакта «User Story Map» (канон Figma 92:632)."""

    model_config = ConfigDict(extra="forbid")

    roles: list[UsmRole] = Field(default_factory=list, max_length=20)

    @model_validator(mode="after")
    def validate_tree_limits_and_unique_ids(self) -> Self:
        """Гарантирует глобальную уникальность id по уровням и лимит 500 сущностей USM."""
        role_ids: list[str] = []
        goal_ids: list[str] = []
        task_ids: list[str] = []
        for role in self.roles:
            role_ids.append(role.id)
            for goal in role.goals:
                goal_ids.append(goal.id)
                for task in goal.tasks:
                    task_ids.append(task.id)
        _ensure_unique_ids(role_ids, "roles")
        _ensure_unique_ids(goal_ids, "goals")
        _ensure_unique_ids(task_ids, "tasks")
        if len(role_ids) + len(goal_ids) + len(task_ids) > _MAX_STORY_MAP_ENTITIES:
            raise ValueError("Превышено допустимое число узлов User Story Map (максимум 500)")
        return self


class ResearchFindingItem(BaseModel):
    """Отдельный вывод синтеза исследований с привязкой к кодам источников."""

    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1, max_length=64)
    text: str = Field(default="", max_length=4000)
    cited_source_ids: list[Annotated[str, Field(max_length=32)]] = Field(
        default_factory=list, max_length=20
    )

    @field_validator("id")
    @classmethod
    def validate_id(cls, value: str) -> str:
        """Проверяет непустоту идентификатора вывода исследования."""
        return _ensure_non_blank_id(value)


class HypothesisVerdictItem(BaseModel):
    """Вердикт по гипотезе исследования на основе проведённых материалов."""

    model_config = ConfigDict(extra="forbid")

    hypothesis: str = Field(default="", max_length=1000)
    verdict: Literal["confirmed", "refuted", "inconclusive", "unverified"] = "unverified"
    evidence: str = Field(default="", max_length=1000)


class ResearchAnalysisData(BaseModel):
    """Структура данных артефакта «Синтез и анализ исследований»."""

    model_config = ConfigDict(extra="forbid")

    summary: str = Field(default="", max_length=4000)
    findings: list[ResearchFindingItem] = Field(default_factory=list, max_length=50)
    hypothesis_verdicts: list[HypothesisVerdictItem] = Field(default_factory=list, max_length=50)
    next_actions: list[Annotated[str, Field(max_length=1000)]] = Field(
        default_factory=list, max_length=50
    )

    @model_validator(mode="after")
    def validate_unique_finding_ids(self) -> Self:
        """Гарантирует уникальность id среди выводов исследования."""
        _ensure_unique_ids((item.id for item in self.findings), "findings")
        return self


class ArtifactVersionInfo(BaseModel):
    version: int
    author_user_id: str | None = None
    author_name: str | None
    source: str
    created_at: datetime
    rationale: str | None = None
    summary: str | None = None
    cited_source_ids: list[str] = Field(default_factory=list)


class ArtifactVersionDetail(ArtifactVersionInfo):
    data: dict[str, Any]


class ArtifactRestoreRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_version: int = Field(ge=1)


class ArtifactPutRequest(BaseModel):
    """Запрос на сохранение артефакта с оптимистичной блокировкой по версии."""

    expected_version: int = Field(ge=0)
    data: dict[str, Any]


class ArtifactOut(BaseModel):
    """Единый формат ответа для чтения и сохранения артефакта."""

    id: str | None
    module_type: ArtifactModule
    status: str
    version: int
    data: dict[str, Any]
    needs_review: bool = False


ARTIFACT_SCHEMA_MAP: dict[ArtifactModule, type[BaseModel]] = {
    "ikr": IkrData,
    "research_plan": ResearchPlanData,
    "research_analysis": ResearchAnalysisData,
    "smarter": SmarterData,
    "canvas": CanvasData,
    "story_map": StoryMapData,
}

ARTIFACT_TOP_LEVEL_KEYS: dict[ArtifactModule, frozenset[str]] = {
    module: frozenset(model.model_fields.keys()) for module, model in ARTIFACT_SCHEMA_MAP.items()
}


def _count_story_map_entities(data: dict[str, Any]) -> int:
    """Быстро подсчитывает число сущностей roles + goals + tasks до запуска Pydantic."""
    roles = data.get("roles")
    if not isinstance(roles, list):
        return 0
    total = len(roles)
    if total > _MAX_STORY_MAP_ENTITIES:
        return total
    for role in roles:
        if not isinstance(role, dict):
            continue
        goals = role.get("goals")
        if not isinstance(goals, list):
            continue
        total += len(goals)
        if total > _MAX_STORY_MAP_ENTITIES:
            return total
        for goal in goals:
            if not isinstance(goal, dict):
                continue
            tasks = goal.get("tasks")
            if isinstance(tasks, list):
                total += len(tasks)
                if total > _MAX_STORY_MAP_ENTITIES:
                    return total
    return total


def _walk_json_structure(
    value: Any,
    *,
    max_depth: int,
    max_nodes: int | None = None,
    max_str_len: int | None = None,
    max_key_len: int | None = None,
    max_list_len: int | None = None,
    depth: int = 0,
    node_budget: list[int] | None = None,
) -> None:
    """Рекурсивно проверяет JSON на NaN/Inf, строковые ключи и опциональные DoS-лимиты."""
    if max_nodes is not None:
        if node_budget is None:
            node_budget = [0]
        node_budget[0] += 1
        if node_budget[0] > max_nodes:
            raise ValueError("Превышено допустимое число узлов в данных артефакта")
    if depth > max_depth:
        raise ValueError("Превышена допустимая глубина вложенности данных артефакта")
    if isinstance(value, str):
        if max_str_len is not None and len(value) > max_str_len:
            raise ValueError("Превышена допустимая длина текстового поля артефакта")
        return
    if isinstance(value, float):
        if not math.isfinite(value):
            raise ValueError("Недопустимое неконечное числовое значение (NaN/Inf)")
        return
    if isinstance(value, dict):
        if max_list_len is not None and len(value) > max_list_len:
            raise ValueError("Превышено допустимое количество ключей в объекте артефакта")
        for key, item in value.items():
            if not isinstance(key, str):
                raise ValueError("Ключи вложенных объектов артефакта должны быть строками")
            if max_key_len is not None and len(key) > max_key_len:
                raise ValueError("Превышена допустимая длина ключа объекта артефакта")
            _walk_json_structure(
                item,
                max_depth=max_depth,
                max_nodes=max_nodes,
                max_str_len=max_str_len,
                max_key_len=max_key_len,
                max_list_len=max_list_len,
                depth=depth + 1,
                node_budget=node_budget,
            )
        return
    if isinstance(value, list | tuple):
        if max_list_len is not None and len(value) > max_list_len:
            raise ValueError("Превышена допустимая длина списка в артефакте")
        for item in value:
            _walk_json_structure(
                item,
                max_depth=max_depth,
                max_nodes=max_nodes,
                max_str_len=max_str_len,
                max_key_len=max_key_len,
                max_list_len=max_list_len,
                depth=depth + 1,
                node_budget=node_budget,
            )


def validate_artifact_data(module: ArtifactModule, data: dict[str, Any]) -> dict[str, Any]:
    """Валидирует данные артефакта по схеме модуля и ограничивает итоговый JSON-размер."""
    schema_cls = ARTIFACT_SCHEMA_MAP.get(module)
    if schema_cls is None:
        raise AppError(
            code="VALIDATION_ERROR",
            message=f"Неизвестный модуль артефакта: {module}",
            status_code=422,
        )

    try:
        _walk_json_structure(data, max_depth=32, max_nodes=_MAX_ARTIFACT_WALK_NODES)
    except ValueError as exc:
        raise AppError(
            code="VALIDATION_ERROR",
            message=str(exc),
            status_code=422,
        ) from exc

    if module == "story_map" and _count_story_map_entities(data) > _MAX_STORY_MAP_ENTITIES:
        raise AppError(
            code="VALIDATION_ERROR",
            message="Превышено допустимое число узлов User Story Map (максимум 500)",
            status_code=422,
        )

    try:
        validated = schema_cls.model_validate(data)
    except ValidationError as exc:
        sanitized_errors: list[dict[str, Any]] = [
            {key: value for key, value in err.items() if key not in {"input", "ctx"}}
            for err in exc.errors()
        ]
        raise AppError(
            code="VALIDATION_ERROR",
            message="Ошибка валидации данных артефакта",
            status_code=422,
            details={"errors": sanitized_errors},
        ) from exc

    dumped = validated.model_dump()
    encoded_size = len(json.dumps(dumped, ensure_ascii=False).encode("utf-8"))
    if encoded_size > _MAX_ARTIFACT_JSON_BYTES:
        raise AppError(
            code="VALIDATION_ERROR",
            message="Размер данных артефакта превышает допустимый лимит 64 КБ",
            status_code=422,
        )
    return dumped


def _has_text(value: Any) -> bool:
    return isinstance(value, str) and bool(value.strip())


def _has_item_text(items: Any, text_keys: tuple[str, ...]) -> bool:
    """Проверяет, что хотя бы в одном элементе списка заполнено содержательное текстовое поле."""
    return isinstance(items, list) and any(
        isinstance(item, dict) and any(_has_text(item.get(key)) for key in text_keys)
        for item in items
    )


def _has_meaningful_content(value: Any) -> bool:
    """Проверяет, что поле или вложенная структура содержат непустые данные."""
    if _has_text(value):
        return True
    if isinstance(value, bool):
        return False
    if isinstance(value, int | float):
        return True
    if isinstance(value, dict):
        return any(_has_meaningful_content(v) for v in value.values())
    if isinstance(value, list | tuple):
        return any(_has_meaningful_content(item) for item in value)
    return False


def _compute_research_plan_status(validated_data: dict[str, Any]) -> str:
    """Вычисляет статус плана исследования: гипотезы необязательны (92:212), но без заглушек."""
    mandatory_5 = (
        _has_meaningful_content(validated_data.get("goals")),
        _has_meaningful_content(validated_data.get("research_questions")),
        _has_meaningful_content(validated_data.get("target_audience")),
        _has_item_text(
            validated_data.get("action_plan"),
            ("action", "deadline", "owner", "method"),
        ),
        _has_text(validated_data.get("expected_results")),
    )
    raw_hypotheses = validated_data.get("hypotheses")
    hyp_keys = ("statement", "verification_method", "success_criterion")
    has_any_hyp_text = _has_item_text(raw_hypotheses, hyp_keys)
    # Если пользователь/LLM передал пустую строку гипотезы (например, status="unverified"),
    # не считаем раздел полностью готовым до заполнения или явного удаления заглушки.
    has_blank_hyp_stub = isinstance(raw_hypotheses, list) and any(
        not (isinstance(item, dict) and any(_has_text(item.get(key)) for key in hyp_keys))
        for item in raw_hypotheses
    )
    has_methods = _has_meaningful_content(validated_data.get("methods"))
    if all(mandatory_5) and not has_blank_hyp_stub:
        return "done"
    if any(mandatory_5) or has_any_hyp_text or has_methods:
        return "in_progress"
    return "not_started"


def _compute_story_map_status(validated_data: dict[str, Any]) -> str:
    """Вычисляет статус USM: done только при связном пути роль -> цель -> задача."""
    roles = validated_data.get("roles")
    if not isinstance(roles, list):
        return "not_started"

    has_any_text = False
    for role in roles:
        if not isinstance(role, dict):
            continue
        role_has_name = _has_text(role.get("name"))
        if role_has_name:
            has_any_text = True
        goals = role.get("goals")
        if not isinstance(goals, list):
            continue
        for goal in goals:
            if not isinstance(goal, dict):
                continue
            goal_has_title = _has_text(goal.get("title"))
            if goal_has_title:
                has_any_text = True
            tasks = goal.get("tasks")
            if not isinstance(tasks, list):
                continue
            for task in tasks:
                if not isinstance(task, dict):
                    continue
                task_has_title = _has_text(task.get("title"))
                if role_has_name and goal_has_title and task_has_title:
                    return "done"
                if task_has_title or any(
                    _has_text(task.get(k))
                    for k in ("short_description", "description", "expected_result")
                ):
                    has_any_text = True

    return "in_progress" if has_any_text else "not_started"


def compute_artifact_status(module: ArtifactModule, validated_data: dict[str, Any]) -> str:
    """Вычисляет прогресс артефакта: not_started, in_progress или done."""
    if module == "ikr":
        core_fields = (
            _has_text(validated_data.get("level_1_self_service")),
            _has_text(validated_data.get("level_2_no_system")),
            _has_text(validated_data.get("level_3_no_need")),
        )
        has_funnel = _has_item_text(validated_data.get("funnel_levels"), ("text",))
        if all(core_fields):
            return "done"
        if any(core_fields) or has_funnel:
            return "in_progress"
        return "not_started"

    if module == "research_plan":
        return _compute_research_plan_status(validated_data)

    if module == "canvas":
        filled_blocks = [
            _has_item_text(validated_data.get(block), ("text",))
            for block in CanvasData.model_fields
        ]
        if all(filled_blocks):
            return "done"
        if any(filled_blocks):
            return "in_progress"
        return "not_started"

    if module == "story_map":
        return _compute_story_map_status(validated_data)

    if module == "research_analysis":
        has_summary = _has_text(validated_data.get("summary"))
        has_findings = _has_item_text(validated_data.get("findings"), ("text",))
        raw_actions = validated_data.get("next_actions")
        has_actions = isinstance(raw_actions, list) and any(_has_text(item) for item in raw_actions)
        has_verdicts = _has_item_text(
            validated_data.get("hypothesis_verdicts"), ("hypothesis", "evidence")
        )
        if has_summary and has_findings and has_actions:
            return "done"
        if has_summary or has_findings or has_actions or has_verdicts:
            return "in_progress"
        return "not_started"

    # smarter
    criteria = (
        "specific",
        "measurable",
        "achievable",
        "relevant",
        "time_bound",
        "evaluate",
        "reevaluate",
    )
    filled = [_has_text(validated_data.get(field)) for field in criteria]
    has_final = _has_text(validated_data.get("final_statement"))
    if all(filled):
        return "done"
    if any(filled) or has_final:
        return "in_progress"
    return "not_started"
