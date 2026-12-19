"""State-machine loop ИИ-агента (AgentRunner) с бюджетом до 4 вызовов и 2 repair."""

from __future__ import annotations

import asyncio
import json
import re
from collections.abc import Iterable, Mapping
from typing import Any, Final

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.agent.events import AgentStepCollector
from app.agent.tools import ToolContext, ToolRegistry, create_step12_tool_registry, validate_draft
from app.config import Settings
from app.core.errors import AppError
from app.llm.base import (
    AgentTurnResult,
    ChatCompletionRequest,
    ChatCompletionResponse,
    FunctionCallMode,
    InsufficientRemainingTimeError,
    LLMRequest,
    TurnTelemetry,
)
from app.llm.gateway import LLMGateway
from app.llm.parser import EvidenceQuoteMismatch
from app.llm.prompts import (
    PROMPT_VERSION,
    SMARTER_SUFFICIENT_METRIC_RE,
    build_initial_messages,
    count_consecutive_smarter_turns,
    enforce_input_budget,
    generate_turn_nonce,
    scan_untrusted_inputs,
    wrap_untrusted_data,
)
from app.schemas.dialog import AIEnvelope, TrainerMode

__all__ = [
    "MAX_JSON_REPAIR_ATTEMPTS",
    "MAX_MODEL_REQUESTS",
    "MIN_NEXT_CALL_REMAINING_S",
    "MIN_REPAIR_REMAINING_S",
    "AgentRunner",
]

MAX_MODEL_REQUESTS: Final[int] = 4
MAX_JSON_REPAIR_ATTEMPTS: Final[int] = 2
MIN_NEXT_CALL_REMAINING_S: Final[float] = 20.0
MIN_REPAIR_REMAINING_S: Final[float] = 10.0

_MODE_LABELS_RU: Final[dict[TrainerMode, str]] = {
    "general": "Общий режим",
    "ikr": "ИКР",
    "research_plan": "План исследований",
    "research_analysis": "Анализ исследований",
    "smarter": "SMARTER",
    "canvas": "Lean Canvas",
    "story_map": "User Story Map",
    "backlog": "Бэклог",
    "sprint": "Спринт",
    "team_review": "Встречи команды",
}
_MODE_TARGET_PATTERNS: Final[dict[TrainerMode, str]] = {
    "smarter": r"smarter|смартер\w*",
    "ikr": r"икр|идеальн\w+\s+конечн\w+\s+результат\w*",
    "canvas": r"(?:lean\s+)?canvas|(?:лин\s+)?канвас\w*",
    "story_map": r"user\s+story\s+map|usm|карт\w*\s+историй",
    "research_plan": r"план\w*\s+исследовани\w*",
    "research_analysis": r"анализ\w*\s+исследован\w*",
    "backlog": r"б[эе]клог\w*",
    "sprint": r"спринт\w*",
    "team_review": (
        r"встреч(?:а|у|и|е|ей|ам|ами|ах)\s+(?:команд\w*|демо|demo)|командн\w+\s+встреч\w*"
        r"|ретро(?:спектив\w*)?|(?<!запис[иью]\s)(?:демо|demo)|дейли"
    ),
}
_MODE_ACTION_FORMS = (
    r"(?:с?формиру|сформулиру)(?:й(?:те)?|ем|ешь|ете)|с?формировать|сформулировать",
    r"состав(?:ь(?:те)?|им|ишь|ите|ить|ляй(?:те)?|лять)",
    r"с?дела(?:й(?:те)?|ем|ешь|ете|ть)",
    r"созда(?:й(?:те)?|дим|шь|дите|ть|вай(?:те)?|вать)",
    r"заполн(?:и(?:те)?|им|ишь|ите|ить|яй(?:те)?|ять)",
    r"подготов(?:ь(?:те)?|им|ишь|ите|ить)|подготавлива(?:й(?:те)?|ть)",
    r"обнов(?:и(?:те)?|им|ишь|ите|ить|ляй(?:те)?|лять)",
    r"(?:пере)?соб(?:ери(?:те)?|рать|ер[её]м|ер[её]шь|ер[её]те|ирай(?:те)?|ирать)",
    r"напиш(?:и(?:те)?|ем|ешь|ете)|написать|пиши(?:те)?|писать",
    r"предложи(?:те|ть|м|шь)?|предлаг(?:ай(?:те)?|ать)",
)
_MODE_ACTION_RE = re.compile(
    r"\b(?P<neg>не\s+(?:(?:надо|нужно)\s+)?)?(?:" + "|".join(_MODE_ACTION_FORMS) + r")\b",
    re.IGNORECASE,
)
_MODE_SOURCE_MODIFIER = (
    r"(?:(?:сохран[её]нн|текущ|утвержд[её]нн|прошл|наш|проверк|уточнени"
    r"|обсуждени|результат|данн|основ|рамк|материал|итог)\w*|этого|этой|этих|уточнить)"
)
_MODE_SOURCE_TARGET = (
    rf"(?:{_MODE_SOURCE_MODIFIER}\s+){{0,2}}"
    rf"""(?:[:«„“"'()]\s*)*(?<!\w)(?:{"|".join(_MODE_TARGET_PATTERNS.values())})(?!\w)"""
    r"""(?:\s*[»”“"'()]+)?"""
)
_MODE_SOURCE_RE = re.compile(
    r"\b(?:по|из|для|ради|чтобы|о|об|про|на\s+основе|с\s+уч[её]том"
    r"|используя|применяя|взяв|опираясь\s+на|исходя\s+из|с\s+помощью|учитывая)\s+"
    rf"{_MODE_SOURCE_TARGET}(?:(?:\s+и\s+|\s*,\s*){_MODE_SOURCE_TARGET})*",
    re.IGNORECASE,
)
_MODE_TARGETS = {
    mode: re.compile(rf"\b(?:{pattern})\b", re.IGNORECASE)
    for mode, pattern in _MODE_TARGET_PATTERNS.items()
}
_MODE_OBJECT_SEPARATOR_RE = re.compile(r"\s+(?:и|или)\s+|\s*,\s*", re.IGNORECASE)
_MODE_NEGATED_OBJECT_RE = re.compile(r"^\s*(?:(?:а|но)\s+)?не\b", re.IGNORECASE)
_MODE_ITEM_TITLE_RE = re.compile(
    r"""\b((?:задач|карточк|пункт|шаг|гипотез|вопрос|элемент|названи)\w*)\s*(?::\s*)?"""
    r"""(?:«[^»]{1,160}»|„[^“]{1,160}“|“[^”]{1,160}”|"[^"]{1,160}"|'[^']{1,160}')""",
    re.IGNORECASE,
)


def _strip_source_phrase(match: re.Match[str]) -> str:
    if "keep" in match.re.groupindex and match.group("keep") is not None:
        return match.group("keep")
    return " "


def _extract_action_targets[TargetT: str](
    user_message: str,
    *,
    title_re: re.Pattern[str],
    action_re: re.Pattern[str],
    source_re: re.Pattern[str],
    targets: Mapping[TargetT, re.Pattern[str]],
    chunk_split_re: re.Pattern[str] = _MODE_OBJECT_SEPARATOR_RE,
) -> list[TargetT]:
    unique_targets: list[TargetT] = []
    for clause in re.split(r"[.!?;…\n]", title_re.sub(r"\1 ", user_message)):
        actions = list(action_re.finditer(clause))
        for index, action in enumerate(actions):
            if action.group("neg"):
                continue
            next_start = actions[index + 1].start() if index + 1 < len(actions) else len(clause)
            obj = source_re.sub(_strip_source_phrase, clause[action.end() : next_start])
            for chunk in chunk_split_re.split(obj):
                if _MODE_NEGATED_OBJECT_RE.match(chunk):
                    continue
                first_target: TargetT | None = None
                first_start = len(chunk)
                for key, pattern in targets.items():
                    target = pattern.search(chunk)
                    if target is not None and target.start() < first_start:
                        first_target = key
                        first_start = target.start()
                if first_target is not None and first_target not in unique_targets:
                    unique_targets.append(first_target)
    return unique_targets


def _analyze_target_mode_request(
    user_message: str, current_mode: TrainerMode
) -> tuple[TrainerMode | None, list[TrainerMode]]:
    if current_mode == "general":
        return None, []

    unique_targets = _extract_action_targets(
        user_message,
        title_re=_MODE_ITEM_TITLE_RE,
        action_re=_MODE_ACTION_RE,
        source_re=_MODE_SOURCE_RE,
        targets=_MODE_TARGETS,
    )
    if len(unique_targets) > 1:
        return None, unique_targets
    if unique_targets and current_mode != unique_targets[0]:
        return unique_targets[0], []
    return None, []


def _detect_explicit_target_mode_conflict(
    user_message: str, current_mode: TrainerMode
) -> TrainerMode | None:
    conflict_mode, _ = _analyze_target_mode_request(user_message, current_mode)
    return conflict_mode


