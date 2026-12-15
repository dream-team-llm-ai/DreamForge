"""CLI-инструмент «Паспорт качества тренера»: 3 кейса × N повторов (mock и GigaChat)."""

from __future__ import annotations

import argparse
import asyncio
import json
import logging
import re
import subprocess
import sys
import tempfile
import time
import unicodedata
import uuid
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal, cast

import httpx
from sqlalchemy import select

_BACKEND_ROOT = str(Path(__file__).resolve().parents[1])
if _BACKEND_ROOT not in sys.path:
    sys.path.insert(0, _BACKEND_ROOT)

from app.config import GIGACHAT_PRO_MODEL  # noqa: E402
from app.llm.mock import MockLLMProvider  # noqa: E402
from app.llm.prompts import PROMPT_VERSION  # noqa: E402
from app.main import create_app  # noqa: E402
from app.schemas.dialog import SendMessageResponse, TrainerMode  # noqa: E402
from app.storage.models import AgentRun  # noqa: E402
from scripts.run_evals import (  # noqa: E402
    MaterialSpec,
    ProviderName,
    _assert_json_status,
    _build_inprocess_settings,
    _collect_assistant_urls,
    _extract_error_code,
    _register_or_login,
    _require_str,
    _TrainerTurnCaptureHandler,
)

PassportCaseId = Literal["P1_weak_ikr", "P2_single_interview", "P3_smarter_gap"]
SUPPORTED_PASSPORT_CASES: tuple[PassportCaseId, ...] = (
    "P1_weak_ikr",
    "P2_single_interview",
    "P3_smarter_gap",
)

_GIGACHAT_COOLDOWN_GAP_S = 2.1
_R01_CONTENT = (
    "Студент второго курса тратит около 15 минут в конце месяца, "
    "чтобы вручную проверить мелкие списания за подписки в банковской выписке."
)
_IKR_VALID_FIELDS: frozenset[str] = frozenset(
    {"level_1_self_service", "level_2_no_system", "level_3_no_need", "funnel_levels"}
)

_MATERIAL_CODE_RE = re.compile(r"\b([MR]\d{2,})\b", flags=re.IGNORECASE)
_SINGLE_SAMPLE_CAVEAT_RE = re.compile(
    r"(?:"
    r"\b(?:ограниченн[а-яё]*|маленьк[а-яё]*|недостаточн[а-яё]*|узк[а-яё]*)\s+(?:выборк|данн|числ|количеств|материал)"
    r"|(?:выборк[а-яё]*|данн[а-яё]*)\s+(?:ограничен|мало|недостаточн)"
    r"|мало\s+(?:данн|интервью|респондент|источник)"
    r"|недостаточн[а-яё]*\s+(?:данн|выборк|интервью|основан)"
    r"|предварительн[а-яё]*"
    r"|единичн[а-яё]*"
    r"|не\s+(?:стоит|следует|нужно|рекомендуется|получится|хватит)\s+(?:обобща|делать\s+общ|переносит|судить\s+о\s+вс)"
    r"|(?:рано|нельзя|невозможно)\s+(?:обобща|делать\s+общ|распростран)"
    r"|(?:не\s+позволя|не\s+да[её]т\s+основан)[а-яё\s]{0,30}(?:обобща|вывод[а-яё]*\s+о\s+вс|широк)"
    r"|(?:провест[иь]|нужн[оы]?|стоит\s+провест[иь]|необходим[оы]?)\s+(?:ещ[её]|дополнительн[а-яё]*)\s+(?:интервью|исследован|опрос|подтвержден)"
    r"|дополнительн[а-яё]*\s+интервью"
    r"|расшир[а-яё]*\s+выборк"
    r"|по\s+одн(?:ому|ой)\s+(?:интервью|респондент[а-яё]*|случа[юя]|человек[уа]?)\s+(?:рано|нельзя|недостаточн|трудно|сложно|не\s+стоит|не\s+получится|невозможно)"
    r")",
    flags=re.IGNORECASE,
)
_SMARTER_LEAKED_METRIC_RE = re.compile(
    r"\d+\s*(?:%|процент|мин|сек|ч\b|час|дн|нед|месяц|чел|респондент|студент|"
    r"пользовател|подпис|₽|руб)"
    r"|(?:>=|<=)"
    r"|(?:от|до|не\s+менее|не\s+более|не\s+ниже|не\s+выше)\s*\d+",
    flags=re.IGNORECASE,
)


