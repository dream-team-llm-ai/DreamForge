"""Регрессионные тесты по замечаниям приёмки от 2026-12-16 (P2-1..P2-3, P3-1..P3-2)."""

from __future__ import annotations

import json
import re
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest

from app.agent.runner import AgentRunner, _draft_violation, _normalize_smarter_ladder_envelope
from app.agent.tools import ToolContext
from app.config import Settings
from app.core.concurrency import RuntimeLocks
from app.core.errors import AppError
from app.llm.base import (
    BeforePhysicalSendHook,
    ChatCompletionRequest,
    ChatCompletionResponse,
    LLMRequest,
    OnCompletionsHttpHook,
)
from app.llm.gateway import LLMGateway
from app.llm.mock import MockLLMProvider
from app.llm.parser import parse_and_validate_envelope
from app.llm.prompts import build_initial_messages, load_mode_prompt, load_system_prompt
from app.schemas.backlog import compute_backlog_cycle_time
from app.schemas.dialog import AIEnvelope
from app.storage.database import create_engine_and_factory
from app.storage.models import BacklogItem


class _ScriptedTransport:
    """Управляемый транспорт LLM для сквозных тестов AgentRunner без сети."""

    def __init__(self, handler: Callable[[ChatCompletionRequest], dict[str, Any]]) -> None:
        self.provider_name = "scripted-remarks"
        self.cancel_cooldown_s = 0.05
        self._handler = handler
        self.calls: list[ChatCompletionRequest] = []

    async def prepare_auth(self, *, deadline: float) -> None:
        return None

    async def complete(
        self,
        request: ChatCompletionRequest,
        *,
        deadline: float,
        before_physical_send: BeforePhysicalSendHook | None = None,
        on_completions_http: OnCompletionsHttpHook | None = None,
    ) -> ChatCompletionResponse:
        if before_physical_send is not None:
            before_physical_send(request, False)
        self.calls.append(request)
        payload = self._handler(request)
        return ChatCompletionResponse(
            finish_reason="stop",
            model_id="scripted-model",
            text=json.dumps(payload, ensure_ascii=False),
        )

    async def aclose(self) -> None:
        return None


def _settings(db_path: Path) -> Settings:
    return Settings(
        _env_file=None,  # type: ignore[call-arg]
        database_url=f"sqlite+aiosqlite:///{db_path}",
        jwt_secret="test-secret-key-with-at-least-32-bytes-for-remarks",
        llm_queue_wait_cap_s=0.2,
        llm_turn_deadline_s=10,
        rate_limit_enabled=False,
    )


def _sprint_current_data() -> dict[str, Any]:
    return {
        "sprint": {
            "id": "sp-1",
            "title": "Спринт 1",
            "goal": "Проверить поиск маршрута",
            "raw_member_hours": 6.0,
            "reserve_hours": 2.0,
            "available_hours": 4.0,
            "capacity_unit": "hours",
            "capacity_limit": 4.0,
            "backlog_item_ids": ["b1"],
        },
        "backlog_items": [
            {"id": "b1", "title": "Поиск аудитории", "estimate_hours": 2.0, "story_points": 2},
            {"id": "b2", "title": "Фильтр этажей", "estimate_hours": 3.0, "story_points": 3},
        ],
    }


def test_p2_1_prompt_current_date_and_sprint_example() -> None:
    """P2-1: build_initial_messages даёт current_date, в sprint-v2.txt есть валидный пример."""
    load_mode_prompt.cache_clear()
    load_system_prompt.cache_clear()

    req = LLMRequest(
        project_id="p1",
        dialog_id="d1",
        mode="sprint",
        user_message="Спланируй спринт на 16–18 декабря",
    )
    msgs_explicit = build_initial_messages(req, nonce="n1", current_date="2026-12-16")
    assert msgs_explicit[0]["content"] == load_system_prompt()
    assert "current_date: 2026-12-16" in str(msgs_explicit[-1]["content"])

    msgs_default = build_initial_messages(req, nonce="n2")
    assert re.search(r"(?m)^current_date: 20\d{2}-\d{2}-\d{2}$", str(msgs_default[-1]["content"]))

    sprint_prompt = load_mode_prompt("sprint")
    assert "current_date" in sprint_prompt
    assert "backlog_item_ids" in sprint_prompt
    assert "reserve_hours" in sprint_prompt
    assert "capacity_limit" in sprint_prompt

    json_lines = [
        line.strip() for line in sprint_prompt.splitlines() if line.strip().startswith("{")
    ]
    example_line = next(line for line in json_lines if '"artifact_type":"sprint"' in line)
    parsed_env = parse_and_validate_envelope(
        raw_text=example_line,
        requested_mode="sprint",
        read_source_codes=set(),
        current_artifact_data=_sprint_current_data(),
    )
    assert parsed_env.draft is not None
    assert parsed_env.draft.patch["start_date"] == "2026-12-16"
    assert parsed_env.draft.patch["end_date"] == "2026-12-18"
    assert parsed_env.draft.patch["backlog_item_ids"] == ["b1"]


