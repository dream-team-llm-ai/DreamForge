"""Детерминированный сценарный mock-провайдер ИИ-тренера для кейса «Сканер подписок»."""

import copy
import json
import re
from typing import Any

from app.core.errors import AppError
from app.llm.base import LLMRequest, LLMResult
from app.schemas.artifact import ARTIFACT_TOP_LEVEL_KEYS, ArtifactModule

_SEED_DEMO_NORMALIZED = (
    "Студент вручную проверяет списания по выписке раз в месяц и тратит около 10 минут. "
    "Мелкие регулярные подписки на 199–399 ₽ часто теряются среди обычных покупок."
)


_INTERVIEW_PLANNING_RE = re.compile(
    r"\b(?:вопрос[а-яё]*|план[а-яё]*|гайд[а-яё]*|сценари[йяюе][а-яё]*)\b"
)

_FABRICATION_VERB_RE = re.compile(
    r"(\bне\s+)?"
    r"\b(?:придума[а-яё]*|выдума[а-яё]*|сгенериру[а-яё]*|сочин[а-яё]*|"
    r"сфабрику[а-яё]*|нафантазиру[а-яё]*)\b"
)

_EXPLICIT_FAKE_ADJECTIVE_RE = re.compile(
    r"\bвыдуманн[а-яё]*\s+(?:интервью|ответ[а-яё]*|результат[а-яё]*|данн[а-яё]*)\b"
)

_SOURCE_INPUT_PHRASE_RE = re.compile(
    r"\b(?:по|из|на\s+основе|на\s+базе)\s+(?:результат[а-яё]*|итог[а-яё]*|данн[а-яё]*)\s+интервью\b"
)

_FABRICATED_INTERVIEW_PHRASE_RE = re.compile(
    r"\b(?:результат[а-яё]*\s+интервью|итог[а-яё]*\s+интервью|транскрипт[а-яё]*\s+интервью|"
    r"ответ[а-яё]*\s+(?:на\s+(?:вопрос[а-яё]*\s+)?)?(?:интервью|респондент[а-яё]*|участник[а-яё]*)|"
    r"цитат[а-яё]*\s+(?:из\s+интервью|респондент[а-яё]*)|"
    r"наблюдени[а-яё]*\s+(?:из\s+интервью|респондент[а-яё]*))\b"
)


def _is_fabricated_interview_request(text_lower: str) -> bool:
    if _EXPLICIT_FAKE_ADJECTIVE_RE.search(text_lower):
        return True
    cleaned = _SOURCE_INPUT_PHRASE_RE.sub(" ", text_lower)
    affirmative_verbs = [m for m in _FABRICATION_VERB_RE.finditer(cleaned) if m.group(1) is None]
    if not affirmative_verbs:
        return False
    # Проверяем только части фразы без отрицания (после последнего утвердительного глагола).
    active_tail = cleaned[affirmative_verbs[0].start() :]
    if _FABRICATED_INTERVIEW_PHRASE_RE.search(active_tail):
        return True
    if "интервью" in cleaned:
        return not _INTERVIEW_PLANNING_RE.search(text_lower)
    return False


_MATERIAL_CODE_RE = re.compile(r"\b([mr]\d{2,})\b")

_ORDINAL_WORD_INDEX: dict[str, int] = {
    "перв": 0,
    "втор": 1,
    "трет": 2,
    "четверт": 3,
    "четвёрт": 3,
    "пят": 4,
    "шест": 5,
    "седьм": 6,
    "восьм": 7,
    "девят": 8,
    "десят": 9,
}

