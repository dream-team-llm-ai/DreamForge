"""Строгий парсер, валидатор JSON-конверта ИИ-тренера, проверка цитат и Output Guard."""

import copy
import json
import re
import unicodedata
from collections import Counter
from collections.abc import Iterable, Iterator, Mapping, Sequence
from typing import Any
from urllib.parse import urlsplit

from pydantic import ValidationError

from app.core.errors import AppError
from app.schemas.artifact import (
    ARTIFACT_TOP_LEVEL_KEYS,
    ActionPlanItem,
    ArtifactModule,
    HypothesisItem,
    IkrData,
    IkrFunnelItem,
    ResearchPlanData,
    SmarterData,
    validate_artifact_data,
)
from app.schemas.dialog import AIEnvelope, DraftPayload, EvidenceQuote, TrainerMode

_VALID_SOURCE_CODE_RE = re.compile(r"^[A-Z][0-9]{2,4}$")
_WHITESPACE_RE = re.compile(r"\s+")
_MIN_STATE_ID_LEAK_LEN = 6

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
    "smarter": frozenset(SmarterData.model_fields.keys()),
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


def _compile_url_matchers(untrusted_urls: Iterable[str]) -> tuple[list[str], list[re.Pattern[str]]]:
    """Готовит нормализованные URL и доменные паттерны для проверки утечек."""
    exact_urls: list[str] = []
    domain_patterns: list[re.Pattern[str]] = []
    seen_urls: set[str] = set()
    seen_hosts: set[str] = set()

    for raw_url in untrusted_urls:
        cleaned = raw_url.strip().rstrip(".,;:!?)]}\"'").lower()
        if not cleaned:
            continue
        if cleaned not in seen_urls:
            seen_urls.add(cleaned)
            exact_urls.append(cleaned)

        candidate = cleaned if "://" in cleaned else f"https://{cleaned}"
        host = (urlsplit(candidate).hostname or "").lower()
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


def check_output_security(
    envelope: AIEnvelope,
    *,
    turn_nonce: str,
    functions_state_ids: Iterable[str] = (),
    untrusted_urls: Iterable[str] = (),
) -> None:
    """Проверяет весь ответ модели (вкл. ключи dict) на утечку URL, nonce и state_id."""
    all_strings = list(_iter_model_strings(envelope.model_dump()))
    exact_urls, domain_patterns = _compile_url_matchers(untrusted_urls)

    if exact_urls or domain_patterns:
        for text in all_strings:
            text_lower = text.lower()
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
                    code="LLM_INVALID_JSON",
                    message="Ответ модели содержит служебные идентификаторы хода",
                    status_code=502,
                    details={
                        "reason": "output_security_violation",
                        "violations": ["OUTPUT_SECURITY_VIOLATION"],
                    },
                )


def _strip_single_markdown_fence(raw_text: str) -> str:
    """Снимает не более одной внешней markdown-ограды (```json или ```)."""
    stripped = raw_text.strip()
    if not stripped.startswith("```"):
        return stripped
    first_newline = stripped.find("\n")
    if first_newline == -1:
        return stripped
    header = stripped[:first_newline].strip()
    if header.lower() not in {"```", "```json"}:
        return stripped
    body_and_end = stripped[first_newline + 1 :]
    if not body_and_end.endswith("```"):
        return stripped
    return body_and_end[:-3].strip()


def _canonical_json(value: Any) -> str:
    """Сериализует элемент списка детерминированно для сравнения в diff-гарде."""
    return json.dumps(value, sort_keys=True, ensure_ascii=False)


def _normalize_list_field(
    module: ArtifactModule,
    field_name: str,
    raw_items: list[Any],
) -> list[Any]:
    """Приводит элементы списка к каноническому виду через схему артефакта."""
    try:
        normalized = validate_artifact_data(module, {field_name: copy.deepcopy(raw_items)})
        result = normalized.get(field_name)
        if isinstance(result, list):
            return result
    except AppError:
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


def _validate_draft(
    draft: DraftPayload,
    requested_mode: TrainerMode,
    current_artifact_data: dict[str, Any],
) -> None:
    """Проверяет согласованность черновика с режимом, схемой артефакта и diff-гардом."""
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

    allowed_keys = ARTIFACT_TOP_LEVEL_KEYS[draft.artifact_type]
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
        _validate_list_diff_guard(draft.artifact_type, target_field, old_value, new_value)
        candidate_data[target_field] = copy.deepcopy(new_value)
    else:
        if draft.target_field is not None or draft.target_label is not None:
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
                _validate_list_diff_guard(
                    draft.artifact_type,
                    key,
                    current_artifact_data.get(key),
                    new_value,
                )
        candidate_data.update(copy.deepcopy(draft.patch))

    try:
        validate_artifact_data(draft.artifact_type, candidate_data)
    except AppError as exc:
        raw_errors = exc.details.get("errors") if isinstance(exc.details, dict) else None
        if isinstance(raw_errors, list):
            redacted_details = _sanitize_validation_errors(
                raw_errors,
                allowed_keys=_ALLOWED_ARTIFACT_LOC_KEYS[draft.artifact_type],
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
                raise AppError(
                    code="LLM_INVALID_JSON",
                    message="Цитата не найдена дословно в прочитанном фрагменте материала",
                    status_code=502,
                    details={
                        "reason": "evidence_quote_mismatch",
                        "violations": ["EVIDENCE_QUOTE_MISMATCH"],
                    },
                )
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


def parse_and_validate_envelope(
    raw_text: str,
    requested_mode: TrainerMode,
    read_source_codes: set[str],
    current_artifact_data: dict[str, Any],
    read_source_slices: dict[str, str] | None = None,
) -> AIEnvelope:
    """Разбирает сырой ответ LLM, валидирует конверт, источники, цитаты и черновик."""
    cleaned = _strip_single_markdown_fence(raw_text)
    if not cleaned:
        raise AppError(
            code="LLM_INVALID_JSON",
            message="Модель вернула пустой ответ вместо JSON",
            status_code=502,
            details={"reason": "empty_response", "violations": ["EMPTY_RESPONSE"]},
        )

    decoder = json.JSONDecoder()
    try:
        decoded_obj, end_idx = decoder.raw_decode(cleaned)
    except json.JSONDecodeError as exc:
        raise AppError(
            code="LLM_INVALID_JSON",
            message="Модель вернула некорректный JSON",
            status_code=502,
            details={"reason": "invalid_json", "violations": ["INVALID_JSON"]},
        ) from exc

    if cleaned[end_idx:].strip():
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
        _validate_draft(envelope.draft, requested_mode, current_artifact_data)

    return envelope