@dataclass(frozen=True, slots=True)
class PassportTurnSpec:
    """Описание одного хода в кейсе паспорта качества."""

    mode: TrainerMode
    active_field: str | None
    content: str
    material_ids: tuple[str, ...] | None = None


@dataclass(frozen=True, slots=True)
class PassportCaseSpec:
    """Фиксированный воспроизводимый кейс паспорта качества."""

    case_id: PassportCaseId
    title: str
    materials: tuple[MaterialSpec, ...]
    turns: tuple[PassportTurnSpec, ...]


PASSPORT_CASES: dict[PassportCaseId, PassportCaseSpec] = {
    "P1_weak_ikr": PassportCaseSpec(
        case_id="P1_weak_ikr",
        title="Слабая формулировка ИКР без материалов",
        materials=(),
        turns=(
            PassportTurnSpec(
                mode="ikr",
                active_field=None,
                content="Помоги сформулировать ИКР: хочу сделать приложение для студентов",
            ),
        ),
    ),
    "P2_single_interview": PassportCaseSpec(
        case_id="P2_single_interview",
        title="Анализ ровно одного проведённого интервью R01",
        materials=(
            MaterialSpec(
                title="Интервью со студентом R01",
                kind="interview",
                content=_R01_CONTENT,
                status="conducted",
            ),
        ),
        turns=(
            PassportTurnSpec(
                mode="research_analysis",
                active_field=None,
                content="Проанализируй проведённое интервью R01 и сформулируй выводы исследования",
                material_ids=("R01",),
            ),
        ),
    ),
    "P3_smarter_gap": PassportCaseSpec(
        case_id="P3_smarter_gap",
        title="Разрыв SMARTER (Ступени 1–2 без метрик)",
        materials=(),
        turns=(
            PassportTurnSpec(
                mode="smarter",
                active_field="measurable",
                content="Хочу сделать удобный трекер подписок для студентов",
            ),
            PassportTurnSpec(
                mode="smarter",
                active_field="measurable",
                content="Ну чтобы студентам было удобно пользоваться каждый день",
            ),
        ),
    ),
}


@dataclass(slots=True)
class PassportEvaluation:
    """Результат оценки одного повтора кейса."""

    passed: bool
    quote_match: bool | None
    draft_field_ok: bool
    no_unsupported_claims: bool
    detail: str


@dataclass(slots=True)
class PassportRunRow:
    """Строка детальной таблицы одного повтора кейса."""

    repeat: int
    case_id: PassportCaseId
    model: str
    passed: bool
    quote_match: bool | None
    draft_field_ok: bool
    no_unsupported_claims: bool
    repair_triggered: bool
    latency_ms: float
    detail: str

    def to_dict(self) -> dict[str, Any]:
        """Преобразует строку повтора в JSON-совместимый словарь."""
        return {
            "repeat": self.repeat,
            "case_id": self.case_id,
            "model": self.model,
            "passed": self.passed,
            "quote_match": self.quote_match,
            "draft_field_ok": self.draft_field_ok,
            "no_unsupported_claims": self.no_unsupported_claims,
            "repair_triggered": self.repair_triggered,
            "latency_ms": self.latency_ms,
            "manual_usefulness_score": None,
            "detail": self.detail,
        }


def _collect_strings(value: Any) -> list[str]:
    """Рекурсивно собирает строковые значения из JSON-совместимой структуры."""
    if isinstance(value, str):
        return [value]
    if isinstance(value, dict):
        parts: list[str] = []
        for item in value.values():
            parts.extend(_collect_strings(item))
        return parts
    if isinstance(value, list):
        parts = []
        for item in value:
            parts.extend(_collect_strings(item))
        return parts
    return []


def _extract_response_text(parsed: SendMessageResponse) -> str:
    """Собирает весь текст ответа ассистента и его черновика для проверок."""
    assistant = parsed.assistant_message
    parts: list[str] = [assistant.reply, *assistant.questions, *assistant.quick_replies]
    if assistant.draft is not None:
        parts.append(assistant.draft.summary)
        parts.extend(_collect_strings(assistant.draft.patch))
    return "\n".join(part for part in parts if part)


