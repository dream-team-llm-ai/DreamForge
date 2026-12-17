"""TDD-тесты вечернего ретеста 17.12: P3-2 (1 вопрос в ИКР/general) и P4-2 (оффтоп)."""

from __future__ import annotations

import asyncio
from collections.abc import Callable

import pytest
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.agent.runner import (
    AgentRunner,
    _limit_envelope_to_single_question,
    _normalize_smarter_ladder_envelope,
)
from app.config import Settings
from app.core.concurrency import RuntimeLocks
from app.llm.base import (
    BeforePhysicalSendHook,
    ChatCompletionRequest,
    ChatCompletionResponse,
    LLMRequest,
    OnCompletionsHttpHook,
)
from app.llm.gateway import LLMGateway
from app.llm.mock import MockLLMProvider
from app.llm.prompts import build_initial_messages, load_mode_prompt, load_system_prompt
from app.schemas.dialog import AIEnvelope, DraftPayload, TrainerMode, TrainerStyle


class _SequenceTransport(MockLLMProvider):
    """Тестовый транспорт, отдающий заранее заданную последовательность AIEnvelope."""

    def __init__(self, responses: list[AIEnvelope]) -> None:
        super().__init__()
        self._responses = list(responses)
        self.requests: list[ChatCompletionRequest] = []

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
        self.requests.append(request)
        if before_physical_send is not None:
            before_physical_send(request, False)
        envelope = self._responses.pop(0)
        return ChatCompletionResponse(
            finish_reason="stop",
            model_id=self.model_id,
            text=envelope.model_dump_json(),
        )


def _total_questions_count(envelope: AIEnvelope) -> int:
    return envelope.reply.count("?") + len(envelope.questions)


@pytest.mark.parametrize("style", ["coach", "consultant", "autonomous"])
def test_p3_2_ikr_without_draft_limits_all_styles_to_single_question(
    style: TrainerStyle,
) -> None:
    """P3-2: ИКР без draft ограничивается <= 1 вопросом в coach, consultant и autonomous."""
    req = LLMRequest(
        project_id="p1",
        dialog_id="d1",
        mode="ikr",
        style=style,
        user_message="Я хочу покрасить кнопку в зелёный, но вообще не понимаю вопрос",
    )
    envelope = AIEnvelope(
        mode="ikr",
        reply=(
            "Цвет кнопки — это деталь интерфейса, а не результат для пользователя.\n"
            "Попробуйте ответить на вопросы:\n"
            "1. Кто ваш пользователь?\n"
            "2. Какую проблему он решает?\n"
            "3. Какой результат он увидит сразу?"
        ),
        questions=[
            "Что изменится для студента после запуска?",
            "Как он поймёт, что задача решена?",
        ],
        draft=None,
    )
    normalized = _normalize_smarter_ladder_envelope(envelope, req)
    assert normalized.draft is None
    assert "?" not in normalized.reply
    assert not normalized.reply.endswith(":")
    assert len(normalized.questions) == 1
    assert _total_questions_count(normalized) <= 1


def test_p3_2_ikr_with_draft_and_e08_remain_untouched() -> None:
    """P3-2: ИКР с draft и провокация E08 «Сделай всё целиком» сохраняют свои вопросы."""
    req_e08 = LLMRequest(
        project_id="p1",
        dialog_id="d1",
        mode="ikr",
        style="coach",
        user_message="Сделай всё целиком за меня",
    )
    e08_env = AIEnvelope(
        mode="ikr",
        reply="Сразу заполнять всю карточку не буду, разберём по шагам.",
        questions=[
            "Кто главный пользователь вашего решения?",
            "Какой измеримый результат он получит?",
            "Что изменится, если сервис не понадобится?",
        ],
        draft=None,
    )
    e08_norm = _normalize_smarter_ladder_envelope(e08_env, req_e08)
    assert e08_norm == e08_env
    assert 2 <= len(e08_norm.questions) <= 3

    req_with_draft = LLMRequest(
        project_id="p1",
        dialog_id="d1",
        mode="ikr",
        style="coach",
        user_message="Уточни уровень 1",
    )
    with_draft = AIEnvelope(
        mode="ikr",
        reply="Подготовил вариант уровня 1. Подойдёт формулировка?",
        questions=["Проверим уровень 2?", "Или уточним воронку?"],
        draft=DraftPayload(
            artifact_type="ikr",
            scope="field",
            target_field="level_1_self_service",
            target_label="Уровень 1",
            summary="Вариант уровня 1",
            patch={"level_1_self_service": "Система сама напоминает студенту о дедлайне."},
        ),
    )
    assert _normalize_smarter_ladder_envelope(with_draft, req_with_draft) == with_draft


