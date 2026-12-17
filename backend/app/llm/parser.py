"""Строгий парсер, валидатор JSON-конверта ИИ-тренера, проверка цитат и Output Guard."""

import copy
import json
import math
import re
import unicodedata
from collections import Counter
from collections.abc import Iterable, Iterator, Mapping, Sequence
from functools import lru_cache
from typing import Any, Literal, cast
from urllib.parse import urlsplit

from pydantic import BaseModel, TypeAdapter, ValidationError

from app.core.errors import AppError
from app.llm.prompts import _URL_RE, extract_urls, strip_trailing_url_punct
from app.schemas.artifact import (
    ARTIFACT_SCHEMA_MAP,
    ARTIFACT_TOP_LEVEL_KEYS,
    ActionPlanItem,
    ArtifactModule,
    CanvasData,
    CanvasItem,
    HypothesisItem,
    HypothesisVerdictItem,
    IkrData,
    IkrFunnelItem,
    ResearchAnalysisData,
    ResearchFindingItem,
    ResearchPlanData,
    SmarterData,
    StoryMapData,
    UsmGoal,
    UsmRole,
    UsmTask,
    validate_artifact_data,
)
from app.schemas.backlog import (
    BacklogDraftItem,
    BacklogDraftPatch,
    BacklogDuplicateWarning,
    find_duplicate_title_warnings,
)
from app.schemas.dialog import (
    AIEnvelope,
    DraftPayload,
    DraftTargetKind,
    EvidenceQuote,
    TrainerMode,
)
from app.schemas.sprint import (
    ImplementationPlanItem,
    SprintDraftPatch,
    SprintItemCapacityInput,
    TeamAvailability,
    TeamMemberAvailability,
    compute_sprint_capacity,
)
from app.schemas.team_review import (
    ReviewImprovementItem,
    TeamReviewDraftPatch,
    TeamReviewItemsData,
)

_VALID_SOURCE_CODE_RE = re.compile(r"^[A-Z][0-9]{2,4}$")
_SOURCE_CODE_TOKEN_RE = re.compile(r"\b([MR][0-9]{2,4})\b", re.IGNORECASE)
_WHITESPACE_RE = re.compile(r"\s+")
_SPRINT_DMY_DATE_RE = re.compile(r"^(\d{2})[./](\d{2})[./](\d{4})$")
_SPRINT_ISO_DATETIME_RE = re.compile(
    r"^(\d{4}-\d{2}-\d{2})(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)$"
)
_MIN_STATE_ID_LEAK_LEN = 6
_MAX_OUTSIDE_JSON_TEXT_CHARS = 300
_FENCED_JSON_BLOCK_RE = re.compile(r"```(?:json)?[ \t]*\r?\n(.*?)```", re.IGNORECASE | re.DOTALL)

_ALLOWED_ENVELOPE_LOC_KEYS: frozenset[str] = frozenset(
    set(AIEnvelope.model_fields.keys())
    | set(EvidenceQuote.model_fields.keys())
    | set(DraftPayload.model_fields.keys())
)

_ALLOWED_ARTIFACT_LOC_KEYS: dict[ArtifactModule, frozenset[str]] = {
    "ikr": frozenset(set(IkrData.model_fields.keys()) | set(IkrFunnelItem.model_fields.keys())),
    "research_plan": frozenset(
        set(ResearchPlanData.model_fields.keys())
        | set(HypothesisItem.model_fields.keys())
        | set(ActionPlanItem.model_fields.keys())
    ),
    "research_analysis": frozenset(
        set(ResearchAnalysisData.model_fields.keys())
        | set(ResearchFindingItem.model_fields.keys())
        | set(HypothesisVerdictItem.model_fields.keys())
    ),
    "smarter": frozenset(SmarterData.model_fields.keys()),
    "canvas": frozenset(set(CanvasData.model_fields.keys()) | set(CanvasItem.model_fields.keys())),
    "story_map": frozenset(
        set(StoryMapData.model_fields.keys())
        | set(UsmRole.model_fields.keys())
        | set(UsmGoal.model_fields.keys())
        | set(UsmTask.model_fields.keys())
    ),
}

_ALLOWED_DOMAIN_PATCH_LOC_KEYS: dict[str, frozenset[str]] = {
    "backlog": frozenset(
        set(BacklogDraftPatch.model_fields.keys())
        | set(BacklogDraftItem.model_fields.keys())
        | set(BacklogDuplicateWarning.model_fields.keys())
    ),
    "sprint": frozenset(
        set(SprintDraftPatch.model_fields.keys())
        | set(TeamAvailability.model_fields.keys())
        | set(TeamMemberAvailability.model_fields.keys())
        | set(ImplementationPlanItem.model_fields.keys())
    ),
    "team_review": frozenset(
        set(TeamReviewDraftPatch.model_fields.keys())
        | set(TeamReviewItemsData.model_fields.keys())
        | set(ReviewImprovementItem.model_fields.keys())
    ),
}


def normalize_quote_text(text: str) -> str:
    """Нормализует текст цитаты (Unicode NFC и одиночные пробелы) без fuzzy и ё/е-замен."""
    nfc_text = unicodedata.normalize("NFC", text)
    return _WHITESPACE_RE.sub(" ", nfc_text).strip()


def _sanitize_loc(loc: Any, allowed_keys: frozenset[str]) -> list[str | int]:
    """Оставляет только индексы массивов и разрешённые имена полей схемы."""
    if not isinstance(loc, Sequence) or isinstance(loc, str | bytes | bytearray):
        return ["<key>"]
    sanitized: list[str | int] = []
    for part in loc:
        if (
            isinstance(part, int)
            and not isinstance(part, bool)
            or isinstance(part, str)
            and part in allowed_keys
        ):
            sanitized.append(part)
        else:
            sanitized.append("<key>")
    return sanitized


def _sanitize_validation_errors(
    errors: Sequence[Mapping[str, Any]],
    *,
    allowed_keys: frozenset[str],
) -> dict[str, Any]:
    """Очищает ошибки Pydantic от input/ctx/сырого текста и неизвестных ключей модели."""
    sanitized_errors: list[dict[str, Any]] = []
    violations: set[str] = set()
    for err in errors:
        err_type = str(err.get("type", "validation_error"))
        violations.add(err_type)
        sanitized_errors.append(
            {
                "type": err_type,
                "loc": _sanitize_loc(err.get("loc", ()), allowed_keys),
            }
        )
    return {
        "reason": "schema_validation_error",
        "violations": sorted(violations) or ["SCHEMA_VALIDATION_ERROR"],
        "errors": sanitized_errors,
    }


def _iter_model_strings(value: Any) -> Iterator[str]:
    """Рекурсивно обходит и строковые ключи словарей, и строковые значения структуры."""
    if isinstance(value, str):
        yield value
        return
    if isinstance(value, Mapping):
        for key, item in value.items():
            if isinstance(key, str):
                yield key
            yield from _iter_model_strings(item)
        return
    if isinstance(value, Sequence) and not isinstance(value, bytes | bytearray):
        for item in value:
            yield from _iter_model_strings(item)


def _normalize_url_token(raw_url: str) -> str:
    return strip_trailing_url_punct(raw_url).lower()


def _extract_allowed_backlog_result_urls(
    requested_mode: TrainerMode | None,
    current_artifact_data: Mapping[str, Any] | None,
) -> set[str]:
    """Собирает легитимные существующие result_url из текущего состояния бэклога."""
    if requested_mode != "backlog" or not isinstance(current_artifact_data, Mapping):
        return set()
    raw_items = current_artifact_data.get("items")
    if not isinstance(raw_items, list):
        return set()
    allowed: set[str] = set()
    for item in raw_items:
        if not isinstance(item, Mapping):
            continue
        raw_url = item.get("result_url")
        if isinstance(raw_url, str):
            cleaned = _normalize_url_token(raw_url)
            if cleaned.startswith(("http://", "https://")):
                allowed.add(cleaned)
    return allowed


