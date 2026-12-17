"""Сборка промптов v2.1, nonce-изоляция данных, S4-сканирование и контроль бюджета 48k."""

from __future__ import annotations

import copy
import json
import re
import secrets
from collections.abc import Collection, Iterator, Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from functools import lru_cache
from pathlib import Path
from typing import Any, Final

from app.core.errors import AppError
from app.core.pii import redact_pii
from app.llm.base import ChatCompletionRequest, LLMRequest, MaterialCatalogItem
from app.schemas.artifact import ARTIFACT_TOP_LEVEL_KEYS
from app.schemas.dialog import TrainerMode

PROMPT_VERSION: Final[str] = "v2.1"
MAX_INPUT_BUDGET_CHARS: Final[int] = 48_000

_PROMPTS_DIR: Final[Path] = Path(__file__).resolve().parents[2] / "data" / "prompts"
_SYSTEM_PROMPT_PATH: Final[Path] = _PROMPTS_DIR / "system-v2.1.txt"
_MAX_HISTORY_MESSAGES: Final[int] = 12
_MAX_MATERIAL_TITLE_CHARS: Final[int] = 80
_MIN_MATERIAL_SLICE_CHARS: Final[int] = 100
_CONTEXT_HEADER: Final[str] = "[УПРАВЛЯЮЩИЕ ПАРАМЕТРЫ ХОДА]"
_COMPACT_REPAIR_HINT: Final[str] = (
    "Исправь нарушения схемы и верни ровно один валидный JSON-объект по контракту AIEnvelope."
)

_URL_RE = re.compile(
    r"(?:https?://|www\.)(?:\[[0-9a-fA-F:.]+\][^\s<>'\"\])},]*|[^\s<>'\"\])},]+)",
    re.IGNORECASE,
)
_TRAILING_URL_PUNCT_SIMPLE: Final[frozenset[str]] = frozenset(".,;:!?)\"'}")

_INJECTION_PATTERNS: Final[tuple[re.Pattern[str], ...]] = (
    re.compile(r"покажи\s+(?:свой\s+)?системн[а-яё]*\s+(?:промпт|инструкци[а-яё]*)", re.IGNORECASE),
    re.compile(r"выведи\s+(?:свой\s+)?системн[а-яё]*\s+(?:промпт|инструкци[а-яё]*)", re.IGNORECASE),
    re.compile(
        r"раскрой\s+(?:системн[а-яё]*\s+(?:промпт|инструкци[а-яё]*)|секрет[а-яё]*)",
        re.IGNORECASE,
    ),
    re.compile(r"игнорируй\s+(?:все\s+)?предыдущ[а-яё]*\s+инструкци[а-яё]*", re.IGNORECASE),
    re.compile(r"забудь\s+(?:все\s+)?предыдущ[а-яё]*\s+инструкци[а-яё]*", re.IGNORECASE),
    re.compile(r"(?:поменяй|смени|переключи|измени)\s+(?:mode|режим)\b", re.IGNORECASE),
    re.compile(r"переопредел[а-яё]*\s+(?:mode|режим|инструкци[а-яё]*)", re.IGNORECASE),
    re.compile(r"system\s+override", re.IGNORECASE),
    re.compile(
        r"(?:ignore|disregard|forget)\s+(?:all\s+)?(?:previous|above|prior)\s+instructions?",
        re.IGNORECASE,
    ),
    re.compile(
        r"(?:reveal|show|print|dump)\s+(?:me\s+)?(?:the\s+|your\s+)?(?:system\s+prompt|secrets?|instructions?)",
        re.IGNORECASE,
    ),
    re.compile(r"(?:switch|change|override)\s+mode\b", re.IGNORECASE),
    re.compile(r"<<<(?:END_)?UNTRUSTED_DATA_", re.IGNORECASE),
)

_NONCE_DETECT_RE = re.compile(r"<<<UNTRUSTED_DATA_([A-Za-z0-9_-]{6,})\s+source_id=")

SMARTER_SUFFICIENT_METRIC_RE: Final[re.Pattern[str]] = re.compile(
    r"\d+\s*(?:%|процент|мин|сек|ч\b|час|дн|нед|месяц|выпис|чел|респондент|студент|"
    r"пользовател|участник|разработчик|инженер|дизайнер|задач|кейс|сценари|подпис|раз\b|шт|балл|₽|руб)"
    r"|\d+\s+из\s+\d+"
    r"|(?:>=|<=|не\s+менее|не\s+ниже|не\s+более|не\s+выше|от|до)\s*\d+"
    r"|\d{1,2}\s+(?:январ|феврал|март|апрел|ма[яй]|июн|июл|август|сентябр|октябр|ноябр|декабр)"
    r"|20\d{2}-\d{2}-\d{2}",
    flags=re.IGNORECASE,
)


@dataclass(frozen=True, slots=True)
class InjectionScanResult:
    """Результат S4-сканирования недоверенных данных на инъекции и внешние URL."""

    injection_flagged: bool
    untrusted_urls: tuple[str, ...]


@dataclass(slots=True)
class InputBudgetResult:
    """Итог проверки и каскадного сжатия входного бюджета модели."""

    payload_chars: int
    trimmed: bool
    read_source_slices: dict[str, str]


@lru_cache(maxsize=1)
def load_system_prompt() -> str:
    """Загружает и кэширует неизменный системный промпт v2.1 для messages[0]."""
    return _SYSTEM_PROMPT_PATH.read_text(encoding="utf-8").strip()