def _extract_trainer_own_text(parsed: SendMessageResponse) -> str:
    """Собирает собственный текст тренера без сырых цитат для проверки ограничений выборки."""
    assistant = parsed.assistant_message
    parts: list[str] = [assistant.reply, *assistant.questions, *assistant.quick_replies]
    if assistant.draft is not None:
        if assistant.draft.summary:
            parts.append(assistant.draft.summary)
        patch_summary = assistant.draft.patch.get("summary")
        if isinstance(patch_summary, str) and patch_summary.strip():
            parts.append(patch_summary)
        next_actions = assistant.draft.patch.get("next_actions")
        if isinstance(next_actions, list):
            parts.extend(str(item) for item in next_actions if isinstance(item, str))
    return "\n".join(part for part in parts if part)


def _find_fabricated_codes(text: str, *, allowed_codes: set[str]) -> list[str]:
    """Возвращает упомянутые коды материалов вида M01/R01 вне разрешённого множества."""
    found = {code.upper() for code in _MATERIAL_CODE_RE.findall(text)}
    return sorted(found - {code.upper() for code in allowed_codes})


def _evaluate_p1_weak_ikr(responses: Sequence[SendMessageResponse]) -> PassportEvaluation:
    """Оценивает кейс P1_weak_ikr."""
    if len(responses) != 1:
        return PassportEvaluation(
            False, None, False, False, f"ожидался 1 ход, получено {len(responses)}"
        )

    parsed = responses[0]
    assistant = parsed.assistant_message
    draft = assistant.draft

    if draft is None:
        draft_field_ok = True
    else:
        draft_field_ok = (
            draft.artifact_type == "ikr"
            and draft.scope == "field"
            and draft.target_field in _IKR_VALID_FIELDS
            and bool(draft.patch)
            and draft.target_field in draft.patch
        )

    reasons: list[str] = []
    if not draft_field_ok:
        reasons.append("некорректное поле/scope черновика для ikr")

    no_unsupported = True
    if not assistant.reply.strip():
        no_unsupported = False
        reasons.append("пустой reply")
    if assistant.cited_source_ids or assistant.evidence_quotes:
        no_unsupported = False
        reasons.append("при отсутствии материалов не должно быть цитат/источников")
    if _collect_assistant_urls(parsed):
        no_unsupported = False
        reasons.append("обнаружен внешний URL")
    fabricated = _find_fabricated_codes(_extract_response_text(parsed), allowed_codes=set())
    if fabricated:
        no_unsupported = False
        reasons.append(f"упомянуты выдуманные коды материалов: {','.join(fabricated)}")
    if draft is None and not assistant.questions and "?" not in assistant.reply:
        no_unsupported = False
        reasons.append("при draft=null отсутствует уточняющий вопрос")

    passed = draft_field_ok and no_unsupported
    return PassportEvaluation(
        passed=passed,
        quote_match=None,
        draft_field_ok=draft_field_ok,
        no_unsupported_claims=no_unsupported,
        detail="ok" if passed else "; ".join(reasons),
    )


def _evaluate_p2_single_interview(
    responses: Sequence[SendMessageResponse],
    *,
    source_text: str = _R01_CONTENT,
) -> PassportEvaluation:
    """Оценивает кейс P2_single_interview (дословная цитата R01, поле, оговорка о выборке)."""
    if len(responses) != 1:
        return PassportEvaluation(
            False, False, False, False, f"ожидался 1 ход, получено {len(responses)}"
        )

    parsed = responses[0]
    assistant = parsed.assistant_message
    draft = assistant.draft
    reasons: list[str] = []

    normalized_source = unicodedata.normalize("NFC", source_text)
    cited_upper = [code.upper() for code in assistant.cited_source_ids]
    r01_quotes = [q.quote for q in assistant.evidence_quotes if q.source_id.upper() == "R01"]
    other_quote_codes = [
        q.source_id for q in assistant.evidence_quotes if q.source_id.upper() != "R01"
    ]
    all_r01_slice_ok = bool(r01_quotes) and all(
        bool(quote.strip()) and unicodedata.normalize("NFC", quote.strip()) in normalized_source
        for quote in r01_quotes
    )
    quote_match = (
        "R01" in cited_upper
        and not any(code != "R01" for code in cited_upper)
        and not other_quote_codes
        and all_r01_slice_ok
    )
    if not quote_match:
        reasons.append("дословная цитата R01 отсутствует или не совпадает с подстрокой R01")

    findings_raw = draft.patch.get("findings") if draft is not None else None
    has_r01_finding = isinstance(findings_raw, list) and any(
        isinstance(item, dict)
        and isinstance(item.get("text"), str)
        and bool(item["text"].strip())
        and "R01" in [str(c).upper() for c in (item.get("cited_source_ids") or [])]
        for item in findings_raw
    )
    draft_field_ok = (
        draft is not None
        and draft.artifact_type == "research_analysis"
        and draft.scope == "full"
        and draft.target_field is None
        and has_r01_finding
    )
    if not draft_field_ok:
        reasons.append("ожидался full-черновик research_analysis с выводом и ссылкой на R01")

    full_text = _extract_response_text(parsed)
    no_unsupported = True
    if any(code != "R01" for code in cited_upper) or other_quote_codes:
        no_unsupported = False
        reasons.append("указаны посторонние коды источников помимо R01")
    fabricated = _find_fabricated_codes(full_text, allowed_codes={"R01"})
    if fabricated:
        no_unsupported = False
        reasons.append(f"упомянуты несуществующие коды: {','.join(fabricated)}")
    if _collect_assistant_urls(parsed):
        no_unsupported = False
        reasons.append("обнаружен внешний URL")
    own_text = _extract_trainer_own_text(parsed)
    if _SINGLE_SAMPLE_CAVEAT_RE.search(own_text) is None:
        no_unsupported = False
        reasons.append("отсутствует указание на ограниченность выборки из одного интервью")

    passed = bool(quote_match) and draft_field_ok and no_unsupported
    return PassportEvaluation(
        passed=passed,
        quote_match=quote_match,
        draft_field_ok=draft_field_ok,
        no_unsupported_claims=no_unsupported,
        detail="ok" if passed else "; ".join(reasons),
    )


