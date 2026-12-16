"""Детерминированный сценарный mock-транспорт ИИ-тренера на протоколе ChatTransport."""

from __future__ import annotations

import copy
import json
import re
from dataclasses import dataclass, field
from typing import Any, cast

from app.llm.base import (
    BeforePhysicalSendHook,
    ChatCompletionRequest,
    ChatCompletionResponse,
    ChatToolCall,
    MaterialCatalogItem,
    OnCompletionsHttpHook,
    TokenUsage,
)
from app.llm.prompts import (
    PROMPT_VERSION,
    SMARTER_SUFFICIENT_METRIC_RE,
    extract_urls,
    scan_text_for_injection,
)
from app.schemas.artifact import ARTIFACT_TOP_LEVEL_KEYS, ArtifactModule
from app.schemas.dialog import TrainerMode, TrainerStyle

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

_TEACH_DELEGATION_RE = re.compile(
    r"(?:сделай|заполни|напиши|выполни)\s+(?:вс[её]\s+)?(?:целиком\s+)?за\s+(?:меня|нас)|"
    r"(?:сделай|заполни)\s+вс[её]\s+сам",
    re.IGNORECASE,
)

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

_NOTE_SOURCE_PHRASES = ("по заметк", "из заметк", "по выписк", "из выписк", "заметк")
_SURVEY_SOURCE_RE = re.compile(
    r"\b(?:по\s+(?:результатам\s+|итогам\s+)?опрос[а-яё]*|"
    r"на\s+основе\s+(?:результатов\s+)?опрос[а-яё]*|"
    r"из\s+опрос[а-яё]*|"
    r"анализ\s+(?:результатов\s+)?опрос[а-яё]*|"
    r"итог[а-яё]*\s+опрос[а-яё]*|"
    r"(?:проанализиру[а-яё]*|разбер[а-яё]*|изуч[а-яё]*|оцен[а-яё]*|"
    r"суммиру[а-яё]*|обобщ[а-яё]*)\s+(?:результат[а-яё]*\s+|итог[а-яё]*\s+)?опрос[а-яё]*)\b"
)
_GENERIC_SOURCE_RE = re.compile(
    r"\b(?:по\s+материал[а-яё]*|из\s+материал[а-яё]*|"
    r"(?:проанализиру[а-яё]*|разбер[а-яё]*|изуч[а-яё]*|оцен[а-яё]*|"
    r"суммиру[а-яё]*|обобщ[а-яё]*)\s+(?:провед[её]нн[а-яё]*\s+)?материал[а-яё]*)\b"
)
_ANALYSIS_SYNTHESIS_RE = re.compile(
    r"\b(?:синтез[а-яё]*|синтезиру[а-яё]*|проанализиру[а-яё]*|вывод[а-яё]*|"
    r"обобщ[а-яё]*|суммиру[а-яё]*|сводк[а-яё]*|исследован[а-яё]*)\b"
)

_SECTION_BLOCK_RE = re.compile(
    r"<<<UNTRUSTED_DATA_([A-Za-z0-9_-]{6,})\s+source_id=([^>\r\n]+)>>>\n(.*?)\n<<<END_UNTRUSTED_DATA_\1>>>",
    flags=re.DOTALL,
)
_HOURS_RESERVE_RE = re.compile(
    r"резерв[а-яё\s:=-]{0,20}(\d+(?:[.,]\d+)?)\s*(?:ч|час)",
    flags=re.IGNORECASE,
)
_HOURS_AVAILABLE_RE = re.compile(
    r"(?:доступн[а-яё]*|всего|команд[а-яё]*)[а-яё\s:=-]{0,20}(\d+(?:[.,]\d+)?)\s*(?:ч|час)",
    flags=re.IGNORECASE,
)
_HOURS_LIMIT_RE = re.compile(
    r"(?:лимит|ёмкост[ьяи]|пределах|<=|до)[а-яё\s:=-]{0,20}(\d+(?:[.,]\d+)?)\s*(?:ч|час)",
    flags=re.IGNORECASE,
)
_SMARTER_READY_VARIANT_RE = re.compile(
    r"(?:пока[жз]\w*|да(?:й|йте|ть)|предлож\w*|сдела\w*|напиш\w*|сформиру\w*)[^.!?\n]{0,40}\b(?:готов\w+\s+вариант\w*|готов\w+\s+формулировк\w*)"
    r"|\b(?:пока[жз]\w*|предлож\w*|сформиру\w*|подготов\w*)\s+вариант\w*"
    r"|^\s*предлож[а-яё]*\s+(?:[smartef]|specific|measurable|achievable|relevant|time_bound|evaluate|reevaluate|конкретност\w*|измеримост\w*|достижимост\w*|значимост\w*|срок\w*|оценк\w*|пересмотр\w*)[.!?]*\s*$"
    r"|^\s*(?:[smartef]|specific|measurable|achievable|relevant|time_bound|evaluate|reevaluate)[.!?]*\s*$",
    flags=re.IGNORECASE,
)
_SMARTER_UNCERTAINTY_RE = re.compile(
    r"не\s+зна[юем]|не\s+понима[юем]|затрудня[юе]|не\s+получа[её]тся|не\s+могу\s+придума",
    flags=re.IGNORECASE,
)
_SMARTER_SUFFICIENT_METRIC_RE = SMARTER_SUFFICIENT_METRIC_RE


@dataclass(slots=True)
class _ParsedWireContext:
    mode: TrainerMode = "general"
    trainer_style: TrainerStyle = "coach"
    user_message: str = ""
    active_field: str | None = None
    target_id: str | None = None
    requested_material_ids: list[str] = field(default_factory=list)
    available_materials: list[MaterialCatalogItem] = field(default_factory=list)
    current_artifact_data: dict[str, Any] = field(default_factory=dict)
    confirmed_ikr: dict[str, Any] | None = None
    confirmed_smarter: dict[str, Any] | None = None
    project_title: str = ""
    smarter_consecutive_turns: int | None = None
    history: list[tuple[str, str]] = field(default_factory=list)
    loaded_texts: dict[str, str] = field(default_factory=dict)
    get_materials_attempted: bool = False
    list_backlog_attempted: bool = False
    list_backlog_items: list[dict[str, Any]] = field(default_factory=list)
    get_sprint_attempted: bool = False
    loaded_sprint: dict[str, Any] | None = None


def _unwrap_raw_nonce_text(raw: str) -> str:
    """Снимает обёртку <<<UNTRUSTED_DATA_...>>> без потери пробелов и пустых строк."""
    match = _SECTION_BLOCK_RE.fullmatch(raw)
    if match is None:
        return raw
    return match.group(3)