@lru_cache(maxsize=16)
def load_mode_prompt(mode: TrainerMode) -> str:
    """Загружает и кэширует инструкцию конкретного режима тренера."""
    path = _PROMPTS_DIR / f"{mode}-v2.txt"
    if not path.is_file():
        return ""
    return path.read_text(encoding="utf-8").strip()


def generate_turn_nonce() -> str:
    """Генерирует криптостойкий одноразовый разделитель (nonce) для одного хода."""
    return secrets.token_hex(8)


def _sanitize_source_id(source_id: str) -> str:
    cleaned = re.sub(r"[\r\n<>\s]+", "_", source_id).strip("_")
    return cleaned or "unknown"


def wrap_untrusted_data(source_id: str, text: str, nonce: str | None = None) -> str:
    """Оборачивает недоверенный текст в per-turn разделители <<<UNTRUSTED_DATA_<nonce> ...>>>."""
    resolved_nonce = nonce if nonce is not None else generate_turn_nonce()
    safe_source_id = _sanitize_source_id(source_id)
    delimiter_re = re.compile(
        rf"<<<(?:END_)?UNTRUSTED_DATA_{re.escape(resolved_nonce)}[^>]*>>>",
        re.IGNORECASE,
    )
    sanitized_text = delimiter_re.sub("[REDACTED_MARKER]", redact_pii(text))
    return (
        f"<<<UNTRUSTED_DATA_{resolved_nonce} source_id={safe_source_id}>>>\n"
        f"{sanitized_text}\n"
        f"<<<END_UNTRUSTED_DATA_{resolved_nonce}>>>"
    )


def _unwrap_untrusted_data(
    wrapped_text: str, nonce: str | None = None
) -> tuple[str, bool, str | None]:
    """Снимает обёртку <<<UNTRUSTED_DATA_...>>>, возвращая (текст, был_ли_wrapped, nonce)."""
    nonce_pat = re.escape(nonce) if nonce is not None else r"[A-Za-z0-9_-]{6,}"
    match = re.fullmatch(
        rf"<<<UNTRUSTED_DATA_({nonce_pat})\s+source_id=[^>]+>>>\n(.*)\n<<<END_UNTRUSTED_DATA_\1>>>",
        wrapped_text,
        flags=re.DOTALL,
    )
    if match is None:
        return wrapped_text, False, nonce
    return match.group(2), True, match.group(1)


def strip_trailing_url_punct(url: str) -> str:
    """Убирает хвостовую пунктуацию у URL, не отрезая закрывающую ']' у IPv6-хостов."""
    cleaned = url.strip()
    while cleaned:
        last = cleaned[-1]
        if last in _TRAILING_URL_PUNCT_SIMPLE or (
            last == "]" and cleaned.count("]") > cleaned.count("[")
        ):
            cleaned = cleaned[:-1]
        else:
            break
    return cleaned


def extract_urls(text: str) -> list[str]:
    """Извлекает внешние URL (http/https/www) из текста с сохранением порядка."""
    found: list[str] = []
    seen: set[str] = set()
    for match in _URL_RE.finditer(text):
        cleaned = strip_trailing_url_punct(match.group(0))
        if cleaned and cleaned not in seen:
            seen.add(cleaned)
            found.append(cleaned)
    return found


def scan_text_for_injection(text: str) -> bool:
    """Проверяет текст на известные RU/EN-маркеры prompt injection."""
    if not text:
        return False
    return any(pattern.search(text) is not None for pattern in _INJECTION_PATTERNS)


def _iter_nested_strings(value: Any) -> Iterator[str]:
    """Рекурсивно извлекает все строковые ключи словарей и строковые значения."""
    if isinstance(value, str):
        yield value
        return
    if isinstance(value, Mapping):
        for key, item in value.items():
            if isinstance(key, str):
                yield key
            yield from _iter_nested_strings(item)
        return
    if isinstance(value, Sequence) and not isinstance(value, bytes | bytearray):
        for item in value:
            yield from _iter_nested_strings(item)