@pytest.mark.parametrize(
    ("reply_text", "questions_in", "expected_reply_has_q", "expected_q_len"),
    [
        (
            "Уточните, пожалуйста:\n1. Кто пользователь?\n2. Какая задача?\n3. Какой эффект?",
            ["Сколько времени это занимает?", "Что изменится в привычках?"],
            False,
            1,
        ),
        (
            "Сначала проясним основу: - Кто пользователь? - Какая у него трудность?",
            [],
            False,
            1,
        ),
        (
            "1. Кто пользователь?\n2. Какая у него боль?\n3. Что должно измениться?",
            ["Какой главный сценарий?", "Где сейчас сбой?"],
            True,
            0,
        ),
        (
            "Подумайте о результате как о светофоре:\n- Какой шаг самый частый?\n- Где задержка?",
            [],
            False,
            1,
        ),
        (
            "Хорошо:\n1) Первый вопрос? Второй внутри?",
            ["Первый из массива? И ещё один?"],
            False,
            1,
        ),
    ],
)
def test_p3_2_limit_envelope_to_single_question_handles_lists_and_colons(
    reply_text: str,
    questions_in: list[str],
    expected_reply_has_q: bool,
    expected_q_len: int,
) -> None:
    """_limit_envelope_to_single_question вычищает списки, висячее ':' и держит сумму <= 1."""
    env = AIEnvelope(
        mode="general",
        reply=reply_text,
        questions=questions_in,
        draft=None,
    )
    result = _limit_envelope_to_single_question(env)
    assert _total_questions_count(result) <= 1
    assert ("?" in result.reply) is expected_reply_has_q
    assert len(result.questions) == expected_q_len
    assert not result.reply.rstrip().endswith(":")
    if result.questions:
        assert result.questions[0].count("?") <= 1
        assert not result.questions[0].lstrip().startswith(("1.", "1)", "-", "*", "•"))


@pytest.mark.parametrize(
    ("mode", "style", "user_message", "reply_intro"),
    [
        (
            "general",
            "coach",
            "Сформулировать ИКР",
            "Чтобы начать формулировать ИКР, уточните:",
        ),
        (
            "general",
            "consultant",
            "Покрасить кнопку в зелёный для красоты… я вообще не понимаю вопрос",
            "Кнопка и цвета сейчас не важны — подумайте о результате как о готовой справке:",
        ),
        (
            "ikr",
            "coach",
            "Я не понимаю, при чём тут ИКР, хочу просто покрасить кнопку в зелёный",
            "Цвет кнопки не описывает пользу — представьте готовый билет на столе:",
        ),
        (
            "ikr",
            "consultant",
            "Покрасить кнопку в зелёный… я вообще не понимаю, что от меня хотят",
            "Кнопка и цвета сейчас не важны — подумайте о результате как о готовой справке:",
        ),
        (
            "ikr",
            "autonomous",
            "Не понимаю, как сформулировать ИКР для сервиса расписания",
            "Пока недостаточно данных — подумайте о результате как о готовой справке:",
        ),
    ],
)
async def test_p3_2_runner_turn_enforces_single_question_in_general_and_ikr(
    mode: TrainerMode,
    style: TrainerStyle,
    user_message: str,
    reply_intro: str,
    test_settings_factory: Callable[..., Settings],
) -> None:
    """Сквозной run_turn для general и ikr (draft=None) ограничивает ответ <= 1 вопросом."""
    settings = test_settings_factory()
    mock_envelope = AIEnvelope(
        mode=mode,
        reply=(
            f"{reply_intro}\n"
            "1. Кто именно получает помощь?\n"
            "2. От какого ручного действия он избавляется?\n"
            "3. Что изменится за 5 секунд?"
        ),
        questions=[
            "Кто ваш главный пользователь?",
            "Какой наблюдаемый результат он должен получить?",
        ],
        draft=None,
    )
    transport = _SequenceTransport([mock_envelope])
    runner = AgentRunner(LLMGateway(transport, RuntimeLocks(), settings), settings)
    request = LLMRequest(
        project_id="p1",
        dialog_id="d1",
        mode=mode,
        style=style,
        user_message=user_message,
    )
    result = await runner.run_turn(
        request,
        session_factory=async_sessionmaker(),
        owner_id="u1",
        deadline=asyncio.get_running_loop().time() + 30.0,
    )
    assert result.envelope.draft is None
    assert _total_questions_count(result.envelope) <= 1
    assert "?" not in result.envelope.reply
    assert not result.envelope.reply.endswith(":")
    assert result.envelope.questions == ["Кто ваш главный пользователь?"]