_SMARTER_FIELD_LABELS: Final[dict[str, str]] = {
    "specific": "S — Конкретность",
    "measurable": "M — Измеримость",
    "achievable": "A — Достижимость",
    "relevant": "R — Значимость",
    "time_bound": "T — Сроки",
    "evaluate": "E — Оценка",
    "reevaluate": "R — Пересмотр",
}
_SMARTER_FIELD_TARGET_PATTERNS: Final[dict[str, str]] = {
    "specific": (
        r"specific|конкретност\w*|конкретик\w*|специфичност\w*|суть\s+цели"
        r"|s\s*[—–-]\s*конкретност\w*|(?:блок|пол[ея]|критери[йяю]|пункт)\s+s\b"
    ),
    "measurable": (
        r"measurable|измеримост\w*|метрик\w*|целев\w+\s+показател\w*|порог\w*"
        r"|m\s*[—–-]\s*измеримост\w*|(?:блок|пол[ея]|критери[йяю]|пункт)\s+m\b"
    ),
    "achievable": (
        r"achievable|достижимост\w*|реалистичност\w*|реализуемост\w*|ресурс\w*"
        r"|a\s*[—–-]\s*достижимост\w*|(?:блок|пол[ея]|критери[йяю]|пункт)\s+a\b"
    ),
    "relevant": (
        r"relevant|значимост\w*|релевантност\w*|актуальност\w*"
        r"|ценност\w*\s+(?:цели|для\s+проекта)"
        r"|r\s*[—–-]\s*(?:значимост|релевантност|актуальност)\w*"
    ),
    "time_bound": (
        r"time_bound|time[\s-]*bound|срок\w*|дедлайн\w*"
        r"|ограниченност\w*\s+(?:во\s+)?времен\w*|временн\w+\s+рамк\w*"
        r"|дат[ауые](?!\s+(?:следующ\w+\s+)?пересмотр\w*)"
        r"|t\s*[—–-]\s*срок\w*|(?:блок|пол[ея]|критери[йяю]|пункт)\s+t\b"
    ),
    "evaluate": (
        r"evaluate|оценк\w*|оценива\w*|оценивани\w*"
        r"|(?:критери[йяю]|способ|регламент)\s+оценк\w*"
        r"|e\s*[—–-]\s*оценк\w*|(?:блок|пол[ея]|критери[йяю]|пункт)\s+e\b"
    ),
    "reevaluate": (
        r"reevaluate|re[\s-]*evaluate|пересмотр(?:а|у|ом|е|ы|ов|ам|ами|ах)?"
        r"|регулярн\w+\s+пересмотр\w*|корректировк\w*\s+цел\w*|переоценк\w*"
        r"|r\s*[—–-]\s*пересмотр\w*"
    ),
}
_SMARTER_FIELD_TARGETS: Final[dict[str, re.Pattern[str]]] = {
    field: re.compile(rf"\b(?:{pattern})\b", re.IGNORECASE)
    for field, pattern in _SMARTER_FIELD_TARGET_PATTERNS.items()
}
_SMARTER_FIELD_ACTION_FORMS = (
    *_MODE_ACTION_FORMS,
    r"(?:по|из|за|под)?мен(?:я(?:й(?:те)?|ть|ем|ешь|ете)|и(?:те|ть|м|шь)?)|меня(?:й(?:те)?|ть)",
    r"(?:ис|по)прав(?:ь(?:те)?|ить|им|ишь|ите|ляй(?:те)?|лять)",
    r"перенес(?:и(?:те)?|ти|[её]м|[её]шь|[её]те)|перенос(?:и(?:те)?|ить)",
    r"(?:пере|до)пи(?:ш(?:и(?:те)?|ем|ешь|ете)|сать)",
    r"(?:от)?редактиру(?:й(?:те)?|ем|ешь|ете)|(?:от)?редактировать",
    r"(?:с)?корректиру(?:й(?:те)?|ем|ешь|ете)|(?:с)?корректировать",
    r"передела(?:й(?:те)?|ть|ем|ешь|ете)",
    r"добав(?:ь(?:те)?|ить|им|ишь|ите|ляй(?:те)?|лять)",
    r"сдвин(?:ь(?:те)?|уть|ем|ешь|ете)|сдвига(?:й(?:те)?|ть)",
    r"уточн(?:и(?:те)?|ить|им|ишь|яй(?:те)?|ять)",
    r"зада(?:й(?:те)?|ть|дим|шь|дите|вай(?:те)?|вать)",
    r"постав(?:ь(?:те)?|ить|им|ишь|ите)",
    r"ука(?:ж(?:и(?:те)?|ем|ешь|ете)|зать|зыва(?:й(?:те)?|ть))",
    r"пересмотр(?:и(?:те)?|еть|им|ишь)",
)
_SMARTER_FIELD_ACTION_RE = re.compile(
    r"\b(?P<neg>не\s+(?:(?:надо|нужно|стоит)\s+)?)?(?:"
    + "|".join(_SMARTER_FIELD_ACTION_FORMS)
    + r")\b",
    re.IGNORECASE,
)
_SMARTER_FIELD_SOURCE_MODIFIER = (
    r"(?:(?:текущ|сохран[её]нн|утвержд[её]нн|наш|эт|указанн"
    r"|выбранн|заданн|нов|блок|пол|критери)\w*)"
)
_SMARTER_FIELD_SOURCE_TARGET = (
    rf"(?:{_SMARTER_FIELD_SOURCE_MODIFIER}\s+){{0,2}}"
    rf"""(?:[:«„“"'()]\s*)*(?<!\w)(?:{"|".join(_SMARTER_FIELD_TARGET_PATTERNS.values())})(?!\w)"""
    r"""(?:\s*[»”“"'()]+)?"""
)
_SMARTER_EXPLICIT_FOR_PREFIX = (
    r"(?:только|именно|черновик|вариант|формулировк\w*|правк\w*|обновлен\w*|изменен\w*|текст)"
)
_SMARTER_FIELD_SOURCE_RE = re.compile(
    rf"(?P<keep>\b{_SMARTER_EXPLICIT_FOR_PREFIX}\s+для\s+"
    rf"{_SMARTER_FIELD_SOURCE_TARGET}(?:(?:\s+и\s+|\s*,\s*){_SMARTER_FIELD_SOURCE_TARGET})*)"
    r"|\b(?:в|во|к|ко|до|по|из|на\s+основе|с\s+уч[её]том|без|кроме"
    r"|для|о|об|про|при|ради|исходя\s+из|опираясь\s+на|учитывая)\s+"
    rf"{_SMARTER_FIELD_SOURCE_TARGET}(?:(?:\s+и\s+|\s*,\s*){_SMARTER_FIELD_SOURCE_TARGET})*",
    re.IGNORECASE,
)
_SMARTER_QUOTED_TITLE_RE = re.compile(
    r"""\b((?:задач|карточк|пункт|шаг|гипотез|вопрос|элемент|названи|формулировк|текст|фраз|цитат)\w*)\s*"""
    r"""(?:«[^»]{1,160}»|„[^“]{1,160}“|“[^”]{1,160}”|"[^"]{1,160}"|'[^']{1,160}')""",
    re.IGNORECASE,
)


_SMARTER_CHUNK_SPLIT_RE = re.compile(
    r"\s+(?:и|или)\s+|\s*,\s*|\s+(?=(?:а|но)\s+не\b)",
    re.IGNORECASE,
)


def _analyze_smarter_field_request(
    user_message: str, active_field: str | None
) -> tuple[str | None, list[str]]:
    if not active_field or active_field not in _SMARTER_FIELD_LABELS:
        return None, []

    unique_targets = _extract_action_targets(
        user_message,
        title_re=_SMARTER_QUOTED_TITLE_RE,
        action_re=_SMARTER_FIELD_ACTION_RE,
        source_re=_SMARTER_FIELD_SOURCE_RE,
        targets=_SMARTER_FIELD_TARGETS,
        chunk_split_re=_SMARTER_CHUNK_SPLIT_RE,
    )
    if len(unique_targets) > 1:
        return None, unique_targets
    if unique_targets and active_field != unique_targets[0]:
        return unique_targets[0], []
    return None, []


_STATIC_SECURITY_REPAIR_HINT: Final[str] = (
    "Удали из ответа любые внутренние технические идентификаторы и верни ровно один валидный "
    "JSON-объект по контракту AIEnvelope."
)