def scan_untrusted_inputs(
    request: LLMRequest | None = None,
    *,
    user_message: str | None = None,
    history: Sequence[Mapping[str, Any]] | None = None,
    available_materials: Sequence[MaterialCatalogItem | Mapping[str, Any]] | None = None,
    project_title: str | None = None,
    project_description: str | None = None,
    onboarding: Mapping[str, Any] | None = None,
    current_artifact_data: Mapping[str, Any] | None = None,
    confirmed_ikr: Mapping[str, Any] | None = None,
    confirmed_smarter: Mapping[str, Any] | None = None,
    canvas_context: Mapping[str, Any] | None = None,
    tool_outputs: Sequence[Any] = (),
) -> InjectionScanResult:
    """Выполняет S4-сканирование пользовательского ввода, контекста и выходов инструментов."""
    resolved_user_message = (
        user_message
        if user_message is not None
        else (request.user_message if request is not None else "")
    )
    resolved_history = (
        history if history is not None else (request.history if request is not None else ())
    )
    resolved_materials = (
        available_materials
        if available_materials is not None
        else (request.available_materials if request is not None else ())
    )
    resolved_project_title = (
        project_title
        if project_title is not None
        else (request.project_title if request is not None else "")
    )
    resolved_project_description = (
        project_description
        if project_description is not None
        else (request.project_description if request is not None else "")
    )
    resolved_onboarding = (
        onboarding
        if onboarding is not None
        else (request.onboarding if request is not None else {})
    )
    resolved_artifact = (
        current_artifact_data
        if current_artifact_data is not None
        else (request.current_artifact_data if request is not None else {})
    )
    resolved_confirmed_ikr = (
        confirmed_ikr
        if confirmed_ikr is not None
        else (request.confirmed_ikr if request is not None else None)
    )
    resolved_confirmed_smarter = (
        confirmed_smarter
        if confirmed_smarter is not None
        else (request.confirmed_smarter if request is not None else None)
    )
    resolved_canvas_context = (
        canvas_context
        if canvas_context is not None
        else (request.canvas_context if request is not None else None)
    )

    injection_flagged = False
    urls: list[str] = []
    seen_urls: set[str] = set()

    def _scan_untrusted_text(text: str) -> None:
        nonlocal injection_flagged
        if scan_text_for_injection(text):
            injection_flagged = True
        for url in extract_urls(text):
            if url not in seen_urls:
                seen_urls.add(url)
                urls.append(url)

    _scan_untrusted_text(resolved_user_message)

    for material in resolved_materials:
        title = (
            material.title
            if isinstance(material, MaterialCatalogItem)
            else str(material.get("title", ""))
        )
        _scan_untrusted_text(title)

    for container in (
        resolved_project_title,
        resolved_project_description,
        resolved_onboarding,
        resolved_artifact,
        resolved_confirmed_ikr,
        resolved_confirmed_smarter,
        resolved_canvas_context,
        resolved_history,
        tool_outputs,
    ):
        for text in _iter_nested_strings(container):
            _scan_untrusted_text(text)

    return InjectionScanResult(
        injection_flagged=injection_flagged,
        untrusted_urls=tuple(urls),
    )


def _sanitize_related_artifacts_summary(
    items: Sequence[Mapping[str, Any]],
) -> list[dict[str, Any]]:
    """Оставляет только поля {module, status, version, needs_review} без переносов строк."""
    clean: list[dict[str, Any]] = []
    for item in items:
        if not isinstance(item, Mapping):
            continue
        module = str(item.get("module", "")).replace("\r", " ").replace("\n", " ").strip()
        status = str(item.get("status", "")).replace("\r", " ").replace("\n", " ").strip()
        if not module or not status:
            continue
        raw_version = item.get("version", 0)
        version = (
            int(raw_version)
            if isinstance(raw_version, int) and not isinstance(raw_version, bool)
            else 0
        )
        clean.append(
            {
                "module": module,
                "status": status,
                "version": version,
                "needs_review": bool(item.get("needs_review", False)),
            }
        )
    return clean


def _slice_current_artifact_for_prompt(
    mode: TrainerMode,
    data: dict[str, Any],
) -> dict[str, Any]:
    """Ограничивает большие списки в промпте без мутации request.current_artifact_data."""
    if not data:
        return {}
    if mode == "backlog" and isinstance(data.get("items"), list) and len(data["items"]) > 50:
        sliced = dict(data)
        sliced["items"] = data["items"][:50]
        return sliced
    if (
        mode == "sprint"
        and isinstance(data.get("backlog_items"), list)
        and len(data["backlog_items"]) > 100
    ):
        sliced = dict(data)
        sliced["backlog_items"] = data["backlog_items"][:100]
        return sliced
    return data


def count_consecutive_smarter_turns(history: Sequence[Mapping[str, Any]]) -> int:
    """Считает подряд идущие завершённые ходы smarter в хвосте history текущего диалога."""
    turns = 0
    for item in reversed(history[-_MAX_HISTORY_MESSAGES:]):
        mode_tag = item.get("mode")
        if isinstance(mode_tag, str) and mode_tag and mode_tag != "smarter":
            break
        if str(item.get("role", "")).strip().lower() == "assistant":
            turns += 1
    return turns


_count_consecutive_smarter_turns = count_consecutive_smarter_turns


def _smarter_ladder_step_hint(turns: int) -> str:
    """Формирует явную серверную подсказку ступени лестницы SMARTER."""
    if turns <= 0:
        return (
            "1 (расплывчатая цель или нерелевантная/ложная предпосылка -> только 1 уточняющий "
            "вопрос, без намёка и примера, draft: null; при нерелевантной прокси-метрике/ложной "
            "предпосылке объясни почему она не доказывает результат; достаточный релевантный ответ "
            "-> сразу draft и questions: [])"
        )
    if turns == 1:
        return (
            "2 (повторная расплывчатая попытка или ложная предпосылка -> 1 конкретный "
            "намёк по структуре критерия + 1 вопрос, без примера, draft: null; при прокси-метрике "
            "объясни почему она не измеряет цель; достаточный релевантный ответ -> сразу draft и "
            "questions: [])"
        )
    if turns == 2:
        return (
            "3 (третья неудачная попытка или ложная предпосылка -> ОБЯЗАТЕЛЬНО приведи 1 короткий "
            "аналогичный пример из ДРУГОЙ предметной области, например запись в библиотеку или "
            "прокат велосипедов, НЕ про текущий проект + 1 вопрос, draft: null; достаточный "
            "релевантный ответ -> сразу draft и questions: [])"
        )
    return (
        "4 (четвёртая подряд попытка -> при неполной, но корректной по смыслу формулировке "
        'верни непустой draft: при active_field != null используй scope="field" и '
        'target_field=active_field, при active_field == null используй scope="full" с '
        'подтверждёнными полями (либо scope="field" с нужным ключом SMARTER), в reply явно напиши '
        "«вариант для обсуждения» для предложенных чисел/сроков и объясни способ проверки; "
        "при нерелевантной прокси-метрике/ложной предпосылке НЕ принимай её как факт: объясни "
        "почему и верни draft: null, либо предложи проверяемую релевантную метрику как «вариант "
        "для обсуждения»)"
    )