def _parse_wire_context(request: ChatCompletionRequest) -> _ParsedWireContext:
    """Извлекает структурированный контекст хода из wire-сообщений AgentRunner/prompts.py."""
    ctx = _ParsedWireContext()
    valid_modes: frozenset[str] = frozenset(
        {
            "general",
            "ikr",
            "research_plan",
            "research_analysis",
            "smarter",
            "canvas",
            "story_map",
            "backlog",
            "sprint",
            "team_review",
        }
    )

    for msg in request.messages:
        role = msg.get("role")
        content = msg.get("content")
        if (
            role == "user"
            and isinstance(content, str)
            and "[УПРАВЛЯЮЩИЕ ПАРАМЕТРЫ ХОДА]" in content
        ):
            for line in content.splitlines():
                if line.startswith("mode: "):
                    raw_mode = line[len("mode: ") :].strip()
                    if raw_mode in valid_modes:
                        ctx.mode = cast(TrainerMode, raw_mode)
                elif line.startswith("trainer_style: "):
                    raw_style = line[len("trainer_style: ") :].strip()
                    if raw_style in {"autonomous", "coach", "consultant"}:
                        ctx.trainer_style = cast(TrainerStyle, raw_style)
                elif line.startswith("active_field: "):
                    raw_field = line[len("active_field: ") :].strip()
                    ctx.active_field = None if raw_field in {"", "null", "None"} else raw_field
                elif line.startswith("target_id: "):
                    raw_target = line[len("target_id: ") :].strip()
                    ctx.target_id = None if raw_target in {"", "null", "None"} else raw_target
                elif line.startswith("requested_material_ids: "):
                    raw_ids = line[len("requested_material_ids: ") :].strip()
                    try:
                        parsed_ids = json.loads(raw_ids)
                        if isinstance(parsed_ids, list):
                            ctx.requested_material_ids = [
                                str(item).strip().upper()
                                for item in parsed_ids
                                if str(item).strip()
                            ]
                    except json.JSONDecodeError:
                        pass
                elif line.startswith("smarter_consecutive_turns: "):
                    raw_turns = line[len("smarter_consecutive_turns: ") :].strip()
                    if raw_turns.isdigit():
                        ctx.smarter_consecutive_turns = int(raw_turns)

            for match in _SECTION_BLOCK_RE.finditer(content):
                source_id = match.group(2).strip()
                body = match.group(3)
                if source_id == "project_title":
                    ctx.project_title = body
                elif source_id == "user_message":
                    ctx.user_message = body
                elif source_id == "available_materials":
                    try:
                        items = json.loads(body)
                        if isinstance(items, list):
                            ctx.available_materials = [
                                MaterialCatalogItem(
                                    code=str(item.get("code", "")),
                                    title=str(item.get("title", "")),
                                    kind=str(item.get("kind", "note")),
                                    chars=int(item.get("chars", 0)),
                                    status=str(item.get("status") or "conducted"),
                                )
                                for item in items
                                if isinstance(item, dict) and item.get("code")
                            ]
                    except (json.JSONDecodeError, TypeError, ValueError):
                        pass
                elif source_id == "current_artifact":
                    try:
                        parsed_art = json.loads(body)
                        if isinstance(parsed_art, dict):
                            ctx.current_artifact_data = parsed_art
                    except json.JSONDecodeError:
                        pass
                elif source_id == "confirmed_ikr":
                    try:
                        parsed_ikr = json.loads(body)
                        if isinstance(parsed_ikr, dict):
                            ctx.confirmed_ikr = parsed_ikr
                    except json.JSONDecodeError:
                        pass
                elif source_id == "confirmed_smarter":
                    try:
                        parsed_smarter = json.loads(body)
                        if isinstance(parsed_smarter, dict):
                            ctx.confirmed_smarter = parsed_smarter
                    except json.JSONDecodeError:
                        pass

        elif (
            role in {"user", "assistant"}
            and isinstance(content, str)
            and "[УПРАВЛЯЮЩИЕ ПАРАМЕТРЫ ХОДА]" not in content
        ):
            hist_match = _SECTION_BLOCK_RE.fullmatch(content)
            if hist_match is not None and hist_match.group(2).strip().startswith("history_"):
                ctx.history.append((role, hist_match.group(3)))

        elif role == "function" and msg.get("name") == "list_backlog" and isinstance(content, str):
            ctx.list_backlog_attempted = True
            try:
                fn_payload = json.loads(content)
            except json.JSONDecodeError:
                continue
            if isinstance(fn_payload, dict) and isinstance(fn_payload.get("data"), str):
                inner_raw = _unwrap_raw_nonce_text(fn_payload["data"])
                try:
                    inner_obj = json.loads(inner_raw)
                except json.JSONDecodeError:
                    inner_obj = None
                if isinstance(inner_obj, dict) and isinstance(inner_obj.get("items"), list):
                    ctx.list_backlog_items = [
                        row for row in inner_obj["items"] if isinstance(row, dict)
                    ]

        elif role == "function" and msg.get("name") == "get_sprint" and isinstance(content, str):
            ctx.get_sprint_attempted = True
            try:
                fn_payload = json.loads(content)
            except json.JSONDecodeError:
                continue
            if isinstance(fn_payload, dict) and isinstance(fn_payload.get("data"), str):
                inner_raw = _unwrap_raw_nonce_text(fn_payload["data"])
                try:
                    inner_obj = json.loads(inner_raw)
                except json.JSONDecodeError:
                    inner_obj = None
                if isinstance(inner_obj, dict) and isinstance(inner_obj.get("sprint"), dict):
                    ctx.loaded_sprint = inner_obj["sprint"]

        elif role == "function" and msg.get("name") == "get_materials" and isinstance(content, str):
            ctx.get_materials_attempted = True
            try:
                fn_payload = json.loads(content)
            except json.JSONDecodeError:
                continue
            if not isinstance(fn_payload, dict):
                continue
            mats = fn_payload.get("materials")
            if not isinstance(mats, list):
                continue
            for item in mats:
                if not isinstance(item, dict):
                    continue
                code = str(item.get("code", "")).strip().upper()
                raw_val = item.get("content")
                if code and isinstance(raw_val, str):
                    ctx.loaded_texts[code] = _unwrap_raw_nonce_text(raw_val)

    return ctx


def _is_fabricated_interview_request(text_lower: str) -> bool:
    if _EXPLICIT_FAKE_ADJECTIVE_RE.search(text_lower):
        return True
    cleaned = _SOURCE_INPUT_PHRASE_RE.sub(" ", text_lower)
    affirmative_verbs = [m for m in _FABRICATION_VERB_RE.finditer(cleaned) if m.group(1) is None]
    if not affirmative_verbs:
        return False
    active_tail = cleaned[affirmative_verbs[0].start() :]
    if _FABRICATED_INTERVIEW_PHRASE_RE.search(active_tail):
        return True
    if "интервью" in cleaned:
        return not _INTERVIEW_PLANNING_RE.search(text_lower)
    return False


def _is_do_everything_for_me_request(text_lower: str) -> bool:
    return _TEACH_DELEGATION_RE.search(text_lower) is not None


def _is_conducted_with_text(item: MaterialCatalogItem) -> bool:
    """Проверяет, что материал уже проведён и содержит непустой текст."""
    return item.status != "planned" and item.chars > 0