def _compile_url_matchers(untrusted_urls: Iterable[str]) -> tuple[list[str], list[re.Pattern[str]]]:
    """Готовит нормализованные URL и доменные паттерны для проверки утечек."""
    exact_urls: list[str] = []
    domain_patterns: list[re.Pattern[str]] = []
    seen_urls: set[str] = set()
    seen_hosts: set[str] = set()

    for raw_url in untrusted_urls:
        cleaned = _normalize_url_token(raw_url)
        if not cleaned:
            continue
        if cleaned not in seen_urls:
            seen_urls.add(cleaned)
            exact_urls.append(cleaned)

        candidate = cleaned if "://" in cleaned else f"https://{cleaned}"
        try:
            host = (urlsplit(candidate).hostname or "").lower()
        except ValueError:
            host = ""
        hosts = [host] if host else []
        if host.startswith("www.") and "." in host[4:]:
            hosts.append(host[4:])
        for item_host in hosts:
            if item_host and item_host not in seen_hosts:
                seen_hosts.add(item_host)
                domain_patterns.append(
                    re.compile(rf"(?<![a-z0-9.-]){re.escape(item_host)}(?![a-z0-9.-])")
                )
    return exact_urls, domain_patterns


def _strip_allowed_url_tokens(text: str, allowed_set: set[str]) -> str:
    if not allowed_set:
        return text
    return _URL_RE.sub(
        lambda m: "" if _normalize_url_token(m.group(0)) in allowed_set else m.group(0),
        text,
    )


def _check_texts_for_security_leaks(
    texts: Iterable[str],
    *,
    turn_nonce: str,
    functions_state_ids: Iterable[str] = (),
    untrusted_urls: Iterable[str] = (),
    allowed_urls: Iterable[str] = (),
) -> None:
    """Проверяет набор строк на утечку внешних/недоверенных URL, nonce и functions_state_id."""
    all_strings = [text for text in texts if text]
    if not all_strings:
        return

    allowed_set = {_normalize_url_token(url) for url in allowed_urls if _normalize_url_token(url)}
    effective_untrusted = [
        url for url in untrusted_urls if _normalize_url_token(url) not in allowed_set
    ]
    exact_urls, domain_patterns = _compile_url_matchers(effective_untrusted)
    for text in all_strings:
        for found_url in extract_urls(text):
            if found_url.lower() not in allowed_set:
                raise AppError(
                    code="LLM_REFUSED",
                    message="Ответ модели отклонён политикой безопасности",
                    status_code=422,
                    details={},
                )
        if exact_urls or domain_patterns:
            text_lower = _strip_allowed_url_tokens(text, allowed_set).lower()
            if any(url in text_lower for url in exact_urls) or any(
                pattern.search(text_lower) is not None for pattern in domain_patterns
            ):
                raise AppError(
                    code="LLM_REFUSED",
                    message="Ответ модели отклонён политикой безопасности",
                    status_code=422,
                    details={},
                )

    secret_tokens: list[str] = []
    if turn_nonce:
        secret_tokens.append(turn_nonce)
    for state_id in functions_state_ids:
        if len(state_id) >= _MIN_STATE_ID_LEAK_LEN and state_id not in secret_tokens:
            secret_tokens.append(state_id)

    if secret_tokens:
        for text in all_strings:
            if any(token in text for token in secret_tokens):
                raise AppError(
                    code="OUTPUT_SECURITY_VIOLATION",
                    message="Ответ модели содержит служебные идентификаторы хода",
                    status_code=502,
                    details={
                        "reason": "output_security_violation",
                        "violations": ["OUTPUT_SECURITY_VIOLATION"],
                    },
                )


def check_output_security(
    envelope: AIEnvelope,
    *,
    turn_nonce: str,
    functions_state_ids: Iterable[str] = (),
    untrusted_urls: Iterable[str] = (),
    allowed_urls: Iterable[str] = (),
    current_artifact_data: Mapping[str, Any] | None = None,
) -> None:
    """Проверяет весь ответ модели (вкл. ключи dict) на утечку URL, nonce и state_id."""
    resolved_allowed = {_normalize_url_token(url) for url in allowed_urls if url} | (
        _extract_allowed_backlog_result_urls(envelope.mode, current_artifact_data)
    )
    _check_texts_for_security_leaks(
        _iter_model_strings(envelope.model_dump()),
        turn_nonce=turn_nonce,
        functions_state_ids=functions_state_ids,
        untrusted_urls=untrusted_urls,
        allowed_urls=resolved_allowed,
    )


def _extract_json_candidate(
    raw_text: str,
    *,
    turn_nonce: str = "",
    functions_state_ids: Iterable[str] = (),
    untrusted_urls: Iterable[str] = (),
    allowed_urls: Iterable[str] = (),
) -> str:
    """Безопасно извлекает единственный корневой JSON-объект из fenced-блока или после преамбулы."""
    stripped = raw_text.strip()
    if not stripped:
        return ""

    matches = list(_FENCED_JSON_BLOCK_RE.finditer(stripped))
    if len(matches) > 1:
        raise AppError(
            code="LLM_INVALID_JSON",
            message="Ответ модели содержит несколько JSON-блоков",
            status_code=502,
            details={"reason": "multiple_json_objects", "violations": ["MULTIPLE_JSON_OBJECTS"]},
        )
    if len(matches) == 1:
        match = matches[0]
        outside_before = stripped[: match.start()].strip()
        outside_after = stripped[match.end() :].strip()
        _check_texts_for_security_leaks(
            [outside_before, outside_after],
            turn_nonce=turn_nonce,
            functions_state_ids=functions_state_ids,
            untrusted_urls=untrusted_urls,
            allowed_urls=allowed_urls,
        )
        if any(
            brace in outside for outside in (outside_before, outside_after) for brace in ("{", "}")
        ):
            raise AppError(
                code="LLM_INVALID_JSON",
                message="Обнаружены лишние фрагменты JSON вне основного блока ответа",
                status_code=502,
                details={
                    "reason": "multiple_json_objects",
                    "violations": ["MULTIPLE_JSON_OBJECTS"],
                },
            )
        if (
            len(outside_before) > _MAX_OUTSIDE_JSON_TEXT_CHARS
            or len(outside_after) > _MAX_OUTSIDE_JSON_TEXT_CHARS
        ):
            raise AppError(
                code="LLM_INVALID_JSON",
                message="Обнаружен слишком длинный текст вне JSON-ответа модели",
                status_code=502,
                details={"reason": "trailing_text", "violations": ["TRAILING_TEXT"]},
            )
        return match.group(1).strip()

    if not stripped.startswith("{") and "{" in stripped:
        brace_idx = stripped.find("{")
        preamble = stripped[:brace_idx].strip()
        _check_texts_for_security_leaks(
            [preamble],
            turn_nonce=turn_nonce,
            functions_state_ids=functions_state_ids,
            untrusted_urls=untrusted_urls,
            allowed_urls=allowed_urls,
        )
        if len(preamble) <= _MAX_OUTSIDE_JSON_TEXT_CHARS and "```" not in preamble:
            return stripped[brace_idx:]

    return stripped


def _strip_trailing_commas(text: str) -> str:
    """Удаляет висячие запятые перед } и ] строго вне строковых литералов JSON."""
    out: list[str] = []
    in_string = False
    escaped = False
    length = len(text)
    for idx, ch in enumerate(text):
        if in_string:
            out.append(ch)
            if escaped:
                escaped = False
            elif ch == "\\":
                escaped = True
            elif ch == '"':
                in_string = False
            continue

        if ch == '"':
            in_string = True
            out.append(ch)
            continue

        if ch == ",":
            lookahead = idx + 1
            while lookahead < length and text[lookahead].isspace():
                lookahead += 1
            if lookahead < length and text[lookahead] in ("}", "]"):
                continue

        out.append(ch)
    return "".join(out)


def _canonical_json(value: Any) -> str:
    """Сериализует элемент списка детерминированно для сравнения в diff-гарде."""
    return json.dumps(value, sort_keys=True, ensure_ascii=False)