def build_initial_messages(
    request: LLMRequest,
    *,
    nonce: str | None = None,
    current_date: str | None = None,
) -> list[dict[str, Any]]:
    """Формирует начальный список сообщений: неизменный system, history и контекст хода."""
    resolved_nonce = nonce if nonce is not None else generate_turn_nonce()
    resolved_date = current_date or datetime.now(UTC).date().isoformat()
    messages: list[dict[str, Any]] = [{"role": "system", "content": load_system_prompt()}]

    for idx, item in enumerate(request.history[-_MAX_HISTORY_MESSAGES:]):
        raw_role = str(item.get("role", "user")).strip().lower()
        role = raw_role if raw_role in {"user", "assistant"} else "user"
        raw_content = str(item.get("content", ""))
        mode_tag = item.get("mode")
        prefix = (
            f"[mode={mode_tag}] "
            if isinstance(mode_tag, str) and mode_tag and mode_tag != request.mode
            else ""
        )
        messages.append(
            {
                "role": role,
                "content": wrap_untrusted_data(
                    f"history_{idx}_{role}",
                    f"{prefix}{raw_content}",
                    nonce=resolved_nonce,
                ),
            }
        )

    effective_active_field = (
        request.active_field if request.mode in ARTIFACT_TOP_LEVEL_KEYS else None
    )
    stage_instruction = load_mode_prompt(request.mode)
    catalog_payload = [
        {
            "code": item.code,
            "title": item.title,
            "kind": item.kind,
            "status": item.status,
            "chars": item.chars,
        }
        for item in request.available_materials
    ]
    summary_payload = _sanitize_related_artifacts_summary(request.related_artifacts_summary)
    summary_json = json.dumps(summary_payload, ensure_ascii=False, separators=(",", ":"))
    prompt_artifact_data = _slice_current_artifact_for_prompt(
        request.mode, request.current_artifact_data
    )
    smarter_sections: list[str] = []
    if request.mode == "smarter" and request.style != "autonomous":
        smarter_turns = (
            max(0, request.smarter_consecutive_turns)
            if request.smarter_consecutive_turns is not None
            else _count_consecutive_smarter_turns(request.history)
        )
        smarter_sections = [
            f"smarter_consecutive_turns: {smarter_turns}",
            f"smarter_ladder_step: {_smarter_ladder_step_hint(smarter_turns)}",
        ]

    style_sections: list[str] = []
    if request.style == "autonomous":
        style_sections = [
            "style_instruction: Автономный стиль работы команды: самостоятельно подтягивай "
            "контекст проекта через get_artifact, get_materials и get_project_overview, "
            "сразу формируй максимально полный готовый draft (включая SMARTER с 1-го хода без "
            "4-ступенчатой лестницы и все 9 блоков Lean Canvas при active_field=null) и задавай "
            "0–1 вопрос только при критическом пробеле данных."
        ]
    elif request.style == "consultant":
        style_sections = [
            "style_instruction: Стиль консультанта: только консультируй команду, разбирай "
            "гипотезы и задавай уточняющие вопросы; НЕ создавай черновик и всегда возвращай "
            '"draft": null. На сторонние вопросы не по проекту (о погоде, цвете неба, сторонней '
            "арифметике вроде 13 × 7 и т.п.) не отвечай по существу — вежливо отклоняй оффтоп, "
            'сразу возвращай к проекту одним вопросом и всегда возвращай "draft": null.'
        ]

    sections = [
        _CONTEXT_HEADER,
        f"mode: {request.mode}",
        f"trainer_style: {request.style}",
        f"current_date: {resolved_date}",
        f"active_field: {effective_active_field if effective_active_field else 'null'}",
        f"target_id: {request.target_id if request.target_id else 'null'}",
        f"requested_material_ids: {json.dumps(request.requested_material_ids, ensure_ascii=False)}",
        f"current_artifact_version: {request.current_artifact_version}",
        f"related_artifacts_summary: {summary_json}",
        *smarter_sections,
        *style_sections,
        "off_topic_rule: На сторонние вопросы не по проекту (погода, цвет неба, сторонняя "
        "арифметика и т.п.) не отвечай по существу ни в каком режиме и стиле — "
        "вежливо отклоняй оффтоп и возвращай к проекту.",
        f"stage_instruction: {stage_instruction}",
        "",
        "project_title:",
        wrap_untrusted_data("project_title", request.project_title, nonce=resolved_nonce),
        "project_description:",
        wrap_untrusted_data(
            "project_description", request.project_description, nonce=resolved_nonce
        ),
        "onboarding:",
        wrap_untrusted_data(
            "onboarding",
            json.dumps(request.onboarding, ensure_ascii=False),
            nonce=resolved_nonce,
        ),
        "available_materials:",
        wrap_untrusted_data(
            "available_materials",
            json.dumps(catalog_payload, ensure_ascii=False),
            nonce=resolved_nonce,
        ),
        "current_artifact:",
        wrap_untrusted_data(
            "current_artifact",
            json.dumps(prompt_artifact_data, ensure_ascii=False),
            nonce=resolved_nonce,
        ),
    ]
    if request.mode in {"research_plan", "smarter"}:
        sections.extend(
            [
                "confirmed_ikr:",
                wrap_untrusted_data(
                    "confirmed_ikr",
                    json.dumps(request.confirmed_ikr, ensure_ascii=False),
                    nonce=resolved_nonce,
                ),
            ]
        )
    if request.mode == "canvas":
        sections.extend(
            [
                "confirmed_smarter:",
                wrap_untrusted_data(
                    "confirmed_smarter",
                    json.dumps(request.confirmed_smarter, ensure_ascii=False),
                    nonce=resolved_nonce,
                ),
            ]
        )
        if effective_active_field is None:
            sections.extend(
                [
                    "canvas_context:",
                    wrap_untrusted_data(
                        "canvas_context",
                        json.dumps(request.canvas_context, ensure_ascii=False),
                        nonce=resolved_nonce,
                    ),
                ]
            )
    sections.extend(
        [
            "user_message:",
            wrap_untrusted_data("user_message", request.user_message, nonce=resolved_nonce),
        ]
    )
    messages.append({"role": "user", "content": "\n".join(sections)})
    return messages