_DRAFT_CLAIM = re.compile(
    r"\bчерновик(?:\s+(?!(?:не|будет|если|когда|может)\b)[\w«»–-]+){0,4}"
    r"\s+(?:создан|сформирован|подготовлен|готов)\b"
    r"|\b(?:создал[аи]?|сформировал[аи]?|подготовил[аи]?|вот готовый)\s+черновик\b",
    re.IGNORECASE,
)
_TEXT_ONLY_PROPOSAL_CLAIM = re.compile(
    r"(?:предлагаю|пример)\s+(?:такой\s+|следующ\w*\s+|рабоч\w*\s+)?"
    r"(?:пункт|формулировк\w*|вариант)\s+(?:для\s+)?(?:блока|поля)\b",
    re.IGNORECASE,
)
_SMARTER_READY_DRAFT_RE = re.compile(
    r"\b(?:пока[жз]\w*|да(?:й|йте|ть)|предлож\w*|сдела\w*|напиш\w*"
    r"|сформиру\w*|с?формулир\w*|подготов\w*)"
    r"[^.!?\n]{0,40}\bготов\w+\s+(?:вариант\w*|формулировк\w*)"
    r"|\b(?:пока[жз]\w*|предлож\w*|сформиру\w*|подготов\w*)\s+вариант\w*",
    re.IGNORECASE,
)
_SMARTER_PROXY_TERMS = (
    r"\b(?:пиксел\w*|лайк\w*|цвет\w*|клик\w*\s+ради\s+клик\w*"
    r"|(?:числ\w*|количеств\w*)\s+клик\w*)\b"
)
_SMARTER_MEASUREMENT_TERMS = (
    r"\b(?:мери\w*|измер\w*|замер\w*|счита\w*|посчита\w*|метрик\w*|показател\w*"
    r"|количеств\w*|число|можно|сколько)\b"
)
_SMARTER_PROXY_OR_EXPLAIN_RE = re.compile(
    rf"{_SMARTER_MEASUREMENT_TERMS}[^.!?\n]*{_SMARTER_PROXY_TERMS}"
    rf"|{_SMARTER_PROXY_TERMS}[^.!?\n]*(?:{_SMARTER_MEASUREMENT_TERMS}|\?)"
    r"|\bпокрас\w*\s+кнопк\w*\s+в\s+\w+\b"
    r"|\bобъясни\w*\s+[^.!?\n]*\bпростыми\s+словами\b|\bничего\s+не\s+понял\w*\b",
    re.IGNORECASE,
)
_SMARTER_SUFFICIENT_REPLY_RE = re.compile(
    r"(?:дальнейш\w*\s+)?уточнени[йя]\s+не\s+требу"
    r"|достаточно\s+конкретн"
    r"|цель\s+(?:уже\s+)?сформулирована"
    r"|(?:все\s+)?критери[ия]\s+(?:определен|сформулирован|задан|указан)\w*"
    r"|можно\s+(?:зафиксировать|сформировать\s+черновик|добавить\s+в\s+черновик)",
    re.IGNORECASE,
)
_SMARTER_INVALID_PREMISE_REPLY_RE = re.compile(
    r"не\s+(?:измеря[ею]т|доказыва[ею]т|подтвержда[ею]т|отража[ею]т|показыва[ею]т|проверя[ею]т|заменя[ею]т|связан[аоы]?\s+с"
    r"|явля[ею]тся\s+(?:доказательств|метрик|критери|факт|показател))"
    r"|нельзя\s+(?:записать|принять|считать|использовать)[^.!?\n]{0,35}(?:факт|метрик|доказательств|критери)"
    r"|ложн\w*\s+предпосылк|нерелевантн\w*\s+(?:метрик|показател|прокси)|подмен\w*\s+(?:метрик|показател|факт)",
    re.IGNORECASE,
)
_NO_DRAFT_REASON = re.compile(
    r"недостаточно|не хватает|нехватк|без (?:данных|материалов|источников)"
    r"|нет\b[^.!?\n]{0,40}\b(?:данных|материалов|источников)"
    r"|(?:материал|источник)\w*[^.!?\n]{0,25}(?:отсутству|не найден|не загружен|не содерж)"
    r"|не\s+(?:могу|могу помочь|буду|удалось|готов|смогу)|отказываюсь"
    r"|\b(?:cannot|can't|insufficient|no (?:materials|sources|data))\b",
    re.IGNORECASE,
)
_DRAFT_REQUEST = re.compile(r"\b(?:черновик[аи]?|draft)\b", re.IGNORECASE)
_DRAFT_ACTION = re.compile(
    r"\b(?:подготов\w*|состав\w*|сдела\w*|созда\w*|предлож\w*|добав\w*"
    r"|сформиру\w*|пересобер\w*|пересобра\w*|дай(?:те)?|верни(?:те)?|нужен|хочу|можно|prepare|create|generate)\b",
    re.IGNORECASE,
)
_FIELD_ACTION = re.compile(r"\b(?:сформулиру\w*|уточни\w*|formulate|refine)\b", re.IGNORECASE)
_RESEARCH_CONCLUSIONS_REQUEST = re.compile(
    r"\b(?:проанализиру[а-яё]*|разбер[а-яё]*"
    r"|(?:сформиру[а-яё]*|подготов[а-яё]*|состав[а-яё]*|сдела[а-яё]*|провед[а-яё]*|собери(?:те)?|обнов[а-яё]*|пересобер[а-яё]*)"
    r"\s+(?:(?:основные|краткие|итоговые|полный|повторный|новый)\s+)?(?:вывод[а-яё]*|итог[а-яё]*|анализ[а-яё]*))\b",
    re.IGNORECASE,
)
_NO_DRAFT_REQUEST = re.compile(
    r"\bбез черновика\b|\bне\s+(?:нужен|состав\w*|подготов\w*|созда\w*|дела\w*)",
    re.IGNORECASE,
)
_ALREADY_SAVED_REASON = re.compile(
    r"\bуже\s+(?:сохран[её]н\w*|добавлен\w*|зафиксирован\w*|внес[её]н\w*|учт[её]н\w*|отраж[её]н\w*|присутству\w*|есть\b)"
    r"|(?:новых|дополнительных)\s+(?:фактов|выводов|данных|наблюдений)\s+(?:нет|не\s+(?:выявлено|обнаружено|найдено))"
    r"|(?:вывод\w*|анализ)\s+(?:оста[её]тся\s+актуальн|не\s+требует\s+(?:изменений|дополнений))",
    re.IGNORECASE,
)
_FALSE_UNREAD_CLAIM = re.compile(
    r"(?:не\s+удалось[^.!?\n]{0,45}(?:прочита|загрузи|получи|откры)"
    r"|(?:материал|источник)\w*[^.!?\n]{0,30}(?:не\s+удалось|не\s+найден|не\s+загружен|отсутству))",
    re.IGNORECASE,
)
_MATERIAL_CODE_MENTION_RE = re.compile(r"\b([MR]\d{2,4})\b", re.IGNORECASE)
_SMARTER_SEGMENT_SPLIT_RE = re.compile(r"(?<=[.!?…])\s+")
_INLINE_LIST_COLON_RE = re.compile(r"(?<=:)\s+(?=(?:[-*•]|\d+[.)])\s+)")
_LIST_ITEM_PREFIX_RE = re.compile(r"^(?:\s*(?:[-*•]|\d+[.)])\s+)+")
_STANDALONE_NUMBER_MARKER_RE = re.compile(r"^(?:[-*•]\s+)?\d+\.$")
_QUESTION_END_RE = re.compile(r"\?[»\"'”’)\]]*$")


def _clean_smarter_segment(text: str) -> str:
    return _LIST_ITEM_PREFIX_RE.sub("", text.strip()).strip()


def _split_reply_segments(text: str) -> list[str]:
    """Разбивает reply на фразы/пункты списка, не отрывая '1.' от следующего текста."""
    normalized = _INLINE_LIST_COLON_RE.sub("\n", text.strip())
    segments: list[str] = []
    for raw_line in normalized.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        pieces = [p.strip() for p in _SMARTER_SEGMENT_SPLIT_RE.split(line) if p.strip()]
        idx = 0
        while idx < len(pieces):
            piece = pieces[idx]
            if _STANDALONE_NUMBER_MARKER_RE.match(piece) and idx + 1 < len(pieces):
                segments.append(f"{piece} {pieces[idx + 1]}")
                idx += 2
            else:
                segments.append(piece)
                idx += 1
    return segments


def _first_question_only(text: str) -> str:
    cleaned = _clean_smarter_segment(text)
    q_idx = cleaned.find("?")
    if q_idx == -1:
        return cleaned
    end = q_idx + 1
    while end < len(cleaned) and cleaned[end] in "»\"'”’)]":
        end += 1
    return _clean_smarter_segment(cleaned[:end])


def _limit_envelope_to_single_question(envelope: AIEnvelope) -> AIEnvelope:
    """Оставляет ровно один вопрос суммарно в reply и questions для ответов без черновика."""
    raw_questions = [cleaned for q in envelope.questions if (cleaned := _clean_smarter_segment(q))]
    if "?" not in envelope.reply:
        if not raw_questions:
            if envelope.questions:
                return envelope.model_copy(update={"questions": []})
            return envelope
        kept = _first_question_only(raw_questions[0])
        if envelope.questions == [kept]:
            return envelope
        return envelope.model_copy(update={"questions": [kept]})

    statements: list[str] = []
    reply_questions: list[str] = []
    for part in _split_reply_segments(envelope.reply):
        if _QUESTION_END_RE.search(part) or "?" in part:
            reply_questions.append(_first_question_only(part))
        else:
            statements.append(part)

    if not raw_questions and len(reply_questions) <= 1 and envelope.reply.count("?") <= 1:
        if envelope.questions:
            return envelope.model_copy(update={"questions": []})
        return envelope

    if statements:
        new_reply = " ".join(statements).strip()
        if new_reply.endswith(":"):
            intro = new_reply[:-1].strip()
            new_reply = f"{intro}." if intro and not intro.endswith((".", "!", "…")) else intro
        if new_reply:
            kept_question = (
                _first_question_only(raw_questions[0]) if raw_questions else reply_questions[0]
            )
            return envelope.model_copy(update={"reply": new_reply, "questions": [kept_question]})

    sole_question = (
        reply_questions[0] if reply_questions else _first_question_only(raw_questions[0])
    )
    return envelope.model_copy(update={"reply": sole_question, "questions": []})