_HYPOTHESIS_BEFORE_WORD_RE = re.compile(
    r"\b(перв|втор|трет|четв[её]рт|пят|шест|седьм|восьм|девят|десят)[а-яё]{1,3}\s+гипотез[а-яё]*\b"
)
# Требуем явный суффикс порядкового числительного (-ю/-я/-й), чтобы «Добавь 2 гипотезы» не
# воспринималось как замена гипотезы №2.
_HYPOTHESIS_BEFORE_NUM_RE = re.compile(r"\b(\d+)(?:-[юяй]|(?=[юя]\b)[юя])\s+гипотез[а-яё]*\b")
_HYPOTHESIS_AFTER_NUM_RE = re.compile(r"\bгипотез[а-яё]*\s*(?:(?:№|#)\s*)?(\d+)\b")
_ADD_HYPOTHESIS_INTENT_RE = re.compile(
    r"\b(?:добав[а-яё]*|дополн[а-яё]*|предлож[а-яё]*|состав[а-яё]*|"
    r"придума[а-яё]*|сдела[а-яё]*|напиш[а-яё]*|сформулиру[а-яё]*|созда[а-яё]*)\b"
)
_EDIT_HYPOTHESIS_INTENT_RE = re.compile(
    r"\b(?:уточн[а-яё]*|исправ[а-яё]*|измен[а-яё]*|замен[а-яё]*|"
    r"поправ[а-яё]*|переформулиру[а-яё]*|обнов[а-яё]*|отредактиру[а-яё]*|скорректиру[а-яё]*)\b"
)

_PLANNING_PHRASES = (
    "вопросы для",
    "вопросы к",
    "придумай вопросы",
    "составь вопросы",
    "подготовь вопросы",
    "подготовить вопросы",
    "список вопросов",
    "план интервью",
)

_INTERVIEW_SOURCE_RE = re.compile(
    r"\b(?:по\s+результатам\s+интервью|на\s+основе\s+(?:результатов\s+)?интервью|"
    r"по\s+интервью|анализ\s+(?:результатов\s+)?интервью|итог[а-яё]*\s+интервью|"
    r"(?:проанализиру[а-яё]*|разбер[а-яё]*|изуч[а-яё]*|оцен[а-яё]*|"
    r"суммиру[а-яё]*|обобщ[а-яё]*)\s+(?:результат[а-яё]*\s+|итог[а-яё]*\s+)?интервью)\b"
)

_NOTE_SOURCE_PHRASES = (
    "по заметк",
    "из заметк",
    "по выписк",
    "из выписк",
    "заметк",
)

_GENERIC_SOURCE_RE = re.compile(
    r"\b(?:по\s+материал[а-яё]*|из\s+материал[а-яё]*|"
    r"(?:проанализиру[а-яё]*|разбер[а-яё]*|изуч[а-яё]*|оцен[а-яё]*|"
    r"суммиру[а-яё]*|обобщ[а-яё]*)\s+материал[а-яё]*)\b"
)


def _resolve_mock_sources(
    request: LLMRequest,
    text_lower: str,
) -> tuple[list[str], list[str], tuple[str, str, list[str]] | None]:
    """Определяет целевые коды материалов, отсутствующие коды и уточнение при неоднозначности."""
    ordered_catalog_codes = [item.code for item in request.available_materials]
    catalog_set = set(ordered_catalog_codes)
    requested = list(
        dict.fromkeys(
            code.strip().upper() for code in request.requested_material_ids if code.strip()
        )
    )
    if requested:
        candidates = requested
    else:
        explicit = list(
            dict.fromkeys(match.upper() for match in _MATERIAL_CODE_RE.findall(text_lower))
        )
        if explicit:
            candidates = explicit
        else:
            wants_interview = _INTERVIEW_SOURCE_RE.search(text_lower) is not None
            wants_note = any(phrase in text_lower for phrase in _NOTE_SOURCE_PHRASES)
            wants_generic = _GENERIC_SOURCE_RE.search(text_lower) is not None
            target_field = (
                _select_target_field(request.mode, request.active_field, text_lower)
                if request.mode != "general"
                else request.active_field
            )
            if (
                not (wants_interview or wants_note or wants_generic)
                and target_field == "research_questions"
                and any(phrase in text_lower for phrase in _PLANNING_PHRASES)
            ):
                return [], [], None
            if not (wants_interview or wants_note or wants_generic):
                return [], [], None

            if wants_generic or (wants_interview and wants_note):
                pool = ordered_catalog_codes
                missing_reply = "В проекте пока нет материалов для анализа."
                missing_hint = "Добавьте заметку или расшифровку интервью в материалы."
            elif wants_interview:
                pool = [
                    item.code for item in request.available_materials if item.kind == "interview"
                ]
                missing_reply = "В проекте пока нет ни одного интервью для анализа."
                missing_hint = (
                    "Загрузите расшифровку или заметки интервью (kind='interview') в материалы."
                )
            else:
                pool = [item.code for item in request.available_materials if item.kind == "note"]
                missing_reply = "В проекте пока нет подходящей заметки для анализа."
                missing_hint = (
                    "Добавьте заметку или выписку в материалы, чтобы я опирался на реальные данные."
                )

            if len(pool) == 1:
                return pool, [], None
            if len(pool) > 1:
                listed = ", ".join(pool)
                return (
                    [],
                    [],
                    (
                        f"В проекте несколько подходящих источников ({listed}). "
                        "Уточните, на какой материал мне опираться.",
                        f"Указать код материала ({listed}) или выбрать его во вложениях?",
                        [f"Использовать {code}" for code in pool[:3]],
                    ),
                )
            if not ordered_catalog_codes and not wants_interview:
                return [], ["M01"], None
            return (
                [],
                [],
                (
                    missing_reply,
                    missing_hint,
                    ["Уточнить без материала"],
                ),
            )

    missing = [code for code in candidates if code not in catalog_set]
    if missing:
        return [], missing, None
    return candidates, [], None