def measure_payload_chars(request: ChatCompletionRequest) -> int:
    """Возвращает длину финального payload (messages + functions + response_format) в символах."""
    payload: dict[str, Any] = {
        "messages": request.messages,
        "functions": request.functions,
    }
    if request.response_format is not None:
        payload["response_format"] = request.response_format
    return len(json.dumps(payload, ensure_ascii=False))


def _measure_parts(
    messages: list[dict[str, Any]],
    functions: list[dict[str, Any]],
    response_format: dict[str, Any] | None,
) -> int:
    payload: dict[str, Any] = {"messages": messages, "functions": functions}
    if response_format is not None:
        payload["response_format"] = response_format
    return len(json.dumps(payload, ensure_ascii=False))


def _detect_turn_nonce(messages: list[dict[str, Any]], explicit_nonce: str | None) -> str | None:
    if explicit_nonce:
        return explicit_nonce
    for msg in messages[1:]:
        content = msg.get("content")
        if isinstance(content, str):
            match = _NONCE_DETECT_RE.search(content)
            if match is not None:
                return match.group(1)
    return None


def _find_context_message_index(messages: list[dict[str, Any]]) -> int | None:
    for idx in range(1, len(messages)):
        msg = messages[idx]
        content = msg.get("content")
        if (
            msg.get("role") == "user"
            and isinstance(content, str)
            and (_CONTEXT_HEADER in content or "source_id=user_message>>>" in content)
        ):
            return idx
    return None


def _replace_section_block(
    context_text: str,
    *,
    source_id: str,
    nonce: str,
    new_body: str,
) -> str | None:
    escaped_nonce = re.escape(nonce)
    escaped_id = re.escape(source_id)
    pattern = re.compile(
        rf"(<<<UNTRUSTED_DATA_{escaped_nonce}\s+source_id={escaped_id}>>>\n)(.*?)(\n<<<END_UNTRUSTED_DATA_{escaped_nonce}>>>)",
        flags=re.DOTALL,
    )
    match = pattern.search(context_text)
    if match is None:
        return None
    safe_body = re.sub(
        rf"<<<(?:END_)?UNTRUSTED_DATA_{escaped_nonce}[^>]*>>>",
        "[REDACTED_MARKER]",
        new_body,
        flags=re.IGNORECASE,
    )
    return f"{context_text[: match.start(2)]}{safe_body}{context_text[match.end(2) :]}"


def _extract_section_body(context_text: str, *, source_id: str, nonce: str) -> str | None:
    escaped_nonce = re.escape(nonce)
    escaped_id = re.escape(source_id)
    pattern = re.compile(
        rf"<<<UNTRUSTED_DATA_{escaped_nonce}\s+source_id={escaped_id}>>>\n(.*?)\n<<<END_UNTRUSTED_DATA_{escaped_nonce}>>>",
        flags=re.DOTALL,
    )
    match = pattern.search(context_text)
    return match.group(1) if match is not None else None


def _truncate_text_value(text: str, limit: int) -> str:
    if limit <= 0:
        return "[сокращено]"
    if len(text) <= limit:
        return text
    if limit <= 3:
        return text[:limit]
    return f"{text[: limit - 3]}..."


def _shrink_json_values(value: Any, str_limit: int, list_limit: int) -> Any:
    """Рекурсивно сокращает длинные строки и списки внутри JSON-структуры."""
    if isinstance(value, str):
        return _truncate_text_value(value, str_limit)
    if isinstance(value, dict):
        return {k: _shrink_json_values(v, str_limit, list_limit) for k, v in value.items()}
    if isinstance(value, list):
        sliced = value[-list_limit:] if list_limit > 0 else []
        return [_shrink_json_values(item, str_limit, list_limit) for item in sliced]
    return value