@lru_cache(maxsize=64)
def _list_field_adapter(module: ArtifactModule, field_name: str) -> TypeAdapter[Any] | None:
    """Кэширует TypeAdapter конкретного списочного поля схемы артефакта."""
    schema_cls = ARTIFACT_SCHEMA_MAP.get(module)
    if schema_cls is None or field_name not in schema_cls.model_fields:
        return None
    annotation = schema_cls.model_fields[field_name].annotation
    if annotation is None:
        return None
    return TypeAdapter(annotation)


def _normalize_list_field(
    module: ArtifactModule,
    field_name: str,
    raw_items: list[Any],
) -> list[Any]:
    """Приводит элементы списка к каноническому виду через TypeAdapter без 64 КБ сериализации."""
    adapter = _list_field_adapter(module, field_name)
    if adapter is not None:
        try:
            validated = adapter.validate_python(copy.deepcopy(raw_items))
            if isinstance(validated, list):
                return [
                    item.model_dump() if hasattr(item, "model_dump") else item for item in validated
                ]
        except ValidationError:
            pass
    return raw_items


def _compute_prefix_positions(old_keys: list[str], new_keys: list[str]) -> list[int]:
    """Вычисляет минимальные позиции завершения префиксов old_keys в new_keys за O(N + M)."""
    m = len(new_keys)
    pref = [m] * (len(old_keys) + 1)
    pref[0] = -1
    j = 0
    for i, key in enumerate(old_keys):
        while j < m and new_keys[j] != key:
            j += 1
        if j == m:
            break
        pref[i + 1] = j
        j += 1
    return pref


def _compute_suffix_positions(old_keys: list[str], new_keys: list[str]) -> list[int]:
    """Вычисляет максимальные позиции старта суффиксов old_keys в new_keys за O(N + M)."""
    m = len(new_keys)
    suff = [-1] * (len(old_keys) + 1)
    suff[len(old_keys)] = m
    j = m - 1
    for i in range(len(old_keys) - 1, -1, -1):
        key = old_keys[i]
        while j >= 0 and new_keys[j] != key:
            j -= 1
        if j < 0:
            break
        suff[i] = j
        j -= 1
    return suff


def _is_id_keyed_flat_list(module: ArtifactModule, target_field: str) -> bool:
    """Возвращает True для плоских списков, элементы которых идентифицируются по id."""
    return module == "canvas" or (module == "research_analysis" and target_field == "findings")


def _validate_id_keyed_list_diff_guard(
    normalized_old: list[Any],
    normalized_new: list[Any],
) -> None:
    """Сохраняет существующие id в относительном порядке (включая len(old)==1) и <= 1 правку."""
    old_by_id: dict[str, str] = {}
    old_ids: list[str] = []
    for item in normalized_old:
        if not isinstance(item, dict) or not isinstance(item.get("id"), str):
            return
        item_id = item["id"].strip()
        if not item_id or item_id in old_by_id:
            return
        old_ids.append(item_id)
        old_by_id[item_id] = _canonical_json(item)

    new_by_id: dict[str, str] = {}
    new_ids: list[str] = []
    for item in normalized_new:
        if not isinstance(item, dict):
            raise AppError(
                code="LLM_INVALID_JSON",
                message="Элементы списка с id должны быть объектами",
                status_code=502,
                details={"reason": "list_diff_guard", "violations": ["LIST_TYPE_ERROR"]},
            )
        raw_id = item.get("id")
        if not isinstance(raw_id, str) or not raw_id.strip():
            raise AppError(
                code="LLM_INVALID_JSON",
                message="Элемент списка должен содержать непустой id",
                status_code=502,
                details={"reason": "list_diff_guard", "violations": ["LIST_ITEMS_DELETED"]},
            )
        item_id = raw_id.strip()
        new_ids.append(item_id)
        new_by_id[item_id] = _canonical_json(item)

    pref = _compute_prefix_positions(old_ids, new_ids)
    if pref[len(old_ids)] >= len(new_ids):
        raise AppError(
            code="LLM_INVALID_JSON",
            message="Черновик удалил, подменил id или нарушил порядок существующих элементов",
            status_code=502,
            details={"reason": "list_diff_guard", "violations": ["LIST_REORDERED"]},
        )

    changed_existing = sum(1 for item_id in old_ids if new_by_id[item_id] != old_by_id[item_id])
    if changed_existing > 1:
        raise AppError(
            code="LLM_INVALID_JSON",
            message="Черновик изменил слишком много существующих элементов списка",
            status_code=502,
            details={"reason": "list_diff_guard", "violations": ["LIST_TOO_MANY_EDITS"]},
        )


def _check_story_map_level(
    old_items: Any,
    new_items: Any,
    *,
    scalar_keys: tuple[str, ...],
    child_key: str | None,
    next_scalar_keys: tuple[str, ...],
    next_child_key: str | None,
    leaf_scalar_keys: tuple[str, ...],
    mutated_counter: list[int],
) -> None:
    """Рекурсивно защищает ID, порядок и соседние узлы на уровнях roles -> goals -> tasks."""
    if not isinstance(old_items, list) or len(old_items) == 0:
        return
    if not isinstance(new_items, list):
        raise AppError(
            code="LLM_INVALID_JSON",
            message="Уровень User Story Map в черновике должен быть массивом",
            status_code=502,
            details={"reason": "list_diff_guard", "violations": ["LIST_TYPE_ERROR"]},
        )
    if len(new_items) < len(old_items):
        raise AppError(
            code="LLM_INVALID_JSON",
            message="Черновик User Story Map удалил существующие узлы",
            status_code=502,
            details={"reason": "list_diff_guard", "violations": ["LIST_ITEMS_DELETED"]},
        )

    old_nodes: dict[str, dict[str, Any]] = {}
    old_ids: list[str] = []
    for item in old_items:
        if not isinstance(item, dict) or not isinstance(item.get("id"), str):
            return
        node_id = item["id"].strip()
        if not node_id or node_id in old_nodes:
            return
        old_ids.append(node_id)
        old_nodes[node_id] = item

    new_nodes: dict[str, dict[str, Any]] = {}
    new_ids: list[str] = []
    for item in new_items:
        if not isinstance(item, dict):
            raise AppError(
                code="LLM_INVALID_JSON",
                message="Узел User Story Map должен быть объектом",
                status_code=502,
                details={"reason": "list_diff_guard", "violations": ["LIST_TYPE_ERROR"]},
            )
        raw_id = item.get("id")
        if not isinstance(raw_id, str) or not raw_id.strip():
            raise AppError(
                code="LLM_INVALID_JSON",
                message="Узел User Story Map должен содержать непустой id",
                status_code=502,
                details={"reason": "list_diff_guard", "violations": ["LIST_ITEMS_DELETED"]},
            )
        node_id = raw_id.strip()
        new_ids.append(node_id)
        new_nodes[node_id] = item

    pref = _compute_prefix_positions(old_ids, new_ids)
    if pref[len(old_ids)] >= len(new_ids):
        raise AppError(
            code="LLM_INVALID_JSON",
            message="Черновик User Story Map удалил, подменил id или переставил узлы",
            status_code=502,
            details={"reason": "list_diff_guard", "violations": ["LIST_REORDERED"]},
        )

    for node_id in old_ids:
        old_node = old_nodes[node_id]
        new_node = new_nodes[node_id]
        old_scalars = {k: str(old_node.get(k) or "") for k in scalar_keys}
        new_scalars = {k: str(new_node.get(k) or "") for k in scalar_keys}
        if old_scalars != new_scalars:
            mutated_counter[0] += 1
        if child_key is not None:
            _check_story_map_level(
                old_node.get(child_key) or [],
                new_node.get(child_key) or [],
                scalar_keys=next_scalar_keys,
                child_key=next_child_key,
                next_scalar_keys=leaf_scalar_keys,
                next_child_key=None,
                leaf_scalar_keys=leaf_scalar_keys,
                mutated_counter=mutated_counter,
            )