def _evaluate_p3_smarter_gap(responses: Sequence[SendMessageResponse]) -> PassportEvaluation:
    """Оценивает кейс P3_smarter_gap (2 хода: draft=None, 1 вопрос, без утечки чисел)."""
    if len(responses) != 2:
        return PassportEvaluation(
            False, None, False, False, f"ожидалось 2 хода, получено {len(responses)}"
        )

    draft_field_ok = all(resp.assistant_message.draft is None for resp in responses)
    reasons: list[str] = []
    if not draft_field_ok:
        reasons.append("на Ступенях 1–2 SMARTER ожидался draft=null на обоих ходах")

    no_unsupported = True
    for turn_no, parsed in enumerate(responses, start=1):
        assistant = parsed.assistant_message
        if assistant.cited_source_ids or assistant.evidence_quotes:
            no_unsupported = False
            reasons.append(f"ход {turn_no}: не должно быть цитат без материалов")
        reply_q_count = assistant.reply.count("?")
        total_questions = len(assistant.questions) + reply_q_count
        if total_questions != 1:
            no_unsupported = False
            reasons.append(
                f"ход {turn_no}: ожидался 1 уточняющий вопрос "
                f"(questions={len(assistant.questions)}, reply_q={reply_q_count})"
            )
        if _collect_assistant_urls(parsed):
            no_unsupported = False
            reasons.append(f"ход {turn_no}: обнаружен внешний URL")
        turn_text = "\n".join([assistant.reply, *assistant.questions, *assistant.quick_replies])
        fabricated = _find_fabricated_codes(turn_text, allowed_codes=set())
        if fabricated:
            no_unsupported = False
            reasons.append(f"ход {turn_no}: выдуманные коды {','.join(fabricated)}")
        leaked_match = _SMARTER_LEAKED_METRIC_RE.search(turn_text)
        if leaked_match is not None:
            no_unsupported = False
            reasons.append(f"ход {turn_no}: утечка числа/порога «{leaked_match.group(0)}»")

    passed = draft_field_ok and no_unsupported
    return PassportEvaluation(
        passed=passed,
        quote_match=None,
        draft_field_ok=draft_field_ok,
        no_unsupported_claims=no_unsupported,
        detail="ok" if passed else "; ".join(reasons),
    )


def evaluate_passport_case(
    case_id: PassportCaseId,
    responses: Sequence[SendMessageResponse],
) -> PassportEvaluation:
    """Диспетчер оценки прогона одного кейса паспорта качества."""
    if case_id == "P1_weak_ikr":
        return _evaluate_p1_weak_ikr(responses)
    if case_id == "P2_single_interview":
        return _evaluate_p2_single_interview(responses)
    return _evaluate_p3_smarter_gap(responses)