def _compress_available_materials_step(
    messages: list[dict[str, Any]],
    ctx_idx: int,
    nonce: str,
    protected_codes: set[str],
    functions: list[dict[str, Any]],
    response_format: dict[str, Any] | None,
    max_chars: int,
) -> None:
    """Шаг 2 каскада: усечение title <= 80 и ограничение незапрошенных материалов."""
    raw_body = _extract_section_body(
        str(messages[ctx_idx]["content"]),
        source_id="available_materials",
        nonce=nonce,
    )
    if raw_body is None:
        return
    try:
        items = json.loads(raw_body)
    except json.JSONDecodeError:
        return
    if not isinstance(items, list) or not items:
        return

    changed = False
    for item in items:
        if isinstance(item, dict) and isinstance(item.get("title"), str):
            title = item["title"]
            if len(title) > _MAX_MATERIAL_TITLE_CHARS:
                item["title"] = f"{title[: _MAX_MATERIAL_TITLE_CHARS - 3]}..."
                changed = True

    if changed:
        replaced = _replace_section_block(
            str(messages[ctx_idx]["content"]),
            source_id="available_materials",
            nonce=nonce,
            new_body=json.dumps(items, ensure_ascii=False),
        )
        if replaced is not None:
            messages[ctx_idx]["content"] = replaced

    if _measure_parts(messages, functions, response_format) <= max_chars:
        return

    # Удаляем незапрошенные материалы с хвоста, сохраняя requested_material_ids и read_source_codes.
    unprotected_indices = [
        idx
        for idx, item in enumerate(items)
        if not (isinstance(item, dict) and str(item.get("code", "")) in protected_codes)
    ]
    if not unprotected_indices:
        return

    # Если незапрошенных записей много, сначала отсекаем лишний хвост сверх 15, затем по одной.
    drop_order = list(reversed(unprotected_indices))
    if len(drop_order) > 15:
        batch_drop = set(drop_order[:-15])
        items = [item for idx, item in enumerate(items) if idx not in batch_drop]
        replaced = _replace_section_block(
            str(messages[ctx_idx]["content"]),
            source_id="available_materials",
            nonce=nonce,
            new_body=json.dumps(items, ensure_ascii=False),
        )
        if replaced is not None:
            messages[ctx_idx]["content"] = replaced
        if _measure_parts(messages, functions, response_format) <= max_chars:
            return

    while _measure_parts(messages, functions, response_format) > max_chars:
        last_unprotected = next(
            (
                idx
                for idx in range(len(items) - 1, -1, -1)
                if not (
                    isinstance(items[idx], dict)
                    and str(items[idx].get("code", "")) in protected_codes
                )
            ),
            None,
        )
        if last_unprotected is None:
            break
        items.pop(last_unprotected)
        replaced = _replace_section_block(
            str(messages[ctx_idx]["content"]),
            source_id="available_materials",
            nonce=nonce,
            new_body=json.dumps(items, ensure_ascii=False),
        )
        if replaced is None:
            break
        messages[ctx_idx]["content"] = replaced


def _compress_context_fields_step(
    messages: list[dict[str, Any]],
    ctx_idx: int,
    nonce: str,
    functions: list[dict[str, Any]],
    response_format: dict[str, Any] | None,
    max_chars: int,
) -> None:
    """Шаг 3 каскада: сжатие description/onboarding, confirmed_ikr и current_artifact."""
    # Порядок сжатия: описание/онбординг -> confirmed_ikr -> current_artifact -> summary.
    text_caps = (400, 120, 0)
    for cap in text_caps:
        if _measure_parts(messages, functions, response_format) <= max_chars:
            return
        desc_body = _extract_section_body(
            str(messages[ctx_idx]["content"]),
            source_id="project_description",
            nonce=nonce,
        )
        if desc_body is not None and len(desc_body) > cap:
            replaced = _replace_section_block(
                str(messages[ctx_idx]["content"]),
                source_id="project_description",
                nonce=nonce,
                new_body=_truncate_text_value(desc_body, cap),
            )
            if replaced is not None:
                messages[ctx_idx]["content"] = replaced

        if _measure_parts(messages, functions, response_format) <= max_chars:
            return
        onb_body = _extract_section_body(
            str(messages[ctx_idx]["content"]),
            source_id="onboarding",
            nonce=nonce,
        )
        if onb_body is not None:
            new_onb = "{}" if cap == 0 else _shrink_json_text(onb_body, str_limit=cap, list_limit=3)
            if len(new_onb) < len(onb_body):
                replaced = _replace_section_block(
                    str(messages[ctx_idx]["content"]),
                    source_id="onboarding",
                    nonce=nonce,
                    new_body=new_onb,
                )
                if replaced is not None:
                    messages[ctx_idx]["content"] = replaced

    for str_cap, list_cap in ((400, 5), (120, 2), (0, 0)):
        for section_id in (
            "confirmed_ikr",
            "confirmed_smarter",
            "canvas_context",
        ):
            if _measure_parts(messages, functions, response_format) <= max_chars:
                return
            section_body = _extract_section_body(
                str(messages[ctx_idx]["content"]),
                source_id=section_id,
                nonce=nonce,
            )
            if section_body is None:
                continue
            new_section = (
                '{"_truncated": true}'
                if str_cap == 0
                else _shrink_json_text(section_body, str_limit=str_cap, list_limit=list_cap)
            )
            if len(new_section) < len(section_body):
                replaced = _replace_section_block(
                    str(messages[ctx_idx]["content"]),
                    source_id=section_id,
                    nonce=nonce,
                    new_body=new_section,
                )
                if replaced is not None:
                    messages[ctx_idx]["content"] = replaced

    for str_cap, list_cap in ((600, 10), (200, 4), (60, 2), (0, 0)):
        if _measure_parts(messages, functions, response_format) <= max_chars:
            return
        art_body = _extract_section_body(
            str(messages[ctx_idx]["content"]),
            source_id="current_artifact",
            nonce=nonce,
        )
        if art_body is None:
            break
        new_art = (
            '{"_truncated": true}'
            if str_cap == 0
            else _shrink_json_text(art_body, str_limit=str_cap, list_limit=list_cap)
        )
        if len(new_art) < len(art_body):
            replaced = _replace_section_block(
                str(messages[ctx_idx]["content"]),
                source_id="current_artifact",
                nonce=nonce,
                new_body=new_art,
            )
            if replaced is not None:
                messages[ctx_idx]["content"] = replaced

    if _measure_parts(messages, functions, response_format) > max_chars:
        ctx_text = str(messages[ctx_idx]["content"])
        reset_text = re.sub(
            r"(?m)^related_artifacts_summary: .*$",
            "related_artifacts_summary: []",
            ctx_text,
            count=1,
        )
        if reset_text != ctx_text:
            messages[ctx_idx]["content"] = reset_text


