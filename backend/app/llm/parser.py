"""Строгий парсер и валидатор JSON-конверта ИИ-тренера с diff-гардом списков."""

import copy
import json
from collections import Counter
from typing import Any

from pydantic import ValidationError

from app.core.errors import AppError
from app.schemas.artifact import ARTIFACT_TOP_LEVEL_KEYS, ArtifactModule, validate_artifact_data
from app.schemas.dialog import AIEnvelope, DraftPayload, TrainerMode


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
        )
    if len(new_value) < len(old_value):
        raise AppError(
            code="LLM_INVALID_JSON",
            message="Черновик списка удалил существующие элементы",
            status_code=502,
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
                )
            return

        suff = _compute_suffix_positions(old_keys, new_keys)
        if not any(pref[k] + 1 < suff[k + 1] for k in range(len(old_keys))):
            raise AppError(
                code="LLM_INVALID_JSON",
                message="Черновик перезаписал или переставил слишком много элементов списка",
                status_code=502,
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
            )
        if set(draft.patch.keys()) != {target_field}:
            raise AppError(
                code="LLM_INVALID_JSON",
                message="Словарь patch при scope='field' должен содержать ровно ключ target_field",
                status_code=502,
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
            )
        if not draft.patch:
            raise AppError(
                code="LLM_INVALID_JSON",
                message="Черновик со scope='full' не должен содержать пустой patch",
                status_code=502,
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
        raise AppError(
            code="LLM_INVALID_JSON",
            message="Черновик модели не прошёл валидацию схемы артефакта",
            status_code=502,
            details=exc.details,
        ) from exc


def parse_and_validate_envelope(
    raw_text: str,
    requested_mode: TrainerMode,
    read_source_codes: set[str],
    current_artifact_data: dict[str, Any],
) -> AIEnvelope:
    """Разбирает сырой ответ LLM, валидирует конверт, источники и черновик."""
    cleaned = _strip_single_markdown_fence(raw_text)
    if not cleaned:
        raise AppError(
            code="LLM_INVALID_JSON",
            message="Модель вернула пустой ответ вместо JSON",
            status_code=502,
        )

    decoder = json.JSONDecoder()
    try:
        decoded_obj, end_idx = decoder.raw_decode(cleaned)
    except json.JSONDecodeError as exc:
        raise AppError(
            code="LLM_INVALID_JSON",
            message="Модель вернула некорректный JSON",
            status_code=502,
        ) from exc

    if cleaned[end_idx:].strip():
        raise AppError(
            code="LLM_INVALID_JSON",
            message="Обнаружен лишний текст после JSON-ответа модели",
            status_code=502,
        )

    if not isinstance(decoded_obj, dict):
        raise AppError(
            code="LLM_INVALID_JSON",
            message="Корневой JSON-ответ модели должен быть объектом",
            status_code=502,
        )

    try:
        envelope = AIEnvelope.model_validate(decoded_obj)
    except ValidationError as exc:
        sanitized_errors: list[dict[str, Any]] = [
            {key: value for key, value in err.items() if key not in {"input", "ctx"}}
            for err in exc.errors()
        ]
        raise AppError(
            code="LLM_INVALID_JSON",
            message="JSON-ответ модели не соответствует схеме конверта",
            status_code=502,
            details={"errors": sanitized_errors},
        ) from exc

    if envelope.mode != requested_mode:
        raise AppError(
            code="LLM_INVALID_JSON",
            message="Поле mode в ответе модели не совпадает с запрошенным режимом",
            status_code=502,
        )

    if envelope.mode == "general" and envelope.draft is not None:
        raise AppError(
            code="LLM_INVALID_JSON",
            message="В режиме general поле draft должно быть null",
            status_code=502,
        )

    cited_ids = set(envelope.cited_source_ids) | {
        quote.source_id for quote in envelope.evidence_quotes
    }
    unread_or_foreign = sorted(cited_ids - read_source_codes)
    if unread_or_foreign:
        raise AppError(
            code="SOURCE_NOT_IN_PROJECT",
            message="Модель сослалась на непрочитанные или несуществующие материалы",
            status_code=400,
            details={"source_ids": unread_or_foreign},
        )

    if envelope.draft is not None:
        _validate_draft(envelope.draft, requested_mode, current_artifact_data)

    return envelope