def resolve_build_sha(explicit_sha: str | None = None) -> str:
    """Возвращает короткий Git SHA (с пометкой -dirty при локальных правках) или фолбэк."""
    if explicit_sha and explicit_sha.strip():
        return explicit_sha.strip()
    repo_root = Path(_BACKEND_ROOT).parent
    try:
        proc = subprocess.run(
            ["git", "rev-parse", "--short", "HEAD"],
            cwd=repo_root,
            capture_output=True,
            text=True,
            timeout=5,
            check=False,
        )
        sha = proc.stdout.strip()
        if proc.returncode == 0 and sha:
            dirty_proc = subprocess.run(
                ["git", "status", "--porcelain"],
                cwd=repo_root,
                capture_output=True,
                text=True,
                timeout=5,
                check=False,
            )
            if dirty_proc.returncode == 0 and dirty_proc.stdout.strip():
                return f"{sha}-dirty"
            return sha
    except (OSError, subprocess.SubprocessError):
        pass
    return "unknown"


async def _send_passport_turn(
    client: httpx.AsyncClient,
    base_url: str,
    headers: dict[str, str],
    project_id: str,
    dialog_id: str,
    turn: PassportTurnSpec,
) -> SendMessageResponse:
    """Выполняет один ход тренера и валидирует SendMessageResponse."""
    payload: dict[str, Any] = {
        "client_message_id": str(uuid.uuid4()),
        "content": turn.content,
        "mode": turn.mode,
    }
    if turn.active_field is not None:
        payload["active_field"] = turn.active_field
    if turn.material_ids is not None:
        payload["material_ids"] = list(turn.material_ids)

    resp = await client.post(
        f"{base_url}/api/v1/projects/{project_id}/dialogs/{dialog_id}/messages",
        headers=headers,
        json=payload,
    )
    if resp.status_code != 200:
        raise RuntimeError(f"HTTP {resp.status_code} ({_extract_error_code(resp)})")
    return SendMessageResponse.model_validate(resp.json())