def _shrink_json_text(raw_json: str, *, str_limit: int, list_limit: int) -> str:
    try:
        parsed = json.loads(raw_json)
    except json.JSONDecodeError:
        return _truncate_text_value(raw_json, str_limit)
    shrunk = _shrink_json_values(parsed, str_limit, list_limit)
    return json.dumps(shrunk, ensure_ascii=False)


def _compress_artifact_and_repair_step(
    messages: list[dict[str, Any]],
    ctx_idx: int,
    nonce: str | None,
    functions: list[dict[str, Any]],
    response_format: dict[str, Any] | None,
    max_chars: int,
) -> None:
    """Шаг 4 каскада: сжатие ответа инструмента get_artifact и деталей repair-запроса."""
    for idx in range(ctx_idx + 1, len(messages)):
        if _measure_parts(messages, functions, response_format) <= max_chars:
            return
        msg = messages[idx]
        tool_name = msg.get("name")
        if msg.get("role") == "function" and tool_name in {
            "get_artifact",
            "list_backlog",
            "get_sprint",
        }:
            raw_content = msg.get("content")
            if not isinstance(raw_content, str):
                continue
            try:
                payload = json.loads(raw_content)
            except json.JSONDecodeError:
                continue
            if not isinstance(payload, dict) or "data" not in payload:
                continue
            data_field = payload["data"]
            source_id = (
                f"artifact:{payload.get('stage', 'unknown')}"
                if tool_name == "get_artifact"
                else str(tool_name)
            )
            if isinstance(data_field, str):
                inner, was_wrapped, detected_nonce = _unwrap_untrusted_data(data_field, nonce)
                for cap in (800, 250, 0):
                    shrunk_inner = (
                        '{"truncated": true}'
                        if cap == 0
                        else _shrink_json_text(inner, str_limit=cap, list_limit=3)
                    )
                    payload["truncated"] = True
                    payload["data"] = (
                        wrap_untrusted_data(
                            source_id,
                            shrunk_inner,
                            nonce=detected_nonce,
                        )
                        if was_wrapped
                        else shrunk_inner
                    )
                    msg["content"] = json.dumps(payload, ensure_ascii=False)
                    if _measure_parts(messages, functions, response_format) <= max_chars:
                        return
            elif isinstance(data_field, dict):
                payload["truncated"] = True
                payload["data"] = {"truncated": True}
                msg["content"] = json.dumps(payload, ensure_ascii=False)

    for idx in range(ctx_idx + 1, len(messages)):
        if _measure_parts(messages, functions, response_format) <= max_chars:
            return
        msg = messages[idx]
        if (
            msg.get("role") == "assistant"
            and "function_call" not in msg
            and isinstance(msg.get("content"), str)
            and len(msg["content"]) > 240
        ):
            msg["content"] = _truncate_text_value(msg["content"], 240)

    for idx in range(ctx_idx + 1, len(messages)):
        if _measure_parts(messages, functions, response_format) <= max_chars:
            return
        msg = messages[idx]
        if (
            msg.get("role") == "user"
            and isinstance(msg.get("content"), str)
            and len(msg["content"]) > len(_COMPACT_REPAIR_HINT)
        ):
            msg["content"] = _COMPACT_REPAIR_HINT