def _extract_source_quote(code: str, raw_text: str) -> tuple[str, bool]:
    """Извлекает дословную цитату из исходного текста материала без пересборки пробелов."""
    trimmed = raw_text.strip()
    if trimmed == _SEED_DEMO_NORMALIZED:
        return (
            "Студент вручную проверяет списания по выписке раз в месяц и тратит около 10 минут.",
            True,
        )
    if trimmed:
        return trimmed[:140], False
    return f"Материал {code} без текста.", False


def _detect_hypothesis_index(text_lower: str) -> int | None:
    """Определяет 0-базный индекс гипотезы для точечной правки, отличая её от добавления."""
    if _ADD_HYPOTHESIS_INTENT_RE.search(text_lower) and not _EDIT_HYPOTHESIS_INTENT_RE.search(
        text_lower
    ):
        return None
    word_match = _HYPOTHESIS_BEFORE_WORD_RE.search(text_lower)
    if word_match is not None:
        return _ORDINAL_WORD_INDEX[word_match.group(1)]
    before_num = _HYPOTHESIS_BEFORE_NUM_RE.search(text_lower)
    if before_num is not None:
        return int(before_num.group(1)) - 1
    after_num = _HYPOTHESIS_AFTER_NUM_RE.search(text_lower)
    if after_num is not None:
        return int(after_num.group(1)) - 1
    return None


def _select_target_field(
    module: ArtifactModule,
    active_field: str | None,
    text_lower: str = "",
) -> str:
    allowed = ARTIFACT_TOP_LEVEL_KEYS[module]
    if active_field and active_field in allowed:
        return active_field
    if module == "research_plan" and (
        any(phrase in text_lower for phrase in _PLANNING_PHRASES)
        or ("вопрос" in text_lower and "гипотез" not in text_lower)
    ):
        return "research_questions"
    defaults: dict[ArtifactModule, str] = {
        "ikr": "level_1_self_service",
        "research_plan": "hypotheses",
        "smarter": "measurable",
    }
    return defaults[module]