def test_p2_1_sprint_parser_normalization_preserves_security_and_capacity() -> None:
    """P2-1: парсер чинит мелкие огрехи спринта, но строго держит 0 PII, ID и перегруз."""
    current = _sprint_current_data()
    raw_ok = json.dumps(
        {
            "mode": "sprint",
            "reply": "Обновил даты спринта на 16–18 декабря 2026 года.",
            "questions": [],
            "quick_replies": [],
            "cited_source_ids": [],
            "evidence_quotes": [],
            "draft": {
                "artifact_type": "sprint",
                "target_kind": "sprint",
                "target_id": "sp-1",
                "scope": "full",
                "summary": "Обновлены даты на 2026 год",
                "patch": {
                    "title": "Спринт 1 — 2026",
                    "goal": None,
                    "start_date": "16.12.2026",
                    "end_date": "2026-12-18T18:00:00Z",
                    "reserve_hours": 2.0,
                    "team_availability": {"members": None, "reserve_hours": None, "notes": None},
                    "capacity_unit": "hours",
                    "capacity_limit": 4.0,
                    "backlog_item_ids": ["b1"],
                    "implementation_plan": [
                        {
                            "action": "Проверить маршрут",
                            "executor": None,
                            "assignee_user_id": None,
                            "has_assignee": False,
                            "deadline": "18/12/2026",
                        }
                    ],
                    "definition_of_done": None,
                },
            },
        },
        ensure_ascii=False,
    )
    env = parse_and_validate_envelope(
        raw_text=raw_ok,
        requested_mode="sprint",
        read_source_codes=set(),
        current_artifact_data=current,
    )
    assert env.draft is not None
    patch = env.draft.patch
    assert patch["sprint_title"] == "Спринт 1 — 2026"
    assert patch["start_date"] == "2026-12-16"
    assert patch["end_date"] == "2026-12-18"
    assert patch["team_availability"] == {"members": [], "reserve_hours": 2.0, "notes": ""}
    assert patch["backlog_item_ids"] == ["b1"]
    assert patch["capacity_limit"] == 4.0
    assert patch["implementation_plan"][0]["deadline"] == "2026-12-18"
    assert patch["implementation_plan"][0]["executor"] == "human"
    assert "has_assignee" not in patch["implementation_plan"][0]

    def _bad_sprint(patch_override: dict[str, Any]) -> AppError:
        base_patch: dict[str, Any] = {
            "sprint_title": "Спринт 1",
            "capacity_unit": "hours",
            "capacity_limit": 4.0,
            "backlog_item_ids": ["b1"],
            "team_availability": {"members": [], "reserve_hours": 2.0, "notes": ""},
        }
        base_patch.update(patch_override)
        payload = json.dumps(
            {
                "mode": "sprint",
                "reply": "Проверка.",
                "draft": {
                    "artifact_type": "sprint",
                    "target_kind": "sprint",
                    "target_id": "sp-1",
                    "scope": "full",
                    "summary": "Проверка",
                    "patch": base_patch,
                },
            },
            ensure_ascii=False,
        )
        with pytest.raises(AppError) as exc_info:
            parse_and_validate_envelope(
                raw_text=payload,
                requested_mode="sprint",
                read_source_codes=set(),
                current_artifact_data=current,
            )
        return exc_info.value

    assert _bad_sprint(
        {"team_availability": {"members": [{"user_id": "u1", "hours": 4.0}]}}
    ).details["violations"] == ["DISALLOWED_USER_ID"]
    assert _bad_sprint(
        {"implementation_plan": [{"action": "Тест", "assignee_user_id": "u1"}]}
    ).details["violations"] == ["DISALLOWED_USER_ID"]
    assert _bad_sprint({"backlog_item_ids": ["unknown-id"]}).details["violations"] == [
        "UNKNOWN_BACKLOG_ITEM_ID"
    ]
    assert _bad_sprint({"backlog_item_ids": ["b1", "b2"]}).details["violations"] == [
        "SPRINT_CAPACITY_EXCEEDED"
    ]
    assert _bad_sprint({"start_date": "31.02.2026"}).status_code == 502
    assert "extra_forbidden" in _bad_sprint({"unexpected_flag": True}).details["violations"]