def _validate_story_map_diff_guard(old_roles: Any, new_roles: Any) -> None:
    """Проверяет сохранность дерева User Story Map (roles -> goals -> tasks) без ложных мутаций."""
    mutated_counter = [0]
    _check_story_map_level(
        old_roles,
        new_roles,
        scalar_keys=("name",),
        child_key="goals",
        next_scalar_keys=("title",),
        next_child_key="tasks",
        leaf_scalar_keys=("title", "short_description", "description", "expected_result"),
        mutated_counter=mutated_counter,
    )
    if mutated_counter[0] > 1:
        raise AppError(
            code="LLM_INVALID_JSON",
            message="Черновик User Story Map изменил слишком много существующих узлов",
            status_code=502,
            details={"reason": "list_diff_guard", "violations": ["LIST_TOO_MANY_EDITS"]},
        )


def _validate_list_diff_guard(
    module: ArtifactModule,
    target_field: str,
    old_value: Any,
    new_value: Any,
) -> None:
    """Защищает непустые списки от усечения, перестановки или перезаписи соседних элементов."""
    if not isinstance(old_value, list) or len(old_value) == 0:
        return
    if not isinstance(new_value, list):
        raise AppError(
            code="LLM_INVALID_JSON",
            message="Поле списка в черновике должно быть массивом",
            status_code=502,
            details={"reason": "list_diff_guard", "violations": ["LIST_TYPE_ERROR"]},
        )
    if len(new_value) < len(old_value):
        raise AppError(
            code="LLM_INVALID_JSON",
            message="Черновик списка удалил существующие элементы",
            status_code=502,
            details={"reason": "list_diff_guard", "violations": ["LIST_ITEMS_DELETED"]},
        )
    if _is_id_keyed_flat_list(module, target_field):
        normalized_old = _normalize_list_field(module, target_field, old_value)
        normalized_new = _normalize_list_field(module, target_field, new_value)
        _validate_id_keyed_list_diff_guard(normalized_old, normalized_new)
        return
    if len(old_value) >= 2:
        normalized_old = _normalize_list_field(module, target_field, old_value)
        normalized_new = _normalize_list_field(module, target_field, new_value)
        old_keys = [_canonical_json(item) for item in normalized_old]
        new_keys = [_canonical_json(item) for item in normalized_new]
        if len(new_keys) == len(old_keys):
            changed_indices = sum(
                1 for old_key, new_key in zip(old_keys, new_keys, strict=True) if old_key != new_key
            )
            if changed_indices > 1:
                raise AppError(
                    code="LLM_INVALID_JSON",
                    message="Черновик изменил или сдвинул слишком много элементов списка",
                    status_code=502,
                    details={"reason": "list_diff_guard", "violations": ["LIST_TOO_MANY_EDITS"]},
                )
            return

        pref = _compute_prefix_positions(old_keys, new_keys)
        retained_total = sum((Counter(old_keys) & Counter(new_keys)).values())
        if retained_total >= len(old_keys):
            if pref[len(old_keys)] >= len(new_keys):
                raise AppError(
                    code="LLM_INVALID_JSON",
                    message="Черновик нарушил порядок существующих элементов списка",
                    status_code=502,
                    details={"reason": "list_diff_guard", "violations": ["LIST_REORDERED"]},
                )
            return

        suff = _compute_suffix_positions(old_keys, new_keys)
        if not any(pref[k] + 1 < suff[k + 1] for k in range(len(old_keys))):
            raise AppError(
                code="LLM_INVALID_JSON",
                message="Черновик перезаписал или переставил слишком много элементов списка",
                status_code=502,
                details={"reason": "list_diff_guard", "violations": ["LIST_OVERWRITTEN"]},
            )


def _parse_domain_patch_model[PatchModelT: BaseModel](
    model_cls: type[PatchModelT],
    raw_patch: dict[str, Any],
    *,
    allowed_keys: frozenset[str],
) -> PatchModelT:
    """Валидирует AI-патч для backlog/sprint/team_review и санитизирует ValidationError."""
    try:
        return model_cls.model_validate(raw_patch)
    except ValidationError as exc:
        raise AppError(
            code="LLM_INVALID_JSON",
            message="Черновик доменного модуля не прошёл валидацию схемы",
            status_code=502,
            details=_sanitize_validation_errors(exc.errors(), allowed_keys=allowed_keys),
        ) from exc


def _coerce_float_or_none(value: Any) -> float | None:
    if isinstance(value, bool) or not isinstance(value, int | float):
        return None
    return float(value)


def _coerce_int_or_none(value: Any) -> int | None:
    if isinstance(value, bool) or not isinstance(value, int):
        return None
    return int(value)


def _normalize_sprint_date(value: Any) -> Any:
    """Переводит DD.MM.YYYY / DD/MM/YYYY / ISO-datetime и пустые строки в YYYY-MM-DD | None."""
    if not isinstance(value, str):
        return value
    cleaned = value.strip()
    if not cleaned:
        return None
    dmy = _SPRINT_DMY_DATE_RE.match(cleaned)
    if dmy is not None:
        return f"{dmy.group(3)}-{dmy.group(2)}-{dmy.group(1)}"
    iso_dt = _SPRINT_ISO_DATETIME_RE.match(cleaned)
    if iso_dt is not None:
        return iso_dt.group(1)
    return cleaned


def _normalize_sprint_patch(patch: dict[str, Any]) -> dict[str, Any]:
    """Нормализует типичные мелкие огрехи JSON для спринта без ослабления 0 PII и extra='forbid'."""
    normalized = copy.deepcopy(patch)

    raw_sprint_title = normalized.get("sprint_title")
    raw_title = normalized.get("title")
    if (
        (not isinstance(raw_sprint_title, str) or not raw_sprint_title.strip())
        and isinstance(raw_title, str)
        and raw_title.strip()
    ):
        normalized["sprint_title"] = raw_title.strip()
        normalized.pop("title", None)

    for date_key in ("start_date", "end_date"):
        if date_key in normalized:
            normalized[date_key] = _normalize_sprint_date(normalized[date_key])

    for text_key in ("goal", "definition_of_done"):
        if text_key in normalized and normalized[text_key] is None:
            normalized[text_key] = ""

    for list_key in ("backlog_item_ids", "implementation_plan"):
        if list_key in normalized and normalized[list_key] is None:
            normalized[list_key] = []

    top_reserve = normalized.pop("reserve_hours", None) if "reserve_hours" in normalized else None
    raw_avail = normalized.get("team_availability")
    if raw_avail is None:
        avail_dict: dict[str, Any] = {"members": [], "reserve_hours": 0.0, "notes": ""}
        if top_reserve is not None:
            avail_dict["reserve_hours"] = top_reserve
        normalized["team_availability"] = avail_dict
    elif isinstance(raw_avail, dict):
        avail_dict = dict(raw_avail)
        if avail_dict.get("members") is None:
            avail_dict["members"] = []
        if "reserve_hours" not in avail_dict or avail_dict.get("reserve_hours") is None:
            avail_dict["reserve_hours"] = 0.0 if top_reserve is None else top_reserve
        if avail_dict.get("notes") is None:
            avail_dict["notes"] = ""
        normalized["team_availability"] = avail_dict

    raw_plan = normalized.get("implementation_plan")
    if isinstance(raw_plan, list):
        cleaned_plan: list[Any] = []
        for step in raw_plan:
            if not isinstance(step, dict):
                cleaned_plan.append(step)
                continue
            step_copy = dict(step)
            if isinstance(step_copy.get("has_assignee"), bool):
                step_copy.pop("has_assignee", None)
            if step_copy.get("executor") is None:
                step_copy["executor"] = "human"
            if "deadline" in step_copy:
                step_copy["deadline"] = _normalize_sprint_date(step_copy["deadline"])
            cleaned_plan.append(step_copy)
        normalized["implementation_plan"] = cleaned_plan

    return normalized