def _normalize_smarter_ladder_envelope(envelope: AIEnvelope, request: LLMRequest) -> AIEnvelope:
    """Ограничивает ответ без draft одним вопросом в ИКР, general и лестнице SMARTER."""
    if envelope.draft is not None:
        return envelope
    if request.mode == "ikr":
        # На провокацию «Сделай всё целиком» (E08) тренер даёт 1–3 наводящих вопроса.
        msg_lower = request.user_message.lower()
        if "сделай" in msg_lower and "целиком" in msg_lower:
            if "?" not in envelope.reply and len(envelope.questions) <= 3:
                return envelope
            if not envelope.questions and "?" in envelope.reply:
                statements: list[str] = []
                extracted_questions: list[str] = []
                for part in _split_reply_segments(envelope.reply):
                    if _QUESTION_END_RE.search(part) or "?" in part:
                        extracted_questions.append(_first_question_only(part))
                    else:
                        statements.append(part)
                if extracted_questions:
                    new_reply = " ".join(statements).strip()
                    if new_reply.endswith(":"):
                        intro = new_reply[:-1].strip()
                        new_reply = (
                            f"{intro}." if intro and not intro.endswith((".", "!", "…")) else intro
                        )
                    return envelope.model_copy(
                        update={
                            "reply": new_reply or "Давай разберёмся шаг за шагом.",
                            "questions": extracted_questions[:3],
                        }
                    )
        return _limit_envelope_to_single_question(envelope)
    if request.mode == "general":
        return _limit_envelope_to_single_question(envelope)
    if request.mode != "smarter" or _SMARTER_READY_DRAFT_RE.search(request.user_message):
        return envelope
    if _SMARTER_PROXY_OR_EXPLAIN_RE.search(request.user_message):
        return _limit_envelope_to_single_question(envelope)
    if request.style == "autonomous":
        return envelope
    smarter_turns = (
        max(0, request.smarter_consecutive_turns)
        if request.smarter_consecutive_turns is not None
        else count_consecutive_smarter_turns(request.history)
    )
    if smarter_turns >= 3:
        return envelope
    return _limit_envelope_to_single_question(envelope)


def _requested_conducted_codes(request: LLMRequest) -> list[str]:
    """Возвращает коды проведённых непустых материалов, явно задействованных в запросе."""
    conducted_set = {
        item.code.strip().upper()
        for item in request.available_materials
        if item.status != "planned" and item.chars > 0 and item.code.strip()
    }
    if not conducted_set:
        return []
    requested = [
        code.strip().upper()
        for code in request.requested_material_ids
        if code.strip() and code.strip().upper() in conducted_set
    ]
    if requested:
        return list(dict.fromkeys(requested))
    if request.mode == "research_analysis":
        mentioned = [
            match.upper()
            for match in _MATERIAL_CODE_MENTION_RE.findall(request.user_message)
            if match.upper() in conducted_set
        ]
        return list(dict.fromkeys(mentioned))
    return []


def _has_context(value: object) -> bool:
    if isinstance(value, str):
        return bool(value.strip())
    if isinstance(value, dict):
        return any(_has_context(item) for item in value.values())
    if isinstance(value, list):
        return any(_has_context(item) for item in value)
    return False


def _saved_finding_source_codes(findings: object) -> set[str]:
    codes: set[str] = set()
    if not isinstance(findings, list):
        return codes
    for item in findings:
        if not isinstance(item, dict):
            continue
        raw_ids = item.get("cited_source_ids")
        if isinstance(raw_ids, list):
            for raw in raw_ids:
                if isinstance(raw, str) and raw.strip():
                    codes.add(raw.strip().upper())
    return codes


def _all_sources_already_covered(
    findings: object,
    conducted_needed: list[str],
    read_codes: set[str],
) -> bool:
    if not _has_context(findings):
        return False
    saved_codes = _saved_finding_source_codes(findings)
    normalized_read = {code.strip().upper() for code in read_codes if code.strip()}
    if conducted_needed:
        return all(code in normalized_read and code in saved_codes for code in conducted_needed)
    if normalized_read:
        return all(code in saved_codes for code in normalized_read)
    return True


_SMARTER_PLANNED_MARKER_RE: Final[re.Pattern[str]] = re.compile(
    r"\b(?:запланирован\w*"
    r"|ещ[её]\s+не\s+проведен\w*"
    r"|не\s+проведен\w*"
    r"|предсто\w+\s+(?:провести|провер\w*|испыта\w*)"
    r"|будущ\w+\s+(?:испытан\w*|проверк\w*|тест\w*|замер\w*))\b",
    re.IGNORECASE,
)
_SMARTER_COMPLETED_FACT_RE: Final[re.Pattern[str]] = re.compile(
    r"\b(?:проведено|проведены|выполнены|испытания\s+прошли|подтверждено\s+испытаниями)\b",
    re.IGNORECASE,
)
_SMARTER_COMPLETED_NEG_OR_FUTURE_PREFIX_RE: Final[re.Pattern[str]] = re.compile(
    r"(?:^|[\s«\"'(])(?:не|ещ[её]\s+не|будут|будет|быть"
    r"|должн[оы]\s+быть|могут\s+быть|может\s+быть)\s+$",
    re.IGNORECASE,
)


def _iter_str_values(value: object) -> Iterable[str]:
    if isinstance(value, str):
        if value:
            yield value
    elif isinstance(value, dict):
        for item in value.values():
            yield from _iter_str_values(item)
    elif isinstance(value, list):
        for item in value:
            yield from _iter_str_values(item)


def _has_completed_fact_assertion(text: str) -> bool:
    return any(
        not _SMARTER_COMPLETED_NEG_OR_FUTURE_PREFIX_RE.search(text[: match.start()])
        for match in _SMARTER_COMPLETED_FACT_RE.finditer(text)
    )


def _has_smarter_planned_as_fact(
    draft_summary: str, draft_patch: object, request: LLMRequest
) -> bool:
    input_texts = [
        request.user_message,
        *_iter_str_values(request.current_artifact_data),
        *_iter_str_values(request.history),
    ]
    if not any(_SMARTER_PLANNED_MARKER_RE.search(text) for text in input_texts):
        return False
    draft_texts = [draft_summary, *_iter_str_values(draft_patch)]
    return any(_has_completed_fact_assertion(text) for text in draft_texts)


def _has_new_research_finding(patch: object, current_artifact_data: dict[str, Any]) -> bool:
    """Проверяет, содержит ли patch research_analysis новый или изменённый finding."""
    if not isinstance(patch, dict):
        return False
    new_findings = patch.get("findings")
    if not isinstance(new_findings, list) or not new_findings:
        return False
    old_findings = current_artifact_data.get("findings")
    old_by_id: dict[str, str] = {}
    if isinstance(old_findings, list):
        for item in old_findings:
            if isinstance(item, dict) and isinstance(item.get("id"), str) and item["id"].strip():
                old_by_id[item["id"].strip()] = json.dumps(item, sort_keys=True, ensure_ascii=False)
    for item in new_findings:
        if not isinstance(item, dict):
            continue
        raw_id = item.get("id")
        item_id = raw_id.strip() if isinstance(raw_id, str) else ""
        if not item_id or item_id not in old_by_id:
            return True
        if old_by_id[item_id] != json.dumps(item, sort_keys=True, ensure_ascii=False):
            return True
    return False


