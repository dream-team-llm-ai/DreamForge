"""TDD-тесты парсера и валидатора JSON-конверта ИИ-тренера (Seam 3)."""

import copy
import json
from typing import Any

import pytest

from app.core.errors import AppError
from app.llm.parser import _validate_list_diff_guard, parse_and_validate_envelope


def _envelope_json(overrides: dict[str, Any] | None = None) -> str:
    base: dict[str, Any] = {
        "mode": "smarter",
        "reply": "Предлагаю уточнить метрику.",
        "questions": ["На скольких выписках проверим?"],
        "quick_replies": ["Уточнить метрику"],
        "cited_source_ids": [],
        "evidence_quotes": [],
        "draft": None,
    }
    if overrides:
        base.update(overrides)
    return json.dumps(base, ensure_ascii=False)


def test_parse_clean_json_and_single_markdown_fence() -> None:
    """Принимает чистый JSON и JSON в одной внешней markdown-ограде."""
    clean = parse_and_validate_envelope(
        raw_text=_envelope_json(),
        requested_mode="smarter",
        read_source_codes=set(),
        current_artifact_data={},
    )
    assert clean.mode == "smarter"
    assert clean.draft is None

    fenced_json = f"```json\n{_envelope_json()}\n```"
    parsed_fenced = parse_and_validate_envelope(
        raw_text=fenced_json,
        requested_mode="smarter",
        read_source_codes=set(),
        current_artifact_data={},
    )
    assert parsed_fenced.reply == clean.reply

    plain_fenced = f"```\n{_envelope_json()}\n```"
    parsed_plain = parse_and_validate_envelope(
        raw_text=plain_fenced,
        requested_mode="smarter",
        read_source_codes=set(),
        current_artifact_data={},
    )
    assert parsed_plain.mode == "smarter"


@pytest.mark.parametrize(
    "bad_raw",
    [
        "{bad",
        "not json at all",
        f"```json\n```json\n{_envelope_json()}\n```\n```",
        f"{_envelope_json()} trailing text",
        f"```json\n{_envelope_json()}\n```\nextra garbage",
        "[]",
    ],
)
def test_parse_rejects_invalid_json_double_fence_and_trailing_garbage(bad_raw: str) -> None:
    """Отклоняет битый JSON, двойную markdown-ограду и лишний текст после JSON (502)."""
    with pytest.raises(AppError) as exc_info:
        parse_and_validate_envelope(
            raw_text=bad_raw,
            requested_mode="smarter",
            read_source_codes=set(),
            current_artifact_data={},
        )
    assert exc_info.value.status_code == 502
    assert exc_info.value.code == "LLM_INVALID_JSON"


def test_parse_rejects_mode_mismatch_general_draft_and_too_many_questions() -> None:
    """Отклоняет несовпадение mode, draft в режиме general и >3 вопросов/быстрых ответов."""
    with pytest.raises(AppError) as mode_exc:
        parse_and_validate_envelope(
            raw_text=_envelope_json({"mode": "ikr"}),
            requested_mode="smarter",
            read_source_codes=set(),
            current_artifact_data={},
        )
    assert mode_exc.value.status_code == 502
    assert mode_exc.value.code == "LLM_INVALID_JSON"

    general_with_draft = _envelope_json(
        {
            "mode": "general",
            "draft": {
                "artifact_type": "smarter",
                "scope": "field",
                "target_field": "measurable",
                "target_label": "M — Измеримость",
                "summary": "Метрика",
                "patch": {"measurable": "90%"},
            },
        }
    )
    with pytest.raises(AppError) as gen_exc:
        parse_and_validate_envelope(
            raw_text=general_with_draft,
            requested_mode="general",
            read_source_codes=set(),
            current_artifact_data={},
        )
    assert gen_exc.value.status_code == 502
    assert gen_exc.value.code == "LLM_INVALID_JSON"

    too_many_q = _envelope_json({"questions": ["1?", "2?", "3?", "4?"]})
    with pytest.raises(AppError) as q_exc:
        parse_and_validate_envelope(
            raw_text=too_many_q,
            requested_mode="smarter",
            read_source_codes=set(),
            current_artifact_data={},
        )
    assert q_exc.value.status_code == 502
    assert q_exc.value.code == "LLM_INVALID_JSON"

    too_many_qr = _envelope_json({"quick_replies": ["1", "2", "3", "4"]})
    with pytest.raises(AppError) as qr_exc:
        parse_and_validate_envelope(
            raw_text=too_many_qr,
            requested_mode="smarter",
            read_source_codes=set(),
            current_artifact_data={},
        )
    assert qr_exc.value.status_code == 502
    assert qr_exc.value.code == "LLM_INVALID_JSON"