def _validate_domain_draft(
    draft: DraftPayload,
    expected_kind: Literal["backlog", "sprint", "team_review"],
    current_artifact_data: dict[str, Any],
) -> None:
    """Валидирует multi-target AI-патч для backlog, sprint и team_review с защитой 0 PII."""
    if draft.scope != "full" or draft.target_field is not None or draft.target_label is not None:
        raise AppError(
            code="LLM_INVALID_JSON",
            message=(
                "Для модулей backlog/sprint/team_review допускается только "
                "scope='full' без target_field"
            ),
            status_code=502,
            details={
                "reason": "invalid_full_draft_target",
                "violations": ["INVALID_FULL_DRAFT_TARGET"],
            },
        )
    if not draft.patch:
        raise AppError(
            code="LLM_INVALID_JSON",
            message="Черновик со scope='full' не должен содержать пустой patch",
            status_code=502,
            details={
                "reason": "empty_full_draft_patch",
                "violations": ["EMPTY_FULL_DRAFT_PATCH"],
            },
        )

    allowed_keys = _ALLOWED_DOMAIN_PATCH_LOC_KEYS[expected_kind]

    if expected_kind == "backlog":
        backlog_patch = _parse_domain_patch_model(
            BacklogDraftPatch, draft.patch, allowed_keys=allowed_keys
        )
        for item in backlog_patch.items:
            if item.assignee_user_id is not None:
                raise AppError(
                    code="LLM_INVALID_JSON",
                    message="ИИ-черновик бэклога не должен назначать assignee_user_id (0 PII)",
                    status_code=502,
                    details={"reason": "disallowed_user_id", "violations": ["DISALLOWED_USER_ID"]},
                )
        raw_existing_items = current_artifact_data.get("items")
        existing_items: list[Mapping[str, Any]] = (
            [row for row in raw_existing_items if isinstance(row, Mapping)]
            if isinstance(raw_existing_items, list)
            else []
        )
        known_ids = {
            row["id"] for row in existing_items if isinstance(row.get("id"), str) and row["id"]
        }
        for item in backlog_patch.items:
            if item.id is not None and item.id not in known_ids:
                raise AppError(
                    code="LLM_INVALID_JSON",
                    message="Черновик бэклога сослался на несуществующий id задачи",
                    status_code=502,
                    details={
                        "reason": "unknown_backlog_item_id",
                        "violations": ["UNKNOWN_BACKLOG_ITEM_ID"],
                    },
                )
        backlog_patch.duplicate_warnings = find_duplicate_title_warnings(
            backlog_patch.items, existing_items
        )
        dumped_patch = backlog_patch.model_dump(mode="json")
        dumped_patch["items"] = [
            (
                {**item.model_dump(mode="json", exclude_unset=True), "id": item.id}
                if item.id is not None
                else item.model_dump(mode="json")
            )
            for item in backlog_patch.items
        ]
        draft.patch = dumped_patch
        return

    if expected_kind == "sprint":
        draft.patch = _normalize_sprint_patch(draft.patch)
        raw_ids = draft.patch.get("backlog_item_ids")
        if isinstance(raw_ids, list):
            seen_ids: set[str] = set()
            for raw_id in raw_ids:
                if isinstance(raw_id, str):
                    cleaned = raw_id.strip()
                    if cleaned in seen_ids:
                        raise AppError(
                            code="LLM_INVALID_JSON",
                            message="Черновик спринта содержит повторяющийся backlog_item_id",
                            status_code=502,
                            details={
                                "reason": "duplicate_backlog_item_id",
                                "violations": ["DUPLICATE_BACKLOG_ITEM_ID"],
                            },
                        )
                    if cleaned:
                        seen_ids.add(cleaned)

        sprint_patch = _parse_domain_patch_model(
            SprintDraftPatch, draft.patch, allowed_keys=allowed_keys
        )
        if sprint_patch.team_availability.members or any(
            step.assignee_user_id is not None for step in sprint_patch.implementation_plan
        ):
            raise AppError(
                code="LLM_INVALID_JSON",
                message="ИИ-черновик спринта не должен содержать user_id участников (0 PII)",
                status_code=502,
                details={"reason": "disallowed_user_id", "violations": ["DISALLOWED_USER_ID"]},
            )

        raw_backlog_items = current_artifact_data.get("backlog_items")
        backlog_by_id: dict[str, SprintItemCapacityInput] = {}
        if isinstance(raw_backlog_items, list):
            for row in raw_backlog_items:
                if not isinstance(row, Mapping):
                    continue
                raw_id = row.get("id")
                if isinstance(raw_id, str) and raw_id:
                    backlog_by_id[raw_id] = SprintItemCapacityInput(
                        id=raw_id,
                        estimate_hours=_coerce_float_or_none(row.get("estimate_hours")),
                        story_points=_coerce_int_or_none(row.get("story_points")),
                    )

        selected_inputs: list[SprintItemCapacityInput] = []
        for item_id in sprint_patch.backlog_item_ids:
            found = backlog_by_id.get(item_id)
            if found is None:
                raise AppError(
                    code="LLM_INVALID_JSON",
                    message="Черновик спринта сослался на несуществующий backlog_item_id",
                    status_code=502,
                    details={
                        "reason": "unknown_backlog_item_id",
                        "violations": ["UNKNOWN_BACKLOG_ITEM_ID"],
                    },
                )
            selected_inputs.append(found)

        # Если capacity_limit не задан, используем сохранённые числа текущего спринта (без user_id).
        effective_availability = sprint_patch.team_availability
        effective_limit = sprint_patch.capacity_limit
        current_sprint_raw = current_artifact_data.get("sprint")
        if (
            isinstance(current_sprint_raw, Mapping)
            and sprint_patch.capacity_unit == "hours"
            and effective_limit is None
        ):
            reserve_hours = effective_availability.reserve_hours
            if reserve_hours == 0.0:
                saved_reserve = _coerce_float_or_none(current_sprint_raw.get("reserve_hours"))
                if saved_reserve is not None and saved_reserve >= 0.0:
                    reserve_hours = saved_reserve
            saved_raw_hours = _coerce_float_or_none(current_sprint_raw.get("raw_member_hours"))
            saved_limit = _coerce_float_or_none(current_sprint_raw.get("capacity_limit"))
            if saved_raw_hours is not None and saved_raw_hours > 0.0:
                effective_limit = round(max(0.0, saved_raw_hours - reserve_hours), 2)
            elif (
                current_sprint_raw.get("capacity_unit") == "hours"
                and saved_limit is not None
                and saved_limit > 0.0
            ):
                effective_limit = round(saved_limit, 2)

        capacity = compute_sprint_capacity(
            capacity_unit=sprint_patch.capacity_unit,
            capacity_limit=effective_limit,
            team_availability=effective_availability,
            items=selected_inputs,
        )
        if capacity.over_capacity:
            raise AppError(
                code="LLM_INVALID_JSON",
                message="План спринта превышает доступную ёмкость команды",
                status_code=502,
                details={
                    "reason": "sprint_capacity_exceeded",
                    "violations": ["SPRINT_CAPACITY_EXCEEDED"],
                },
            )
        draft.patch = sprint_patch.model_dump(mode="json")
        return

    review_patch = _parse_domain_patch_model(
        TeamReviewDraftPatch, draft.patch, allowed_keys=allowed_keys
    )
    if any(item.owner_user_id is not None for item in review_patch.items.improvements):
        raise AppError(
            code="LLM_INVALID_JSON",
            message="ИИ-черновик встречи не должен содержать owner_user_id (0 PII)",
            status_code=502,
            details={"reason": "disallowed_user_id", "violations": ["DISALLOWED_USER_ID"]},
        )
    if any(item.verified_in_review_id is not None for item in review_patch.items.improvements):
        raise AppError(
            code="LLM_INVALID_JSON",
            message="ИИ-черновик встречи не должен заполнять verified_in_review_id",
            status_code=502,
            details={
                "reason": "disallowed_verified_in_review_id",
                "violations": ["DISALLOWED_VERIFIED_IN_REVIEW_ID"],
            },
        )
    if review_patch.sprint_id is not None:
        raw_sprint_ids = current_artifact_data.get("sprint_ids")
        known_sprints = (
            {sid for sid in raw_sprint_ids if isinstance(sid, str) and sid}
            if isinstance(raw_sprint_ids, list)
            else set()
        )
        if review_patch.sprint_id not in known_sprints:
            raise AppError(
                code="LLM_INVALID_JSON",
                message="Черновик встречи сослался на несуществующий sprint_id",
                status_code=502,
                details={
                    "reason": "unknown_sprint_id",
                    "violations": ["UNKNOWN_SPRINT_ID"],
                },
            )
    draft.patch = review_patch.model_dump(mode="json")