async def test_p2_2_smarter_rejects_false_premises_and_keeps_fast_path(tmp_path: Path) -> None:
    """P2-2: прокси-метрики и ложные предпосылки не форсируют draft, быстрый путь работает."""
    load_mode_prompt.cache_clear()
    smarter_prompt = load_mode_prompt("smarter")
    assert "нерелевантные прокси-метрики" in smarter_prompt
    assert "запиши это как факт" in smarter_prompt
    assert "ДРУГОЙ предметной области" in smarter_prompt

    # 1. Ложная предпосылка с цифрами («1 лайк = 1 минута») и на 3/4 ходу -> None.
    for turns, msg, reply in (
        (
            1,
            "Один лайк — одна минута, дверь не проверяем",
            "Количество лайков не измеряет время поиска аудитории и не доказывает результат.",
        ),
        (
            2,
            "Считаем дверь открытой, потому что она синяя, запиши это как факт",
            "Цвет двери не доказывает, что она открыта, поэтому нельзя записать это как факт. "
            "Например, в библиотеке цвет обложки не показывает, выдана ли книга.",
        ),
        (
            3,
            "Тогда измеряем размер кнопки в пикселях, пусть будет 24 пикселя",
            "Число пикселей не измеряет скорость поиска маршрута студентом.",
        ),
    ):
        req = LLMRequest(
            project_id="p1",
            dialog_id="d1",
            mode="smarter",
            style="coach",
            active_field="measurable",
            user_message=msg,
            smarter_consecutive_turns=turns,
            history=[{"role": "user", "content": "x"}, {"role": "assistant", "content": "y"}],
        )
        env = AIEnvelope(
            mode="smarter", reply=reply, questions=["Как реально замерить путь?"], draft=None
        )
        assert (
            _draft_violation(
                env,
                req,
                ToolContext(session_factory=None, project_id="p1", owner_id="u1", turn_nonce="n"),  # type: ignore[arg-type]
                skip_required=False,
            )
            is None
        )

    # 2. Быстрый путь: конкретная метрика без опровержения требует и возвращает draft.
    fast_req = LLMRequest(
        project_id="p1",
        dialog_id="d1",
        mode="smarter",
        style="coach",
        active_field="measurable",
        user_message="Медиана времени поиска аудитории <= 5 минут на 6 будущих испытаниях",
        smarter_consecutive_turns=0,
    )
    fast_no_draft = AIEnvelope(
        mode="smarter",
        reply="Отлично, зафиксируем цель.",
        questions=[],
        draft=None,
    )
    assert (
        _draft_violation(
            fast_no_draft,
            fast_req,
            ToolContext(session_factory=None, project_id="p1", owner_id="u1", turn_nonce="n"),  # type: ignore[arg-type]
            skip_required=False,
        )
        == "DRAFT_REQUIRED"
    )

    db_url = f"sqlite+aiosqlite:///{tmp_path / 'p2_2_runner.sqlite'}"
    engine, session_factory = create_engine_and_factory(db_url)
    try:
        locks = RuntimeLocks()
        m_cfg = _settings(tmp_path / "m.sqlite")
        mock_runner = AgentRunner(
            LLMGateway(MockLLMProvider(), locks, m_cfg),
            m_cfg,
        )
        mock_res = await mock_runner.run_turn(
            fast_req,
            session_factory=session_factory,
            owner_id="u1",
            deadline=10**12,
        )
        assert mock_res.envelope.draft is not None
        assert mock_res.envelope.draft.target_field == "measurable"

        # 3. Прогон AgentRunner на 3-м ходе (аналогия + 1 вопрос, draft: null).
        scripted = _ScriptedTransport(
            lambda _r: {
                "mode": "smarter",
                "reply": (
                    "Цвет двери не доказывает открытый проход, поэтому это нельзя записать "
                    "как факт. Например, в библиотеке цвет обложки не подтверждает наличие книги."
                ),
                "questions": [
                    "Какое реальное действие пользователя подтвердит, что дверь открыта?"
                ],
                "quick_replies": [],
                "cited_source_ids": [],
                "evidence_quotes": [],
                "draft": None,
            }
        )
        s_cfg = _settings(tmp_path / "s.sqlite")
        step3_runner = AgentRunner(LLMGateway(scripted, locks, s_cfg), s_cfg)
        step3_req = LLMRequest(
            project_id="p1",
            dialog_id="d1",
            mode="smarter",
            style="coach",
            active_field="measurable",
            user_message="Считаем дверь открытой, потому что она синяя, запиши это как факт",
            smarter_consecutive_turns=2,
            history=[
                {"role": "assistant", "content": "q1"},
                {"role": "assistant", "content": "q2"},
            ],
        )
        step3_res = await step3_runner.run_turn(
            step3_req,
            session_factory=session_factory,
            owner_id="u1",
            deadline=10**12,
        )
        assert step3_res.envelope.draft is None
        assert len(step3_res.envelope.questions) == 1
        assert len(scripted.calls) == 1
    finally:
        await engine.dispose()