def test_parse_blocks_unread_catalog_source_and_foreign_source() -> None:
    """Блокирует ссылки на непрочитанный M01 (даже из каталога) и чужой M99 с кодом 400."""
    # M01 не был прочитан в этом ходе (read_source_codes=set()), даже если он есть в каталоге.
    with pytest.raises(AppError) as uncited_exc:
        parse_and_validate_envelope(
            raw_text=_envelope_json({"cited_source_ids": ["M01"]}),
            requested_mode="smarter",
            read_source_codes=set(),
            current_artifact_data={},
        )
    assert uncited_exc.value.status_code == 400
    assert uncited_exc.value.code == "SOURCE_NOT_IN_PROJECT"

    # Чужой M99 при прочитанном M01 тоже блокируется с 400.
    with pytest.raises(AppError) as foreign_exc:
        parse_and_validate_envelope(
            raw_text=_envelope_json({"cited_source_ids": ["M99"]}),
            requested_mode="smarter",
            read_source_codes={"M01"},
            current_artifact_data={},
        )
    assert foreign_exc.value.status_code == 400
    assert foreign_exc.value.code == "SOURCE_NOT_IN_PROJECT"

    # Непрочитанный ID внутри evidence_quotes также блокируется с 400.
    with pytest.raises(AppError) as quote_exc:
        parse_and_validate_envelope(
            raw_text=_envelope_json(
                {
                    "cited_source_ids": ["M01"],
                    "evidence_quotes": [{"source_id": "M02", "quote": "Цитата"}],
                }
            ),
            requested_mode="smarter",
            read_source_codes={"M01"},
            current_artifact_data={},
        )
    assert quote_exc.value.status_code == 400
    assert quote_exc.value.code == "SOURCE_NOT_IN_PROJECT"

    # Прочитанный M01 разрешён.
    ok = parse_and_validate_envelope(
        raw_text=_envelope_json(
            {
                "cited_source_ids": ["M01"],
                "evidence_quotes": [{"source_id": "M01", "quote": "Студент смотрит выписку"}],
            }
        ),
        requested_mode="smarter",
        read_source_codes={"M01"},
        current_artifact_data={},
    )
    assert ok.cited_source_ids == ["M01"]


def test_parse_scope_field_merge_on_empty_and_non_empty_artifact() -> None:
    """Проверяет валидный merge scope='field' на {} и непустом артефакте без мутации входа."""
    draft_payload = {
        "artifact_type": "smarter",
        "scope": "field",
        "target_field": "measurable",
        "target_label": "M — Измеримость",
        "summary": "Метрика точности",
        "patch": {"measurable": "Точность >= 90%"},
    }
    empty_input: dict[str, Any] = {}
    res_empty = parse_and_validate_envelope(
        raw_text=_envelope_json({"draft": draft_payload}),
        requested_mode="smarter",
        read_source_codes=set(),
        current_artifact_data=empty_input,
    )
    assert res_empty.draft is not None
    assert empty_input == {}

    non_empty_input = {"specific": "Сканер подписок для студентов", "measurable": ""}
    snapshot = copy.deepcopy(non_empty_input)
    res_non_empty = parse_and_validate_envelope(
        raw_text=_envelope_json({"draft": draft_payload}),
        requested_mode="smarter",
        read_source_codes=set(),
        current_artifact_data=non_empty_input,
    )
    assert res_non_empty.draft is not None
    assert non_empty_input == snapshot


