"""Сборщик и строгий фильтр публичных шагов агента (agent_steps)."""

from __future__ import annotations

import re
from collections.abc import Iterable
from typing import Any

from app.schemas.dialog import AgentStepOut

__all__ = ["AgentStepCollector", "append_draft_ready_step", "sanitize_agent_steps"]

_VALID_SOURCE_CODE_RE = re.compile(r"^[A-Z][0-9]{2,4}$")
_ALLOWED_STEP_TYPES = frozenset({"step_started", "tool_result", "draft_ready"})
_URL_LEAK_RE = re.compile(r"(?:https?://|www\.)\S+", re.IGNORECASE)
_NONCE_LEAK_RE = re.compile(r"<<<(?:END_)?UNTRUSTED_DATA_[^>]*>>>", re.IGNORECASE)


def _filter_source_codes(raw_codes: Iterable[Any] | None) -> list[str] | None:
    """Оставляет только допустимые коды источников по allowlist ^[A-Z][0-9]{2,4}$."""
    if raw_codes is None or isinstance(raw_codes, str | bytes | bytearray):
        return None
    cleaned: list[str] = []
    seen: set[str] = set()
    for item in raw_codes:
        if not isinstance(item, str):
            continue
        norm = item.strip().upper()
        if _VALID_SOURCE_CODE_RE.fullmatch(norm) and norm not in seen:
            seen.add(norm)
            cleaned.append(norm)
    return cleaned or None


def _redact_step_text(value: Any, forbidden_tokens: tuple[str, ...]) -> str | None:
    """Очищает строковое поле шага от URL, nonce-маркеров и секретных идентификаторов хода."""
    if value is None:
        return None
    text = str(value).strip()
    if not text:
        return None
    text = _NONCE_LEAK_RE.sub("[REDACTED]", text)
    text = _URL_LEAK_RE.sub("[REDACTED_URL]", text)
    for token in forbidden_tokens:
        if token and token in text:
            text = text.replace(token, "[REDACTED]")
    return text[:200]


def sanitize_agent_steps(
    raw_steps: list[dict[str, Any]],
    draft_id: str | None = None,
    *,
    forbidden_tokens: Iterable[str] = (),
) -> list[dict[str, Any]]:
    """Оставляет только разрешённые фактические шаги AgentStepOut (политика Redaction)."""
    tokens = tuple(tok for tok in forbidden_tokens if isinstance(tok, str) and len(tok) >= 6)
    sanitized: list[dict[str, Any]] = []
    for step in raw_steps:
        if not isinstance(step, dict):
            continue
        step_type = str(step.get("type") or "").strip()
        if step_type not in _ALLOWED_STEP_TYPES:
            continue

        resolved_draft_id: str | None = None
        if step_type == "draft_ready":
            raw_draft_id = draft_id if draft_id else step.get("draft_id")
            if not isinstance(raw_draft_id, str) or not raw_draft_id.strip():
                continue
            resolved_draft_id = raw_draft_id.strip()

        raw_duration = step.get("duration_ms")
        duration_ms: int | None = None
        if isinstance(raw_duration, int) and not isinstance(raw_duration, bool):
            duration_ms = max(0, raw_duration)

        clean_step = AgentStepOut(
            type=step_type,
            seq=len(sanitized) + 1,
            kind=_redact_step_text(step.get("kind"), tokens),
            label_ru=_redact_step_text(step.get("label_ru"), tokens),
            tool_name=_redact_step_text(step.get("tool_name"), tokens),
            status=_redact_step_text(step.get("status"), tokens),
            source_codes=_filter_source_codes(step.get("source_codes")),
            duration_ms=duration_ms,
            draft_id=resolved_draft_id,
        )
        sanitized.append(clean_step.model_dump(exclude_none=True))
    return sanitized


def append_draft_ready_step(
    steps: list[dict[str, Any]],
    *,
    draft_id: str,
    target_label: str | None = None,
    source_codes: Iterable[str] | None = None,
) -> list[dict[str, Any]]:
    """Добавляет фактический шаг draft_ready только при сохранённом draft_id."""
    label = (
        f"Подготовлен черновик для поля «{target_label}»"
        if target_label
        else "Подготовлен черновик ответа"
    )
    updated = list(steps)
    updated.append(
        {
            "type": "draft_ready",
            "seq": len(updated) + 1,
            "kind": "draft",
            "label_ru": label,
            "status": "ok",
            "source_codes": _filter_source_codes(source_codes),
            "draft_id": draft_id,
        }
    )
    return sanitize_agent_steps(updated, draft_id=draft_id)


class AgentStepCollector:
    """Накапливает фактические наблюдаемые шаги выполнения агента за один ход."""

    def __init__(self) -> None:
        self._steps: list[dict[str, Any]] = []

    def record_step_started(
        self,
        tool_name: str,
        label_ru: str,
        *,
        kind: str = "tool_call",
    ) -> None:
        """Фиксирует реальный старт вызова инструмента."""
        self._steps.append(
            {
                "type": "step_started",
                "seq": len(self._steps) + 1,
                "kind": kind,
                "tool_name": tool_name,
                "label_ru": label_ru,
            }
        )

    def record_tool_result(
        self,
        tool_name: str,
        *,
        status: str,
        source_codes: Iterable[str] | None = None,
        duration_ms: int | None = None,
    ) -> None:
        """Фиксирует завершение реального вызова ToolRegistry.dispatch."""
        self._steps.append(
            {
                "type": "tool_result",
                "seq": len(self._steps) + 1,
                "kind": "tool_result",
                "tool_name": tool_name,
                "status": status,
                "source_codes": _filter_source_codes(source_codes),
                "duration_ms": duration_ms,
            }
        )

    def to_steps(
        self,
        *,
        draft_id: str | None = None,
        forbidden_tokens: Iterable[str] = (),
    ) -> list[dict[str, Any]]:
        """Возвращает очищенный список фактических шагов агента."""
        return sanitize_agent_steps(
            self._steps,
            draft_id=draft_id,
            forbidden_tokens=forbidden_tokens,
        )
