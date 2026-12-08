"""Pydantic-схемы и валидация проектных артефактов (ИКР, План исследования, SMARTER)."""

import json
import math
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator

from app.core.errors import AppError

ArtifactModule = Literal["ikr", "research_plan", "smarter"]

_MAX_ARTIFACT_JSON_BYTES = 65_536
_MAX_TARGET_AUDIENCE_DEPTH = 16
_MAX_TARGET_AUDIENCE_NODES = 500
_MAX_TARGET_AUDIENCE_STR_LEN = 4000
_MAX_TARGET_AUDIENCE_KEY_LEN = 100
_MAX_TARGET_AUDIENCE_LIST_LEN = 100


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
    """Структура данных артефакта «План исследования»."""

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
    """Структура данных артефакта «SMARTER»."""

    model_config = ConfigDict(extra="forbid")

    specific: str = Field(default="", max_length=4000)
    measurable: str = Field(default="", max_length=4000)
    achievable: str = Field(default="", max_length=4000)
    relevant: str = Field(default="", max_length=4000)
    time_bound: str = Field(default="", max_length=4000)
    evaluate: str = Field(default="", max_length=4000)
    reevaluate: str = Field(default="", max_length=4000)
    final_statement: str | None = Field(default=None, max_length=4000)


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


ARTIFACT_SCHEMA_MAP: dict[ArtifactModule, type[BaseModel]] = {
    "ikr": IkrData,
    "research_plan": ResearchPlanData,
    "smarter": SmarterData,
}

ARTIFACT_TOP_LEVEL_KEYS: dict[ArtifactModule, frozenset[str]] = {
    module: frozenset(model.model_fields.keys()) for module, model in ARTIFACT_SCHEMA_MAP.items()
}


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
        _walk_json_structure(data, max_depth=32)
    except ValueError as exc:
        raise AppError(
            code="VALIDATION_ERROR",
            message=str(exc),
            status_code=422,
        ) from exc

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
        core_sections = (
            _has_meaningful_content(validated_data.get("goals")),
            _has_meaningful_content(validated_data.get("research_questions")),
            _has_item_text(
                validated_data.get("hypotheses"),
                ("statement", "verification_method", "success_criterion"),
            ),
            _has_meaningful_content(validated_data.get("target_audience")),
            _has_item_text(
                validated_data.get("action_plan"),
                ("action", "deadline", "owner", "method"),
            ),
            _has_text(validated_data.get("expected_results")),
        )
        has_methods = _has_meaningful_content(validated_data.get("methods"))
        if all(core_sections):
            return "done"
        if any(core_sections) or has_methods:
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