def _draft_violation(
    envelope: AIEnvelope,
    request: LLMRequest,
    ctx: ToolContext,
    *,
    skip_required: bool,
    materials_tool_called: bool = False,
) -> str | None:
    conflict_mode, multi_targets = _analyze_target_mode_request(request.user_message, request.mode)
    if conflict_mode is not None or multi_targets:
        return None
    if request.mode == "smarter" and request.active_field in _SMARTER_FIELD_LABELS:
        conflict_field, multi_fields = _analyze_smarter_field_request(
            request.user_message, request.active_field
        )
        if conflict_field is not None or multi_fields:
            return None
    draft = envelope.draft
    active_field = request.active_field
    if draft is not None:
        if active_field and draft.scope == "field" and draft.target_field != active_field:
            return "DRAFT_TARGET_FIELD_MISMATCH"
        if request.mode == "smarter" and _has_smarter_planned_as_fact(
            draft.summary, draft.patch, request
        ):
            return "SMARTER_PLANNED_AS_FACT"
        if (
            request.mode == "research_analysis"
            and not ctx.read_source_slices
            and _has_new_research_finding(draft.patch, request.current_artifact_data)
        ):
            return "MATERIALS_READ_REQUIRED"
        return None
    if request.mode == "general" or skip_required or request.style == "consultant":
        return None

    conducted_needed = _requested_conducted_codes(request)
    if (
        request.style == "autonomous"
        and conducted_needed
        and not materials_tool_called
        and not ctx.read_source_slices
    ):
        return "MATERIALS_READ_REQUIRED"

    smarter_step_four = (
        request.mode == "smarter"
        and (
            request.smarter_consecutive_turns
            if request.smarter_consecutive_turns is not None
            else count_consecutive_smarter_turns(request.history)
        )
        >= 3
    )
    if request.style == "autonomous":
        if not _NO_DRAFT_REQUEST.search(request.user_message) and not _NO_DRAFT_REASON.search(
            envelope.reply
        ):
            return "DRAFT_REQUIRED"
        return None
    has_loaded_needed = bool(ctx.read_source_slices) and (
        not conducted_needed or all(code in ctx.read_source_slices for code in conducted_needed)
    )
    if (
        request.mode == "research_analysis" or bool(request.requested_material_ids)
    ) and _FALSE_UNREAD_CLAIM.search(envelope.reply):
        if conducted_needed and not materials_tool_called and not ctx.read_source_slices:
            return "MATERIALS_READ_REQUIRED"
        if has_loaded_needed:
            return "DRAFT_REQUIRED"

    has_text_proposal = _DRAFT_CLAIM.search(envelope.reply) or _TEXT_ONLY_PROPOSAL_CLAIM.search(
        envelope.reply
    )
    if (
        request.mode != "smarter"
        and active_field
        and not _NO_DRAFT_REQUEST.search(request.user_message)
        and not _NO_DRAFT_REASON.search(envelope.reply)
        and has_text_proposal
    ):
        return "DRAFT_REQUIRED"
    if (
        request.mode != "smarter"
        and active_field
        and has_loaded_needed
        and not _NO_DRAFT_REQUEST.search(request.user_message)
        and not _NO_DRAFT_REASON.search(envelope.reply)
        and _FIELD_ACTION.search(request.user_message)
        and not (
            request.mode == "research_analysis" and _ALREADY_SAVED_REASON.search(envelope.reply)
        )
    ):
        return "DRAFT_REQUIRED"

    has_question_for_user = bool(envelope.questions) or "?" in envelope.reply
    ready_draft_requested = _SMARTER_READY_DRAFT_RE.search(request.user_message)
    proxy_or_explain_requested = _SMARTER_PROXY_OR_EXPLAIN_RE.search(request.user_message)
    is_sufficient_metric = bool(
        SMARTER_SUFFICIENT_METRIC_RE.search(request.user_message) and not proxy_or_explain_requested
    )
    if (
        request.mode == "smarter"
        and not smarter_step_four
        and not ready_draft_requested
        and _SMARTER_INVALID_PREMISE_REPLY_RE.search(envelope.reply)
    ):
        return None

    if (
        smarter_step_four
        and has_question_for_user
        and (
            proxy_or_explain_requested
            or "?" in request.user_message
            or _SMARTER_INVALID_PREMISE_REPLY_RE.search(envelope.reply)
        )
        and not ready_draft_requested
        and not _DRAFT_REQUEST.search(request.user_message)
        and not is_sufficient_metric
    ):
        return None
    if (
        smarter_step_four
        and not _NO_DRAFT_REQUEST.search(request.user_message)
        and not _NO_DRAFT_REASON.search(envelope.reply)
    ):
        return "DRAFT_REQUIRED"
    if (
        request.mode == "smarter"
        and "?" not in request.user_message
        and not _NO_DRAFT_REQUEST.search(request.user_message)
        and not _NO_DRAFT_REASON.search(envelope.reply)
        and is_sufficient_metric
    ):
        return "DRAFT_REQUIRED"
    if (
        request.mode == "smarter"
        and not envelope.questions
        and "?" not in envelope.reply
        and not _NO_DRAFT_REQUEST.search(request.user_message)
        and not _NO_DRAFT_REASON.search(envelope.reply)
        and _SMARTER_SUFFICIENT_REPLY_RE.search(envelope.reply)
    ):
        return "DRAFT_REQUIRED"

    if (
        request.mode == "smarter"
        and ready_draft_requested
        and not _NO_DRAFT_REQUEST.search(request.user_message)
        and not _NO_DRAFT_REASON.search(envelope.reply)
    ):
        return "DRAFT_REQUIRED"
    if envelope.questions:
        return None
    if (
        request.mode == "smarter"
        and "?" in envelope.reply
        and not ready_draft_requested
        and not _DRAFT_REQUEST.search(request.user_message)
    ):
        return None
    if (
        request.mode == "research_analysis"
        and _all_sources_already_covered(
            request.current_artifact_data.get("findings"),
            conducted_needed,
            set(ctx.read_source_slices.keys()),
        )
        and _ALREADY_SAVED_REASON.search(envelope.reply)
    ):
        return None
    if _NO_DRAFT_REASON.search(envelope.reply):
        return None
    if _DRAFT_CLAIM.search(envelope.reply):
        return "DRAFT_REQUIRED"
    user_message = request.user_message
    if _NO_DRAFT_REQUEST.search(user_message):
        return None
    explicit = (
        _DRAFT_REQUEST.fullmatch(user_message.strip(" .!?"))
        or (_DRAFT_REQUEST.search(user_message) and _DRAFT_ACTION.search(user_message))
        or (active_field and _FIELD_ACTION.search(user_message))
        or (
            request.mode == "research_analysis"
            and _RESEARCH_CONCLUSIONS_REQUEST.search(user_message)
        )
    )
    if (
        (request.mode == "research_analysis" or bool(request.requested_material_ids))
        and conducted_needed
        and not materials_tool_called
        and not ctx.read_source_slices
        and explicit
    ):
        return "MATERIALS_READ_REQUIRED"
    if (
        request.requested_material_ids or request.mode == "research_analysis"
    ) and not ctx.read_source_slices:
        return None
    if explicit and (
        ctx.read_source_slices
        or _has_context(request.current_artifact_data)
        or _has_context(request.project_description)
        or request.history
        or _has_context(request.onboarding)
        or (request.mode == "smarter" and _SMARTER_READY_DRAFT_RE.search(user_message))
    ):
        return "DRAFT_REQUIRED"
    if request.mode == "smarter" and active_field and request.history and "?" not in user_message:
        return "DRAFT_REQUIRED"
    return None


def _append_final_repair_hint(message: str, repair_attempt: int) -> str:
    if repair_attempt >= 2:
        return (
            f"{message} Последняя попытка: верни максимально короткий валидный JSON-объект "
            "AIEnvelope без лишнего текста."
        )
    return message