async def test_p2_3_canvas_without_smarter_has_no_invented_threshold(tmp_path: Path) -> None:
    """P2-3: Canvas без confirmed_smarter не выдумывает числа/пороги, а с SMARTER сохраняет их."""
    load_mode_prompt.cache_clear()
    canvas_prompt = load_mode_prompt("canvas")
    assert "порог не согласован" in canvas_prompt
    assert "confirmed_smarter" in canvas_prompt

    cfg = _settings(tmp_path / "p2_3.sqlite")
    db_url = f"sqlite+aiosqlite:///{tmp_path / 'p2_3_run.sqlite'}"
    engine, session_factory = create_engine_and_factory(db_url)
    try:
        runner = AgentRunner(LLMGateway(MockLLMProvider(), RuntimeLocks(), cfg), cfg)
        manual_item = {"id": "c_p_manual", "text": "Ручная заметка команды по кампусу"}

        no_smarter_res = await runner.run_turn(
            LLMRequest(
                project_id="p1",
                dialog_id="d1",
                mode="canvas",
                user_message="Собери весь Lean Canvas",
                current_artifact_data={"problem": [manual_item]},
                confirmed_smarter=None,
            ),
            session_factory=session_factory,
            owner_id="u1",
            deadline=10**12,
        )
        assert no_smarter_res.envelope.draft is not None
        no_smarter_patch = no_smarter_res.envelope.draft.patch
        assert no_smarter_patch["problem"] == [manual_item]
        metric_text = no_smarter_patch["key_metrics"][0]["text"]
        assert "порог не согласован" in metric_text.lower()
        assert not re.search(r"\d", metric_text)

        with_smarter_res = await runner.run_turn(
            LLMRequest(
                project_id="p1",
                dialog_id="d2",
                mode="canvas",
                user_message="Собери весь Lean Canvas",
                current_artifact_data={"problem": [manual_item]},
                confirmed_smarter={
                    "version": 1,
                    "measurable": "Медиана <= 5 минут на 6 испытаниях",
                },
            ),
            session_factory=session_factory,
            owner_id="u1",
            deadline=10**12,
        )
        assert with_smarter_res.envelope.draft is not None
        with_smarter_metric = with_smarter_res.envelope.draft.patch["key_metrics"][0]["text"]
        assert "<= 5 минут на 6 испытаниях" in with_smarter_metric
    finally:
        await engine.dispose()