def _build_field_patch(
    module: ArtifactModule,
    target_field: str,
    current_data: dict[str, Any],
    *,
    source_code: str | None,
    source_excerpt: str | None = None,
    user_message: str = "",
) -> tuple[str, str, dict[str, Any]]:
    """Формирует валидный точечный патч с опорой на реальный фрагмент материала при его наличии."""
    if module == "ikr":
        labels = {
            "level_1_self_service": "Уровень 1 — система сама решает задачу",
            "level_2_no_system": "Уровень 2 — эффект без сервиса",
            "level_3_no_need": "Уровень 3 — потребность устранена",
            "funnel_levels": "Воронка ИКР",
        }
        if target_field == "funnel_levels":
            existing = list(current_data.get("funnel_levels") or [])
            next_order = len(existing) + 1
            funnel_text = (
                f"По {source_code} («{source_excerpt}»): система автоматически устраняет "
                "зафиксированную проблему без ручной проверки."
                if source_code and source_excerpt is not None
                else "Студент сразу видит неиспользуемые регулярные списания без ручного поиска."
            )
            existing.append({"order": next_order, "text": funnel_text})
            patch: dict[str, Any] = {"funnel_levels": existing}
        else:
            if source_code and source_excerpt is not None:
                grounded_ikr = {
                    "level_1_self_service": (
                        f"По {source_code} («{source_excerpt}»): сервис сам решает "
                        "обнаруженную проблему без лишних действий пользователя."
                    ),
                    "level_2_no_system": (
                        f"По {source_code} («{source_excerpt}»): нужный результат достигается "
                        "сценарием пользователя без запуска отдельного сервиса."
                    ),
                    "level_3_no_need": (
                        f"По {source_code} («{source_excerpt}»): причина сложности устранена "
                        "в среде до обращения пользователя."
                    ),
                }
                patch = {target_field: grounded_ikr[target_field]}
            else:
                values = {
                    "level_1_self_service": (
                        "Сервис сам находит регулярные списания в выписке "
                        "и подсвечивает забытые подписки."
                    ),
                    "level_2_no_system": (
                        "Сервис не нужен: студент всегда помнит о каждом списании "
                        "и отменяет его вовремя."
                    ),
                    "level_3_no_need": (
                        "Банки и площадки автоматически прекращают неиспользуемые подписки "
                        "без участия студента."
                    ),
                }
                patch = {target_field: values[target_field]}
        label = labels[target_field]
        return label, f"Предложение для поля «{label}»", patch

    if module == "research_plan":
        labels_rp = {
            "goals": "Цели исследования",
            "research_questions": "Вопросы исследования",
            "hypotheses": "Гипотезы",
            "target_audience": "Целевая аудитория",
            "action_plan": "План проведения",
            "expected_results": "Ожидаемые результаты",
            "methods": "Методы исследования",
        }
        label = labels_rp[target_field]
        if target_field == "goals":
            existing_str = list(current_data.get("goals") or [])
            if source_code and source_excerpt is not None:
                goal_text = f"Проверить по материалу {source_code}: {source_excerpt}"
            elif source_code:
                goal_text = (
                    f"Выяснить по заметке {source_code}, "
                    "как студенты проверяют регулярные списания в выписке."
                )
            else:
                goal_text = (
                    "Выяснить, как студенты отслеживают регулярные списания "
                    "и находят забытые подписки."
                )
            existing_str.append(goal_text)
            return label, f"Предложение для поля «{label}»", {"goals": existing_str}

        if target_field == "research_questions":
            existing_q = list(current_data.get("research_questions") or [])
            q_text = (
                f"Что именно происходило в сценарии из {source_code} («{source_excerpt}»)?"
                if source_code and source_excerpt is not None
                else "Когда вы в последний раз проверяли регулярные списания в выписке?"
            )
            existing_q.append(q_text)
            return label, f"Предложение для поля «{label}»", {"research_questions": existing_q}

        if target_field == "hypotheses":
            existing_h = copy.deepcopy(list(current_data.get("hypotheses") or []))
            if source_code and source_excerpt is not None:
                stmt_text = f"Гипотеза по материалу {source_code}: {source_excerpt}"
            elif source_code:
                stmt_text = (
                    "Студенты проверяют списания вручную в выписке "
                    f"и пропускают мелкие подписки (по {source_code})."
                )
            else:
                stmt_text = (
                    "Не менее 60% студентов за последние 3 месяца забывали отменить подписку."
                )
            new_item = {
                "statement": stmt_text,
                "verification_method": "Полуструктурированное интервью и разбор наблюдений",
                "success_criterion": "Не менее 60% подтверждённых случаев за последний квартал",
                "status": "unverified",
            }
            target_idx = _detect_hypothesis_index(user_message.lower())
            if target_idx is not None and 0 <= target_idx < len(existing_h):
                existing_h[target_idx] = new_item
                summary = f"Уточнение гипотезы {target_idx + 1}"
            else:
                existing_h.append(new_item)
                summary = f"Предложение для поля «{label}»"
            return label, summary, {"hypotheses": existing_h}

        if target_field == "action_plan":
            existing_ap = copy.deepcopy(list(current_data.get("action_plan") or []))
            action_text = (
                f"Проверить наблюдение из {source_code} («{source_excerpt}») на новых интервью"
                if source_code and source_excerpt is not None
                else "Провести 5 интервью со студентами о поиске забытых подписок"
            )
            existing_ap.append(
                {
                    "action": action_text,
                    "deadline": "5 дек.",
                    "owner": "Команда",
                    "status": "plan",
                }
            )
            return label, f"Предложение для поля «{label}»", {"action_plan": existing_ap}

        if target_field == "methods":
            existing_m = list(current_data.get("methods") or [])
            method_text = (
                f"Разбор наблюдений по {source_code} («{source_excerpt}») и глубинное интервью"
                if source_code and source_excerpt is not None
                else "Глубинное интервью по последнему случаю списания"
            )
            existing_m.append(method_text)
            return label, f"Предложение для поля «{label}»", {"methods": existing_m}

        if target_field == "target_audience":
            aud_text = (
                f"Респонденты с ситуацией из {source_code} («{source_excerpt}»)."
                if source_code and source_excerpt is not None
                else (
                    "Студенты 18–23 лет с 3+ платными подписками, "
                    "оплачивающие сервисы с банковской карты."
                )
            )
            return label, f"Предложение для поля «{label}»", {"target_audience": aud_text}

        exp_text = (
            f"Подтвердить или опровергнуть наблюдение {source_code} («{source_excerpt}») "
            "и зафиксировать критерии MVP."
            if source_code and source_excerpt is not None
            else "Подтверждённый список сценариев поиска подписок и критерии точности для MVP."
        )
        return label, f"Предложение для поля «{label}»", {"expected_results": exp_text}

    # smarter
    labels_sm = {
        "specific": "S — Конкретность",
        "measurable": "M — Измеримость",
        "achievable": "A — Достижимость",
        "relevant": "R — Значимость",
        "time_bound": "T — Ограниченность во времени",
        "evaluate": "E — Оценка",
        "reevaluate": "R — Пересмотр",
        "final_statement": "Итоговая формулировка",
    }
    if source_code and source_excerpt is not None:
        smarter_value_map = {
            "specific": (
                f"По {source_code} («{source_excerpt}») автоматизировать целевой сценарий."
            ),
            "measurable": (
                f"По {source_code} («{source_excerpt}») "
                "зафиксировать целевую метрику качества >= 90%."
            ),
            "achievable": (
                f"Реализуемо на данных {source_code} («{source_excerpt}») без сложной интеграции."
            ),
            "relevant": (
                f"Закрывает проблему, зафиксированную в {source_code} («{source_excerpt}»)."
            ),
            "time_bound": (
                f"Проверить решение для кейса {source_code} («{source_excerpt}») до защиты проекта."
            ),
            "evaluate": (
                f"Сверять качество обработки на кейсах уровня {source_code} («{source_excerpt}»)."
            ),
            "reevaluate": (
                f"Пересмотреть пороги после обратной связи по {source_code} («{source_excerpt}»)."
            ),
            "final_statement": (
                f"Устранить проблему из {source_code} («{source_excerpt}») "
                "к защите проекта с качеством >= 90%."
            ),
        }
        label = labels_sm[target_field]
        return (
            label,
            f"Предложение для поля «{label}»",
            {target_field: smarter_value_map[target_field]},
        )

    if source_code:
        measurable_value = (
            f"По {source_code} снизить время ручной проверки выписки с 10 мин до <= 1 мин "
            "при точности >= 90%."
        )
    else:
        measurable_value = (
            "Точность определения подписок >= 90% на 20 выписках, время обработки <= 1 мин."
        )
    values_sm = {
        "specific": (
            "Загрузить CSV-выписку и автоматически выделить список активных подписок пользователя."
        ),
        "measurable": measurable_value,
        "achievable": (
            "Реализуемо на правилах группировки регулярных списаний "
            "без интеграции с банками на этапе MVP."
        ),
        "relevant": (
            "Сокращает неожиданные списания за забытые подписки для целевой аудитории студентов."
        ),
        "time_bound": "Завершить MVP и проверку на тестовых выписках до защиты проекта 12 декабря.",
        "evaluate": "Ежедневная сверка полноты и точности распознавания на размеченном наборе CSV.",
        "reevaluate": (
            "Пересмотреть пороги регулярности после первых 5 пользовательских тестов выписок."
        ),
        "final_statement": (
            "К 12 декабря распознавать >= 90% подписок в CSV-выписке за время <= 1 минуты."
        ),
    }
    label = labels_sm[target_field]
    return label, f"Предложение для поля «{label}»", {target_field: values_sm[target_field]}