def _build_safe_repair_message(
    error: AppError,
    ctx: ToolContext,
    active_field: str | None,
    *,
    conducted_codes_to_read: list[str] | None = None,
    repair_attempt: int = 1,
) -> str:
    """Формирует безопасную подсказку на шаг repair без утечки сырых текстов и секретов."""
    if isinstance(error, EvidenceQuoteMismatch):
        snippet = ctx.read_source_slices.get(error.source_id, "")[:180]
        if snippet.strip():
            # При повторном синтезе модель может испортить цитату из другого источника.
            snippets = [
                (code, text[:180])
                for code, text in ctx.read_source_slices.items()
                if code != error.source_id and code in error.cited_source_ids and text[:180].strip()
            ][:5]
            snippets.append((error.source_id, snippet))
            examples = "\n".join(
                wrap_untrusted_data(
                    code, json.dumps(text, ensure_ascii=False), nonce=ctx.turn_nonce
                )
                for code, text in snippets
            )
            return _append_final_repair_hint(
                "Для evidence_quotes скопируй из текста нужного source_id короткую непрерывную "
                "фразу дословно. Сохрани буквы, регистр, кавычки и тире. Не добавляй многоточие, "
                "пунктуацию или другие слова. Проверь каждую цитату по её источнику. "
                "Верни полный JSON-объект AIEnvelope с непустой строкой reply, "
                f"исправленной evidence_quotes и запрошенным draft.\n{examples}",
                repair_attempt,
            )
    reason = error.details.get("reason") if error.details else None
    violations_list = error.details.get("violations") if isinstance(error.details, dict) else None
    if conducted_codes_to_read:
        codes_json = json.dumps(conducted_codes_to_read, ensure_ascii=False)
        return _append_final_repair_hint(
            f"Запрошенные проведённые материалы уже доступны в каталоге проекта ({codes_json}). "
            f"Сначала вызови инструмент get_materials(source_ids={codes_json}) в текущем ходе, "
            "дождись текста и затем верни один валидный JSON-объект AIEnvelope с дословной "
            "цитатой в evidence_quotes и применимым draft (либо при отсутствии новых фактов "
            "явно напиши в reply, что вывод по этому источнику уже сохранён).",
            repair_attempt,
        )
    if reason == "list_diff_guard":
        return _append_final_repair_hint(
            "Черновик нарушил сохранность уже сохранённого списка в current_artifact. "
            "Обязательно сохрани все существующие элементы и их точные id из current_artifact "
            "в исходном порядке (не удаляй и не меняй больше одного существующего элемента), "
            "а новые пункты добавь в конец с новым уникальным id. "
            "Верни полный JSON-объект AIEnvelope с непустым reply, дословными цитатами и draft.",
            repair_attempt,
        )
    if violations_list and "SMARTER_PLANNED_AS_FACT" in violations_list:
        target_hint = (
            f' Сохрани scope="field", target_field={json.dumps(active_field)} '
            "и единственный соответствующий ключ в patch."
            if active_field
            else ""
        )
        return _append_final_repair_hint(
            "Запланированные или ещё не проведённые испытания нельзя записывать в draft как "
            "уже свершившиеся факты («проведено», «выполнены», «испытания прошли»). "
            "Перепиши summary и patch в будущей или плановой форме (например, «запланированы», "
            "«предстоит провести», «будут проведены»), сохранив указанное количество испытаний "
            "и срок."
            f"{target_hint} Верни полный валидный JSON-объект AIEnvelope.",
            repair_attempt,
        )
    if reason == "active_field_scope_mismatch" or (
        violations_list and "ACTIVE_FIELD_SCOPE_MISMATCH" in violations_list
    ):
        field_json = json.dumps(active_field)
        return _append_final_repair_hint(
            f"Сейчас выбрано конкретное поле SMARTER ({field_json}). "
            f'В объекте draft обязательно укажи "scope": "field", "target_field": {field_json} '
            f'и ровно один ключ {field_json} в "patch". '
            "Верни полный валидный JSON-объект AIEnvelope.",
            repair_attempt,
        )
    if reason == "target_id_mismatch" or (
        violations_list and "TARGET_ID_MISMATCH" in violations_list
    ):
        return _append_final_repair_hint(
            'Поле "target_id" в объекте draft должно точно совпадать со значением target_id '
            "из управляющих параметров хода. Верни полный валидный JSON-объект AIEnvelope.",
            repair_attempt,
        )
    if reason == "draft_post_validation" or (active_field and reason == "invalid_patch_keys"):
        target = (
            f'Используй scope="field", target_field={json.dumps(active_field)} '
            "и краткий target_label. "
            "Укажи ровно один ключ patch, совпадающий с target_field. "
            if active_field
            else ""
        )
        loaded_hint = (
            " Материалы этого хода уже загружены через get_materials; если в current_artifact "
            "уже есть элементы и их id, сохрани их в исходном порядке."
            if ctx.read_source_codes and not active_field
            else ""
        )
        smarter_scope_hint = (
            "scope='field'"
            if active_field
            else "scope='full' (заполнив подтверждённые поля SMARTER в patch)"
        )
        smarter_hint = (
            " В режиме smarter: если пользователь уже указал конкретные числа, сроки, "
            "объём выборки или состав команды, сразу зафиксируй их в применимом draft со "
            f"{smarter_scope_hint} и верни questions: []; "
            "если же предлагаешь значения по умолчанию "
            "на Ступени 4 или по просьбе команды — явно пометь их в reply как "
            "«вариант для обсуждения»."
            if ctx.mode == "smarter"
            else ""
        )
        return _append_final_repair_hint(
            "Верни полный JSON-объект AIEnvelope: сохрани непустую строку reply (1–2 предложения) "
            "и обязательно добавь применимый объект draft с непустыми summary и patch. "
            f"{target}"
            "Сохрани коды и дословные цитаты уже использованных источников."
            f"{loaded_hint}"
            f"{smarter_hint}",
            repair_attempt,
        )
    if violations_list and "MATERIALS_READ_REQUIRED" in violations_list:
        if not ctx.read_source_slices:
            return _append_final_repair_hint(
                "Нельзя добавлять новые выводы без чтения проведённого материала проекта. "
                'Сначала вызови get_materials для проведённого материала или верни "draft": null.',
                repair_attempt,
            )
        return _append_final_repair_hint(
            "Верни полный JSON-объект AIEnvelope на основе загруженных материалов, "
            "не утверждая, что доступный материал не удалось прочитать.",
            repair_attempt,
        )
    if error.code in {"LLM_INVALID_JSON", "OUTPUT_SECURITY_VIOLATION"} and isinstance(
        error.details, dict
    ):
        if error.details.get("reason") == "output_security_violation":
            return _append_final_repair_hint(_STATIC_SECURITY_REPAIR_HINT, repair_attempt)
        violations = error.details.get("violations")
        errors = error.details.get("errors")
        summary_parts: list[str] = []
        if isinstance(violations, list) and violations:
            safe_codes = [str(item) for item in violations[:6] if isinstance(item, str)]
            if safe_codes:
                summary_parts.append("Коды нарушений: " + ", ".join(safe_codes))
        clean_locs: list[str] = []
        loc_with_types: list[str] = []
        has_string_type_err = isinstance(violations, list) and "string_type" in violations
        has_extra_forbidden_err = isinstance(violations, list) and "extra_forbidden" in violations
        if isinstance(errors, list) and errors:
            for item in errors[:5]:
                if not isinstance(item, dict):
                    continue
                loc_str = ".".join(str(seg) for seg in item.get("loc", ()))
                if not loc_str:
                    continue
                clean_locs.append(loc_str)
                raw_type = str(item.get("type", "")).strip()
                if raw_type == "string_type":
                    has_string_type_err = True
                elif raw_type == "extra_forbidden":
                    has_extra_forbidden_err = True
                if re.fullmatch(r"[a-zA-Z0-9_.-]{1,64}", raw_type):
                    loc_with_types.append(f"{loc_str} ({raw_type})")
                else:
                    loc_with_types.append(loc_str)
            if loc_with_types:
                summary_parts.append("Поля схемы: " + ", ".join(loc_with_types))
        details_text = f" ({'; '.join(summary_parts)})" if summary_parts else ""
        reply_hint = ""
        draft_hint = ""
        type_hint = ""
        if error.details.get("reason") == "invalid_json":
            reply_hint = (
                'Экранируй кавычки внутри строк (\\" или используй «ёлочки») '
                "и заменяй переносы строк на \\n; не используй заголовки ###. "
            )
        if error.details.get("reason") == "schema_validation_error":
            reply_hint = (
                'Обязательно заполни корневое поле "reply" непустой строкой на русском '
                "(1–2 предложения), даже если возвращаешь draft. "
            )
            if any(loc == "draft" or loc.startswith("draft.") for loc in clean_locs):
                draft_hint = (
                    'Если возвращаешь "draft", обязательно заполни все обязательные поля, '
                    'включая непустой объект "patch"; если изменений нет, верни "draft": null. '
                )
            if has_string_type_err:
                type_hint += (
                    "Поля с ошибкой string_type должны быть простыми строками "
                    "(не массивами и не объектами). "
                )
            if has_extra_forbidden_err:
                type_hint += (
                    "Удали лишние ключи из объектов с ошибкой extra_forbidden, "
                    "оставив только разрешённые поля схемы. "
                )
        return _append_final_repair_hint(
            f"Предыдущий ответ нарушил формат JSON-конверта или проверку цитат{details_text}. "
            f"{reply_hint}"
            f"{draft_hint}"
            f"{type_hint}"
            "Верни строго один валидный JSON-объект AIEnvelope с дословными цитатами "
            "из уже прочитанных фрагментов и без лишнего текста.",
            repair_attempt,
        )

    if error.code == "SOURCE_NOT_IN_PROJECT":
        if not ctx.read_source_codes:
            if ctx.mode == "general":
                return _append_final_repair_hint(
                    'Верни полный JSON-объект AIEnvelope с "draft": null, '
                    '"cited_source_ids": [] и "evidence_quotes": []. '
                    "Опирайся на факты текущего запроса и результаты инструментов текущего хода. "
                    "Не указывай коды непрочитанных материалов и внутренние ключи модулей.",
                    repair_attempt,
                )
            return _append_final_repair_hint(
                'Верни полный JSON-объект AIEnvelope с "cited_source_ids": [] '
                'и "evidence_quotes": []. '
                "Опирайся на факты текущего запроса и результаты инструментов текущего хода. "
                "Сохрани запрошенный draft и непустой reply.",
                repair_attempt,
            )
        return _append_final_repair_hint(
            "Ты сослался на непрочитанный материал. Убери неподтверждённые source_id и цитаты "
            "или используй только коды из уже загруженных фрагментов, вернув валидный JSON.",
            repair_attempt,
        )

    return _append_final_repair_hint(_STATIC_SECURITY_REPAIR_HINT, repair_attempt)


def _safe_assistant_tool_call_arguments(raw_args: dict[str, Any] | str) -> dict[str, Any]:
    """Гарантирует dict для assistant.function_call.arguments в истории GigaChat."""
    if isinstance(raw_args, dict):
        return raw_args
    try:
        parsed = json.loads(raw_args)
    except json.JSONDecodeError:
        return {}
    return parsed if isinstance(parsed, dict) else {}


def _build_strict_envelope_response_format() -> dict[str, Any]:
    """Формирует JSON-schema формат для опционального response_format на шаге синтеза."""
    return {
        "type": "json_schema",
        "strict": True,
        "schema": AIEnvelope.model_json_schema(),
    }


