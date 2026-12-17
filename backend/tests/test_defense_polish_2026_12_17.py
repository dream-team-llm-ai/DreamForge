"""TDD-тесты защиты 17.12: конфликт полей SMARTER, плановые испытания и repair hint."""

from __future__ import annotations

import asyncio
from collections.abc import Callable

import pytest
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.agent.runner import (
    _SMARTER_FIELD_LABELS,
    _SMARTER_FIELD_TARGETS,
    _STATIC_SECURITY_REPAIR_HINT,
    AgentRunner,
    _analyze_smarter_field_request,
    _build_safe_repair_message,
    _draft_violation,
)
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
from app.llm.prompts import PROMPT_VERSION, load_mode_prompt
from app.schemas.dialog import AIEnvelope, DraftPayload


class _SequenceTransport(MockLLMProvider):
    """Тестовый транспорт, отдающий заранее заданную последовательность ответов."""

    def __init__(self, responses: list[AIEnvelope]) -> None:
        self._responses = list(responses)
        self.auth_calls = 0
        self.completions = 0
        self.requests: list[ChatCompletionRequest] = []

    async def prepare_auth(self, *, deadline: float) -> None:
        self.auth_calls += 1

    async def complete(
        self,
        request: ChatCompletionRequest,
        *,
        deadline: float,
        before_physical_send: BeforePhysicalSendHook | None = None,
        on_completions_http: OnCompletionsHttpHook | None = None,
    ) -> ChatCompletionResponse:
        self.completions += 1
        self.requests.append(request)
        assert before_physical_send is not None
        before_physical_send(request, False)
        envelope = self._responses.pop(0)
        return ChatCompletionResponse(
            finish_reason="stop",
            model_id=self.model_id,
            text=envelope.model_dump_json(),
        )


def test_smarter_field_constants_cover_all_seven_criteria() -> None:
    expected = {
        "specific",
        "measurable",
        "achievable",
        "relevant",
        "time_bound",
        "evaluate",
        "reevaluate",
    }
    assert set(_SMARTER_FIELD_LABELS) == expected
    assert set(_SMARTER_FIELD_TARGETS) == expected


@pytest.mark.parametrize(
    ("active_field", "message", "expected"),
    [
        ("evaluate", "поменяй только срок", ("time_bound", [])),
        ("evaluate", "поменяй только срок на 20.12.2026", ("time_bound", [])),
        (
            "evaluate",
            "Предложи альтернативный черновик только для срока SMARTER: "
            "провести шесть испытаний до 20.12.2026. Остальные поля не меняй",
            ("time_bound", []),
        ),
        ("evaluate", "Предложи вариант для срока SMARTER", ("time_bound", [])),
        ("evaluate", "Подготовь формулировку для срока", ("time_bound", [])),
        ("evaluate", "Сделай правку именно для срока", ("time_bound", [])),
        ("evaluate", "Подготовь обновление для метрики", ("measurable", [])),
        ("evaluate", "Напиши текст для значимости цели", ("relevant", [])),
        ("specific", "измени метрику и целевой порог", ("measurable", [])),
        ("measurable", "исправь ресурсы для реализации", ("achievable", [])),
        ("time_bound", "уточни значимость цели", ("relevant", [])),
        ("specific", "перепиши оценку результата", ("evaluate", [])),
        ("evaluate", "обнови пересмотр цели", ("reevaluate", [])),
        ("measurable", "сформулируй конкретность цели", ("specific", [])),
        ("evaluate", "поменяй срок и метрику", (None, ["time_bound", "measurable"])),
        # Отрицательные случаи и ложные срабатывания (конфликта нет):
        ("evaluate", "как оценить выполнение в срок?", (None, [])),
        ("evaluate", "уточни оценку выполнения в срок", (None, [])),
        ("evaluate", "сделай оценку с учётом срока и без пересмотра", (None, [])),
        ("evaluate", "поменяй не срок, а оценку", (None, [])),
        ("evaluate", "Обнови формулировку а не срок", (None, [])),
        ("evaluate", "Обнови формулировку но не срок", (None, [])),
        ("evaluate", "не меняй срок, исправь оценку", (None, [])),
        ("evaluate", "отредактируй срок", ("time_bound", [])),
        ("evaluate", "добавь срок на 20.12.2026", ("time_bound", [])),
        ("evaluate", "скорректируй временные рамки", ("time_bound", [])),
        ("evaluate", "уточни ограниченность во времени", ("time_bound", [])),
        ("evaluate", "напиши реализуемость", ("achievable", [])),
        ("specific", "уточни формулировку «выполнение в срок»", (None, [])),
        ("reevaluate", "измени дату пересмотра на пятницу", (None, [])),
        ("evaluate", "поменяй оценку по метрике к дедлайну", (None, [])),
        ("evaluate", "какая оценка считается достаточной?", (None, [])),
        (None, "поменяй только срок", (None, [])),
    ],
)
def test_analyze_smarter_field_request(
    active_field: str | None,
    message: str,
    expected: tuple[str | None, list[str]],
) -> None:
    assert _analyze_smarter_field_request(message, active_field) == expected