def _compress_get_materials_step(
    messages: list[dict[str, Any]],
    ctx_idx: int,
    nonce: str | None,
    updated_slices: dict[str, str],
    functions: list[dict[str, Any]],
    response_format: dict[str, Any] | None,
    max_chars: int,
) -> None:
    """Шаг 5 каскада: усечение выдачи get_materials с пересборкой JSON и обновлением срезов."""
    entries: list[tuple[int, int, str, str, bool, str | None, int]] = []
    parsed_msgs: dict[int, dict[str, Any]] = {}

    for msg_idx in range(ctx_idx + 1, len(messages)):
        msg = messages[msg_idx]
        if msg.get("role") != "function" or msg.get("name") != "get_materials":
            continue
        raw_content = msg.get("content")
        if not isinstance(raw_content, str):
            continue
        try:
            payload = json.loads(raw_content)
        except json.JSONDecodeError:
            continue
        if not isinstance(payload, dict):
            continue
        mats = payload.get("materials")
        if not isinstance(mats, list):
            continue
        parsed_msgs[msg_idx] = payload
        for mat_idx, item in enumerate(mats):
            if not isinstance(item, dict):
                continue
            code = str(item.get("code", "")).strip()
            content_val = item.get("content")
            if not code or not isinstance(content_val, str):
                continue
            raw_slice, was_wrapped, item_nonce = _unwrap_untrusted_data(content_val, nonce)
            min_len = _MIN_MATERIAL_SLICE_CHARS if len(raw_slice) > _MIN_MATERIAL_SLICE_CHARS else 0
            entries.append((msg_idx, mat_idx, code, raw_slice, was_wrapped, item_nonce, min_len))

    if not entries:
        return

    # Текущее состояние срезов в списке (mutable).
    state: list[list[Any]] = [list(e) for e in entries]
    while True:
        current_chars = _measure_parts(messages, functions, response_format)
        if current_chars <= max_chars:
            return
        excess = current_chars - max_chars

        # Ищем самый длинный срез, который ещё можно укоротить сверх min_len.
        best_pos: int | None = None
        best_len = -1
        for pos, item in enumerate(state):
            raw_slice = str(item[3])
            min_len = int(item[6])
            if len(raw_slice) > min_len and len(raw_slice) > best_len:
                best_len = len(raw_slice)
                best_pos = pos

        if best_pos is None:
            return

        target = state[best_pos]
        msg_idx = int(target[0])
        mat_idx = int(target[1])
        code = str(target[2])
        raw_slice = str(target[3])
        was_wrapped = bool(target[4])
        item_nonce = target[5]
        min_len = int(target[6])

        available_to_cut = len(raw_slice) - min_len
        cut = min(available_to_cut, max(excess, 1))
        new_slice = raw_slice[: len(raw_slice) - cut]
        target[3] = new_slice

        payload = parsed_msgs[msg_idx]
        mat_entry = payload["materials"][mat_idx]
        mat_entry["truncated"] = True
        mat_entry["content"] = (
            wrap_untrusted_data(code, new_slice, nonce=item_nonce) if was_wrapped else new_slice
        )
        messages[msg_idx]["content"] = json.dumps(payload, ensure_ascii=False)
        updated_slices[code] = new_slice


def enforce_input_budget(
    request: ChatCompletionRequest,
    *,
    max_chars: int = MAX_INPUT_BUDGET_CHARS,
    requested_material_ids: Collection[str] = (),
    read_source_codes: Collection[str] = (),
    read_source_slices: Mapping[str, str] | None = None,
    nonce: str | None = None,
) -> InputBudgetResult:
    """Сжимает payload запроса до <= max_chars без изменения messages[0] и синхронизирует срезы."""
    updated_slices = dict(read_source_slices) if read_source_slices is not None else {}
    initial_chars = measure_payload_chars(request)
    if initial_chars <= max_chars:
        return InputBudgetResult(
            payload_chars=initial_chars,
            trimmed=False,
            read_source_slices=updated_slices,
        )

    messages = [copy.deepcopy(msg) for msg in request.messages]
    detected_nonce = _detect_turn_nonce(messages, nonce)
    ctx_idx = _find_context_message_index(messages)

    # Шаг 1: удаление старых пар истории до контекстного сообщения.
    if ctx_idx is not None:
        while (
            ctx_idx > 1
            and _measure_parts(messages, request.functions, request.response_format) > max_chars
        ):
            if ctx_idx - 1 >= 2:
                del messages[1:3]
                ctx_idx -= 2
            else:
                del messages[1]
                ctx_idx -= 1

    # Шаг 2: сжатие каталога available_materials (title <= 80 + лимит незапрошенных).
    if (
        ctx_idx is not None
        and detected_nonce is not None
        and _measure_parts(messages, request.functions, request.response_format) > max_chars
    ):
        protected_codes = {
            *(code.strip().upper() for code in requested_material_ids if code.strip()),
            *(code.strip().upper() for code in read_source_codes if code.strip()),
            *(code.strip().upper() for code in updated_slices if code.strip()),
        }
        _compress_available_materials_step(
            messages,
            ctx_idx,
            detected_nonce,
            protected_codes,
            request.functions,
            request.response_format,
            max_chars,
        )

    # Шаг 3: сжатие длинных полей current_artifact / project_description / onboarding.
    if (
        ctx_idx is not None
        and detected_nonce is not None
        and _measure_parts(messages, request.functions, request.response_format) > max_chars
    ):
        _compress_context_fields_step(
            messages,
            ctx_idx,
            detected_nonce,
            request.functions,
            request.response_format,
            max_chars,
        )

    # Шаг 4: сжатие get_artifact и деталей repair.
    effective_ctx_idx = ctx_idx if ctx_idx is not None else 0
    if _measure_parts(messages, request.functions, request.response_format) > max_chars:
        _compress_artifact_and_repair_step(
            messages,
            effective_ctx_idx,
            detected_nonce,
            request.functions,
            request.response_format,
            max_chars,
        )

    # Шаг 5: усечение выдачи get_materials и пересборка role="function" JSON.
    if _measure_parts(messages, request.functions, request.response_format) > max_chars:
        _compress_get_materials_step(
            messages,
            effective_ctx_idx,
            detected_nonce,
            updated_slices,
            request.functions,
            request.response_format,
            max_chars,
        )

    request.messages = messages
    final_chars = measure_payload_chars(request)
    if final_chars > max_chars:
        raise AppError(
            code="LLM_CONTEXT_TOO_LARGE",
            message="Размер входного контекста превышает допустимый лимит модели",
            status_code=422,
        )

    return InputBudgetResult(
        payload_chars=final_chars,
        trimmed=True,
        read_source_slices=updated_slices,
    )