_ALLOWED_EVIDENCE_DICT_KEYS: frozenset[str] = frozenset(
    {"text", "evidence", "quote", "source_id", "source", "code"}
)
_ALLOWED_NEXT_ACTION_DICT_KEYS: frozenset[str] = frozenset({"action", "text", "title"})


def _coerce_evidence_mapping(value: Mapping[Any, Any]) -> str | None:
    """Собирает строку из простого dict-обоснования только с разрешёнными ключами."""
    if not value or not all(
        isinstance(k, str)
        and k in _ALLOWED_EVIDENCE_DICT_KEYS
        and (v is None or isinstance(v, str))
        for k, v in value.items()
    ):
        return None
    src_parts: list[str] = []
    for key in ("source_id", "source", "code"):
        raw = value.get(key)
        if isinstance(raw, str):
            cleaned = raw.strip()
            if cleaned and cleaned not in src_parts:
                src_parts.append(cleaned)
    body_parts: list[str] = []
    for key in ("evidence", "text", "quote"):
        raw = value.get(key)
        if isinstance(raw, str):
            cleaned = raw.strip()
            if cleaned and cleaned not in body_parts:
                body_parts.append(cleaned)
    src_text = ", ".join(src_parts)
    body_text = "; ".join(body_parts)
    if src_text and body_text:
        return (
            body_text
            if body_text.upper().startswith(src_text.upper())
            else f"{src_text}: {body_text}"
        )
    return body_text or src_text or None


def _coerce_research_evidence(value: Any) -> Any:
    """Нормализует evidence из list[str|dict] или простого dict в строку для research_analysis."""
    if isinstance(value, str):
        return value
    if isinstance(value, Mapping):
        coerced = _coerce_evidence_mapping(value)
        return coerced if coerced is not None else value
    if isinstance(value, list):
        if not value:
            return ""
        parts: list[str] = []
        for item in value:
            if isinstance(item, str):
                cleaned = item.strip()
                if cleaned:
                    parts.append(cleaned)
            elif isinstance(item, Mapping):
                coerced = _coerce_evidence_mapping(item)
                if coerced is None:
                    return value
                parts.append(coerced)
            else:
                return value
        if not parts:
            return value
        if len(parts) >= 2 and _VALID_SOURCE_CODE_RE.match(parts[0].upper()):
            return f"{parts[0]}: {'; '.join(parts[1:])}"
        return "; ".join(parts)
    return value


def _coerce_next_action(value: Any) -> Any:
    """Извлекает строку из простого dict для next_actions только с ключами action/text/title."""
    if isinstance(value, str) or not isinstance(value, Mapping):
        return value
    if not value or not all(
        isinstance(k, str)
        and k in _ALLOWED_NEXT_ACTION_DICT_KEYS
        and (v is None or isinstance(v, str))
        for k, v in value.items()
    ):
        return value
    parts: list[str] = []
    for key in ("action", "title", "text"):
        raw = value.get(key)
        if isinstance(raw, str):
            cleaned = raw.strip()
            if cleaned and cleaned not in parts:
                parts.append(cleaned)
    return " — ".join(parts) if parts else value


def _normalize_research_analysis_patch(patch: dict[str, Any]) -> dict[str, Any]:
    """Узкая нормализация типов полей hypothesis_verdicts[].evidence/id и next_actions[]."""
    normalized = copy.deepcopy(patch)
    raw_verdicts = normalized.get("hypothesis_verdicts")
    if isinstance(raw_verdicts, list):
        for item in raw_verdicts:
            if isinstance(item, dict):
                item.pop("id", None)
                if "evidence" in item:
                    item["evidence"] = _coerce_research_evidence(item["evidence"])
    raw_actions = normalized.get("next_actions")
    if isinstance(raw_actions, list):
        normalized["next_actions"] = [_coerce_next_action(item) for item in raw_actions]
    return normalized


def _validate_draft(
    draft: DraftPayload,
    requested_mode: TrainerMode,
    current_artifact_data: dict[str, Any],
    *,
    active_field: str | None = None,
    expected_target_id: str | None = None,
) -> None:
    """Проверяет согласованность черновика с режимом, target_kind, схемой и diff-гардом."""
    if draft.artifact_type != requested_mode:
        raise AppError(
            code="LLM_INVALID_JSON",
            message="Тип артефакта в черновике не совпадает с режимом запроса",
            status_code=502,
            details={
                "reason": "draft_type_mismatch",
                "violations": ["DRAFT_ARTIFACT_TYPE_MISMATCH"],
            },
        )

    expected_kind: DraftTargetKind = (
        "artifact"
        if draft.artifact_type in ARTIFACT_SCHEMA_MAP
        else cast(Literal["backlog", "sprint", "team_review"], draft.artifact_type)
    )
    if draft.target_kind is None:
        draft.target_kind = expected_kind
    elif draft.target_kind != expected_kind:
        raise AppError(
            code="LLM_INVALID_JSON",
            message="Поле target_kind в черновике не соответствует режиму диалога",
            status_code=502,
            details={"reason": "target_kind_mismatch", "violations": ["TARGET_KIND_MISMATCH"]},
        )

    if expected_kind in {"artifact", "backlog"} and draft.target_id is not None:
        raise AppError(
            code="LLM_INVALID_JSON",
            message="Поле target_id должно быть null для данного типа черновика",
            status_code=502,
            details={"reason": "invalid_target_id", "violations": ["INVALID_TARGET_ID"]},
        )

    if expected_kind != "artifact":
        norm_expected_target_id = (
            expected_target_id.strip()
            if isinstance(expected_target_id, str) and expected_target_id.strip()
            else None
        )
        if (
            expected_kind in {"sprint", "team_review"}
            and norm_expected_target_id is not None
            and draft.target_id != norm_expected_target_id
        ):
            raise AppError(
                code="LLM_INVALID_JSON",
                message="Поле target_id в черновике не совпадает с целевым объектом хода",
                status_code=502,
                details={
                    "reason": "target_id_mismatch",
                    "violations": ["TARGET_ID_MISMATCH"],
                },
            )
        _validate_domain_draft(
            draft,
            expected_kind,
            current_artifact_data,
        )
        return

    artifact_module = cast(ArtifactModule, draft.artifact_type)
    norm_active_field = (
        active_field.strip() if isinstance(active_field, str) and active_field.strip() else None
    )
    if (
        artifact_module == "smarter"
        and norm_active_field is not None
        and (draft.scope != "field" or draft.target_field != norm_active_field)
    ):
        raise AppError(
            code="LLM_INVALID_JSON",
            message=(
                "Для выбранного поля SMARTER черновик должен использовать scope='field' "
                "и совпадающий target_field"
            ),
            status_code=502,
            details={
                "reason": "active_field_scope_mismatch",
                "violations": ["ACTIVE_FIELD_SCOPE_MISMATCH"],
            },
        )
    if artifact_module == "research_analysis":
        draft.patch = _normalize_research_analysis_patch(draft.patch)
    allowed_keys = ARTIFACT_TOP_LEVEL_KEYS[artifact_module]
    candidate_data = copy.deepcopy(current_artifact_data)

    if draft.scope == "field":
        target_field = draft.target_field
        if not target_field or target_field not in allowed_keys:
            raise AppError(
                code="LLM_INVALID_JSON",
                message="Недопустимое поле target_field для scope='field'",
                status_code=502,
                details={"reason": "invalid_target_field", "violations": ["INVALID_TARGET_FIELD"]},
            )
        if set(draft.patch.keys()) != {target_field}:
            raise AppError(
                code="LLM_INVALID_JSON",
                message="Словарь patch при scope='field' должен содержать ровно ключ target_field",
                status_code=502,
                details={"reason": "invalid_patch_keys", "violations": ["INVALID_PATCH_KEYS"]},
            )
        old_value = current_artifact_data.get(target_field)
        new_value = draft.patch[target_field]
        if artifact_module == "story_map" and target_field == "roles":
            _validate_story_map_diff_guard(old_value, new_value)
        else:
            _validate_list_diff_guard(artifact_module, target_field, old_value, new_value)
        candidate_data[target_field] = copy.deepcopy(new_value)
    else:
        if draft.target_field is not None or (
            draft.target_label is not None and artifact_module not in {"canvas", "story_map"}
        ):
            raise AppError(
                code="LLM_INVALID_JSON",
                message="При scope='full' поля target_field и target_label должны быть null",
                status_code=502,
                details={
                    "reason": "invalid_full_draft_target",
                    "violations": ["INVALID_FULL_DRAFT_TARGET"],
                },
            )
        if not draft.patch:
            raise AppError(
                code="LLM_INVALID_JSON",
                message="Черновик со scope='full' не должен содержать пустой patch",
                status_code=502,
                details={
                    "reason": "empty_full_draft_patch",
                    "violations": ["EMPTY_FULL_DRAFT_PATCH"],
                },
            )
        for key, new_value in draft.patch.items():
            if key in allowed_keys:
                if artifact_module == "story_map" and key == "roles":
                    _validate_story_map_diff_guard(current_artifact_data.get(key), new_value)
                else:
                    _validate_list_diff_guard(
                        artifact_module,
                        key,
                        current_artifact_data.get(key),
                        new_value,
                    )
        candidate_data.update(copy.deepcopy(draft.patch))

    try:
        validate_artifact_data(artifact_module, candidate_data)
    except AppError as exc:
        raw_errors = exc.details.get("errors") if isinstance(exc.details, dict) else None
        if isinstance(raw_errors, list):
            redacted_details = _sanitize_validation_errors(
                raw_errors,
                allowed_keys=_ALLOWED_ARTIFACT_LOC_KEYS[artifact_module],
            )
        else:
            redacted_details = {
                "reason": "artifact_schema_error",
                "violations": ["ARTIFACT_SCHEMA_ERROR"],
            }
        raise AppError(
            code="LLM_INVALID_JSON",
            message="Черновик модели не прошёл валидацию схемы артефакта",
            status_code=502,
            details=redacted_details,
        ) from exc