class AgentRunner:
    """Координирует многошаговый цикл модели и инструментов в рамках бюджета и дедлайна."""

    def __init__(
        self,
        gateway: LLMGateway,
        settings: Settings,
        registry: ToolRegistry | None = None,
    ) -> None:
        self._gateway = gateway
        self._settings = settings
        self._registry = registry or create_step12_tool_registry()

    async def run_turn(
        self,
        llm_request: LLMRequest,
        *,
        session_factory: async_sessionmaker[AsyncSession],
        owner_id: str,
        deadline: float,
        telemetry: TurnTelemetry | None = None,
        accept_meta: dict[str, Any] | None = None,
    ) -> AgentTurnResult:
        """Выполняет один логический ход тренера от сборки контекста до валидного AIEnvelope."""
        resolved_telemetry = telemetry if telemetry is not None else TurnTelemetry()
        conflict_mode, multi_targets = _analyze_target_mode_request(
            llm_request.user_message, llm_request.mode
        )
        reply = None
        if multi_targets:
            labels = ", ".join(f"«{_MODE_LABELS_RU[mode]}»" for mode in multi_targets)
            reply = (
                f"В запросе указаны несколько разделов: {labels}. "
                "Отправьте правку для каждого раздела отдельным сообщением."
            )
        elif conflict_mode is not None:
            current_label = _MODE_LABELS_RU[llm_request.mode]
            target_label = _MODE_LABELS_RU[conflict_mode]
            reply = (
                f"Текущий контекст «{current_label}» не изменён. "
                f"Чтобы продолжить работу над разделом «{target_label}», "
                f"переключите контекст тренера на «{target_label}» "
                "или откройте этот раздел рядом с тренером."
            )
        if (
            reply is None
            and llm_request.mode == "smarter"
            and llm_request.active_field in _SMARTER_FIELD_LABELS
        ):
            active_field = llm_request.active_field
            conflict_field, multi_fields = _analyze_smarter_field_request(
                llm_request.user_message, active_field
            )
            active_label = _SMARTER_FIELD_LABELS[active_field]
            if multi_fields:
                labels = ", ".join(f"«{_SMARTER_FIELD_LABELS[field]}»" for field in multi_fields)
                reply = (
                    f"Сейчас выбрано поле «{active_label}», а в запросе указаны несколько "
                    f"критериев: {labels}. Переключите выбранное поле на нужный критерий "
                    "или снимите выбор поля, чтобы обновить весь SMARTER."
                )
            elif conflict_field is not None:
                target_label = _SMARTER_FIELD_LABELS[conflict_field]
                reply = (
                    f"Текущее поле «{active_label}» не изменено. "
                    f"Чтобы отредактировать критерий «{target_label}», переключите выбранное поле "
                    f"на «{target_label}» или снимите выбор поля."
                )
        if reply is not None:
            return AgentTurnResult(
                envelope=AIEnvelope(
                    mode=llm_request.mode,
                    reply=reply,
                    questions=[],
                    quick_replies=[],
                    draft=None,
                ),
                model_id=self._settings.gigachat_model,
                prompt_version=PROMPT_VERSION,
                telemetry=resolved_telemetry,
                context_conflict=True,
            )

        loop = asyncio.get_running_loop()
        turn_nonce = generate_turn_nonce()

        messages = build_initial_messages(llm_request, nonce=turn_nonce)
        scan_result = scan_untrusted_inputs(llm_request)
        if scan_result.injection_flagged:
            resolved_telemetry.injection_flagged = True
        untrusted_urls: list[str] = list(scan_result.untrusted_urls)
        seen_urls: set[str] = set(untrusted_urls)

        ctx = ToolContext(
            session_factory=session_factory,
            project_id=llm_request.project_id,
            owner_id=owner_id,
            turn_nonce=turn_nonce,
            max_material_chars_per_source=self._settings.llm_max_material_chars_per_source,
            remaining_material_chars=self._settings.llm_max_total_material_chars,
            mode=llm_request.mode,
        )
        collector = AgentStepCollector()
        functions = self._registry.gigachat_functions()
        session_id = f"{llm_request.project_id}:{llm_request.dialog_id}"
        response_format_none = (
            _build_strict_envelope_response_format()
            if self._settings.gigachat_use_json_schema
            else None
        )

        # Фаза A: проактивная подготовка OAuth до входа в Semaphore(1).
        await self._gateway.prepare_auth(deadline=deadline)

        is_canvas_full = llm_request.mode == "canvas" and not (
            llm_request.active_field and llm_request.active_field.strip()
        )
        effective_max_requests = 5 if is_canvas_full else MAX_MODEL_REQUESTS
        requests_used = 0
        repair_attempts_used = 0
        get_artifact_calls = 0
        desired_fc: FunctionCallMode = "auto" if functions else "none"
        functions_state_ids: list[str] = []
        pending_repair_error: AppError | None = None
        empty_material_read = False
        last_model_id = self._settings.active_llm_model

        while True:
            logical_step_index = requests_used
            is_repair_step = desired_fc == "none" and pending_repair_error is not None
            step_min_remaining_s = (
                0.0
                if logical_step_index == 0
                else (MIN_REPAIR_REMAINING_S if is_repair_step else MIN_NEXT_CALL_REMAINING_S)
            )

            chat_request = ChatCompletionRequest(
                messages=messages,
                session_id=session_id,
                function_call=desired_fc,
                functions=functions,
                max_tokens=self._settings.llm_max_tokens,
                response_format=response_format_none if desired_fc == "none" else None,
                temperature=0.1 if llm_request.mode == "research_analysis" else None,
            )

            def _before_physical_send(
                req: ChatCompletionRequest,
                is_auth_retry: bool,
                *,
                step_idx: int = logical_step_index,
                step_min_s: float = step_min_remaining_s,
            ) -> None:
                nonlocal messages, requests_used
                remaining = deadline - loop.time()
                # (а) Абсолютный дедлайн исчерпан -> 504
                if remaining <= 0.0:
                    raise TimeoutError("Истёк дедлайн хода перед отправкой запроса модели")
                # (б) 1-й логический шаг при 0 < rem < 20 с: даунгрейд auto -> none
                if (
                    step_idx == 0
                    and 0.0 < remaining < MIN_NEXT_CALL_REMAINING_S
                    and req.function_call == "auto"
                ):
                    req.function_call = "none"
                    if response_format_none is not None:
                        req.response_format = response_format_none
                # (в) Следующие шаги требуют >= 20 с (для чистого repair достаточно >= 10 с)
                if step_idx >= 1 and remaining < step_min_s:
                    raise InsufficientRemainingTimeError()
                # (г) Бюджет входного контекста до списания S1
                budget_res = enforce_input_budget(
                    req,
                    requested_material_ids=llm_request.requested_material_ids,
                    read_source_codes=ctx.read_source_codes,
                    read_source_slices=ctx.read_source_slices,
                    nonce=turn_nonce,
                )
                ctx.read_source_slices = budget_res.read_source_slices
                messages = req.messages
                # (д) Списание S1 только для первичной физической отправки логического шага
                if not is_auth_retry:
                    requests_used += 1
                    resolved_telemetry.model_requests_cnt += 1

            try:
                response: ChatCompletionResponse = await self._gateway.call_model(
                    chat_request,
                    deadline=deadline,
                    min_remaining_s=step_min_remaining_s,
                    telemetry=resolved_telemetry,
                    accept_meta=accept_meta,
                    before_physical_send=_before_physical_send,
                )
            except InsufficientRemainingTimeError as exc:
                if pending_repair_error is not None:
                    raise pending_repair_error from exc
                raise TimeoutError("Недостаточно оставшегося времени для продолжения хода") from exc

            if response.model_id:
                last_model_id = response.model_id
            if (
                response.functions_state_id
                and response.functions_state_id not in functions_state_ids
            ):
                functions_state_ids.append(response.functions_state_id)
            if (
                response.tool_call is not None
                and response.tool_call.state_id
                and response.tool_call.state_id not in functions_state_ids
            ):
                functions_state_ids.append(response.tool_call.state_id)

            actually_sent_fc = chat_request.function_call

            if response.finish_reason == "blacklist":
                raise AppError(
                    code="LLM_REFUSED",
                    message="Запрос отклонён модерацией модели",
                    status_code=422,
                    details={},
                )

            if actually_sent_fc == "auto":
                if response.finish_reason == "function_call":
                    tool_call = response.tool_call
                    if tool_call is None:
                        tool_name = ""
                        raw_args: dict[str, Any] | str = {}
                        state_id = response.functions_state_id
                    else:
                        tool_name = tool_call.name
                        raw_args = tool_call.arguments
                        state_id = tool_call.state_id or response.functions_state_id

                    safe_args_for_history = _safe_assistant_tool_call_arguments(raw_args)
                    label_ru = self._registry.label_for(
                        tool_name,
                        safe_args_for_history if safe_args_for_history else None,
                    )
                    collector.record_step_started(tool_name or "unknown", label_ru)

                    async with asyncio.timeout_at(deadline):
                        dispatch_res = await self._registry.dispatch(tool_name, raw_args, ctx)

                    if tool_name == "get_materials":
                        empty_material_read = dispatch_res.status == "empty"
                    if dispatch_res.injection_flagged:
                        resolved_telemetry.injection_flagged = True
                    for url in dispatch_res.untrusted_urls:
                        if url not in seen_urls:
                            seen_urls.add(url)
                            untrusted_urls.append(url)
                    if dispatch_res.status in {"ok", "empty"} and tool_name:
                        resolved_telemetry.tools_called.append(tool_name)

                    collector.record_tool_result(
                        tool_name or "unknown",
                        status=dispatch_res.status,
                        source_codes=dispatch_res.source_codes,
                        duration_ms=dispatch_res.duration_ms,
                    )

                    assistant_msg: dict[str, Any] = {
                        "role": "assistant",
                        "content": "",
                        "function_call": {
                            "name": tool_name,
                            "arguments": safe_args_for_history,
                        },
                    }
                    if state_id:
                        assistant_msg["functions_state_id"] = state_id
                    messages.append(assistant_msg)
                    messages.append(
                        {
                            "role": "function",
                            "name": tool_name,
                            "content": dispatch_res.content_json,
                        }
                    )

                    if tool_name == "get_artifact" and dispatch_res.status in {"ok", "empty"}:
                        get_artifact_calls += 1

                    if requests_used >= effective_max_requests:
                        raise AppError(
                            code="LLM_INVALID_JSON",
                            message="Исчерпан бюджет вызовов модели после шага инструмента",
                            status_code=502,
                            details={
                                "reason": "budget_exhausted",
                                "violations": ["BUDGET_EXHAUSTED"],
                            },
                        )

                    pending_repair_error = None
                    if dispatch_res.status in {"ok", "empty"}:
                        if (
                            is_canvas_full
                            and tool_name == "get_artifact"
                            and get_artifact_calls < 3
                            and (effective_max_requests - requests_used) > 2
                        ):
                            desired_fc = "auto"
                        else:
                            desired_fc = "none"
                    else:
                        if is_canvas_full and (effective_max_requests - requests_used) > 2:
                            desired_fc = "auto"
                        else:
                            desired_fc = "auto" if requests_used == 1 else "none"
                    continue

                if response.finish_reason == "error":
                    if requests_used >= effective_max_requests:
                        raise AppError(
                            code="LLM_PROVIDER_ERROR",
                            message="Провайдер модели вернул ошибку генерации",
                            status_code=502,
                        )
                    pending_repair_error = None
                    messages.append(
                        {
                            "role": "user",
                            "content": (
                                "Предыдущий шаг завершился временной ошибкой провайдера. "
                                "Дай итоговый ответ строго одним JSON-объектом без инструментов."
                            ),
                        }
                    )
                    desired_fc = "none"
                    continue

                if response.finish_reason == "length" or response.text is None:
                    length_err = AppError(
                        code="LLM_INVALID_JSON",
                        message="Ответ модели не завершён из-за лимита токенов или пуст",
                        status_code=502,
                        details={"reason": "length_limit", "violations": ["MAX_TOKENS_REACHED"]},
                    )
                    if (
                        requests_used >= effective_max_requests
                        or repair_attempts_used >= MAX_JSON_REPAIR_ATTEMPTS
                    ):
                        raise length_err
                    repair_attempts_used += 1
                    pending_repair_error = length_err
                    resolved_telemetry.repair_triggered = True
                    messages.append(
                        {
                            "role": "user",
                            "content": _append_final_repair_hint(
                                "Твой ответ был оборван по длине. Сформируй более краткий "
                                "завершённый JSON-объект по контракту AIEnvelope.",
                                repair_attempts_used,
                            ),
                        }
                    )
                    desired_fc = "none"
                    continue

            else:
                # Ветка фактически отправленного function_call == "none"
                if response.finish_reason == "error":
                    provider_err = AppError(
                        code="LLM_PROVIDER_ERROR",
                        message="Провайдер модели вернул ошибку на шаге синтеза",
                        status_code=502,
                    )
                    if (
                        requests_used >= effective_max_requests
                        or repair_attempts_used >= MAX_JSON_REPAIR_ATTEMPTS
                    ):
                        raise provider_err
                    repair_attempts_used += 1
                    pending_repair_error = provider_err
                    resolved_telemetry.repair_triggered = True
                    messages.append(
                        {
                            "role": "user",
                            "content": _append_final_repair_hint(
                                "Предыдущий шаг синтеза завершился временной ошибкой провайдера. "
                                "Повтори и верни строго один короткий валидный JSON-объект "
                                "AIEnvelope без вызова инструментов.",
                                repair_attempts_used,
                            ),
                        }
                    )
                    desired_fc = "none"
                    continue

                if response.finish_reason in {"function_call", "length"} or response.text is None:
                    none_err = AppError(
                        code="LLM_INVALID_JSON",
                        message="Модель не вернула завершённый текстовый JSON на шаге синтеза",
                        status_code=502,
                        details={
                            "reason": "invalid_synthesis_finish",
                            "violations": [f"FINISH_{response.finish_reason.upper()}"],
                        },
                    )
                    if (
                        requests_used >= effective_max_requests
                        or repair_attempts_used >= MAX_JSON_REPAIR_ATTEMPTS
                    ):
                        raise none_err
                    repair_attempts_used += 1
                    pending_repair_error = none_err
                    resolved_telemetry.repair_triggered = True
                    messages.append(
                        {
                            "role": "user",
                            "content": _append_final_repair_hint(
                                "Вызов инструментов на этом шаге запрещён. "
                                "Верни ровно один краткий валидный JSON-объект AIEnvelope.",
                                repair_attempts_used,
                            ),
                        }
                    )
                    desired_fc = "none"
                    continue

            # Финальная детерминированная проверка (для stop в обеих ветках)
            assert response.text is not None
            try:
                if loop.time() >= deadline:
                    raise TimeoutError("Истёк дедлайн перед локальной валидацией черновика")
                envelope = validate_draft(
                    raw_text=response.text,
                    requested_mode=llm_request.mode,
                    read_source_codes=set(ctx.read_source_codes),
                    read_source_slices=dict(ctx.read_source_slices),
                    current_artifact_data=llm_request.current_artifact_data,
                    turn_nonce=turn_nonce,
                    functions_state_ids=functions_state_ids,
                    untrusted_urls=untrusted_urls,
                    active_field=llm_request.active_field,
                    expected_target_id=llm_request.target_id,
                    allowed_result_urls=llm_request.allowed_result_urls,
                )
                if llm_request.style == "consultant" and envelope.draft is not None:
                    envelope = envelope.model_copy(update={"draft": None})
                envelope = _normalize_smarter_ladder_envelope(envelope, llm_request)
                violation = _draft_violation(
                    envelope,
                    llm_request,
                    ctx,
                    skip_required=resolved_telemetry.injection_flagged or empty_material_read,
                    materials_tool_called="get_materials" in resolved_telemetry.tools_called,
                )
                if violation:
                    raise AppError(
                        code="LLM_INVALID_JSON",
                        message="Модель не вернула черновик для запрошенной правки",
                        status_code=502,
                        details={"reason": "draft_post_validation", "violations": [violation]},
                    )
                break
            except AppError as val_err:
                if (
                    val_err.code == "LLM_REFUSED"
                    or requests_used >= effective_max_requests
                    or repair_attempts_used >= MAX_JSON_REPAIR_ATTEMPTS
                ):
                    raise
                repair_attempts_used += 1
                pending_repair_error = val_err
                resolved_telemetry.repair_triggered = True
                val_details = val_err.details if isinstance(val_err.details, dict) else {}
                val_violations = val_details.get("violations")
                conducted_needed = _requested_conducted_codes(llm_request)
                err_sources = val_details.get("source_ids")
                source_codes_in_err = (
                    [
                        str(code).strip().upper()
                        for code in err_sources
                        if isinstance(code, str) and str(code).strip().upper() in conducted_needed
                    ]
                    if isinstance(err_sources, list)
                    else []
                )
                allow_tool_retry = (
                    requests_used == 1
                    and actually_sent_fc == "auto"
                    and (
                        llm_request.mode == "research_analysis"
                        or (
                            llm_request.mode != "general"
                            and bool(llm_request.requested_material_ids)
                        )
                    )
                    and "get_materials" not in resolved_telemetry.tools_called
                    and not empty_material_read
                    and (
                        (
                            isinstance(val_violations, list)
                            and "MATERIALS_READ_REQUIRED" in val_violations
                            and bool(conducted_needed)
                        )
                        or (val_err.code == "SOURCE_NOT_IN_PROJECT" and bool(source_codes_in_err))
                    )
                )
                codes_for_tool_retry = (
                    conducted_needed
                    if allow_tool_retry
                    and isinstance(val_violations, list)
                    and "MATERIALS_READ_REQUIRED" in val_violations
                    else (source_codes_in_err if allow_tool_retry else [])
                )
                is_security_leak = val_details.get("reason") == "output_security_violation"
                previous_content = response.text
                if is_security_leak:
                    previous_content = "[скрыто политикой безопасности]"
                elif isinstance(val_err, EvidenceQuoteMismatch):
                    previous_content = "[цитата не прошла проверку]"
                elif val_details.get("reason") == "list_diff_guard":
                    previous_content = "[черновик нарушил сохранность списка]"
                elif val_err.code == "SOURCE_NOT_IN_PROJECT":
                    previous_content = "[ответ сослался на непрочитанные материалы]"
                elif len(previous_content) > 1200:
                    previous_content = f"{previous_content[:1200]}…[сокращено]"
                messages.append({"role": "assistant", "content": previous_content})
                messages.append(
                    {
                        "role": "user",
                        "content": _build_safe_repair_message(
                            val_err,
                            ctx,
                            llm_request.active_field,
                            conducted_codes_to_read=codes_for_tool_retry or None,
                            repair_attempt=repair_attempts_used,
                        ),
                    }
                )
                desired_fc = "auto" if allow_tool_retry else "none"

        forbidden = (turn_nonce, *functions_state_ids)
        return AgentTurnResult(
            envelope=envelope,
            model_id=last_model_id,
            prompt_version=PROMPT_VERSION,
            read_source_codes=set(ctx.read_source_codes),
            agent_steps=collector.to_steps(forbidden_tokens=forbidden),
            telemetry=resolved_telemetry,
        )
