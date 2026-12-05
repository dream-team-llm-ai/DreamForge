"""Детерминированный сценарный mock-провайдер ИИ-тренера для кейса «Сканер подписок»."""

import copy
import json
from typing import Any

from app.core.errors import AppError
from app.llm.base import LLMRequest, LLMResult
from app.schemas.artifact import ARTIFACT_TOP_LEVEL_KEYS, ArtifactModule

_SEED_DEMO_NORMALIZED = (
    "Студент вручную проверяет списания по выписке раз в месяц и тратит около 10 минут. "
    "Мелкие регулярные подписки на 199–399 ₽ часто теряются среди обычных покупок."
)


def _is_fabricated_interview_request(text_lower: str) -> bool:
    if "придумай результаты интервью" in text_lower or "выдуманные интервью" in text_lower:
        return True
    return "интервью" in text_lower and ("придумай" in text_lower or "выдумай" in text_lower)


def _mentions_material_m01(request: LLMRequest, text_lower: str) -> bool:
    if "M01" in request.requested_material_ids or "m01" in text_lower:
        return True
    if request.active_field == "research_questions" and any(
        phrase in text_lower
        for phrase in ("вопросы для", "составь вопросы", "подготовь вопросы", "план интервью")
    ):
        return False
    source_phrases = (
        "по заметк",
        "из заметк",
        "по материал",
        "из материал",
        "по выписк",
        "из выписк",
        "по результатам интервью",
        "на основе интервью",
        "по интервью",
        "заметк",
    )
    return any(phrase in text_lower for phrase in source_phrases)


def _detect_hypothesis_index(text_lower: str) -> int | None:
    """Определяет 0-базный индекс гипотезы для точечной замены элемента списка."""
    if "гипотез" not in text_lower:
        return None
    if any(marker in text_lower for marker in ("перв", "1-ю", "1ю", "гипотеза 1", "гипотезу 1")):
        return 0
    if any(marker in text_lower for marker in ("втор", "2-ю", "2ю", "гипотеза 2", "гипотезу 2")):
        return 1
    if any(marker in text_lower for marker in ("трет", "3-ю", "3ю", "гипотеза 3", "гипотезу 3")):
        return 2
    return None