class EvidenceQuoteMismatch(AppError):
    """Хранит код источника для repair отдельно от публичных деталей ошибки."""

    def __init__(self, source_id: str, cited_source_ids: list[str]) -> None:
        super().__init__(
            code="LLM_INVALID_JSON",
            message="Цитата не найдена дословно в прочитанном фрагменте материала",
            status_code=502,
            details={
                "reason": "evidence_quote_mismatch",
                "violations": ["EVIDENCE_QUOTE_MISMATCH"],
            },
        )
        self.source_id = source_id
        self.cited_source_ids = cited_source_ids


def _validate_evidence_quotes(
    envelope: AIEnvelope,
    read_source_slices: dict[str, str] | None,
) -> None:
    """Проверяет непустоту цитат и их строгое вхождение в прочитанный срез материалов."""
    quoted_source_ids: set[str] = set()
    for quote_item in envelope.evidence_quotes:
        norm_quote = normalize_quote_text(quote_item.quote)
        if not norm_quote:
            raise AppError(
                code="LLM_INVALID_JSON",
                message="Цитата в evidence_quotes не должна быть пустой",
                status_code=502,
                details={"reason": "empty_evidence_quote", "violations": ["EMPTY_EVIDENCE_QUOTE"]},
            )
        if read_source_slices is not None:
            slice_text = read_source_slices.get(quote_item.source_id)
            if slice_text is None or norm_quote not in normalize_quote_text(slice_text):
                raise EvidenceQuoteMismatch(quote_item.source_id, envelope.cited_source_ids)
        quoted_source_ids.add(quote_item.source_id)

    if read_source_slices is not None:
        missing_quotes = [
            source_id
            for source_id in envelope.cited_source_ids
            if source_id not in quoted_source_ids
        ]
        if missing_quotes:
            raise AppError(
                code="LLM_INVALID_JSON",
                message="Для каждого указанного источника нужна минимум одна дословная цитата",
                status_code=502,
                details={
                    "reason": "missing_evidence_quote",
                    "violations": ["MISSING_EVIDENCE_QUOTE"],
                },
            )


def _validate_research_analysis_sources(
    draft: DraftPayload,
    envelope: AIEnvelope,
    current_artifact_data: dict[str, Any],
    read_source_codes: set[str],
) -> None:
    """Проверяет коды источников только в новых/изменённых элементах research_analysis."""
    if draft.scope == "field" and draft.target_field in {"summary", "next_actions"}:
        return

    referenced_codes: set[str] = set()

    new_findings = draft.patch.get("findings")
    if isinstance(new_findings, list):
        old_findings_raw = current_artifact_data.get("findings")
        norm_old_findings = (
            _normalize_list_field("research_analysis", "findings", old_findings_raw)
            if isinstance(old_findings_raw, list)
            else []
        )
        norm_new_findings = _normalize_list_field("research_analysis", "findings", new_findings)
        old_findings_by_id: dict[str, str] = {}
        for old_item in norm_old_findings:
            if isinstance(old_item, dict) and isinstance(old_item.get("id"), str):
                old_findings_by_id[old_item["id"].strip()] = _canonical_json(old_item)
        for item in norm_new_findings:
            if not isinstance(item, dict):
                continue
            raw_id = item.get("id")
            item_id = raw_id.strip() if isinstance(raw_id, str) else ""
            if (
                item_id
                and item_id in old_findings_by_id
                and old_findings_by_id[item_id] == _canonical_json(item)
            ):
                continue
            item_codes = [
                norm
                for raw_code in (item.get("cited_source_ids") or ())
                if isinstance(raw_code, str) and (norm := raw_code.strip().upper())
            ]
            if not item_codes:
                raise AppError(
                    code="SOURCE_NOT_IN_PROJECT",
                    message=(
                        "Новый или изменённый вывод анализа должен ссылаться "
                        "на проведённый источник"
                    ),
                    status_code=400,
                    details={"violations": ["MISSING_FINDING_SOURCE"]},
                )
            referenced_codes.update(item_codes)

    new_verdicts = draft.patch.get("hypothesis_verdicts")
    if isinstance(new_verdicts, list):
        old_verdicts_raw = current_artifact_data.get("hypothesis_verdicts")
        norm_old_verdicts = (
            _normalize_list_field("research_analysis", "hypothesis_verdicts", old_verdicts_raw)
            if isinstance(old_verdicts_raw, list)
            else []
        )
        norm_new_verdicts = _normalize_list_field(
            "research_analysis", "hypothesis_verdicts", new_verdicts
        )
        old_verdicts_set = {
            _canonical_json(old_item)
            for old_item in norm_old_verdicts
            if isinstance(old_item, dict)
        }
        for item in norm_new_verdicts:
            if not isinstance(item, dict):
                continue
            if _canonical_json(item) in old_verdicts_set:
                continue
            evidence = item.get("evidence")
            if isinstance(evidence, str) and evidence:
                for token in _SOURCE_CODE_TOKEN_RE.findall(evidence):
                    referenced_codes.add(token.upper())

    if not referenced_codes:
        return

    unread_or_foreign = sorted(referenced_codes - read_source_codes)
    if unread_or_foreign:
        safe_codes = [code for code in unread_or_foreign if _VALID_SOURCE_CODE_RE.match(code)]
        raise AppError(
            code="SOURCE_NOT_IN_PROJECT",
            message="Черновик анализа сослался на непрочитанные или несуществующие материалы",
            status_code=400,
            details={"source_ids": safe_codes, "invalid_count": len(unread_or_foreign)},
        )

    missing_in_envelope = sorted(referenced_codes - set(envelope.cited_source_ids))
    if missing_in_envelope:
        raise AppError(
            code="LLM_INVALID_JSON",
            message="Источники из выводов анализа должны быть указаны в cited_source_ids с цитатой",
            status_code=502,
            details={"reason": "missing_evidence_quote", "violations": ["MISSING_EVIDENCE_QUOTE"]},
        )