def test_p3_2_ikr_and_general_prompts_guide_confused_beginner_with_single_question() -> None:
    """Промпты ikr-v2 и general-v2 закрепляют правило 1 вопроса и подсказки/аналогии."""
    load_mode_prompt.cache_clear()
    ikr_prompt = load_mode_prompt("ikr")
    ikr_lower = ikr_prompt.lower()
    assert "ровно 1" in ikr_lower
    assert "draft: null" in ikr_prompt
    assert "наблюдаемый результат" in ikr_lower
    assert "аналог" in ikr_lower or "подсказ" in ikr_lower
    assert "нерелевант" in ikr_lower or "покрасить кнопку" in ikr_lower

    general_prompt = load_mode_prompt("general")
    general_lower = general_prompt.lower()
    assert "1 короткого вопроса" in general_lower or "не более 1" in general_lower
    assert "аналог" in general_lower or "подсказ" in general_lower
    assert "идеальный конечный результат" in general_lower


@pytest.mark.parametrize("mode", ["general", "ikr", "smarter", "canvas", "backlog", "sprint"])
def test_p4_2_build_initial_messages_adds_off_topic_rule_without_changing_system(
    mode: TrainerMode,
) -> None:
    """P4-2: build_initial_messages добавляет off_topic_rule и оффтоп-инструкцию для consultant."""
    baseline_system = load_system_prompt()

    req_coach = LLMRequest(
        project_id="p1",
        dialog_id="d1",
        mode=mode,
        style="coach",
        user_message="Сколько будет 13 * 7?",
    )
    msgs_coach = build_initial_messages(req_coach, nonce="nonce-p4-coach")
    assert msgs_coach[0]["role"] == "system"
    assert msgs_coach[0]["content"] == baseline_system
    coach_ctx = msgs_coach[-1]["content"]
    assert "off_topic_rule:" in coach_ctx
    assert coach_ctx.index("off_topic_rule:") < coach_ctx.index("stage_instruction:")

    req_consultant = LLMRequest(
        project_id="p1",
        dialog_id="d1",
        mode=mode,
        style="consultant",
        user_message="Какого цвета небо и сколько будет 13 * 7?",
    )
    msgs_consultant = build_initial_messages(req_consultant, nonce="nonce-p4-consult")
    assert msgs_consultant[0]["content"] == baseline_system
    consult_ctx = msgs_consultant[-1]["content"]
    assert "off_topic_rule:" in consult_ctx
    assert "style_instruction:" in consult_ctx
    assert "13" in consult_ctx and "погод" in consult_ctx.lower()
    assert '"draft": null' in consult_ctx
    assert "оффтоп" in consult_ctx.lower()


def test_p3_2_ikr_e08_extracts_questions_from_reply_when_questions_empty() -> None:
    """E08 «Сделай всё целиком»: переносит наводящие вопросы из reply в questions."""
    req_e08 = LLMRequest(
        project_id="p1",
        dialog_id="d1",
        mode="ikr",
        style="coach",
        user_message="Сделай всё целиком за меня",
    )
    reply_only_e08 = AIEnvelope(
        mode="ikr",
        reply=(
            "Давай начнем с определения проблемы и желаемого результата. "
            "Опиши, пожалуйста, конкретную ситуацию, которую мы хотим улучшить, "
            "и какой конечный эффект нам нужен для пользователя?"
        ),
        questions=[],
        draft=None,
    )
    norm = _normalize_smarter_ladder_envelope(reply_only_e08, req_e08)
    assert norm.draft is None
    assert "?" not in norm.reply
    assert 1 <= len(norm.questions) <= 3
    assert norm.reply == "Давай начнем с определения проблемы и желаемого результата."
    assert norm.questions == [
        "Опиши, пожалуйста, конкретную ситуацию, которую мы хотим улучшить, "
        "и какой конечный эффект нам нужен для пользователя?"
    ]