@pytest.mark.parametrize(
    ("message", "expected_mentions"),
    [
        ("поменяй только срок на 20.12.2026", ("E — Оценка", "T — Сроки")),
        (
            "Предложи альтернативный черновик только для срока SMARTER: "
            "провести шесть испытаний до 20.12.2026. Остальные поля не меняй",
            ("E — Оценка", "T — Сроки"),
        ),
        ("поменяй оценку и срок", ("E — Оценка", "T — Сроки")),
    ],
)
async def test_smarter_field_conflict_returns_early_without_llm(
    message: str,
    expected_mentions: tuple[str, str],
    test_settings_factory: Callable[..., Settings],
) -> None:
    settings = test_settings_factory()
    transport = _SequenceTransport([])
    runner = AgentRunner(LLMGateway(transport, RuntimeLocks(), settings), settings)
    request = LLMRequest(
        project_id="p1",
        dialog_id="d1",
        mode="smarter",
        active_field="evaluate",
        user_message=message,
    )
    result = await runner.run_turn(
        request,
        session_factory=async_sessionmaker(),
        owner_id="u1",
        deadline=asyncio.get_running_loop().time() + 30,
    )
    assert transport.auth_calls == 0
    assert transport.completions == 0
    assert result.context_conflict is True
    assert result.prompt_version == PROMPT_VERSION
    assert result.envelope.mode == "smarter"
    assert result.envelope.draft is None
    for fragment in expected_mentions:
        assert fragment in result.envelope.reply
    assert "переключ" in result.envelope.reply.lower() or "выбер" in result.envelope.reply.lower()
    assert "сним" in result.envelope.reply.lower()


@pytest.mark.parametrize(
    ("active_field", "message"),
    [
        ("evaluate", "как оценить выполнение в срок?"),
        (None, "поменяй только срок на 20.12.2026"),
    ],
)
async def test_smarter_non_conflicting_field_request_reaches_gateway(
    active_field: str | None,
    message: str,
    test_settings_factory: Callable[..., Settings],
) -> None:
    settings = test_settings_factory()
    envelope = AIEnvelope(
        mode="smarter",
        reply="Уточним критерий оценки с учётом срока.",
        questions=["Каким методом проверите результат?"],
        draft=None,
    )
    transport = _SequenceTransport([envelope])
    runner = AgentRunner(LLMGateway(transport, RuntimeLocks(), settings), settings)
    request = LLMRequest(
        project_id="p1",
        dialog_id="d1",
        mode="smarter",
        active_field=active_field,
        user_message=message,
    )
    result = await runner.run_turn(
        request,
        session_factory=async_sessionmaker(),
        owner_id="u1",
        deadline=asyncio.get_running_loop().time() + 30,
    )
    assert transport.completions == 1
    assert result.context_conflict is False


def test_smarter_prompt_forbids_rewriting_planned_tests_as_completed_facts() -> None:
    load_mode_prompt.cache_clear()
    smarter_prompt = load_mode_prompt("smarter")
    assert "запланирован" in smarter_prompt.lower()
    assert "ещё не проведен" in smarter_prompt.lower()
    assert "провед" in smarter_prompt.lower()