def test_parse_scope_field_rejects_unknown_or_multi_keys() -> None:
    """Отклоняет неизвестное поле или несколько ключей в patch при scope='field' (502)."""
    unknown_key = _envelope_json(
        {
            "draft": {
                "artifact_type": "smarter",
                "scope": "field",
                "target_field": "nonexistent_field",
                "target_label": "Неизвестно",
                "summary": "Патч",
                "patch": {"nonexistent_field": "x"},
            }
        }
    )
    with pytest.raises(AppError) as unk_exc:
        parse_and_validate_envelope(
            raw_text=unknown_key,
            requested_mode="smarter",
            read_source_codes=set(),
            current_artifact_data={},
        )
    assert unk_exc.value.status_code == 502
    assert unk_exc.value.code == "LLM_INVALID_JSON"

    multi_key = _envelope_json(
        {
            "draft": {
                "artifact_type": "smarter",
                "scope": "field",
                "target_field": "measurable",
                "target_label": "M",
                "summary": "Патч",
                "patch": {"measurable": "90%", "specific": "Лишнее поле"},
            }
        }
    )
    with pytest.raises(AppError) as multi_exc:
        parse_and_validate_envelope(
            raw_text=multi_key,
            requested_mode="smarter",
            read_source_codes=set(),
            current_artifact_data={},
        )
    assert multi_exc.value.status_code == 502
    assert multi_exc.value.code == "LLM_INVALID_JSON"