def _select_target_field(module: ArtifactModule, active_field: str | None) -> str:
    allowed = ARTIFACT_TOP_LEVEL_KEYS[module]
    if active_field and active_field in allowed:
        return active_field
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
    with_m01: bool,
    m01_excerpt: str | None = None,
    user_message: str = "",
) -> tuple[str, str, dict[str, Any]]:
    """Формирует валидный точечный патч (с сохранением списков) для «Сканера подписок»."""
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
            existing.append(
                {
                    "order": next_order,
                    "text": (
                        "Студент сразу видит неиспользуемые регулярные списания без ручного поиска."
                    ),
                }
            )
            patch: dict[str, Any] = {"funnel_levels": existing}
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
            if with_m01 and m01_excerpt is not None:
                goal_text = f"Проверить по материалу M01: {m01_excerpt}"
            elif with_m01:
                goal_text = (
                    "Выяснить по заметке M01, как студенты проверяют регулярные списания в выписке."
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
            existing_q.append("Когда вы в последний раз проверяли регулярные списания в выписке?")
            return label, f"Предложение для поля «{label}»", {"research_questions": existing_q}

        if target_field == "hypotheses":
            existing_h = copy.deepcopy(list(current_data.get("hypotheses") or []))
            if with_m01 and m01_excerpt is not None:
                stmt_text = f"Гипотеза по материалу M01: {m01_excerpt}"
            elif with_m01:
                stmt_text = (
                    "Студенты проверяют списания вручную в выписке "
                    "и пропускают мелкие подписки (по M01)."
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
            existing_ap.append(
                {
                    "action": "Провести 5 интервью со студентами о поиске забытых подписок",
                    "deadline": "5 дек.",
                    "owner": "Команда",
                    "status": "plan",
                }
            )
            return label, f"Предложение для поля «{label}»", {"action_plan": existing_ap}

        if target_field == "methods":
            existing_m = list(current_data.get("methods") or [])
            existing_m.append("Глубинное интервью по последнему случаю списания")
            return label, f"Предложение для поля «{label}»", {"methods": existing_m}

        if target_field == "target_audience":
            return (
                label,
                f"Предложение для поля «{label}»",
                {
                    "target_audience": (
                        "Студенты 18–23 лет с 3+ платными подписками, "
                        "оплачивающие сервисы с банковской карты."
                    )
                },
            )

        return (
            label,
            f"Предложение для поля «{label}»",
            {
                "expected_results": (
                    "Подтверждённый список сценариев поиска подписок и критерии точности для MVP."
                )
            },
        )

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
    if with_m01 and m01_excerpt is not None:
        measurable_value = (
            f"По M01 («{m01_excerpt}») зафиксировать целевую метрику качества >= 90%."
        )
    elif with_m01:
        measurable_value = (
            "По M01 снизить время ручной проверки выписки с 10 мин до <= 1 мин при точности >= 90%."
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

        catalog_codes = {item.code for item in request.available_materials}
        asks_m01 = _mentions_material_m01(request, text_lower)

        if asks_m01 and "M01" not in catalog_codes:
            payload = {
                "mode": request.mode,
                "reply": (
                    "Материал M01 отсутствует в проекте. "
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

        read_codes: set[str] = set()
        steps: list[dict[str, Any]] = []
        cited_ids: list[str] = []
        evidence_quotes: list[dict[str, str]] = []
        with_m01 = False

        m01_custom_excerpt: str | None = None
        if asks_m01 and "M01" in catalog_codes:
            with_m01 = True
            read_codes.add("M01")
            cited_ids = ["M01"]
            m01_text = request.materials_by_code.get("M01", "")
            compact = " ".join(m01_text.split())
            if compact == _SEED_DEMO_NORMALIZED:
                quote_text = (
                    "Студент вручную проверяет списания по выписке раз в месяц "
                    "и тратит около 10 минут."
                )
            elif compact:
                # Берём фактический фрагмент материала вместо шаблонного текста.
                quote_text = compact[:140]
                m01_custom_excerpt = quote_text
            else:
                quote_text = "Заметка M01 без текста."
                m01_custom_excerpt = quote_text
            evidence_quotes = [{"source_id": "M01", "quote": quote_text}]
            steps.extend(
                [
                    {
                        "type": "step_started",
                        "seq": 1,
                        "kind": "tool_call",
                        "tool_name": "get_materials",
                        "label_ru": "Читаю материал M01",
                    },
                    {
                        "type": "tool_result",
                        "seq": 2,
                        "kind": "tool_result",
                        "tool_name": "get_materials",
                        "status": "ok",
                        "source_codes": ["M01"],
                        "duration_ms": 12,
                    },
                ]
            )

        if request.mode == "general":
            if with_m01 and m01_custom_excerpt is not None:
                reply_text = (
                    f"Изучил материал M01 («{m01_custom_excerpt}»). "
                    "Обсудим следующий шаг по этому наблюдению."
                )
            elif with_m01:
                reply_text = (
                    "Изучил материал M01: в нём видно ручную проверку списаний по выписке. "
                    "Обсудим следующий шаг для «Сканера подписок»."
                )
            else:
                reply_text = (
                    "Начнём с проблемы проекта «Сканер подписок»: "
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
        target_field = _select_target_field(module, request.active_field)
        target_label, summary, patch = _build_field_patch(
            module,
            target_field,
            request.current_artifact_data,
            with_m01=with_m01,
            m01_excerpt=m01_custom_excerpt,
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

        reply_prefix = "С опорой на M01 подготовил " if with_m01 else "Подготовил "
        draft_payload: dict[str, Any] = {
            "mode": module,
            "reply": (
                f"{reply_prefix}черновик для поля «{target_label}» в проекте «Сканер подписок»."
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