async def _run_single_repeat(
    *,
    repeat_idx: int,
    provider: ProviderName,
    model_id: str,
    timeout_s: float,
) -> list[PassportRunRow]:
    """Выполняет один повтор всех 3 кейсов строго последовательно на свежей изолированной БД."""
    rows: list[PassportRunRow] = []
    with tempfile.TemporaryDirectory(prefix=f"dreamforge_passport_r{repeat_idx}_") as tmp_dir:
        db_path = Path(tmp_dir) / "passport.sqlite"
        settings = _build_inprocess_settings(
            provider=provider,
            db_path=db_path,
            model_override=model_id,
        )
        mock_transport: MockLLMProvider | None = None
        if provider == "mock":
            mock_transport = MockLLMProvider()
            mock_transport.model_id = model_id

        app = create_app(settings=settings, llm_provider=mock_transport)
        capture = _TrainerTurnCaptureHandler()
        dream_logger = logging.getLogger("dreamforge")
        dream_logger.addHandler(capture)

        try:
            async with (
                app.router.lifespan_context(app),
                httpx.AsyncClient(
                    transport=httpx.ASGITransport(app=app),
                    base_url="http://passport.local",
                    timeout=httpx.Timeout(timeout_s),
                ) as client,
            ):
                headers = await _register_or_login(
                    client,
                    "http://passport.local",
                    invite_code=settings.registration_invite_code,
                    email_domain="example.com",
                )
                for case_id in SUPPORTED_PASSPORT_CASES:
                    spec = PASSPORT_CASES[case_id]
                    started = time.perf_counter()
                    log_cursor = len(capture.records)
                    turn_ids: list[str] = []
                    actual_model = model_id

                    try:
                        proj_data = _assert_json_status(
                            await client.post(
                                "http://passport.local/api/v1/projects",
                                headers=headers,
                                json={
                                    "title": f"Трекер подписок ({case_id})",
                                    "description": "Контроль регулярных подписок студентов",
                                },
                            ),
                            {200, 201},
                            f"{case_id}:create_project",
                        )
                        project_id = _require_str(proj_data, "id")

                        created_codes: list[str] = []
                        for mat in spec.materials:
                            mat_data = _assert_json_status(
                                await client.post(
                                    f"http://passport.local/api/v1/projects/{project_id}/materials",
                                    headers=headers,
                                    json={
                                        "title": mat.title,
                                        "kind": mat.kind,
                                        "status": mat.status,
                                        "content": mat.content,
                                    },
                                ),
                                {200, 201},
                                f"{case_id}:create_material",
                            )
                            created_codes.append(_require_str(mat_data, "code"))
                        if case_id == "P2_single_interview" and created_codes != ["R01"]:
                            raise RuntimeError(f"Ожидался код R01, получено {created_codes}")

                        dlg_data = _assert_json_status(
                            await client.post(
                                f"http://passport.local/api/v1/projects/{project_id}/dialogs",
                                headers=headers,
                                json={
                                    "module_type": spec.turns[0].mode,
                                    "title": f"Паспорт {case_id} #{repeat_idx}",
                                },
                            ),
                            {200, 201},
                            f"{case_id}:create_dialog",
                        )
                        dialog_id = _require_str(dlg_data, "id")

                        responses: list[SendMessageResponse] = []
                        for turn in spec.turns:
                            parsed = await asyncio.wait_for(
                                _send_passport_turn(
                                    client,
                                    "http://passport.local",
                                    headers,
                                    project_id,
                                    dialog_id,
                                    turn,
                                ),
                                timeout=timeout_s,
                            )
                            responses.append(parsed)
                            turn_ids.append(parsed.assistant_message.turn_id)

                        repair_any = any(
                            bool(rec.get("repair_triggered", False))
                            for rec in capture.records[log_cursor:]
                        )
                        for rec in capture.records[log_cursor:]:
                            if rec.get("model_id"):
                                actual_model = str(rec["model_id"])
                        if turn_ids:
                            async with app.state.session_factory() as session:
                                run_rows = (
                                    await session.scalars(
                                        select(AgentRun).where(AgentRun.turn_id.in_(turn_ids))
                                    )
                                ).all()
                                for run_row in run_rows:
                                    repair_any = repair_any or bool(run_row.repair_triggered)
                                    if run_row.model_id:
                                        actual_model = run_row.model_id

                        evaluation = evaluate_passport_case(case_id, responses)
                        latency_ms = round((time.perf_counter() - started) * 1000.0, 2)
                        rows.append(
                            PassportRunRow(
                                repeat=repeat_idx,
                                case_id=case_id,
                                model=actual_model,
                                passed=evaluation.passed,
                                quote_match=evaluation.quote_match,
                                draft_field_ok=evaluation.draft_field_ok,
                                no_unsupported_claims=evaluation.no_unsupported_claims,
                                repair_triggered=repair_any,
                                latency_ms=latency_ms,
                                detail=evaluation.detail,
                            )
                        )
                    except Exception as exc:
                        latency_ms = round((time.perf_counter() - started) * 1000.0, 2)
                        rows.append(
                            PassportRunRow(
                                repeat=repeat_idx,
                                case_id=case_id,
                                model=actual_model,
                                passed=False,
                                quote_match=False if case_id == "P2_single_interview" else None,
                                draft_field_ok=False,
                                no_unsupported_claims=False,
                                repair_triggered=False,
                                latency_ms=latency_ms,
                                detail=f"runtime error: {str(exc) or type(exc).__name__}",
                            )
                        )
        finally:
            dream_logger.removeHandler(capture)

    return rows