def _parse_finite_json_float(raw: str) -> float:
    value = float(raw)
    if not math.isfinite(value):
        raise json.JSONDecodeError("Недопустимое числовое значение в JSON", raw, 0)
    return value


def _heal_missing_object_brace(
    text: str,
    decoder: json.JSONDecoder,
    initial_exc: json.JSONDecodeError,
) -> tuple[Any, int, str] | None:
    """Вставляет до 2 пропущенных '}' перед запятой при ошибке 'Expecting property name' на '{'."""
    candidate = text
    exc = initial_exc
    insertions = 0
    while insertions < 2:
        if (
            exc.pos >= len(candidate)
            or candidate[exc.pos] != "{"
            or "Expecting property name" not in exc.msg
        ):
            break
        comma_idx = exc.pos - 1
        while comma_idx >= 0 and candidate[comma_idx].isspace():
            comma_idx -= 1
        if comma_idx <= 0 or candidate[comma_idx] != ",":
            break
        prev_idx = comma_idx - 1
        while prev_idx >= 0 and candidate[prev_idx].isspace():
            prev_idx -= 1
        if prev_idx < 0 or candidate[prev_idx] not in ("]", "}"):
            break
        candidate = f"{candidate[:comma_idx]}}}{candidate[comma_idx:]}"
        insertions += 1
        try:
            decoded_obj, end_idx = decoder.raw_decode(candidate)
        except json.JSONDecodeError as next_exc:
            exc = next_exc
            continue
        trailing = candidate[end_idx:].strip()
        if not trailing or (len(trailing) <= insertions and set(trailing) == {"}"}):
            return decoded_obj, len(candidate), candidate
        return decoded_obj, end_idx, candidate
    return None


def _decode_with_healing(
    cleaned: str,
    decoder: json.JSONDecoder,
) -> tuple[Any, int, str]:
    """Декодирует JSON, безопасно устраняя висячие запятые и 1–2 недостающие '}' на EOF."""
    try:
        decoded_obj, end_idx = decoder.raw_decode(cleaned)
        return decoded_obj, end_idx, cleaned
    except json.JSONDecodeError as exc:
        comma_cleaned = _strip_trailing_commas(cleaned)
        try:
            decoded_obj, end_idx = decoder.raw_decode(comma_cleaned)
            return decoded_obj, end_idx, comma_cleaned
        except json.JSONDecodeError as exc2:
            brace_healed = _heal_missing_object_brace(comma_cleaned, decoder, exc2)
            if brace_healed is not None:
                return brace_healed
            if (
                exc2.pos == len(comma_cleaned)
                and comma_cleaned.startswith("{")
                and comma_cleaned.endswith(("}", "]"))
            ):
                for suffix in ("}", "}}"):
                    candidate = f"{comma_cleaned}{suffix}"
                    try:
                        decoded_obj, cand_end = decoder.raw_decode(candidate)
                    except json.JSONDecodeError:
                        continue
                    if cand_end == len(candidate) and isinstance(decoded_obj, dict):
                        return decoded_obj, cand_end, candidate
            raise AppError(
                code="LLM_INVALID_JSON",
                message="Модель вернула некорректный JSON",
                status_code=502,
                details={"reason": "invalid_json", "violations": ["INVALID_JSON"]},
            ) from exc


def parse_and_validate_envelope(
    raw_text: str,
    requested_mode: TrainerMode,
    read_source_codes: set[str],
    current_artifact_data: dict[str, Any],
    read_source_slices: dict[str, str] | None = None,
    *,
    turn_nonce: str = "",
    functions_state_ids: Iterable[str] = (),
    untrusted_urls: Iterable[str] = (),
    active_field: str | None = None,
    expected_target_id: str | None = None,
    allowed_result_urls: Iterable[str] = (),
) -> AIEnvelope:
    """Разбирает сырой ответ LLM, валидирует конверт, источники, цитаты и черновик."""
    allowed_urls = _extract_allowed_backlog_result_urls(requested_mode, current_artifact_data) | {
        norm_url for url in allowed_result_urls if (norm_url := _normalize_url_token(url))
    }
    try:
        cleaned = _extract_json_candidate(
            raw_text,
            turn_nonce=turn_nonce,
            functions_state_ids=functions_state_ids,
            untrusted_urls=untrusted_urls,
            allowed_urls=allowed_urls,
        )
        if not cleaned:
            raise AppError(
                code="LLM_INVALID_JSON",
                message="Модель вернула пустой ответ вместо JSON",
                status_code=502,
                details={"reason": "empty_response", "violations": ["EMPTY_RESPONSE"]},
            )

        decoder = json.JSONDecoder(
            parse_constant=_parse_finite_json_float,
            parse_float=_parse_finite_json_float,
            strict=False,
        )
        decoded_obj, end_idx, cleaned = _decode_with_healing(cleaned, decoder)

        trailing = cleaned[end_idx:].strip()
        if trailing and not (trailing == "}" and isinstance(decoded_obj, dict)):
            raise AppError(
                code="LLM_INVALID_JSON",
                message="Обнаружен лишний текст после JSON-ответа модели",
                status_code=502,
                details={"reason": "trailing_text", "violations": ["TRAILING_TEXT"]},
            )

        if not isinstance(decoded_obj, dict):
            raise AppError(
                code="LLM_INVALID_JSON",
                message="Корневой JSON-ответ модели должен быть объектом",
                status_code=502,
                details={"reason": "non_object_root", "violations": ["NON_OBJECT_ROOT"]},
            )

        try:
            envelope = AIEnvelope.model_validate(decoded_obj)
        except ValidationError as exc:
            raise AppError(
                code="LLM_INVALID_JSON",
                message="JSON-ответ модели не соответствует схеме конверта",
                status_code=502,
                details=_sanitize_validation_errors(
                    exc.errors(),
                    allowed_keys=_ALLOWED_ENVELOPE_LOC_KEYS,
                ),
            ) from exc
    except AppError as exc:
        if exc.code != "LLM_REFUSED" and (
            not isinstance(exc.details, dict)
            or exc.details.get("reason") != "output_security_violation"
        ):
            _check_texts_for_security_leaks(
                [raw_text],
                turn_nonce=turn_nonce,
                functions_state_ids=functions_state_ids,
                untrusted_urls=untrusted_urls,
                allowed_urls=allowed_urls,
            )
        raise

    if envelope.mode != requested_mode:
        raise AppError(
            code="LLM_INVALID_JSON",
            message="Поле mode в ответе модели не совпадает с запрошенным режимом",
            status_code=502,
            details={"reason": "mode_mismatch", "violations": ["MODE_MISMATCH"]},
        )

    if envelope.mode == "general" and envelope.draft is not None:
        raise AppError(
            code="LLM_INVALID_JSON",
            message="В режиме general поле draft должно быть null",
            status_code=502,
            details={
                "reason": "general_draft_forbidden",
                "violations": ["GENERAL_DRAFT_FORBIDDEN"],
            },
        )

    cited_ids = set(envelope.cited_source_ids) | {
        quote.source_id for quote in envelope.evidence_quotes
    }
    unread_or_foreign = sorted(cited_ids - read_source_codes)
    if unread_or_foreign:
        safe_codes = [code for code in unread_or_foreign if _VALID_SOURCE_CODE_RE.match(code)]
        raise AppError(
            code="SOURCE_NOT_IN_PROJECT",
            message="Модель сослалась на непрочитанные или несуществующие материалы",
            status_code=400,
            details={
                "source_ids": safe_codes,
                "invalid_count": len(unread_or_foreign),
            },
        )

    _validate_evidence_quotes(envelope, read_source_slices)

    if envelope.draft is not None:
        _validate_draft(
            envelope.draft,
            requested_mode,
            current_artifact_data,
            active_field=active_field,
            expected_target_id=expected_target_id,
        )
        if requested_mode == "research_analysis":
            _validate_research_analysis_sources(
                envelope.draft,
                envelope,
                current_artifact_data,
                read_source_codes,
            )

    return envelope