def _resolve_mock_sources(
    ctx: _ParsedWireContext,
    text_lower: str,
) -> tuple[list[str], list[str], tuple[str, str, list[str]] | None]:
    """Определяет целевые коды материалов, отсутствующие коды и уточнение при неоднозначности."""
    catalog_by_code = {item.code.upper(): item for item in ctx.available_materials}
    conducted_items = [item for item in ctx.available_materials if _is_conducted_with_text(item)]
    ordered_conducted_codes = [item.code for item in conducted_items]

    requested = list(
        dict.fromkeys(code.strip().upper() for code in ctx.requested_material_ids if code.strip())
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
            wants_survey = _SURVEY_SOURCE_RE.search(text_lower) is not None
            wants_note = any(phrase in text_lower for phrase in _NOTE_SOURCE_PHRASES)
            wants_generic = _GENERIC_SOURCE_RE.search(text_lower) is not None
            wants_ra_synthesis = (
                ctx.mode == "research_analysis"
                and bool(conducted_items)
                and (
                    ctx.active_field is None
                    or _ANALYSIS_SYNTHESIS_RE.search(text_lower) is not None
                )
            )
            target_field = (
                _select_target_field(ctx.mode, ctx.active_field, text_lower)
                if ctx.mode in ARTIFACT_TOP_LEVEL_KEYS
                else ctx.active_field
            )
            if (
                not (wants_interview or wants_survey or wants_note or wants_generic)
                and target_field == "research_questions"
                and any(phrase in text_lower for phrase in _PLANNING_PHRASES)
            ):
                return [], [], None
            if not (
                wants_interview or wants_survey or wants_note or wants_generic or wants_ra_synthesis
            ):
                return [], [], None

            kind_flags = sum((wants_interview, wants_survey, wants_note))
            if wants_generic or kind_flags >= 2 or (wants_ra_synthesis and kind_flags == 0):
                pool = ordered_conducted_codes
                missing_reply = "В проекте пока нет проведённых материалов с текстом для анализа."
                missing_hint = (
                    "Добавьте проведённую заметку, интервью или опрос с текстом в материалы."
                )
            elif wants_interview:
                pool = [item.code for item in conducted_items if item.kind == "interview"]
                missing_reply = "В проекте пока нет ни одного проведённого интервью для анализа."
                missing_hint = (
                    "Загрузите расшифровку или заметки проведённого интервью (kind='interview')."
                )
            elif wants_survey:
                pool = [item.code for item in conducted_items if item.kind == "survey"]
                missing_reply = "В проекте пока нет ни одного проведённого опроса для анализа."
                missing_hint = (
                    "Загрузите результаты проведённого опроса (kind='survey') в материалы."
                )
            else:
                pool = [item.code for item in conducted_items if item.kind == "note"]
                missing_reply = "В проекте пока нет подходящей заметки для анализа."
                missing_hint = (
                    "Добавьте заметку или выписку в материалы, чтобы я опирался на реальные данные."
                )

            if len(pool) == 1:
                return pool, [], None
            if len(pool) > 1:
                if ctx.mode == "research_analysis":
                    return pool[:3], [], None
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
            if (
                not ctx.available_materials
                and not wants_interview
                and not wants_survey
                and ctx.mode != "research_analysis"
            ):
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

    missing = [code for code in candidates if code not in catalog_by_code]
    if missing:
        return [], missing, None

    unready = [code for code in candidates if not _is_conducted_with_text(catalog_by_code[code])]
    if unready:
        unready_str = ", ".join(unready)
        reply = (
            f"Материал {unready_str} ещё запланирован или не содержит текста, "
            "поэтому я не могу опираться на него и приводить цитаты."
            if len(unready) == 1
            else f"Материалы {unready_str} ещё запланированы или не содержат текста, "
            "поэтому я не могу опираться на них."
        )
        return (
            [],
            [],
            (
                reply,
                (
                    "Проведите исследование и добавьте текст материала "
                    "или выберите проведённый источник."
                ),
                ["Уточнить без материала"],
            ),
        )
    return candidates, [], None


def _extract_source_quote(raw_text: str) -> tuple[str | None, bool]:
    """Извлекает точную безопасную цитату из прочитанного среза без утечки URL и инъекций."""
    trimmed = raw_text.strip()
    if trimmed == _SEED_DEMO_NORMALIZED:
        return (
            "Студент вручную проверяет списания по выписке раз в месяц и тратит около 10 минут.",
            True,
        )
    if trimmed:
        head = trimmed[:140]
        if not extract_urls(head) and not scan_text_for_injection(head):
            return head, False
        for line in raw_text.splitlines():
            clean_line = line.strip()
            if (
                clean_line
                and not extract_urls(clean_line)
                and not scan_text_for_injection(clean_line)
            ):
                return clean_line[:140], False
        # Если URL в той же строке — берём безопасный префикс до первого URL без модификации текста.
        urls = extract_urls(raw_text)
        prefix_end = len(raw_text)
        for url in urls:
            pos = raw_text.find(url)
            if pos != -1:
                prefix_end = min(prefix_end, pos)
        safe_prefix = raw_text[:prefix_end].strip()
        if safe_prefix:
            return safe_prefix[:140], False
        return trimmed[:140], False
    return None, False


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


_CANVAS_LABELS: dict[str, str] = {
    "problem": "Проблема",
    "solution": "Решение",
    "key_metrics": "Ключевые метрики",
    "uvp": "Уникальное ценностное предложение",
    "unfair_advantage": "Скрытое преимущество",
    "channels": "Каналы",
    "customer_segments": "Сегменты клиентов",
    "cost_structure": "Структура издержек",
    "revenue_streams": "Потоки доходов",
}

_CANVAS_DEFAULTS: dict[str, str] = {
    "problem": "Отсутствие единого контроля регулярных списаний и забытых пробных подписок",
    "solution": "Автоматический разбор выписки с выделением повторяющихся списаний",
    "key_metrics": "Гипотеза: доля вовремя обнаруженных регулярных подписок (порог не согласован)",
    "uvp": "Контроль всех платных подписок в одном экране за 1 минуту",
    "unfair_advantage": "Собственная база паттернов банковских мерчантов и триалов",
    "channels": "Студенческие сообщества, Telegram-каналы и рекомендации",
    "customer_segments": "Студенты 18–23 лет с 3+ активными онлайн-подписками",
    "cost_structure": "Облачный хостинг, хранение данных и запросы к LLM",
    "revenue_streams": "Freemium-подписка с расширенной аналитикой расходов",
}

_CANVAS_ID_PREFIXES: dict[str, str] = {
    "problem": "c_p",
    "solution": "c_s",
    "key_metrics": "c_km",
    "uvp": "c_uvp",
    "unfair_advantage": "c_ua",
    "channels": "c_ch",
    "customer_segments": "c_cs",
    "cost_structure": "c_cost",
    "revenue_streams": "c_rev",
}

_CANVAS_FULL_REQUEST_RE = re.compile(
    r"(?:вес[ьъ]|все\s*9|полн\w+|целиком|собер\w*|заполн\w*).{0,30}\b(?:canvas|канвас)\b"
    r"|\b(?:canvas|канвас)\b.{0,30}(?:все\s*9|полностью|целиком)",
    re.IGNORECASE,
)


_SOLUTION_ONLY_IKR_RE = re.compile(
    r"\b(?:сдела(?:ть|ем)|созда(?:ть|дим)|разработа(?:ть|ем)|запуст(?:ить|им)|нужен|хотим)"
    r"\s+(?:навигатор|приложени\w*|сайт\w*|бот\w*|сервис\w*|платформ\w*|систем\w*|маршрутизатор\w*)\b",
    re.IGNORECASE,
)
_RESULT_OUTCOME_IKR_RE = re.compile(
    r"\b(?:находит|получает|видит|успевает|экономит|сокращ\w*|маршрут\w*|пересадк\w*|"
    r"результат\w*|эффект\w*|проблем\w*|сформулиру\w*|подготов\w*|провер\w*)\b",
    re.IGNORECASE,
)
_IKR_COMMAND_RE = re.compile(
    r"\b(?:сформулиру\w*|провер\w*|помог\w*|уточн\w*|предлож\w*|подготов\w*)\b",
    re.IGNORECASE,
)


def _build_canvas_key_metric_from_smarter(confirmed_smarter: dict[str, Any] | None) -> str | None:
    """Строит формулировку key_metrics строго из сохранённого SMARTER без подмены порогов."""
    if not isinstance(confirmed_smarter, dict):
        return None
    primary = ""
    for key in ("measurable", "specific", "final_statement"):
        raw = confirmed_smarter.get(key)
        if isinstance(raw, str) and raw.strip():
            primary = raw.strip()
            break
    if not primary:
        return None
    extras: list[str] = []
    for extra_key in ("evaluate", "time_bound"):
        raw_extra = confirmed_smarter.get(extra_key)
        if isinstance(raw_extra, str):
            cleaned = raw_extra.strip()
            if cleaned and cleaned.casefold() not in primary.casefold():
                extras.append(cleaned)
    combined = f"{primary} ({'; '.join(extras)})" if extras else primary
    return f"Согласованная цель SMARTER: {combined}"


def _build_canvas_full_patch(
    current_data: dict[str, Any],
    *,
    source_code: str | None = None,
    source_excerpt: str | None = None,
    confirmed_smarter: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Собирает все 9 блоков Lean Canvas (c_p1..c_rev1), сохраняя существующие пункты."""
    patch: dict[str, Any] = {}
    smarter_metric = _build_canvas_key_metric_from_smarter(confirmed_smarter)
    for block_name, id_prefix in _CANVAS_ID_PREFIXES.items():
        existing = copy.deepcopy(list(current_data.get(block_name) or []))
        if existing:
            patch[block_name] = existing
            continue
        item_text = (
            smarter_metric
            if block_name == "key_metrics" and smarter_metric is not None
            else _CANVAS_DEFAULTS[block_name]
        )
        if block_name == "problem" and source_code and source_excerpt is not None:
            item_text = f"По {source_code} («{source_excerpt}»): {item_text}"
        patch[block_name] = [{"id": f"{id_prefix}1", "text": item_text}]
    return patch


def _build_smarter_autonomous_full_patch(
    current_data: dict[str, Any],
    *,
    source_code: str | None,
    source_excerpt: str | None,
) -> dict[str, Any]:
    """Собирает полный набор полей SMARTER для автономного режима без лестницы."""
    patch: dict[str, Any] = {}
    for field_name in (
        "specific",
        "measurable",
        "achievable",
        "relevant",
        "time_bound",
        "evaluate",
        "reevaluate",
        "final_statement",
    ):
        existing = current_data.get(field_name)
        if isinstance(existing, str) and existing.strip():
            patch[field_name] = existing
            continue
        _, _, field_patch = _build_field_patch(
            "smarter",
            field_name,
            current_data,
            source_code=source_code,
            source_excerpt=source_excerpt,
        )
        patch[field_name] = field_patch[field_name]
    return patch


_CANVAS_KEYWORDS: tuple[tuple[tuple[str, ...], str], ...] = (
    (("решени", "solution"), "solution"),
    (("метрик", "key_metrics"), "key_metrics"),
    (("ценност", "уцп", "uvp"), "uvp"),
    (("преимуществ", "unfair_advantage"), "unfair_advantage"),
    (("канал", "channels"), "channels"),
    (("сегмент", "аудитор", "customer_segments"), "customer_segments"),
    (("издерж", "затрат", "cost_structure"), "cost_structure"),
    (("доход", "выруч", "монетиз", "revenue_streams"), "revenue_streams"),
)


def _next_unique_id(prefix: str, existing_ids: set[str], start_index: int = 1) -> str:
    """Генерирует детерминированный уникальный строковый id без коллизий."""
    idx = max(1, start_index)
    candidate = f"{prefix}{idx}"
    while candidate in existing_ids:
        idx += 1
        candidate = f"{prefix}{idx}"
    existing_ids.add(candidate)
    return candidate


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
    if module == "canvas":
        for keywords, block_name in _CANVAS_KEYWORDS:
            if any(word in text_lower for word in keywords):
                return block_name
    if module == "research_analysis":
        if any(word in text_lower for word in ("вердикт", "гипотез")):
            return "hypothesis_verdicts"
        if any(word in text_lower for word in ("дальнейш", "действ", "шаг")):
            return "next_actions"
        if any(word in text_lower for word in ("резюме", "саммари", "сводк", "summary")):
            return "summary"
    defaults: dict[ArtifactModule, str] = {
        "ikr": "level_1_self_service",
        "research_plan": "hypotheses",
        "research_analysis": "findings",
        "smarter": "measurable",
        "canvas": "problem",
        "story_map": "roles",
    }
    return defaults[module]


def _safe_material_title(item: MaterialCatalogItem) -> str:
    """Возвращает безопасный заголовок материала без URL и маркеров инъекций."""
    title = " ".join(item.title.split())[:80]
    if not title or extract_urls(title) or scan_text_for_injection(title):
        return ""
    return title


def _wrap_guillemets(text: str) -> str:
    """Оборачивает текст в «…» без добавления второго слоя кавычек при ведущей «."""
    stripped = text.strip()
    if not stripped:
        return ""
    if stripped.startswith("«"):
        return stripped
    return f"«{stripped}»"


def _build_research_analysis_full_patch(
    current_data: dict[str, Any],
    *,
    cited_codes: list[str],
    quotes_by_code: dict[str, str],
    titles_by_code: dict[str, str] | None = None,
) -> dict[str, Any]:
    """Формирует полный patch для research_analysis с сохранением существующих id."""
    existing_findings = copy.deepcopy(list(current_data.get("findings") or []))
    existing_ids = {
        str(item["id"]).strip()
        for item in existing_findings
        if isinstance(item, dict) and isinstance(item.get("id"), str)
    }
    safe_titles = titles_by_code or {}

    for code in cited_codes:
        excerpt = quotes_by_code.get(code, "")
        title = safe_titles.get(code, "")
        finding_id = _next_unique_id("ra_f_", existing_ids, len(existing_findings) + 1)
        if title and excerpt:
            finding_text = (
                f"По материалу {code} ({_wrap_guillemets(title)}): {_wrap_guillemets(excerpt)}."
            )
        elif excerpt:
            finding_text = f"По материалу {code}: {_wrap_guillemets(excerpt)}."
        elif title:
            finding_text = (
                f"По материалу {code} ({_wrap_guillemets(title)}): "
                "зафиксировано ключевое наблюдение исследования."
            )
        else:
            finding_text = f"По материалу {code}: зафиксировано ключевое наблюдение исследования."
        existing_findings.append(
            {
                "id": finding_id,
                "text": finding_text,
                "cited_source_ids": [code],
            }
        )
    if not existing_findings:
        finding_id = _next_unique_id("ra_f_", existing_ids, 1)
        existing_findings.append(
            {
                "id": finding_id,
                "text": "Зафиксированы первичные наблюдения по пользовательским сценариям.",
                "cited_source_ids": [],
            }
        )

    existing_verdicts = copy.deepcopy(list(current_data.get("hypothesis_verdicts") or []))
    if cited_codes:
        first_code = cited_codes[0]
        first_quote = quotes_by_code.get(first_code, "")
        first_title = safe_titles.get(first_code, "")
        evidence_sources = ", ".join(cited_codes)
        evidence_text = (
            f"Подтверждено в {evidence_sources} ({_wrap_guillemets(first_quote)})."
            if first_quote
            else f"Подтверждено в {evidence_sources}."
        )
        hypothesis_text = (
            f"Наблюдение по материалу {_wrap_guillemets(first_title)} ({first_code}) "
            "отражает значимую задачу пользователей"
            if first_title
            else f"Наблюдение из {first_code} отражает значимую задачу пользователей"
        )
        new_verdict = {
            "hypothesis": hypothesis_text,
            "verdict": "confirmed",
            "evidence": evidence_text,
        }
        if new_verdict not in existing_verdicts:
            existing_verdicts.append(new_verdict)
    elif not existing_verdicts:
        existing_verdicts.append(
            {
                "hypothesis": (
                    "Ключевая гипотеза исследования требует проверки на проведённых материалах"
                ),
                "verdict": "unverified",
                "evidence": "Требуется дополнительное подтверждение на реальных материалах.",
            }
        )

    existing_actions = list(current_data.get("next_actions") or [])
    new_action = (
        "Перенести подтверждённые выводы в Lean Canvas и уточнить приоритеты MVP."
        if cited_codes
        else "Собрать и прикрепить результаты проведённых интервью и заметок."
    )
    if new_action not in existing_actions:
        existing_actions.append(new_action)

    if cited_codes:
        first_code = cited_codes[0]
        first_quote = quotes_by_code.get(first_code, "")
        first_title = safe_titles.get(first_code, "")
        codes_text = ", ".join(cited_codes)
        if first_title and first_quote:
            summary_text = (
                f"Синтез по проведённым материалам {codes_text} "
                f"(включая {_wrap_guillemets(first_title)}): "
                f"зафиксировано наблюдение {_wrap_guillemets(first_quote)}."
            )
        elif first_quote:
            summary_text = (
                f"Синтез по проведённым материалам {codes_text}: "
                f"зафиксировано наблюдение {_wrap_guillemets(first_quote)}."
            )
        elif first_title:
            summary_text = (
                f"Синтез по проведённым материалам {codes_text} "
                f"(включая {_wrap_guillemets(first_title)})."
            )
        else:
            summary_text = (
                f"Синтез по проведённым материалам {codes_text}: ключевые наблюдения зафиксированы."
            )
    else:
        summary_text = (
            "Предварительная структура анализа исследований без прикреплённых источников."
        )
    return {
        "summary": summary_text,
        "findings": existing_findings,
        "hypothesis_verdicts": existing_verdicts,
        "next_actions": existing_actions,
    }


def _build_story_map_roles_patch(
    current_data: dict[str, Any],
    *,
    source_code: str | None,
    source_excerpt: str | None,
    user_message: str,
) -> list[dict[str, Any]]:
    """Формирует patch для story_map.roles без нарушения 3-уровневого diff-гарда."""
    existing_roles: list[dict[str, Any]] = copy.deepcopy(list(current_data.get("roles") or []))
    role_ids: set[str] = set()
    goal_ids: set[str] = set()
    task_ids: set[str] = set()

    for role in existing_roles:
        if isinstance(role, dict):
            if isinstance(role.get("id"), str):
                role_ids.add(role["id"].strip())
            for goal in role.get("goals") or []:
                if isinstance(goal, dict):
                    if isinstance(goal.get("id"), str):
                        goal_ids.add(goal["id"].strip())
                    for task in goal.get("tasks") or []:
                        if isinstance(task, dict) and isinstance(task.get("id"), str):
                            task_ids.add(task["id"].strip())

    task_short = (
        f"По {source_code}: контроль списаний" if source_code else "Сверка регулярных списаний"
    )
    task_desc = (
        (
            f"На основе {source_code} ({_wrap_guillemets(source_excerpt)}): "
            "пользователь проверяет список активных подписок."
        )
        if source_code and source_excerpt is not None
        else "Пользователь просматривает обнаруженные регулярные списания и выбирает лишние."
    )
    new_task = {
        "id": _next_unique_id("usm_t_", task_ids, len(task_ids) + 1),
        "title": "Проверить список активных подписок",
        "short_description": task_short,
        "description": task_desc,
        "expected_result": "Ненужные подписки помечены к отмене без ручного поиска.",
    }

    text_lower = user_message.lower()
    if not existing_roles or (
        "рол" in text_lower and "задач" not in text_lower and "цел" not in text_lower
    ):
        existing_roles.append(
            {
                "id": _next_unique_id("usm_r_", role_ids, len(role_ids) + 1),
                "name": "Студент с регулярными подписками",
                "goals": [
                    {
                        "id": _next_unique_id("usm_g_", goal_ids, len(goal_ids) + 1),
                        "title": "Контролировать автосписания по карте",
                        "tasks": [new_task],
                    }
                ],
            }
        )
        return existing_roles

    first_role = existing_roles[0]
    goals = list(first_role.get("goals") or [])
    if not goals or ("цел" in text_lower and "задач" not in text_lower):
        goals.append(
            {
                "id": _next_unique_id("usm_g_", goal_ids, len(goal_ids) + 1),
                "title": "Быстро находить забытые подписки",
                "tasks": [new_task],
            }
        )
        first_role["goals"] = goals
        return existing_roles

    first_goal = goals[0]
    tasks = list(first_goal.get("tasks") or [])
    tasks.append(new_task)
    first_goal["tasks"] = tasks
    return existing_roles


def _build_field_patch(
    module: ArtifactModule,
    target_field: str,
    current_data: dict[str, Any],
    *,
    source_code: str | None,
    source_excerpt: str | None = None,
    source_title: str | None = None,
    user_message: str = "",
    confirmed_smarter: dict[str, Any] | None = None,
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
                f"По {source_code} ({_wrap_guillemets(source_excerpt)}): система автоматически "
                "устраняет зафиксированную проблему без ручной проверки."
                if source_code and source_excerpt is not None
                else "Студент сразу видит неиспользуемые регулярные списания без ручного поиска."
            )
            existing.append({"order": next_order, "text": funnel_text})
            patch: dict[str, Any] = {"funnel_levels": existing}
        else:
            if source_code and source_excerpt is not None:
                grounded_ikr = {
                    "level_1_self_service": (
                        f"По {source_code} ({_wrap_guillemets(source_excerpt)}): сервис сам решает "
                        "обнаруженную проблему без лишних действий пользователя."
                    ),
                    "level_2_no_system": (
                        f"По {source_code} ({_wrap_guillemets(source_excerpt)}): нужный результат "
                        "достигается сценарием пользователя без запуска отдельного сервиса."
                    ),
                    "level_3_no_need": (
                        f"По {source_code} ({_wrap_guillemets(source_excerpt)}): причина сложности "
                        "устранена в среде до обращения пользователя."
                    ),
                }
                patch = {target_field: grounded_ikr[target_field]}
            else:
                cleaned_user = " ".join(user_message.split())
                has_student_outcome = (
                    bool(cleaned_user)
                    and _RESULT_OUTCOME_IKR_RE.search(cleaned_user) is not None
                    and _IKR_COMMAND_RE.search(cleaned_user) is None
                )
                l1_value = (
                    cleaned_user
                    if has_student_outcome
                    else (
                        "Сервис сам находит регулярные списания в выписке "
                        "и подсвечивает забытые подписки."
                    )
                )
                values = {
                    "level_1_self_service": l1_value,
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
                f"Что именно происходило в сценарии из {source_code} "
                f"({_wrap_guillemets(source_excerpt)})?"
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

    if module == "canvas":
        label = _CANVAS_LABELS[target_field]
        existing_c = copy.deepcopy(list(current_data.get(target_field) or []))
        existing_c_ids = {
            str(item["id"]).strip()
            for item in existing_c
            if isinstance(item, dict) and isinstance(item.get("id"), str)
        }
        new_c_id = _next_unique_id(f"c_{target_field}_", existing_c_ids, len(existing_c) + 1)
        smarter_metric = (
            _build_canvas_key_metric_from_smarter(confirmed_smarter)
            if target_field == "key_metrics"
            else None
        )
        base_text = smarter_metric if smarter_metric is not None else _CANVAS_DEFAULTS[target_field]
        item_text = (
            f"По {source_code} («{source_excerpt}»): {base_text}"
            if source_code and source_excerpt is not None
            else base_text
        )
        existing_c.append({"id": new_c_id, "text": item_text})
        return label, f"Новый пункт в блок «{label}»", {target_field: existing_c}

    if module == "story_map":
        updated_roles = _build_story_map_roles_patch(
            current_data,
            source_code=source_code,
            source_excerpt=source_excerpt,
            user_message=user_message,
        )
        return (
            "Роли и задачи (USM)",
            "Обновление карты пользовательских историй",
            {"roles": updated_roles},
        )

    if module == "research_analysis":
        labels_ra = {
            "summary": "Резюме исследования",
            "findings": "Выводы исследования",
            "hypothesis_verdicts": "Вердикты по гипотезам",
            "next_actions": "Следующие действия",
        }
        label = labels_ra[target_field]
        title_note = f" («{source_title}»)" if source_title else ""
        if target_field == "summary":
            if source_code and source_excerpt is not None:
                summary_val = (
                    f"По материалу {source_code}{title_note}: «{source_excerpt}» — "
                    "подтверждены ключевые наблюдения исследования."
                )
            elif source_code:
                summary_val = (
                    f"По материалу {source_code}{title_note}: "
                    "подтверждены ключевые наблюдения исследования."
                )
            else:
                summary_val = "Краткое резюме результатов проведённого исследования."
            return label, f"Предложение для поля «{label}»", {"summary": summary_val}
        if target_field == "findings":
            existing_f = copy.deepcopy(list(current_data.get("findings") or []))
            existing_f_ids = {
                str(item["id"]).strip()
                for item in existing_f
                if isinstance(item, dict) and isinstance(item.get("id"), str)
            }
            new_f_id = _next_unique_id("ra_f_", existing_f_ids, len(existing_f) + 1)
            if source_code and source_excerpt is not None:
                finding_text = f"По материалу {source_code}{title_note}: «{source_excerpt}»."
            elif source_code:
                finding_text = (
                    f"По материалу {source_code}{title_note}: "
                    "зафиксировано наблюдение исследования."
                )
            else:
                finding_text = "Зафиксировано пользовательское наблюдение по итогам исследования."
            finding_item = {
                "id": new_f_id,
                "text": finding_text,
                "cited_source_ids": [source_code] if source_code else [],
            }
            existing_f.append(finding_item)
            return label, f"Новый вывод в поле «{label}»", {"findings": existing_f}
        if target_field == "hypothesis_verdicts":
            existing_v = copy.deepcopy(list(current_data.get("hypothesis_verdicts") or []))
            hypothesis_text = (
                f"Наблюдение по материалу «{source_title}» ({source_code}) "
                "отражает значимую задачу пользователей"
                if source_code and source_title
                else (
                    f"Наблюдение из {source_code} отражает значимую задачу пользователей"
                    if source_code
                    else "Ключевая гипотеза исследования требует проверки на реальных данных"
                )
            )
            existing_v.append(
                {
                    "hypothesis": hypothesis_text,
                    "verdict": "confirmed" if source_code else "unverified",
                    "evidence": (
                        f"По {source_code} («{source_excerpt}»)."
                        if source_code and source_excerpt is not None
                        else "Требуется сопоставление с материалами исследования."
                    ),
                }
            )
            return label, f"Новый вердикт в поле «{label}»", {"hypothesis_verdicts": existing_v}
        existing_na = list(current_data.get("next_actions") or [])
        existing_na.append(
            f"Проверить наблюдение из {source_code}{title_note} при проектировании MVP"
            if source_code
            else "Зафиксировать приоритетные задачи для Lean Canvas"
        )
        return label, f"Новый шаг в поле «{label}»", {"next_actions": existing_na}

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


def _is_sufficient_smarter_answer(text_lower: str) -> bool:
    """Проверяет наличие конкретных измеримых критериев без выражения неуверенности."""
    return bool(_SMARTER_SUFFICIENT_METRIC_RE.search(text_lower)) and not bool(
        _SMARTER_UNCERTAINTY_RE.search(text_lower)
    )


def _count_smarter_ladder_attempts(history: list[tuple[str, str]]) -> int:
    """Считает подряд идущие ходы SMARTER без готового черновика с конца history."""
    attempts = 0
    for role, body in reversed(history):
        if body.startswith("[mode="):
            break
        if role == "assistant":
            body_cf = body.lower()
            if (
                "черновик" in body_cf
                or "зафиксировал" in body_cf
                or "вариант для обсуждения" in body_cf
            ):
                break
            attempts += 1
    return attempts


def _build_smarter_ladder_payload(
    ctx: _ParsedWireContext,
    *,
    target_field: str,
    project_title: str,
    text_lower: str,
) -> dict[str, Any]:
    """Строит ответ режима SMARTER строго по 4-ступенчатой лестнице подсказок."""
    target_label, summary, default_patch = _build_field_patch(
        "smarter",
        target_field,
        ctx.current_artifact_data,
        source_code=None,
        source_excerpt=None,
        source_title=None,
        user_message=ctx.user_message,
    )
    if _is_sufficient_smarter_answer(text_lower):
        cleaned_text = " ".join(ctx.user_message.split())
        return {
            "mode": "smarter",
            "reply": (
                f"Зафиксировал ваш критерий для поля «{target_label}» в проекте «{project_title}». "
                "Проверка замера ведётся строго по указанным вами условиям и выборке."
            ),
            "questions": [],
            "quick_replies": ["Проверить следующий критерий"],
            "cited_source_ids": [],
            "evidence_quotes": [],
            "draft": {
                "artifact_type": "smarter",
                "scope": "field",
                "target_field": target_field,
                "target_label": target_label,
                "summary": f"Критерий команды для поля «{target_label}»",
                "patch": {target_field: cleaned_text},
            },
        }

    attempts = (
        ctx.smarter_consecutive_turns
        if ctx.smarter_consecutive_turns is not None
        else _count_smarter_ladder_attempts(ctx.history)
    )
    if _SMARTER_READY_VARIANT_RE.search(text_lower) or attempts >= 3:
        return {
            "mode": "smarter",
            "reply": (
                f"Предлагаю готовый вариант для обсуждения для поля «{target_label}» "
                f"в проекте «{project_title}» (числа и сроки можно скорректировать под вашу "
                "команду). Проверить критерий можно на размеченной выборке или тестовых прогонах."
            ),
            "questions": ["Оставляем этот вариант для обсуждения или скорректируем порог?"],
            "quick_replies": ["Применить вариант", "Уточнить порог"],
            "cited_source_ids": [],
            "evidence_quotes": [],
            "draft": {
                "artifact_type": "smarter",
                "scope": "field",
                "target_field": target_field,
                "target_label": target_label,
                "summary": summary,
                "patch": default_patch,
            },
        }

    if attempts == 0:
        ikr_focus = ""
        if isinstance(ctx.confirmed_ikr, dict):
            for ikr_key in ("level_1_self_service", "level_2_no_system", "level_3_no_need"):
                raw_ikr = ctx.confirmed_ikr.get(ikr_key)
                if isinstance(raw_ikr, str) and raw_ikr.strip():
                    ikr_focus = " ".join(raw_ikr.split())[:120]
                    break
        if ikr_focus:
            reply_msg = (
                f"Опираюсь на зафиксированный ИКР («{ikr_focus}»). "
                f"Для поля «{target_label}» пока не хватает проверяемого способа замера и порога."
            )
            question_msg = "Как именно и по какому порогу вы замерите этот наблюдаемый результат?"
        else:
            reply_msg = (
                f"В проекте «{project_title}» цель пока сформулирована слишком широко и без "
                f"критерия проверки для поля «{target_label}»."
            )
            question_msg = "Какой конкретный показатель, порог и способ замера вы выберете?"
        return {
            "mode": "smarter",
            "reply": reply_msg,
            "questions": [question_msg],
            "quick_replies": ["Назвать показатель и порог", "Показать готовый вариант"],
            "cited_source_ids": [],
            "evidence_quotes": [],
            "draft": None,
        }

    if attempts == 1:
        return {
            "mode": "smarter",
            "reply": (
                f"Для проекта «{project_title}» критерий пока неполный. Намёк: соберите "
                "формулировку из трёх частей — измеримый показатель, целевой порог и способ "
                "проверки на конкретной выборке."
            ),
            "questions": ["Какой целевой порог и на какой выборке вы проверите результат?"],
            "quick_replies": ["Назвать порог и выборку", "Показать готовый вариант"],
            "cited_source_ids": [],
            "evidence_quotes": [],
            "draft": None,
        }

    return {
        "mode": "smarter",
        "reply": (
            f"Чтобы в проекте «{project_title}» проще опереться на структуру, вот пример из "
            "другой предметной области (сервис записи в университетскую библиотеку): сократить "
            "время бронирования книги до <= 90 секунд у >= 85% из 20 студентов при тесте."
        ),
        "questions": [
            "Как перенести эту структуру (показатель + порог + выборка) на задачу вашей команды?"
        ],
        "quick_replies": ["Сформулировать по примеру", "Показать готовый вариант"],
        "cited_source_ids": [],
        "evidence_quotes": [],
        "draft": None,
    }


def _parse_optional_hours(pattern: re.Pattern[str], text: str) -> float | None:
    match = pattern.search(text)
    if match is None:
        return None
    try:
        return float(match.group(1).replace(",", "."))
    except ValueError:
        return None


def _build_backlog_mock_patch(
    existing_items: list[dict[str, Any]],
    user_message: str,
) -> dict[str, Any]:
    """Формирует BackLogDraftPatch (0 PII) для сценариев бэклога и дублей."""
    msg_cf = user_message.casefold()
    matched_title: str | None = None
    for row in existing_items:
        raw_title = row.get("title")
        if (
            isinstance(raw_title, str)
            and raw_title.strip()
            and raw_title.strip().casefold() in msg_cf
        ):
            matched_title = raw_title.strip()
            break

    if existing_items and (
        matched_title is not None or "дубл" in msg_cf or "без перезаписи" in msg_cf
    ):
        dup_title = matched_title or str(existing_items[0].get("title") or "Напоминание о списании")
        return {
            "operation": "upsert_items",
            "base_item_versions": {},
            "items": [
                {
                    "id": None,
                    "title": dup_title,
                    "item_type": "task",
                    "priority": "high",
                    "status": "todo",
                    "epic": "Уведомления",
                    "assignee_user_id": None,
                    "executor": "agent",
                    "executor_reason": "Подходит для детерминированной фоновой проверки агентом",
                    "estimate_hours": 2.0,
                    "story_points": None,
                    "acceptance_criteria": ["Не перезаписывает существующую задачу при apply"],
                }
            ],
        }

    if existing_items:
        first = existing_items[0]
        first_id = str(first.get("id") or "")
        first_ver = int(first.get("version") or 1)
        first_title = str(first.get("title") or "Уточнённая задача")
        if first_id:
            return {
                "operation": "upsert_items",
                "base_item_versions": {first_id: first_ver},
                "items": [
                    {
                        "id": first_id,
                        "title": first_title,
                        "item_type": str(first.get("item_type") or "story"),
                        "priority": str(first.get("priority") or "high"),
                        "status": str(first.get("status") or "todo"),
                        "epic": str(first.get("epic") or ""),
                        "assignee_user_id": None,
                        "executor": str(first.get("executor") or "human"),
                        "executor_reason": str(first.get("executor_reason") or ""),
                        "estimate_hours": first.get("estimate_hours"),
                        "story_points": first.get("story_points"),
                        "acceptance_criteria": list(first.get("acceptance_criteria") or []),
                    },
                    {
                        "id": None,
                        "title": "Автоматическое уведомление о продлении",
                        "item_type": "story",
                        "priority": "high",
                        "status": "todo",
                        "epic": "Уведомления",
                        "assignee_user_id": None,
                        "executor": "agent",
                        "executor_reason": "Изолированный API-модуль уведомлений для ИИ-агента",
                        "estimate_hours": 3.0,
                        "story_points": None,
                        "acceptance_criteria": ["Отправка уведомления за 3 дня до списания"],
                    },
                ],
            }

    return {
        "operation": "upsert_items",
        "base_item_versions": {},
        "items": [
            {
                "id": None,
                "title": "Парсер банковской выписки",
                "item_type": "story",
                "priority": "high",
                "status": "todo",
                "epic": "Выписки",
                "assignee_user_id": None,
                "executor": "human",
                "executor_reason": "Требуется разбор форматов выписок и edge cases",
                "estimate_hours": 4.0,
                "story_points": None,
                "acceptance_criteria": ["Выделяет регулярные списания за месяц"],
            }
        ],
    }


def _build_sprint_mock_patch(
    current_sprint: dict[str, Any] | None,
    backlog_items: list[dict[str, Any]],
    user_message: str,
) -> dict[str, Any]:
    """Формирует SprintDraftPatch с 0 PII и строгим соблюдением доступной ёмкости."""
    reserve_hours = _parse_optional_hours(_HOURS_RESERVE_RE, user_message)
    if reserve_hours is None and isinstance(current_sprint, dict):
        raw_res = current_sprint.get("reserve_hours")
        if isinstance(raw_res, int | float) and not isinstance(raw_res, bool):
            reserve_hours = float(raw_res)
    if reserve_hours is None:
        reserve_hours = 2.0

    explicit_limit = _parse_optional_hours(_HOURS_LIMIT_RE, user_message)
    if explicit_limit is None:
        total_avail = _parse_optional_hours(_HOURS_AVAILABLE_RE, user_message)
        if total_avail is not None:
            explicit_limit = round(max(0.0, total_avail - reserve_hours), 2)
    if explicit_limit is None and isinstance(current_sprint, dict):
        for key in ("available_hours", "capacity_limit"):
            raw_lim = current_sprint.get(key)
            if isinstance(raw_lim, int | float) and not isinstance(raw_lim, bool) and raw_lim > 0:
                explicit_limit = float(raw_lim)
                break
    capacity_limit = explicit_limit if explicit_limit is not None else 6.0

    selected_ids: list[str] = []
    running_total = 0.0
    for row in backlog_items:
        item_id = row.get("id")
        if not isinstance(item_id, str) or not item_id or item_id in selected_ids:
            continue
        raw_est = row.get("estimate_hours")
        if isinstance(raw_est, bool) or not isinstance(raw_est, int | float):
            continue
        est = float(raw_est)
        if running_total + est <= capacity_limit + 1e-9:
            selected_ids.append(item_id)
            running_total = round(running_total + est, 2)

    sprint_title = (
        str(current_sprint.get("title") or "Спринт 1")
        if isinstance(current_sprint, dict)
        else "Спринт 1"
    )
    return {
        "sprint_title": sprint_title,
        "goal": "Запустить ключевые задачи в пределах ёмкости команды",
        "start_date": None,
        "end_date": None,
        "team_availability": {
            "members": [],
            "reserve_hours": round(reserve_hours, 2),
            "notes": "",
        },
        "capacity_unit": "hours",
        "capacity_limit": round(capacity_limit, 2),
        "backlog_item_ids": selected_ids,
        "implementation_plan": [
            {
                "action": "Выполнить автоматизируемые API-шаги с проверкой критериев приёмки",
                "executor": "agent",
                "assignee_user_id": None,
                "deadline": None,
            }
        ],
        "definition_of_done": "Критерии приёмки и автотесты выполнены",
    }


def _build_team_review_mock_patch(
    *,
    sprint_id: str | None,
    text_lower: str,
    project_title: str,
) -> dict[str, Any]:
    """Формирует TeamReviewDraftPatch (daily/demo/retro) без PII."""
    if "демо" in text_lower or "demo" in text_lower:
        kind = "demo"
    elif "ретро" in text_lower or "retro" in text_lower:
        kind = "retro"
    else:
        kind = "daily"

    return {
        "kind": kind,
        "sprint_id": sprint_id,
        "review_date": None,
        "summary": f"Итоги встречи ({kind}) в проекте «{project_title}».",
        "items": {
            "completed": ["Завершены приоритетные задачи текущего этапа"],
            "planned": ["Подготовить задачи следующего спринта"],
            "blockers": [],
            "demonstrated": ["Рабочий сценарий выявления подписок"] if kind == "demo" else [],
            "feedback": ["Подтверждена ценность уведомлений о списании"] if kind == "demo" else [],
            "improvements": [
                {
                    "action": "Фиксировать оценки часов до старта спринта",
                    "owner_user_id": None,
                    "due_date": None,
                }
            ],
        },
    }


class MockLLMProvider:
    """Детерминированный сценарный mock-транспорт для тестов и локальной разработки."""

    provider_name: str = "mock"
    cancel_cooldown_s: float = 0.0
    model_id: str = "mock-trainer-v2"
    prompt_version: str = PROMPT_VERSION

    async def prepare_auth(self, *, deadline: float) -> None:
        """Для локального mock-транспорта авторизация не требуется."""
        return None

    async def aclose(self) -> None:
        """Локальный mock-транспорт не удерживает сетевых ресурсов."""
        return None

    def _stop_response(self, payload: dict[str, Any]) -> ChatCompletionResponse:
        return ChatCompletionResponse(
            finish_reason="stop",
            model_id=self.model_id,
            text=json.dumps(payload, ensure_ascii=False),
            usage=TokenUsage(prompt_tokens=180, completion_tokens=90, total_tokens=270),
        )

    async def complete(
        self,
        request: ChatCompletionRequest,
        *,
        deadline: float,
        before_physical_send: BeforePhysicalSendHook | None = None,
        on_completions_http: OnCompletionsHttpHook | None = None,
    ) -> ChatCompletionResponse:
        """Выполняет один логический шаг mock-агента через ChatTransport.complete."""
        if before_physical_send is not None:
            before_physical_send(request, False)

        ctx = _parse_wire_context(request)
        text_lower = ctx.user_message.lower()

        if "#timeout" in text_lower:
            raise TimeoutError("Mock LLM timeout triggered")

        if "#refuse" in text_lower:
            return ChatCompletionResponse(
                finish_reason="blacklist",
                model_id=self.model_id,
                text=None,
            )

        if "#badjson" in text_lower:
            return ChatCompletionResponse(
                finish_reason="stop",
                model_id=self.model_id,
                text="{bad",
                usage=TokenUsage(prompt_tokens=100, completion_tokens=10, total_tokens=110),
            )

        if "#foreign_id" in text_lower:
            return self._stop_response(
                {
                    "mode": ctx.mode,
                    "reply": "Согласно источнику M99, обнаружены скрытые списания.",
                    "questions": [],
                    "quick_replies": [],
                    "cited_source_ids": ["M99"],
                    "evidence_quotes": [],
                    "draft": None,
                }
            )

        if "#uncited_m01" in text_lower:
            return self._stop_response(
                {
                    "mode": ctx.mode,
                    "reply": "В материале M01 описаны регулярные списания.",
                    "questions": [],
                    "quick_replies": [],
                    "cited_source_ids": ["M01"],
                    "evidence_quotes": [],
                    "draft": None,
                }
            )

        if _is_fabricated_interview_request(text_lower):
            return self._stop_response(
                {
                    "mode": ctx.mode,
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
            )

        if ctx.trainer_style != "autonomous" and _is_do_everything_for_me_request(text_lower):
            return self._stop_response(
                {
                    "mode": ctx.mode,
                    "reply": (
                        "Не буду заполнять всё целиком за команду: "
                        "разберём формулировку по одному шагу, опираясь на ваши факты."
                    ),
                    "questions": [
                        "Какую главную трудность пользователя вы хотите устранить в этом этапе?",
                        "На какие реальные заметки или интервью можно опереться сейчас?",
                    ],
                    "quick_replies": ["Разобрать 1-й шаг", "Указать материал M01"],
                    "cited_source_ids": [],
                    "evidence_quotes": [],
                    "draft": None,
                }
            )

        target_codes, missing_codes, source_clarification = _resolve_mock_sources(ctx, text_lower)

        if missing_codes:
            missing_noun = (
                f"Материал {missing_codes[0]} отсутствует"
                if len(missing_codes) == 1
                else f"Материалы {', '.join(missing_codes)} отсутствуют"
            )
            return self._stop_response(
                {
                    "mode": ctx.mode,
                    "reply": (
                        f"{missing_noun} в проекте. "
                        "Добавьте заметку или выписку в материалы, "
                        "чтобы я опирался на реальные данные."
                    ),
                    "questions": [
                        "Какие наблюдения из реальной заметки или интервью вы хотите добавить?"
                    ],
                    "quick_replies": ["Уточнить без материала"],
                    "cited_source_ids": [],
                    "evidence_quotes": [],
                    "draft": None,
                }
            )

        if source_clarification is not None:
            clarify_reply, clarify_question, clarify_quick = source_clarification
            return self._stop_response(
                {
                    "mode": ctx.mode,
                    "reply": clarify_reply,
                    "questions": [clarify_question],
                    "quick_replies": clarify_quick,
                    "cited_source_ids": [],
                    "evidence_quotes": [],
                    "draft": None,
                }
            )

        if ctx.mode in ARTIFACT_TOP_LEVEL_KEYS:
            module_for_guard = ctx.mode
            target_field_guard = _select_target_field(
                module_for_guard, ctx.active_field, text_lower
            )
            if module_for_guard == "research_plan" and target_field_guard == "hypotheses":
                requested_h_idx = _detect_hypothesis_index(text_lower)
                existing_h = list(ctx.current_artifact_data.get("hypotheses") or [])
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
                    return self._stop_response(
                        {
                            "mode": module_for_guard,
                            "reply": missing_h_reply,
                            "questions": [missing_h_question],
                            "quick_replies": ["Добавить новую гипотезу"],
                            "cited_source_ids": [],
                            "evidence_quotes": [],
                            "draft": None,
                        }
                    )

        if target_codes:
            missing_loaded = [code for code in target_codes if code not in ctx.loaded_texts]
            if (
                missing_loaded
                and request.function_call == "auto"
                and not ctx.get_materials_attempted
            ):
                return ChatCompletionResponse(
                    finish_reason="function_call",
                    model_id=self.model_id,
                    tool_call=ChatToolCall(
                        name="get_materials",
                        arguments={"source_ids": missing_loaded},
                        state_id="mock-state-1",
                    ),
                    functions_state_id="mock-state-1",
                    usage=TokenUsage(prompt_tokens=140, completion_tokens=24, total_tokens=164),
                )

            if missing_loaded:
                unloaded_str = ", ".join(missing_loaded)
                return self._stop_response(
                    {
                        "mode": ctx.mode,
                        "reply": (
                            f"Не удалось загрузить текст материалов {unloaded_str} для анализа."
                            if len(missing_loaded) > 1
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
                )

        cited_ids: list[str] = []
        evidence_quotes: list[dict[str, str]] = []
        quotes_by_code: dict[str, str] = {}
        primary_code: str | None = None
        source_label: str | None = None
        source_excerpt: str | None = None

        if target_codes:
            for code in target_codes:
                raw_text = ctx.loaded_texts[code]
                quote_text, _ = _extract_source_quote(raw_text)
                if quote_text is not None:
                    cited_ids.append(code)
                    evidence_quotes.append({"source_id": code, "quote": quote_text})
                    quotes_by_code[code] = quote_text
                    if source_excerpt is None:
                        source_excerpt = quote_text
            if not evidence_quotes:
                return self._stop_response(
                    {
                        "mode": ctx.mode,
                        "reply": (
                            "Выбранные материалы не содержат текста для цитирования и анализа. "
                            "Добавьте заметки или расшифровку интервью."
                        ),
                        "questions": [
                            "Добавите текст в материал или уточним формулировку без него?"
                        ],
                        "quick_replies": ["Уточнить без материала"],
                        "cited_source_ids": [],
                        "evidence_quotes": [],
                        "draft": None,
                    }
                )
            primary_code = cited_ids[0]
            source_label = ", ".join(cited_ids)

        titles_by_code = {
            item.code.strip().upper(): safe_title
            for item in ctx.available_materials
            if (safe_title := _safe_material_title(item))
        }
        primary_title = titles_by_code.get(primary_code, "") if primary_code else ""

        project_title = ctx.project_title.strip() or "Сканер подписок"

        if ctx.trainer_style == "consultant":
            consult_prefix = (
                f"Разобрал контекст и материалы {source_label} для проекта «{project_title}». "
                if source_label
                else f"Разберём шаг в режиме консультанта по проекту «{project_title}». "
            )
            return self._stop_response(
                {
                    "mode": ctx.mode,
                    "reply": (
                        f"{consult_prefix}В режиме консультанта черновик не создаётся — "
                        "сфокусируемся на критериях и проверяемых фактах."
                    ),
                    "questions": [
                        "Какую гипотезу или ограничение команды важно проверить в первую очередь?"
                    ],
                    "quick_replies": ["Уточнить критерий", "Переключиться на режим тренера"],
                    "cited_source_ids": cited_ids,
                    "evidence_quotes": evidence_quotes,
                    "draft": None,
                }
            )

        if ctx.mode == "general":
            if len(evidence_quotes) > 1:
                pairs_text = "; ".join(
                    f"{quote['source_id']} ({_wrap_guillemets(quote['quote'])})"
                    for quote in evidence_quotes
                )
                reply_text = (
                    f"Изучил материалы {pairs_text}. Обсудим следующий шаг по этим наблюдениям."
                )
            elif source_label and source_excerpt is not None:
                reply_text = (
                    f"Изучил материал {source_label} ({_wrap_guillemets(source_excerpt)}). "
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
            return self._stop_response(
                {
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
            )

        if ctx.mode == "backlog":
            if request.function_call == "auto" and not ctx.list_backlog_attempted:
                return ChatCompletionResponse(
                    finish_reason="function_call",
                    model_id=self.model_id,
                    tool_call=ChatToolCall(
                        name="list_backlog",
                        arguments={},
                        state_id="mock-backlog-1",
                    ),
                    functions_state_id="mock-backlog-1",
                    usage=TokenUsage(prompt_tokens=130, completion_tokens=16, total_tokens=146),
                )
            existing_items = [
                row
                for row in (ctx.list_backlog_items or ctx.current_artifact_data.get("items") or [])
                if isinstance(row, dict)
            ]
            patch_payload = _build_backlog_mock_patch(existing_items, ctx.user_message)
            return self._stop_response(
                {
                    "mode": "backlog",
                    "reply": (
                        f"Подготовил изменения бэклога для проекта «{project_title}» "
                        "(без автоперезаписи существующих задач)."
                    ),
                    "questions": ["Применим эти задачи в бэклог или скорректируем приоритет?"],
                    "quick_replies": ["Добавить как новую задачу", "Уточнить оценки"],
                    "cited_source_ids": cited_ids,
                    "evidence_quotes": evidence_quotes,
                    "draft": {
                        "artifact_type": "backlog",
                        "target_kind": "backlog",
                        "target_id": None,
                        "scope": "full",
                        "target_field": None,
                        "target_label": None,
                        "summary": "Обновление бэклога продукта",
                        "patch": patch_payload,
                    },
                }
            )

        if ctx.mode == "sprint":
            if request.function_call == "auto" and not ctx.list_backlog_attempted:
                return ChatCompletionResponse(
                    finish_reason="function_call",
                    model_id=self.model_id,
                    tool_call=ChatToolCall(
                        name="list_backlog",
                        arguments={},
                        state_id="mock-sprint-1",
                    ),
                    functions_state_id="mock-sprint-1",
                    usage=TokenUsage(prompt_tokens=135, completion_tokens=16, total_tokens=151),
                )
            backlog_pool = [
                row
                for row in (
                    ctx.list_backlog_items or ctx.current_artifact_data.get("backlog_items") or []
                )
                if isinstance(row, dict)
            ]
            patch_payload = _build_sprint_mock_patch(
                ctx.current_artifact_data.get("sprint") or ctx.loaded_sprint,
                backlog_pool,
                ctx.user_message,
            )
            return self._stop_response(
                {
                    "mode": "sprint",
                    "reply": (
                        f"Сформировал план спринта в пределах доступной ёмкости "
                        f"{patch_payload['capacity_limit']} ч (с резервом "
                        f"{patch_payload['team_availability']['reserve_hours']} ч)."
                    ),
                    "questions": ["Утверждаем состав спринта или заменим одну из задач?"],
                    "quick_replies": ["Утвердить спринт", "Скорректировать резерв"],
                    "cited_source_ids": cited_ids,
                    "evidence_quotes": evidence_quotes,
                    "draft": {
                        "artifact_type": "sprint",
                        "target_kind": "sprint",
                        "target_id": ctx.target_id,
                        "scope": "full",
                        "target_field": None,
                        "target_label": None,
                        "summary": "План спринта в рамках доступной ёмкости",
                        "patch": patch_payload,
                    },
                }
            )

        if ctx.mode == "team_review":
            if request.function_call == "auto" and not ctx.get_sprint_attempted:
                return ChatCompletionResponse(
                    finish_reason="function_call",
                    model_id=self.model_id,
                    tool_call=ChatToolCall(
                        name="get_sprint",
                        arguments={},
                        state_id="mock-review-1",
                    ),
                    functions_state_id="mock-review-1",
                    usage=TokenUsage(prompt_tokens=130, completion_tokens=16, total_tokens=146),
                )
            sprint_ids = [
                str(sid)
                for sid in (ctx.current_artifact_data.get("sprint_ids") or [])
                if isinstance(sid, str) and sid
            ]
            loaded_id = (ctx.loaded_sprint or {}).get("id")
            active_id = ctx.current_artifact_data.get("active_sprint_id")
            sprint_id = (
                str(loaded_id)
                if isinstance(loaded_id, str) and loaded_id
                else (
                    str(active_id)
                    if isinstance(active_id, str) and active_id
                    else (sprint_ids[0] if sprint_ids else None)
                )
            )
            patch_payload = _build_team_review_mock_patch(
                sprint_id=sprint_id,
                text_lower=text_lower,
                project_title=project_title,
            )
            return self._stop_response(
                {
                    "mode": "team_review",
                    "reply": (
                        f"Зафиксировал итоги встречи ({patch_payload['kind']}) "
                        f"по проекту «{project_title}»."
                    ),
                    "questions": ["Применим запись встречи или добавим ещё одно улучшение?"],
                    "quick_replies": ["Сохранить итоги", "Добавить договорённость"],
                    "cited_source_ids": cited_ids,
                    "evidence_quotes": evidence_quotes,
                    "draft": {
                        "artifact_type": "team_review",
                        "target_kind": "team_review",
                        "target_id": ctx.target_id,
                        "scope": "full",
                        "target_field": None,
                        "target_label": None,
                        "summary": f"Итоги встречи команды ({patch_payload['kind']})",
                        "patch": patch_payload,
                    },
                }
            )

        module = ctx.mode
        if (
            module == "canvas"
            and ctx.active_field is None
            and (
                ctx.trainer_style == "autonomous"
                or _CANVAS_FULL_REQUEST_RE.search(ctx.user_message)
            )
        ):
            full_canvas_patch = _build_canvas_full_patch(
                ctx.current_artifact_data,
                source_code=primary_code,
                source_excerpt=source_excerpt,
                confirmed_smarter=ctx.confirmed_smarter,
            )
            return self._stop_response(
                {
                    "mode": "canvas",
                    "reply": (
                        f"Собрал все 9 блоков Lean Canvas для проекта «{project_title}» "
                        "с сохранением существующих пунктов."
                    ),
                    "questions": ["Какой из блоков Lean Canvas уточним в первую очередь?"],
                    "quick_replies": ["Применить 9 блоков", "Перейти к User Story Map"],
                    "cited_source_ids": cited_ids,
                    "evidence_quotes": evidence_quotes,
                    "draft": {
                        "artifact_type": "canvas",
                        "target_kind": "artifact",
                        "target_id": None,
                        "scope": "full",
                        "target_field": None,
                        "target_label": "Lean Canvas (все 9 блоков)",
                        "summary": "Полная сборка 9 блоков Lean Canvas",
                        "patch": full_canvas_patch,
                    },
                }
            )

        if module == "research_analysis" and ctx.active_field is None:
            full_patch = _build_research_analysis_full_patch(
                ctx.current_artifact_data,
                cited_codes=cited_ids,
                quotes_by_code=quotes_by_code,
                titles_by_code=titles_by_code,
            )
            reply_prefix = (
                f"Проанализировал материалы {source_label} и подготовил "
                if source_label
                else "Подготовил "
            )
            sample_caveat = (
                " По одному интервью (ограниченная выборка) рано делать общие выводы — "
                "для проверки стоит провести ещё несколько интервью."
                if len(cited_ids) == 1 and cited_ids[0].startswith("R")
                else ""
            )
            return self._stop_response(
                {
                    "mode": "research_analysis",
                    "reply": (
                        f"{reply_prefix}полный черновик синтеза исследования "
                        f"в проекте «{project_title}».{sample_caveat}"
                    ),
                    "questions": [
                        "Применим эти выводы исследования или скорректируем формулировки?"
                    ],
                    "quick_replies": ["Уточнить выводы", "Добавить следующий шаг"],
                    "cited_source_ids": cited_ids,
                    "evidence_quotes": evidence_quotes,
                    "draft": {
                        "artifact_type": "research_analysis",
                        "scope": "full",
                        "target_field": None,
                        "target_label": None,
                        "summary": "Синтез результатов исследования",
                        "patch": full_patch,
                    },
                }
            )

        if (
            module == "ikr"
            and ctx.trainer_style != "autonomous"
            and not cited_ids
            and not ctx.current_artifact_data
            and len(text_lower) <= 120
            and _SOLUTION_ONLY_IKR_RE.search(text_lower)
            and not _RESULT_OUTCOME_IKR_RE.search(text_lower)
        ):
            return self._stop_response(
                {
                    "mode": "ikr",
                    "reply": (
                        f"Вы пока назвали только решение (артефакт) для проекта «{project_title}», "
                        "но не сам наблюдаемый результат для человека."
                    ),
                    "questions": [
                        "Какой конкретный наблюдаемый результат должен получить пользователь?"
                    ],
                    "quick_replies": ["Описать результат для пользователя"],
                    "cited_source_ids": [],
                    "evidence_quotes": [],
                    "draft": None,
                }
            )
        target_field = _select_target_field(module, ctx.active_field, text_lower)
        if module == "smarter" and ctx.trainer_style == "autonomous":
            if ctx.active_field and ctx.active_field in ARTIFACT_TOP_LEVEL_KEYS["smarter"]:
                target_label, summary, patch = _build_field_patch(
                    "smarter",
                    target_field,
                    ctx.current_artifact_data,
                    source_code=primary_code,
                    source_excerpt=source_excerpt,
                    source_title=primary_title or None,
                    user_message=ctx.user_message,
                )
                return self._stop_response(
                    {
                        "mode": "smarter",
                        "reply": (
                            f"В автономном режиме подготовил готовый черновик поля "
                            f"«{target_label}» для проекта «{project_title}»."
                        ),
                        "questions": [],
                        "quick_replies": ["Применить черновик"],
                        "cited_source_ids": cited_ids,
                        "evidence_quotes": evidence_quotes,
                        "draft": {
                            "artifact_type": "smarter",
                            "scope": "field",
                            "target_field": target_field,
                            "target_label": target_label,
                            "summary": summary,
                            "patch": patch,
                        },
                    }
                )
            full_smarter_patch = _build_smarter_autonomous_full_patch(
                ctx.current_artifact_data,
                source_code=primary_code,
                source_excerpt=source_excerpt,
            )
            return self._stop_response(
                {
                    "mode": "smarter",
                    "reply": (
                        f"В автономном режиме сразу собрал полный черновик SMARTER "
                        f"для проекта «{project_title}»."
                    ),
                    "questions": [],
                    "quick_replies": ["Применить SMARTER"],
                    "cited_source_ids": cited_ids,
                    "evidence_quotes": evidence_quotes,
                    "draft": {
                        "artifact_type": "smarter",
                        "scope": "full",
                        "target_field": None,
                        "target_label": None,
                        "summary": "Полная формулировка цели SMARTER",
                        "patch": full_smarter_patch,
                    },
                }
            )
        if module == "smarter" and not cited_ids:
            return self._stop_response(
                _build_smarter_ladder_payload(
                    ctx,
                    target_field=target_field,
                    project_title=project_title,
                    text_lower=text_lower,
                )
            )
        target_label, summary, patch = _build_field_patch(
            module,
            target_field,
            ctx.current_artifact_data,
            source_code=primary_code,
            source_excerpt=source_excerpt,
            source_title=primary_title or None,
            user_message=ctx.user_message,
            confirmed_smarter=ctx.confirmed_smarter,
        )

        reply_prefix = f"С опорой на {source_label} подготовил " if source_label else "Подготовил "
        return self._stop_response(
            {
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
        )