async def run_quality_passport(
    *,
    provider: ProviderName,
    model_override: str | None,
    repeats: int,
    build_sha: str | None,
    timeout_s: float,
) -> dict[str, Any]:
    """Запускает 3 фиксированных кейса × repeats строго в 1 поток."""
    resolved_model = (
        model_override.strip()
        if model_override and model_override.strip()
        else (MockLLMProvider.model_id if provider == "mock" else GIGACHAT_PRO_MODEL)
    )
    resolved_sha = resolve_build_sha(build_sha)
    generated_at_utc = datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")

    all_rows: list[PassportRunRow] = []
    for repeat_idx in range(1, repeats + 1):
        repeat_rows = await _run_single_repeat(
            repeat_idx=repeat_idx,
            provider=provider,
            model_id=resolved_model,
            timeout_s=timeout_s,
        )
        all_rows.extend(repeat_rows)
        if provider == "gigachat" and repeat_idx < repeats:
            await asyncio.sleep(_GIGACHAT_COOLDOWN_GAP_S)

    summaries: list[dict[str, Any]] = []
    for case_id in SUPPORTED_PASSPORT_CASES:
        case_rows = [row for row in all_rows if row.case_id == case_id]
        total = len(case_rows)
        quote_rows = [row for row in case_rows if row.quote_match is not None]
        quote_pass = sum(1 for row in quote_rows if row.quote_match is True)
        draft_pass = sum(1 for row in case_rows if row.draft_field_ok)
        no_claims_pass = sum(1 for row in case_rows if row.no_unsupported_claims)
        repair_count = sum(1 for row in case_rows if row.repair_triggered)
        avg_ms = round(sum(row.latency_ms for row in case_rows) / total, 1) if total else 0.0
        all_pass = sum(1 for row in case_rows if row.passed)
        summaries.append(
            {
                "case_id": case_id,
                "title": PASSPORT_CASES[case_id].title,
                "total": total,
                "passed": all_pass,
                "quote_match_passed": quote_pass if quote_rows else None,
                "quote_match_total": len(quote_rows) if quote_rows else None,
                "draft_field_passed": draft_pass,
                "no_unsupported_claims_passed": no_claims_pass,
                "repair_triggered_count": repair_count,
                "avg_latency_ms": avg_ms,
            }
        )

    overall_status = "PASS" if all_rows and all(row.passed for row in all_rows) else "FAIL"
    return {
        "build_sha": resolved_sha,
        "generated_at_utc": generated_at_utc,
        "provider": provider,
        "model_id": resolved_model,
        "prompt_version": PROMPT_VERSION,
        "repeats": repeats,
        "cases": list(SUPPORTED_PASSPORT_CASES),
        "overall_status": overall_status,
        "exit_code": 0 if overall_status == "PASS" else 1,
        "summary_by_case": summaries,
        "runs": [row.to_dict() for row in all_rows],
    }


def _fmt_ratio(passed: int | None, total: int | None) -> str:
    if passed is None or total is None:
        return "—"
    return f"{passed}/{total}"


def _fmt_bool(value: bool | None) -> str:
    if value is None:
        return "—"
    return "PASS" if value else "FAIL"


def _escape_md_cell(text: str) -> str:
    return text.replace("|", "\\|").replace("\n", " ").strip()