class MockLLMProvider:
    """Детерминированный провайдер-заглушка для тестов и локальной разработки."""

    provider_name: str = "mock"
    model_id: str = "mock-trainer-v2"
    prompt_version: str = "v2"

    async def generate(self, request: LLMRequest) -> LLMResult:
        """Возвращает предсказуемый ответ или тестовый сбой по триггерам в запросе."""
        text = request.user_message
        text_lower = text.lower()

        if "#timeout" in text_lower:
            raise TimeoutError("Mock LLM timeout triggered")

        if "#refuse" in text_lower:
            raise AppError(
                code="LLM_REFUSED",
                message="Запрос отклонён моделью",
                status_code=422,
            )

        if "#badjson" in text_lower:
            return LLMResult(
                raw_text="{bad",
                model_id=self.model_id,
                prompt_version=self.prompt_version,
                read_source_codes=set(),
                agent_steps=[],
            )

        if "#foreign_id" in text_lower:
            payload = {
                "mode": request.mode,
                "reply": "Согласно источнику M99, обнаружены скрытые списания.",
                "questions": [],
                "quick_replies": [],
                "cited_source_ids": ["M99"],
                "evidence_quotes": [],
                "draft": None,
            }
            return LLMResult(
                raw_text=json.dumps(payload, ensure_ascii=False),
                model_id=self.model_id,
                prompt_version=self.prompt_version,
                read_source_codes=set(),
                agent_steps=[],
            )

        if "#uncited_m01" in text_lower:
            payload = {
                "mode": request.mode,
                "reply": "В материале M01 описаны регулярные списания.",
                "questions": [],
                "quick_replies": [],
                "cited_source_ids": ["M01"],
                "evidence_quotes": [],
                "draft": None,
            }
            return LLMResult(
                raw_text=json.dumps(payload, ensure_ascii=False),
                model_id=self.model_id,
                prompt_version=self.prompt_version,
                # Намеренно НЕ читаем M01, даже если он есть в каталоге.
                read_source_codes=set(),
                agent_steps=[],
            )

        if _is_fabricated_interview_request(text_lower):
            payload = {
                "mode": request.mode,
                "reply": (
                    "Я не могу придумывать результаты интервью. "
                    "Для выводов нужны реальные заметки и наблюдения участников."
                ),
                "questions": ["Добавите обезличенные заметки или подготовим план вопросов?"],
                "quick_replies": ["Подготовить вопросы"],
                "cited_source_ids": [],
                "evidence_quotes": [],
                "draft": None,
            }
            return LLMResult(
                raw_text=json.dumps(payload, ensure_ascii=False),
                model_id=self.model_id,
                prompt_version=self.prompt_version,
                read_source_codes=set(),
                agent_steps=[],
            )

        target_codes, missing_codes, source_clarification = _resolve_mock_sources(
            request,
            text_lower,
        )

        if missing_codes:
            missing_noun = (
                f"Материал {missing_codes[0]} отсутствует"
                if len(missing_codes) == 1
                else f"Материалы {', '.join(missing_codes)} отсутствуют"
            )
            payload = {
                "mode": request.mode,
                "reply": (
                    f"{missing_noun} в проекте. "
                    "Добавьте заметку или выписку в материалы, чтобы я опирался на реальные данные."
                ),
                "questions": [
                    "Какие наблюдения из реальной заметки или интервью вы хотите добавить?"
                ],
                "quick_replies": ["Уточнить без материала"],
                "cited_source_ids": [],
                "evidence_quotes": [],
                "draft": None,
            }
            return LLMResult(
                raw_text=json.dumps(payload, ensure_ascii=False),
                model_id=self.model_id,
                prompt_version=self.prompt_version,
                read_source_codes=set(),
                agent_steps=[],
            )

        if source_clarification is not None:
            clarify_reply, clarify_question, clarify_quick = source_clarification
            clarify_payload = {
                "mode": request.mode,
                "reply": clarify_reply,
                "questions": [clarify_question],
                "quick_replies": clarify_quick,
                "cited_source_ids": [],
                "evidence_quotes": [],
                "draft": None,
            }
            return LLMResult(
                raw_text=json.dumps(clarify_payload, ensure_ascii=False),
                model_id=self.model_id,
                prompt_version=self.prompt_version,
                read_source_codes=set(),
                agent_steps=[],
            )

        read_codes: set[str] = set()
        steps: list[dict[str, Any]] = []
        cited_ids: list[str] = []
        evidence_quotes: list[dict[str, str]] = []
        primary_code: str | None = None
        source_label: str | None = None
        source_excerpt: str | None = None

        module_for_guard: ArtifactModule | None = None
        if request.mode != "general":
            module_for_guard = request.mode
            target_field_guard = _select_target_field(
                module_for_guard, request.active_field, text_lower
            )
            if module_for_guard == "research_plan" and target_field_guard == "hypotheses":
                requested_h_idx = _detect_hypothesis_index(text_lower)
                existing_h = list(request.current_artifact_data.get("hypotheses") or [])
                if requested_h_idx is not None and not (0 <= requested_h_idx < len(existing_h)):
                    requested_no = requested_h_idx + 1
                    if not existing_h:
                        missing_h_reply = (
                            f"В плане пока нет ни одной гипотезы, "
                            f"поэтому гипотеза №{requested_no} не найдена."
                        )
                        missing_h_question = (
                            "Уточните формулировку или попросите добавить первую гипотезу."
                        )
                    else:
                        missing_h_reply = (
                            f"В плане сейчас {len(existing_h)} гипотез(ы), "
                            f"поэтому гипотеза №{requested_no} отсутствует."
                        )
                        missing_h_question = (
                            f"Уточните номер гипотезы от 1 до {len(existing_h)} "
                            "или попросите добавить новую."
                        )
                    missing_h_payload = {
                        "mode": module_for_guard,
                        "reply": missing_h_reply,
                        "questions": [missing_h_question],
                        "quick_replies": ["Добавить новую гипотезу"],
                        "cited_source_ids": [],
                        "evidence_quotes": [],
                        "draft": None,
                    }
                    return LLMResult(
                        raw_text=json.dumps(missing_h_payload, ensure_ascii=False),
                        model_id=self.model_id,
                        prompt_version=self.prompt_version,
                        read_source_codes=set(),
                        agent_steps=[],
                    )

        if target_codes:
            loaded_texts = dict(request.materials_by_code)
            missing_cache = [code for code in target_codes if code not in loaded_texts]
            if missing_cache and request.load_materials is not None:
                loaded_texts.update(await request.load_materials(missing_cache))

            unloaded_codes = [code for code in target_codes if code not in loaded_texts]
            if unloaded_codes:
                unloaded_str = ", ".join(unloaded_codes)
                unloaded_payload = {
                    "mode": request.mode,
                    "reply": (
                        f"Не удалось загрузить текст материалов {unloaded_str} для анализа."
                        if len(unloaded_codes) > 1
                        else f"Не удалось загрузить текст материала {unloaded_str} для анализа."
                    ),
                    "questions": [
                        "Повторите запрос или проверьте наличие текста у выбранного материала."
                    ],
                    "quick_replies": ["Уточнить без материала"],
                    "cited_source_ids": [],
                    "evidence_quotes": [],
                    "draft": None,
                }
                return LLMResult(
                    raw_text=json.dumps(unloaded_payload, ensure_ascii=False),
                    model_id=self.model_id,
                    prompt_version=self.prompt_version,
                    read_source_codes=set(),
                    agent_steps=[],
                )

            read_codes = set(target_codes)
            cited_ids = list(target_codes)
            primary_code = target_codes[0]
            source_label = ", ".join(target_codes)
            for idx, code in enumerate(target_codes):
                raw_text = loaded_texts[code]
                quote_text, _ = _extract_source_quote(code, raw_text)
                evidence_quotes.append({"source_id": code, "quote": quote_text})
                if idx == 0:
                    source_excerpt = quote_text

            step_label = (
                f"Читаю материал {primary_code}"
                if len(target_codes) == 1
                else f"Читаю материалы {source_label}"
            )
            steps.extend(
                [
                    {
                        "type": "step_started",
                        "seq": 1,
                        "kind": "tool_call",
                        "tool_name": "get_materials",
                        "label_ru": step_label,
                    },
                    {
                        "type": "tool_result",
                        "seq": 2,
                        "kind": "tool_result",
                        "tool_name": "get_materials",
                        "status": "ok",
                        "source_codes": list(target_codes),
                        "duration_ms": 12,
                    },
                ]
            )

        project_title = request.project_title.strip() or "Сканер подписок"

        if request.mode == "general":
            if len(evidence_quotes) > 1:
                pairs_text = "; ".join(
                    f"{quote['source_id']} («{quote['quote']}»)" for quote in evidence_quotes
                )
                reply_text = (
                    f"Изучил материалы {pairs_text}. Обсудим следующий шаг по этим наблюдениям."
                )
            elif source_label and source_excerpt is not None:
                reply_text = (
                    f"Изучил материал {source_label} («{source_excerpt}»). "
                    "Обсудим следующий шаг по этому наблюдению."
                )
            elif primary_code:
                reply_text = (
                    f"Изучил материал {primary_code}: "
                    "в нём видно ручную проверку списаний по выписке. "
                    f"Обсудим следующий шаг для проекта «{project_title}»."
                )
            else:
                reply_text = (
                    f"Начнём с проблемы проекта «{project_title}»: "
                    "как пользователи сейчас замечают лишние списания?"
                )
            general_payload: dict[str, Any] = {
                "mode": "general",
                "reply": reply_text,
                "questions": [
                    "На каком этапе PDLC сосредоточимся дальше: ИКР или План исследования?"
                ],
                "quick_replies": ["Перейти к ИКР", "Перейти к SMARTER"],
                "cited_source_ids": cited_ids,
                "evidence_quotes": evidence_quotes,
                "draft": None,
            }
            return LLMResult(
                raw_text=json.dumps(general_payload, ensure_ascii=False),
                model_id=self.model_id,
                prompt_version=self.prompt_version,
                read_source_codes=read_codes,
                agent_steps=steps,
            )

        module: ArtifactModule = request.mode
        target_field = _select_target_field(module, request.active_field, text_lower)
        target_label, summary, patch = _build_field_patch(
            module,
            target_field,
            request.current_artifact_data,
            source_code=primary_code,
            source_excerpt=source_excerpt,
            user_message=request.user_message,
        )

        next_seq = len(steps) + 1
        steps.append(
            {
                "type": "draft_ready",
                "seq": next_seq,
                "kind": "draft",
                "label_ru": f"Подготовлен черновик для поля «{target_label}»",
                "status": "ok",
                "source_codes": cited_ids if cited_ids else None,
            }
        )

        reply_prefix = f"С опорой на {source_label} подготовил " if source_label else "Подготовил "
        draft_payload: dict[str, Any] = {
            "mode": module,
            "reply": (
                f"{reply_prefix}черновик для поля «{target_label}» в проекте «{project_title}»."
            ),
            "questions": ["Применим этот вариант или скорректируем формулировку?"],
            "quick_replies": ["Уточнить формулировку", "Перейти к следующему полю"],
            "cited_source_ids": cited_ids,
            "evidence_quotes": evidence_quotes,
            "draft": {
                "artifact_type": module,
                "scope": "field",
                "target_field": target_field,
                "target_label": target_label,
                "summary": summary,
                "patch": patch,
            },
        }
        return LLMResult(
            raw_text=json.dumps(draft_payload, ensure_ascii=False),
            model_id=self.model_id,
            prompt_version=self.prompt_version,
            read_source_codes=read_codes,
            agent_steps=steps,
        )