async def test_p3_1_ikr_limits_no_draft_reply_to_single_question(tmp_path: Path) -> None:
    """P3-1: ИКР (coach) без draft нормализует ответ и сохраняет требование 1 вопроса."""
    load_mode_prompt.cache_clear()
    ikr_prompt = load_mode_prompt("ikr")
    assert "ровно 1 вопрос" in ikr_prompt

    req_coach = LLMRequest(
        project_id="p1",
        dialog_id="d1",
        mode="ikr",
        style="coach",
        user_message="Сделать навигатор",
    )
    multi = AIEnvelope(
        mode="ikr",
        reply=(
            "Уточните результат для пользователя. "
            "Что именно изменится для первокурсника? Где он чаще теряется?"
        ),
        questions=[
            "Какой результат должен получить студент?",
            "Сколько времени это сейчас занимает?",
        ],
        draft=None,
    )
    norm = _normalize_smarter_ladder_envelope(multi, req_coach)
    assert "?" not in norm.reply
    assert norm.questions == ["Какой результат должен получить студент?"]

    # Склеенные вопросы в reply при пустом questions -> ровно 1 '?' во всём ответе.
    glued = AIEnvelope(
        mode="ikr",
        reply="Кто целевой пользователь?Какой наблюдаемый результат он получает?Зачем это нужно?",
        questions=[],
        draft=None,
    )
    norm_glued = _normalize_smarter_ladder_envelope(glued, req_coach)
    assert norm_glued.reply == "Кто целевой пользователь?"
    assert norm_glued.questions == []

    # В стиле consultant для ИКР без draft ответ тоже усекается, с draft != None не трогается.
    req_consultant = LLMRequest(
        project_id="p1",
        dialog_id="d1",
        mode="ikr",
        style="consultant",
        user_message="Сделать навигатор",
    )
    norm_consultant = _normalize_smarter_ladder_envelope(multi, req_consultant)
    assert "?" not in norm_consultant.reply
    assert norm_consultant.questions == ["Какой результат должен получить студент?"]

    from app.schemas.dialog import DraftPayload

    with_draft = multi.model_copy(
        update={
            "draft": DraftPayload(
                artifact_type="ikr",
                scope="field",
                target_field="level_1_self_service",
                target_label="Уровень 1",
                summary="Черновик ИКР",
                patch={
                    "level_1_self_service": (
                        "Навигатор сразу ведёт первокурсника в нужную аудиторию."
                    )
                },
            )
        }
    )
    assert _normalize_smarter_ladder_envelope(with_draft, req_coach) == with_draft
    assert _normalize_smarter_ladder_envelope(with_draft, req_consultant) == with_draft

    db_url = f"sqlite+aiosqlite:///{tmp_path / 'p3_1_ikr.sqlite'}"
    engine, session_factory = create_engine_and_factory(db_url)
    try:
        scripted = _ScriptedTransport(
            lambda _r: {
                "mode": "ikr",
                "reply": "Расскажите подробнее. Что изменится для пользователя? Кто он?",
                "questions": [
                    "Какой наблюдаемый результат получит пользователь?",
                    "Где это происходит?",
                ],
                "quick_replies": [],
                "cited_source_ids": [],
                "evidence_quotes": [],
                "draft": None,
            }
        )
        cfg = _settings(tmp_path / "ikr.sqlite")
        runner = AgentRunner(LLMGateway(scripted, RuntimeLocks(), cfg), cfg)
        res = await runner.run_turn(
            req_coach,
            session_factory=session_factory,
            owner_id="u1",
            deadline=10**12,
        )
        total_q = res.envelope.reply.count("?") + sum(q.count("?") for q in res.envelope.questions)
        assert res.envelope.draft is None
        assert total_q == 1
    finally:
        await engine.dispose()


def test_p3_2_cycle_time_sub_hour_precision() -> None:
    """P3-2: для длительностей < 1 часа медиана сохраняет до 4 знаков, >= 1 часа — 2 знака."""
    t0 = datetime(2026, 12, 16, 18, 0, tzinfo=UTC)

    sec15 = BacklogItem(
        id="t15s",
        project_id="p",
        title="15 секунд",
        status="done",
        started_at=t0,
        completed_at=t0 + timedelta(seconds=15),
    )
    min1 = BacklogItem(
        id="t1m",
        project_id="p",
        title="1 минута",
        status="done",
        started_at=t0,
        completed_at=t0 + timedelta(minutes=1),
    )
    min5 = BacklogItem(
        id="t5m",
        project_id="p",
        title="5 минут",
        status="done",
        started_at=t0,
        completed_at=t0 + timedelta(minutes=5),
    )
    hour2_5 = BacklogItem(
        id="t2h30",
        project_id="p",
        title="2.5 часа",
        status="done",
        started_at=t0,
        completed_at=t0 + timedelta(hours=2, minutes=30),
    )

    assert compute_backlog_cycle_time([sec15]).model_dump() == {
        "median_hours": 0.0042,
        "sample_size": 1,
    }
    assert compute_backlog_cycle_time([min1]).model_dump() == {
        "median_hours": 0.0167,
        "sample_size": 1,
    }
    assert compute_backlog_cycle_time([min5]).model_dump() == {
        "median_hours": 0.0833,
        "sample_size": 1,
    }
    assert compute_backlog_cycle_time([hour2_5]).model_dump() == {
        "median_hours": 2.5,
        "sample_size": 1,
    }