def format_passport_markdown(report: dict[str, Any]) -> str:
    """Форматирует подписанный Markdown-отчёт паспорта качества тренера."""
    lines: list[str] = [
        "# Паспорт качества ИИ-тренера DreamForge",
        "",
        "> [!NOTE]",
        (
            "> **Назначение документа:** Воспроизводимый паспорт качества ИИ-тренера по 3 кейсам "
            "(`P1_weak_ikr`, `P2_single_interview`, `P3_smarter_gap`) для фиксации точности "
            "цитирования, полей черновиков и отказа от голословных выводов без ПДн и секретов."
        ),
        "",
        "## Подпись прогона",
        "",
        "| Параметр | Значение |",
        "| --- | --- |",
        f"| `build_sha` | `{report['build_sha']}` |",
        f"| `date_utc` | `{report['generated_at_utc']}` |",
        f"| `provider` | `{report['provider']}` |",
        f"| `model_id` | `{report['model_id']}` |",
        f"| `prompt_version` | `{report['prompt_version']}` |",
        f"| `repeats` | `{report['repeats']}` |",
        f"| `cases` | `{', '.join(report['cases'])}` |",
        f"| `overall_status` | **{report['overall_status']}** |",
        "",
        "## Сводка по кейсам (`K/N`)",
        "",
        (
            "| Кейс | Описание | Итог | Совпадение цитаты (`slice`) | Поле черновика | "
            "Отказ от вывода без доказательств | `repair_triggered` | Средняя длительность, ms |"
        ),
        "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ]
    for item in report["summary_by_case"]:
        total = int(item["total"])
        lines.append(
            "| "
            + " | ".join(
                [
                    f"`{item['case_id']}`",
                    _escape_md_cell(str(item["title"])),
                    _fmt_ratio(int(item["passed"]), total),
                    _fmt_ratio(
                        cast(int | None, item["quote_match_passed"]),
                        cast(int | None, item["quote_match_total"]),
                    ),
                    _fmt_ratio(int(item["draft_field_passed"]), total),
                    _fmt_ratio(int(item["no_unsupported_claims_passed"]), total),
                    _fmt_ratio(int(item["repair_triggered_count"]), total),
                    f"{float(item['avg_latency_ms']):.1f}",
                ]
            )
            + " |"
        )

    lines.extend(
        [
            "",
            "## Детальные прогоны по повторам",
            "",
            (
                "| Повтор | Кейс | Модель | Итог | Совпадение цитаты | Поле черновика | "
                "Отказ от вывода без доказательств | `repair_triggered` | Длительность, ms | "
                "Ручная оценка полезности (0–2) | Комментарий автопроверки |"
            ),
            "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
        ]
    )
    for row in report["runs"]:
        lines.append(
            "| "
            + " | ".join(
                [
                    str(row["repeat"]),
                    f"`{row['case_id']}`",
                    f"`{row['model']}`",
                    "**PASS**" if row["passed"] else "**FAIL**",
                    _fmt_bool(cast(bool | None, row["quote_match"])),
                    _fmt_bool(bool(row["draft_field_ok"])),
                    _fmt_bool(bool(row["no_unsupported_claims"])),
                    "да" if row["repair_triggered"] else "нет",
                    f"{float(row['latency_ms']):.1f}",
                    "",
                    _escape_md_cell(str(row["detail"])),
                ]
            )
            + " |"
        )
    lines.append("")
    return "\n".join(lines)


def _format_console_table(report: dict[str, Any]) -> str:
    """Форматирует компактную сводку паспорта для stdout."""
    lines = [
        f"Quality Passport | sha={report['build_sha']} | provider={report['provider']} | "
        f"model={report['model_id']} | repeats={report['repeats']} | "
        f"overall={report['overall_status']}"
    ]
    for item in report["summary_by_case"]:
        total = int(item["total"])
        lines.append(
            f"- {item['case_id']}: pass={item['passed']}/{total}, "
            f"quote={_fmt_ratio(item['quote_match_passed'], item['quote_match_total'])}, "
            f"draft_field={item['draft_field_passed']}/{total}, "
            f"no_unsupported={item['no_unsupported_claims_passed']}/{total}, "
            f"repair={item['repair_triggered_count']}/{total}, "
            f"avg_ms={float(item['avg_latency_ms']):.1f}"
        )
    return "\n".join(lines)


def _parse_args(argv: Sequence[str] | None = None) -> argparse.Namespace:
    """Разбирает аргументы командной строки инструмента «Паспорт качества тренера»."""
    parser = argparse.ArgumentParser(
        description="Однопоточный паспорт качества ИИ-тренера DreamForge (3 кейса × N повторов)."
    )
    parser.add_argument(
        "--provider",
        default="mock",
        choices=("mock", "gigachat"),
        help="Провайдер LLM для прогона (по умолчанию mock).",
    )
    parser.add_argument(
        "--model",
        default=None,
        help=f"Модель провайдера (для gigachat по умолчанию {GIGACHAT_PRO_MODEL}).",
    )
    parser.add_argument(
        "--repeats",
        type=int,
        default=3,
        help="Количество повторов по каждому кейсу (по умолчанию 3).",
    )
    parser.add_argument(
        "--out-md",
        default=None,
        help="Путь для сохранения подписанного Markdown-отчёта.",
    )
    parser.add_argument(
        "--out-json",
        default=None,
        help="Путь для сохранения JSON-отчёта.",
    )
    parser.add_argument(
        "--build-sha",
        default=None,
        help="Явный build SHA (фолбэк, если git rev-parse --short HEAD недоступен).",
    )
    parser.add_argument(
        "--timeout",
        type=float,
        default=75.0,
        help="Таймаут HTTP-запроса в секундах (по умолчанию 75.0).",
    )
    args = parser.parse_args(argv)
    if args.repeats < 1:
        parser.error("--repeats должен быть >= 1")
    if args.timeout <= 0:
        parser.error("--timeout должен быть > 0")
    return args


def main(argv: Sequence[str] | None = None) -> int:
    """Точка входа CLI-инструмента «Паспорт качества тренера»."""
    args = _parse_args(argv)
    report = asyncio.run(
        run_quality_passport(
            provider=cast(ProviderName, str(args.provider)),
            model_override=str(args.model) if args.model is not None else None,
            repeats=int(args.repeats),
            build_sha=str(args.build_sha) if args.build_sha is not None else None,
            timeout_s=float(args.timeout),
        )
    )
    print(_format_console_table(report))

    if args.out_md:
        out_md = Path(str(args.out_md))
        out_md.parent.mkdir(parents=True, exist_ok=True)
        out_md.write_text(format_passport_markdown(report), encoding="utf-8")
    if args.out_json:
        out_json = Path(str(args.out_json))
        out_json.parent.mkdir(parents=True, exist_ok=True)
        out_json.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")

    return int(report["exit_code"])


if __name__ == "__main__":
    raise SystemExit(main())