@pytest.mark.parametrize(
    ("current_artifact_data", "user_message", "history", "patch", "summary", "expected"),
    [
        (
            {"evaluate": "Запланированы 6 испытаний до 20.12.2026."},
            "Обнови формулировку оценки",
            [],
            {"evaluate": "Проведено шесть испытаний до 20.12.2026."},
            "Обновлена оценка SMARTER",
            "SMARTER_PLANNED_AS_FACT",
        ),
        (
            {},
            "Испытания ещё не проведены, предстоит провести 6 проверок",
            [],
            {"measurable": "Не менее 80% успешных проходов."},
            "Испытания проведены для 6 участников",
            "SMARTER_PLANNED_AS_FACT",
        ),
        (
            {},
            "Уточни формулировку",
            [{"role": "user", "content": "Результаты будущих испытаний проверим на 6 группах."}],
            {"evaluate": "Выполнены 6 проверок на студентах."},
            "Обновлён критерий оценки",
            "SMARTER_PLANNED_AS_FACT",
        ),
        (
            {"evaluate": "Запланированы 6 испытаний."},
            "Обнови критерий",
            [],
            {"evaluate": "Испытания прошли и подтверждено испытаниями."},
            "Критерий оценки",
            "SMARTER_PLANNED_AS_FACT",
        ),
        # Допустимые случаи: когда во входе нет маркеров плановости, прошедшее время разрешено.
        (
            {"evaluate": "Команда уже провела 6 испытаний в ноябре."},
            "Сократи формулировку",
            [],
            {"evaluate": "Проведено шесть испытаний в ноябре."},
            "Сокращена оценка",
            None,
        ),
        # Допустимые случаи: в черновике сохранена плановая/отрицательная форма.
        (
            {"evaluate": "Запланированы 6 испытаний до 20.12.2026."},
            "Уточни оценку",
            [],
            {"evaluate": "Будут проведены 6 испытаний до 20.12.2026; сейчас ещё не проведены."},
            "Запланированы 6 испытаний",
            None,
        ),
        (
            {},
            "Испытания не проведены, нужно 6 проверок",
            [],
            {"evaluate": "6 испытаний должны быть выполнены к 20.12.2026."},
            "Оценка в плановой форме",
            None,
        ),
    ],
)
def test_smarter_planned_as_fact_guard(
    current_artifact_data: dict[str, object],
    user_message: str,
    history: list[dict[str, str]],
    patch: dict[str, object],
    summary: str,
    expected: str | None,
) -> None:
    request = LLMRequest(
        project_id="p1",
        dialog_id="d1",
        mode="smarter",
        user_message=user_message,
        current_artifact_data=current_artifact_data,
        history=history,
    )
    envelope = AIEnvelope(
        mode="smarter",
        reply="Критерий обновлён.",
        draft=DraftPayload(
            artifact_type="smarter",
            target_kind="artifact",
            scope="full",
            summary=summary,
            patch=patch,
        ),
    )
    ctx = ToolContext(
        session_factory=async_sessionmaker(),
        project_id="p1",
        owner_id="u1",
        turn_nonce="polish-2",
        mode="smarter",
    )
    assert _draft_violation(envelope, request, ctx, skip_required=False) == expected


async def test_smarter_planned_as_fact_triggers_repair_to_future_form(
    test_settings_factory: Callable[..., Settings],
) -> None:
    settings = test_settings_factory()
    bad_envelope = AIEnvelope(
        mode="smarter",
        reply="Обновил оценку.",
        draft=DraftPayload(
            artifact_type="smarter",
            target_kind="artifact",
            scope="field",
            target_field="evaluate",
            target_label="E — Оценка",
            summary="Проведено шесть испытаний",
            patch={"evaluate": "Проведено шесть испытаний до 20.12.2026."},
        ),
    )
    fixed_envelope = AIEnvelope(
        mode="smarter",
        reply="Обновил оценку в плановой форме.",
        draft=DraftPayload(
            artifact_type="smarter",
            target_kind="artifact",
            scope="field",
            target_field="evaluate",
            target_label="E — Оценка",
            summary="Запланированы 6 испытаний до 20.12.2026",
            patch={"evaluate": "Запланированы 6 испытаний до 20.12.2026."},
        ),
    )
    transport = _SequenceTransport([bad_envelope, fixed_envelope])
    runner = AgentRunner(LLMGateway(transport, RuntimeLocks(), settings), settings)
    request = LLMRequest(
        project_id="p1",
        dialog_id="d1",
        mode="smarter",
        active_field="evaluate",
        user_message="Уточни формулировку оценки",
        current_artifact_data={"evaluate": "Запланированы 6 испытаний до 20.12.2026."},
    )
    result = await runner.run_turn(
        request,
        session_factory=async_sessionmaker(),
        owner_id="u1",
        deadline=asyncio.get_running_loop().time() + 30,
    )
    assert transport.completions == 2
    assert result.telemetry.repair_triggered is True
    assert result.envelope.draft is not None
    assert "запланированы 6 испытаний" in result.envelope.draft.patch["evaluate"].lower()
    repair_prompt = transport.requests[1].messages[-1]["content"]
    assert "запланирован" in repair_prompt.lower()


def test_build_safe_repair_message_handles_output_security_violation_code() -> None:
    ctx = ToolContext(
        session_factory=async_sessionmaker(),
        project_id="p1",
        owner_id="u1",
        turn_nonce="nonce-sec",
        mode="smarter",
    )
    err = AppError(
        code="OUTPUT_SECURITY_VIOLATION",
        message="Утечка технического токена",
        status_code=502,
        details={
            "reason": "output_security_violation",
            "violations": ["OUTPUT_SECURITY_VIOLATION"],
        },
    )
    hint = _build_safe_repair_message(err, ctx, active_field=None, repair_attempt=1)
    assert hint == _STATIC_SECURITY_REPAIR_HINT