def test_parse_list_diff_guard_protects_siblings_and_allows_addition() -> None:
    """Diff-гард списков отклоняет удаление/массовую перезапись, но разрешает добавление."""
    existing_hypotheses = [
        {
            "statement": "Гипотеза 1",
            "verification_method": "Интервью",
            "success_criterion": "5 из 8",
            "status": "unverified",
        },
        {
            "statement": "Гипотеза 2",
            "verification_method": "Опрос",
            "success_criterion": "60%",
            "status": "unverified",
        },
        {
            "statement": "Гипотеза 3",
            "verification_method": "Анализ CSV",
            "success_criterion": "90%",
            "status": "unverified",
        },
    ]
    current_data = {"hypotheses": existing_hypotheses}

    # 1. Удаление элемента отклоняется (502).
    dropped_item = _envelope_json(
        {
            "mode": "research_plan",
            "draft": {
                "artifact_type": "research_plan",
                "scope": "field",
                "target_field": "hypotheses",
                "target_label": "Гипотезы",
                "summary": "Убрали гипотезу",
                "patch": {"hypotheses": existing_hypotheses[:2]},
            },
        }
    )
    with pytest.raises(AppError) as drop_exc:
        parse_and_validate_envelope(
            raw_text=dropped_item,
            requested_mode="research_plan",
            read_source_codes=set(),
            current_artifact_data=current_data,
        )
    assert drop_exc.value.status_code == 502
    assert drop_exc.value.code == "LLM_INVALID_JSON"

    # 2. Мутация >1 соседнего элемента отклоняется (502).
    mutated_two = copy.deepcopy(existing_hypotheses)
    mutated_two[0]["statement"] = "Переписали 1"
    mutated_two[1]["statement"] = "Переписали 2"
    mutated_payload = _envelope_json(
        {
            "mode": "research_plan",
            "draft": {
                "artifact_type": "research_plan",
                "scope": "field",
                "target_field": "hypotheses",
                "target_label": "Гипотезы",
                "summary": "Перезапись",
                "patch": {"hypotheses": mutated_two},
            },
        }
    )
    with pytest.raises(AppError) as mut_exc:
        parse_and_validate_envelope(
            raw_text=mutated_payload,
            requested_mode="research_plan",
            read_source_codes=set(),
            current_artifact_data=current_data,
        )
    assert mut_exc.value.status_code == 502
    assert mut_exc.value.code == "LLM_INVALID_JSON"

    # 3. Добавление нового элемента при сохранении всех существующих разрешено.
    added_list = copy.deepcopy(existing_hypotheses)
    added_list.append(
        {
            "statement": "Гипотеза 4",
            "verification_method": "Тест",
            "success_criterion": "80%",
        }
    )
    valid_add = _envelope_json(
        {
            "mode": "research_plan",
            "draft": {
                "artifact_type": "research_plan",
                "scope": "field",
                "target_field": "hypotheses",
                "target_label": "Гипотезы",
                "summary": "Добавлена гипотеза 4",
                "patch": {"hypotheses": added_list},
            },
        }
    )
    ok = parse_and_validate_envelope(
        raw_text=valid_add,
        requested_mode="research_plan",
        read_source_codes=set(),
        current_artifact_data=current_data,
    )
    assert ok.draft is not None
    assert len(ok.draft.patch["hypotheses"]) == 4

    # 4. scope='full' также не имеет права удалять/затирать существующие списки (502).
    full_wipe = _envelope_json(
        {
            "mode": "research_plan",
            "draft": {
                "artifact_type": "research_plan",
                "scope": "full",
                "target_field": None,
                "target_label": None,
                "summary": "Сброс гипотез",
                "patch": {"hypotheses": []},
            },
        }
    )
    with pytest.raises(AppError) as full_exc:
        parse_and_validate_envelope(
            raw_text=full_wipe,
            requested_mode="research_plan",
            read_source_codes=set(),
            current_artifact_data=current_data,
        )
    assert full_exc.value.status_code == 502
    assert full_exc.value.code == "LLM_INVALID_JSON"

    # 5. scope='full' отклоняет непустой target_label (502).
    full_with_label = _envelope_json(
        {
            "mode": "research_plan",
            "draft": {
                "artifact_type": "research_plan",
                "scope": "full",
                "target_field": None,
                "target_label": "Гипотезы",
                "summary": "Обновление плана",
                "patch": {"hypotheses": current_data["hypotheses"]},
            },
        }
    )
    with pytest.raises(AppError) as label_exc:
        parse_and_validate_envelope(
            raw_text=full_with_label,
            requested_mode="research_plan",
            read_source_codes=set(),
            current_artifact_data=current_data,
        )
    assert label_exc.value.status_code == 502
    assert label_exc.value.code == "LLM_INVALID_JSON"

    # 6. Перестановка соседних элементов [C, B', A] или [B, A] отклоняется diff-гардом (502).
    b_prime = {**existing_hypotheses[1], "statement": "Переписали 2"}
    reordered = copy.deepcopy([existing_hypotheses[2], b_prime, existing_hypotheses[0]])
    reordered_envelope = _envelope_json(
        {
            "mode": "research_plan",
            "draft": {
                "artifact_type": "research_plan",
                "scope": "field",
                "target_field": "hypotheses",
                "target_label": "Гипотезы",
                "summary": "Перестановка",
                "patch": {"hypotheses": reordered},
            },
        }
    )
    with pytest.raises(AppError) as reorder_exc:
        parse_and_validate_envelope(
            raw_text=reordered_envelope,
            requested_mode="research_plan",
            read_source_codes=set(),
            current_artifact_data=current_data,
        )
    assert reorder_exc.value.status_code == 502
    assert reorder_exc.value.code == "LLM_INVALID_JSON"

    two_items = {"hypotheses": existing_hypotheses[:2]}
    swapped_two = _envelope_json(
        {
            "mode": "research_plan",
            "draft": {
                "artifact_type": "research_plan",
                "scope": "field",
                "target_field": "hypotheses",
                "target_label": "Гипотезы",
                "summary": "Перестановка двух",
                "patch": {"hypotheses": [existing_hypotheses[1], existing_hypotheses[0]]},
            },
        }
    )
    with pytest.raises(AppError) as swap_exc:
        parse_and_validate_envelope(
            raw_text=swapped_two,
            requested_mode="research_plan",
            read_source_codes=set(),
            current_artifact_data=two_items,
        )
    assert swap_exc.value.status_code == 502
    assert swap_exc.value.code == "LLM_INVALID_JSON"

    # 7. Перестановка [B, A, C, D] при добавлении нового элемента также отклоняется (502),
    # а одиночная правка + добавление [A, B', C, D] — допускается.
    extra_d = {
        "statement": "Гипотеза 4",
        "verification_method": "Тест",
        "success_criterion": "80%",
        "status": "unverified",
    }
    append_and_swap = _envelope_json(
        {
            "mode": "research_plan",
            "draft": {
                "artifact_type": "research_plan",
                "scope": "field",
                "target_field": "hypotheses",
                "target_label": "Гипотезы",
                "summary": "Добавление с перестановкой",
                "patch": {
                    "hypotheses": [
                        existing_hypotheses[1],
                        existing_hypotheses[0],
                        existing_hypotheses[2],
                        extra_d,
                    ]
                },
            },
        }
    )
    with pytest.raises(AppError) as append_swap_exc:
        parse_and_validate_envelope(
            raw_text=append_and_swap,
            requested_mode="research_plan",
            read_source_codes=set(),
            current_artifact_data=current_data,
        )
    assert append_swap_exc.value.status_code == 502
    assert append_swap_exc.value.code == "LLM_INVALID_JSON"

    valid_edit_and_append = _envelope_json(
        {
            "mode": "research_plan",
            "draft": {
                "artifact_type": "research_plan",
                "scope": "field",
                "target_field": "hypotheses",
                "target_label": "Гипотезы",
                "summary": "Правка и добавление",
                "patch": {
                    "hypotheses": [
                        existing_hypotheses[0],
                        b_prime,
                        existing_hypotheses[2],
                        extra_d,
                    ]
                },
            },
        }
    )
    parsed_valid = parse_and_validate_envelope(
        raw_text=valid_edit_and_append,
        requested_mode="research_plan",
        read_source_codes=set(),
        current_artifact_data=current_data,
    )
    assert parsed_valid.draft is not None
    assert len(parsed_valid.draft.patch["hypotheses"]) == 4

    # 8. O(N + M) diff-guard на 1500 элементах и лимит Pydantic (> 50 целей) -> 502.
    import time

    large_goals = [f"Цель исследования #{idx}" for idx in range(1500)]
    large_appended = [*large_goals, "Цель исследования #1500"]
    started_large = time.monotonic()
    _validate_list_diff_guard("research_plan", "goals", large_goals, large_appended)
    elapsed_large = time.monotonic() - started_large
    assert elapsed_large < 0.5

    large_payload = _envelope_json(
        {
            "mode": "research_plan",
            "draft": {
                "artifact_type": "research_plan",
                "scope": "field",
                "target_field": "goals",
                "target_label": "Цели исследования",
                "summary": "Добавлена цель",
                "patch": {"goals": large_appended},
            },
        }
    )
    with pytest.raises(AppError) as large_exc:
        parse_and_validate_envelope(
            raw_text=large_payload,
            requested_mode="research_plan",
            read_source_codes=set(),
            current_artifact_data={"goals": large_goals},
        )
    assert large_exc.value.status_code == 502
    assert large_exc.value.code == "LLM_INVALID_JSON"

    # 9. Сдвиг соседнего элемента при той же длине [A, B, C] -> [B, X, C] отклоняется (502).
    shifted_same_len = _envelope_json(
        {
            "mode": "research_plan",
            "draft": {
                "artifact_type": "research_plan",
                "scope": "field",
                "target_field": "hypotheses",
                "target_label": "Гипотезы",
                "summary": "Сдвиг с заменой",
                "patch": {
                    "hypotheses": [
                        existing_hypotheses[1],
                        {
                            "statement": "Случайная гипотеза X",
                            "verification_method": "Опрос",
                            "success_criterion": "50%",
                            "status": "unverified",
                        },
                        existing_hypotheses[2],
                    ]
                },
            },
        }
    )
    with pytest.raises(AppError) as shift_exc:
        parse_and_validate_envelope(
            raw_text=shifted_same_len,
            requested_mode="research_plan",
            read_source_codes=set(),
            current_artifact_data=current_data,
        )
    assert shift_exc.value.status_code == 502
    assert shift_exc.value.code == "LLM_INVALID_JSON"

    # 10. Удаление B между сохранёнными A и C при росте [A,B,C]->[X,A,C,Y] отклоняется (502).
    x_item = {
        "statement": "Случайная гипотеза X",
        "verification_method": "Опрос",
        "success_criterion": "50%",
        "status": "unverified",
    }
    y_item = {
        "statement": "Случайная гипотеза Y",
        "verification_method": "Опрос",
        "success_criterion": "70%",
        "status": "unverified",
    }
    deleted_middle_grow = _envelope_json(
        {
            "mode": "research_plan",
            "draft": {
                "artifact_type": "research_plan",
                "scope": "field",
                "target_field": "hypotheses",
                "target_label": "Гипотезы",
                "summary": "Потеря середины",
                "patch": {
                    "hypotheses": [
                        x_item,
                        existing_hypotheses[0],
                        existing_hypotheses[2],
                        y_item,
                    ]
                },
            },
        }
    )
    with pytest.raises(AppError) as del_grow_exc:
        parse_and_validate_envelope(
            raw_text=deleted_middle_grow,
            requested_mode="research_plan",
            read_source_codes=set(),
            current_artifact_data=current_data,
        )
    assert del_grow_exc.value.status_code == 502
    assert del_grow_exc.value.code == "LLM_INVALID_JSON"
