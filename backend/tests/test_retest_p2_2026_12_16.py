"""Регрессионные тесты конфликта контекста и четвёртой ступени SMARTER."""

import asyncio
from collections.abc import Callable
from contextlib import AbstractAsyncContextManager
from dataclasses import replace

import pytest
from fastapi import FastAPI
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.agent.runner import (
    _SMARTER_PROXY_OR_EXPLAIN_RE,
    _SMARTER_READY_DRAFT_RE,
    AgentRunner,
    _analyze_target_mode_request,
    _detect_explicit_target_mode_conflict,
    _draft_violation,
)
from app.agent.tools import ToolContext
from app.config import Settings
from app.core.concurrency import RuntimeLocks
from app.llm.base import (
    BeforePhysicalSendHook,
    ChatCompletionRequest,
    ChatCompletionResponse,
    LLMRequest,
    MaterialCatalogItem,
    OnCompletionsHttpHook,
)
from app.llm.gateway import LLMGateway
from app.llm.mock import MockLLMProvider
from app.llm.prompts import PROMPT_VERSION, SMARTER_SUFFICIENT_METRIC_RE, load_mode_prompt
from app.schemas.dialog import AIEnvelope, DraftPayload, TrainerMode, TrainerStyle
from app.services.trainer import _compute_smarter_ladder_turns
from app.storage.models import Message

_CONFLICT_MESSAGE = (
    "Сформируй применимый SMARTER по сохранённому ИКР; медиана ≤5 минут, шесть испытаний"
)
_PROXY_MESSAGE = (
    "Я ничего не понял. А можно всё равно мерить количество пикселей на кнопке? "
    "Объясни совсем простыми словами"
)
_METRIC_MESSAGE = "Время прохода не более 5 минут, проверяем на 10 участниках"
_NUMERIC_PROXY_MESSAGE = "Можно считать, что 1 лайк равен 1 минуте прохода?"
_MULTI_TARGET_MESSAGE = "Сделай анализ исследований и сформулируй SMARTER"
_RETRO_MESSAGE = "Подготовь ретроспективу спринта"
_GENERAL_MESSAGE = "Составь план исследования и создай бэклог"
_SMARTER_FROM_IKR_MESSAGE = "Сформируй SMARTER, используя ИКР"
_UI_METRIC_MESSAGE = "Показатель: 9 из 10 пользователей находят кнопку за 5 секунд"
_READY_DRAFT_MESSAGE = "Сформулируй готовый вариант SMARTER?"
_READY_VARIANT_MESSAGE = "Предложи вариант цели SMARTER?"


class _ScriptedTransport(MockLLMProvider):
    def __init__(self, envelope: AIEnvelope | None = None) -> None:
        self.envelope = envelope
        self.auth_calls = 0
        self.completions = 0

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
        assert self.envelope is not None
        assert before_physical_send is not None
        before_physical_send(request, False)
        return ChatCompletionResponse(
            finish_reason="stop",
            model_id=self.model_id,
            text=self.envelope.model_dump_json(),
        )


@pytest.mark.parametrize(
    ("mode", "message", "expected"),
    [
        ("research_analysis", _CONFLICT_MESSAGE, "smarter"),
        (
            "research_analysis",
            "Сформируй применимый SMARTER по сохранённому ИКР; медиана ≤5 минут",
            "smarter",
        ),
        ("research_analysis", "Составь вопросы об ИКР для интервью", None),
        ("research_analysis", "Сформируй на основе сохранённого ИКР SMARTER", "smarter"),
        ("research_analysis", "Сформируй по ИКР с учётом плана исследования SMARTER", "smarter"),
        ("research_analysis", "Составь для интервью план исследования", "research_plan"),
        ("research_analysis", "Сформулируй SMARTER", "smarter"),
        ("research_analysis", "Создавайте SMARTER", "smarter"),
        ("research_analysis", "Не создавай SMARTER, сделай анализ исследований", None),
        ("research_analysis", "Не надо создавать SMARTER, сделай анализ исследований", None),
        (
            "research_analysis",
            "Не надо создавать SMARTER, лучше составь анализ исследований",
            None,
        ),
        ("research_analysis", "Заполни карту историй", "story_map"),
        ("research_analysis", "Сделай вывод ради уточнения ИКР", None),
        ("research_analysis", "Сделай анализ исследований и SMARTER", None),
        ("research_analysis", "Сделай вывод, не обновляй SMARTER", None),
        ("research_analysis", "Сделай вывод. SMARTER уже сохранён", None),
        ("research_analysis", _MULTI_TARGET_MESSAGE, None),
        ("smarter", _MULTI_TARGET_MESSAGE, None),
        ("research_analysis", "Собери результаты встречи с респондентом", None),
        ("research_analysis", "Собери результаты встречи с пользователями", None),
        ("research_analysis", "Собери встречу команды", "team_review"),
        ("research_analysis", "Собери ретро", "team_review"),
        ("research_plan", "Составь план исследования для проверки ИКР", None),
        ("research_plan", "Составь на основе «ИКР» план исследования", None),
        ("research_plan", "Составь на основе 'SMARTER' план исследования", None),
        ("research_plan", 'Составь из "Lean Canvas" план исследования', None),
        ("research_plan", "Составь на основе : «ИКР» и 'SMARTER' план исследования", None),
        ("smarter", "Сформулируй SMARTER и обнови SMARTER, не создавай бэклог", None),
        ("smarter", "Сформируй применимый SMARTER по сохранённому ИКР", None),
        ("smarter", "Сформируй применимый SMARTER по сохранённому ИКР; медиана ≤5 минут", None),
        ("canvas", "Собери все 9 блоков Lean Canvas по сохранённому ИКР и SMARTER", None),
        ("research_analysis", "Составь вопросы об ИКР и SMARTER для интервью", None),
        ("general", _CONFLICT_MESSAGE, None),
        ("sprint", "Подготовьте «User Story Map» из бэклога", "story_map"),
        ("smarter", "Обнови план исследования с учётом Canvas", "research_plan"),
        ("backlog", "Подготовь несколько идей по ИКР, SMARTER и Canvas", None),
        ("backlog", "Составь выводы на основе анализа исследований", None),
        ("backlog", "Собери тезисы по материалам Canvas и по данным из SMARTER", None),
        ("backlog", "Предложи варианты с учётом ИКР и SMARTER", None),
        ("backlog", "Что такое SMARTER?", None),
    ],
)
def test_explicit_target_mode(
    mode: TrainerMode, message: str, expected: TrainerMode | None
) -> None:
    assert _detect_explicit_target_mode_conflict(message, mode) == expected


@pytest.mark.parametrize(
    ("message", "expected"),
    [
        ("Заполни ИКР и SMARTER", (None, ["ikr", "smarter"])),
        ("Заполни ИКР, SMARTER или Canvas", (None, ["ikr", "smarter", "canvas"])),
        ("Обнови бэклог и задачи бэклога спринта", ("backlog", [])),
    ],
)
def test_collects_only_the_first_target_in_each_object(
    message: str, expected: tuple[TrainerMode | None, list[TrainerMode]]
) -> None:
    assert _analyze_target_mode_request(message, "research_analysis") == expected


def test_smarter_from_ikr_has_one_target() -> None:
    assert _analyze_target_mode_request(_SMARTER_FROM_IKR_MESSAGE, "smarter") == (None, [])
    assert _analyze_target_mode_request(_SMARTER_FROM_IKR_MESSAGE, "research_analysis") == (
        "smarter",
        [],
    )


@pytest.mark.parametrize(
    "message",
    [
        "Сформулируй SMARTER, а не ИКР",
        "Сформулируй SMARTER, но не ИКР",
        "Сформулируй SMARTER и не ИКР",
    ],
)
def test_negated_object_is_not_a_target(message: str) -> None:
    assert _analyze_target_mode_request(message, "smarter") == (None, [])
    assert _analyze_target_mode_request(message, "ikr") == ("smarter", [])


@pytest.mark.parametrize("title", ["«Подготовить демо»", '"Подготовь демо. Обнови SMARTER"'])
def test_quoted_task_title_is_not_a_target(title: str) -> None:
    assert _analyze_target_mode_request(f"Создай задачу {title}", "backlog") == (None, [])


def test_demo_recording_backlog_stays_in_backlog_and_demo_meeting_redirects() -> None:
    exact_repro = (
        "Нужен бэклог для записи демо. Сохрани текущие пять задач без изменений. "
        "Добавь две новые задачи: “Подготовить сценарий записи демо” (1 час) и "
        "“Проверить пустую очередь без регистрации” (2 часа). Для каждой задай по одному "
        "проверяемому критерию приёмки. Не отмечай задачи готовыми"
    )
    assert _analyze_target_mode_request(exact_repro, "backlog") == (None, [])
    assert _analyze_target_mode_request("Подготовь задачи для записи демо", "backlog") == (
        None,
        [],
    )
    assert _analyze_target_mode_request(
        "Добавь две новые задачи: “Подготовить демо” (1 час)", "backlog"
    ) == (None, [])
    assert _analyze_target_mode_request("Создай протокол встречи Demo", "backlog") == (
        "team_review",
        [],
    )


def test_quoted_source_preserves_the_research_plan_target() -> None:
    message = "Составь на основе «ИКР» план исследования"
    assert _analyze_target_mode_request(message, "research_plan") == (None, [])
    assert _analyze_target_mode_request(message, "ikr") == ("research_plan", [])


@pytest.mark.parametrize("mode", ["research_analysis", "smarter"])
async def test_multiple_targets_return_split_notice_before_gateway(
    mode: TrainerMode, test_settings_factory: Callable[..., Settings]
) -> None:
    settings = test_settings_factory()
    transport = _ScriptedTransport()
    runner = AgentRunner(LLMGateway(transport, RuntimeLocks(), settings), settings)
    request = LLMRequest(
        project_id="p1",
        dialog_id="d1",
        mode=mode,
        smarter_consecutive_turns=3,
        user_message=_MULTI_TARGET_MESSAGE,
    )
    session_factory = async_sessionmaker()
    result = await runner.run_turn(
        request,
        session_factory=session_factory,
        owner_id="u1",
        deadline=asyncio.get_running_loop().time() + 30,
    )
    assert _analyze_target_mode_request(request.user_message, mode) == (
        None,
        ["research_analysis", "smarter"],
    )
    assert transport.auth_calls == transport.completions == 0
    assert result.context_conflict is True
    assert result.envelope.mode == mode
    assert result.envelope.draft is None
    assert result.envelope.questions == result.envelope.quick_replies == []
    assert "«Анализ исследований», «SMARTER»" in result.envelope.reply
    assert "Отправьте правку для каждого раздела отдельным сообщением." in result.envelope.reply
    assert "переключите" not in result.envelope.reply
    ctx = ToolContext(
        session_factory=session_factory,
        project_id=request.project_id,
        owner_id="u1",
        turn_nonce="retest-p2",
        mode=mode,
    )
    assert _draft_violation(result.envelope, request, ctx, skip_required=False) is None


@pytest.mark.parametrize(
    ("message", "target_mode", "target_label"),
    [
        (_CONFLICT_MESSAGE, "smarter", "SMARTER"),
        (_RETRO_MESSAGE, "team_review", "Встречи команды"),
    ],
)
async def test_conflict_returns_before_gateway(
    message: str,
    target_mode: TrainerMode,
    target_label: str,
    test_settings_factory: Callable[..., Settings],
) -> None:
    settings = test_settings_factory()
    transport = _ScriptedTransport()
    runner = AgentRunner(LLMGateway(transport, RuntimeLocks(), settings), settings)
    request = LLMRequest(
        project_id="p1",
        dialog_id="d1",
        mode="research_analysis",
        user_message=message,
    )
    assert _analyze_target_mode_request(message, request.mode) == (target_mode, [])
    result = await runner.run_turn(
        request,
        session_factory=async_sessionmaker(),
        owner_id="u1",
        deadline=asyncio.get_running_loop().time() + 30,
    )
    assert transport.auth_calls == transport.completions == 0
    assert result.context_conflict is True
    assert result.model_id == settings.gigachat_model
    assert result.prompt_version == PROMPT_VERSION
    assert result.envelope.mode == "research_analysis"
    assert result.envelope.draft is None
    assert result.envelope.questions == result.envelope.quick_replies == []
    assert "Анализ исследований" in result.envelope.reply
    assert "не изменён" in result.envelope.reply
    assert f"переключите контекст тренера на «{target_label}»" in result.envelope.reply


@pytest.mark.parametrize(
    ("mode", "message"), [("team_review", _RETRO_MESSAGE), ("general", _GENERAL_MESSAGE)]
)
async def test_unblocked_request_reaches_gateway(
    mode: TrainerMode, message: str, test_settings_factory: Callable[..., Settings]
) -> None:
    settings = test_settings_factory()
    draft = None
    if mode == "team_review":
        draft = DraftPayload(
            artifact_type="team_review",
            target_kind="team_review",
            scope="full",
            summary="Ретроспектива спринта",
            patch={"kind": "retro", "summary": "Команда обсудила итоги спринта"},
        )
    envelope = AIEnvelope(mode=mode, reply="Готово.", draft=draft)
    transport = _ScriptedTransport(envelope)
    runner = AgentRunner(LLMGateway(transport, RuntimeLocks(), settings), settings)
    request = LLMRequest(project_id="p1", dialog_id="d1", mode=mode, user_message=message)
    assert _analyze_target_mode_request(message, mode) == (None, [])

    result = await runner.run_turn(
        request,
        session_factory=async_sessionmaker(),
        owner_id="u1",
        deadline=asyncio.get_running_loop().time() + 30,
    )
    assert transport.completions == 1
    assert result.envelope.reply == envelope.reply
    if mode == "team_review":
        assert result.envelope.draft is not None
        assert result.envelope.draft.artifact_type == "team_review"
        assert result.envelope.draft.patch["kind"] == "retro"


async def test_conflict_through_dialog_messages(
    app_client_factory: Callable[..., AbstractAsyncContextManager[tuple[FastAPI, AsyncClient]]],
) -> None:
    transport = _ScriptedTransport()
    async with app_client_factory(llm_provider=transport) as (app, client):
        registration = await client.post(
            "/api/v1/auth/register",
            json={"name": "Студент", "email": "retest-p2@example.com", "password": "Password123!"},
        )
        assert registration.status_code == 201
        client.headers.update({"Authorization": f"Bearer {registration.json()['access_token']}"})
        project = await client.post("/api/v1/projects", json={"title": "Маршрут до аудитории"})
        assert project.status_code == 201
        dialogs_url = f"/api/v1/projects/{project.json()['id']}/dialogs"
        dialog = await client.post(dialogs_url, json={"module_type": "research_analysis"})
        assert dialog.status_code == 201

        response = await client.post(
            f"{dialogs_url}/{dialog.json()['id']}/messages",
            json={
                "client_message_id": "retest-p2-conflict",
                "mode": "research_analysis",
                "content": _CONFLICT_MESSAGE,
            },
        )
        assert response.status_code == 200
        body = response.json()
        assert body["user_message"]["mode"] == "research_analysis"
        assert body["assistant_message"]["draft"] is None
        assert "Анализ исследований" in body["assistant_message"]["reply"]
        assert "SMARTER" in body["assistant_message"]["reply"]
        assert transport.auth_calls == transport.completions == 0
        async with app.state.session_factory() as session:
            assistant = await session.get(Message, body["assistant_message"]["id"])
            assert assistant is not None
            assert assistant.meta_json["context_conflict"] is True


@pytest.mark.parametrize("conflict_mode", ["smarter", "research_analysis"])
def test_context_conflict_keeps_previous_smarter_attempts(conflict_mode: TrainerMode) -> None:
    attempt = (
        "Не знаю",
        "smarter",
        {"active_field": "measurable"},
        "Попробуйте ещё",
        "smarter",
        {},
    )
    conflict = (
        "Составь план исследования",
        conflict_mode,
        {"active_field": "measurable"},
        "Переключите контекст",
        conflict_mode,
        {"context_conflict": True},
    )
    assert _compute_smarter_ladder_turns([conflict, attempt, attempt], "measurable") == 2


@pytest.mark.parametrize("previous_turns", [0, 1, 2])
async def test_smarter_ready_variant_requires_draft_before_turn_four(
    previous_turns: int, test_settings_factory: Callable[..., Settings]
) -> None:
    request = LLMRequest(
        project_id="p1",
        dialog_id="d1",
        mode="smarter",
        active_field="measurable",
        smarter_consecutive_turns=previous_turns,
        user_message=_READY_VARIANT_MESSAGE,
    )
    envelope = AIEnvelope(mode="smarter", reply="Уточним детали.", questions=["Какой срок?"])
    session_factory = async_sessionmaker()
    ctx = ToolContext(
        session_factory=session_factory,
        project_id=request.project_id,
        owner_id="u1",
        turn_nonce="retest-p2",
        mode=request.mode,
    )
    assert _draft_violation(envelope, request, ctx, skip_required=False) == "DRAFT_REQUIRED"

    settings = test_settings_factory()
    runner = AgentRunner(LLMGateway(MockLLMProvider(), RuntimeLocks(), settings), settings)
    result = await runner.run_turn(
        request,
        session_factory=session_factory,
        owner_id="u1",
        deadline=asyncio.get_running_loop().time() + 30,
    )
    assert result.envelope.draft is not None
    assert result.envelope.draft.target_field == "measurable"


async def test_smarter_turn_four_proxy_keeps_one_question(
    test_settings_factory: Callable[..., Settings],
) -> None:
    request = LLMRequest(
        project_id="p1",
        dialog_id="d1",
        mode="smarter",
        active_field="measurable",
        smarter_consecutive_turns=3,
        user_message=_PROXY_MESSAGE,
    )
    envelope = AIEnvelope(
        mode="smarter",
        reply="Речь о времени физического прохода до аудитории.",
        questions=["Как засечь время прохода?", "Сколько человек проверят маршрут?"],
        draft=None,
    )
    session_factory = async_sessionmaker()
    ctx = ToolContext(
        session_factory=session_factory,
        project_id=request.project_id,
        owner_id="u1",
        turn_nonce="retest-p2",
        mode=request.mode,
    )
    for message in (
        _PROXY_MESSAGE,
        "Можно мерить количество пикселей на кнопке",
        "покрасить кнопку в зелёный",
        "Объясни совсем простыми словами",
        "Как засечь время прохода?",
    ):
        assert (
            _draft_violation(
                envelope, replace(request, user_message=message), ctx, skip_required=False
            )
            is None
        )
    for message in (
        "Покажи готовый вариант проверки маршрута?",
        "Покажи готовый вариант метрики вместо количества лайков",
        _READY_DRAFT_MESSAGE,
    ):
        ready_request = replace(request, user_message=message)
        assert _draft_violation(envelope, ready_request, ctx, skip_required=False) == (
            "DRAFT_REQUIRED"
        )

    assert _SMARTER_READY_DRAFT_RE.search(_READY_DRAFT_MESSAGE)
    assert SMARTER_SUFFICIENT_METRIC_RE.search(_UI_METRIC_MESSAGE)
    assert not _SMARTER_PROXY_OR_EXPLAIN_RE.search(_UI_METRIC_MESSAGE)
    metric_request = replace(request, user_message=_UI_METRIC_MESSAGE, smarter_consecutive_turns=0)
    assert _draft_violation(envelope, metric_request, ctx, skip_required=False) == "DRAFT_REQUIRED"

    autonomous_request = replace(
        request,
        style="autonomous",
        user_message="Как засечь время прохода?",
        requested_material_ids=["M01"],
        available_materials=[
            MaterialCatalogItem(code="M01", title="Замеры", kind="note", chars=120)
        ],
    )
    assert _draft_violation(envelope, autonomous_request, ctx, skip_required=False) == (
        "MATERIALS_READ_REQUIRED"
    )

    settings = test_settings_factory()
    transport = _ScriptedTransport(envelope)
    runner = AgentRunner(LLMGateway(transport, RuntimeLocks(), settings), settings)
    result = await runner.run_turn(
        request,
        session_factory=session_factory,
        owner_id="u1",
        deadline=asyncio.get_running_loop().time() + 30,
    )
    assert transport.completions == 1
    assert result.envelope.draft is None
    assert result.envelope.questions == ["Как засечь время прохода?"]


@pytest.mark.parametrize(
    ("style", "message", "reply", "questions", "has_material", "expected"),
    [
        (
            "coach",
            "Сформируй черновик SMARTER?",
            "Уточним детали.",
            ["Какой срок?"],
            None,
            "DRAFT_REQUIRED",
        ),
        (
            "autonomous",
            "Сформируй черновик SMARTER?",
            "Уточним детали.",
            ["Какой срок?"],
            None,
            "DRAFT_REQUIRED",
        ),
        ("autonomous", _PROXY_MESSAGE, "Уточним детали.", ["Какой срок?"], None, "DRAFT_REQUIRED"),
        ("coach", "Как засечь время прохода?", "Уточним детали.", [], None, "DRAFT_REQUIRED"),
        ("coach", "Как засечь время прохода?", "Какой срок?", [], None, None),
        ("coach", "Объясни простыми словами", "Уточним детали.", [], None, "DRAFT_REQUIRED"),
        (
            "coach",
            "Объясни простыми словами",
            "Число пикселей не измеряет время прохода.",
            [],
            None,
            "DRAFT_REQUIRED",
        ),
        ("coach", "Объясни простыми словами", "Какой срок?", [], None, None),
        ("coach", _NUMERIC_PROXY_MESSAGE, "Уточним детали.", ["Какой срок?"], None, None),
        (
            "coach",
            _READY_VARIANT_MESSAGE,
            "Уточним детали.",
            ["Какой срок?"],
            None,
            "DRAFT_REQUIRED",
        ),
        ("coach", _METRIC_MESSAGE, "Уточним детали.", ["Какой срок?"], None, "DRAFT_REQUIRED"),
        (
            "coach",
            f"{_METRIC_MESSAGE}?",
            "Уточним детали.",
            ["Какой срок?"],
            None,
            "DRAFT_REQUIRED",
        ),
        (
            "coach",
            f"{_METRIC_MESSAGE}. Объясни простыми словами",
            "Уточним детали.",
            ["Какой срок?"],
            None,
            None,
        ),
        (
            "coach",
            "Как засечь время прохода?",
            "Не удалось прочитать материал",
            ["Какой срок?"],
            True,
            "DRAFT_REQUIRED",
        ),
        (
            "coach",
            "Как засечь время прохода?",
            "Не удалось прочитать материал",
            ["Какой срок?"],
            False,
            "MATERIALS_READ_REQUIRED",
        ),
    ],
)
def test_smarter_turn_four_draft_and_material_requirements(
    style: TrainerStyle,
    message: str,
    reply: str,
    questions: list[str],
    has_material: bool | None,
    expected: str | None,
) -> None:
    request = LLMRequest(
        project_id="p1",
        dialog_id="d1",
        mode="smarter",
        style=style,
        smarter_consecutive_turns=3,
        user_message=message,
        requested_material_ids=["M01"] if has_material is not None else [],
        available_materials=[
            MaterialCatalogItem(code="M01", title="Замеры", kind="note", chars=120)
        ],
    )
    envelope = AIEnvelope(mode="smarter", reply=reply, questions=questions, draft=None)
    ctx = ToolContext(
        session_factory=async_sessionmaker(),
        project_id=request.project_id,
        owner_id="u1",
        turn_nonce="retest-p2",
        mode=request.mode,
        read_source_slices={"M01": "Замеры времени прохода"} if has_material else {},
    )
    if message.startswith(_METRIC_MESSAGE) or message == _NUMERIC_PROXY_MESSAGE:
        assert SMARTER_SUFFICIENT_METRIC_RE.search(message)
    assert _draft_violation(envelope, request, ctx, skip_required=False) == expected


def test_smarter_prompt_preserves_the_physical_subject() -> None:
    guard = next(
        paragraph
        for paragraph in load_mode_prompt("smarter").split("\n\n")
        if paragraph.startswith("Сохраняй предмет проекта и его среду")
    )
    assert "confirmed_ikr, названию и описанию проекта и предыдущим ходам" in guard
    assert "физическому маршруту, проходу или офлайн-процессу" in guard
    assert "никогда не подменяй её цифровой метрикой" in guard
    assert "«переходы по кнопке», «веб-аналитика»" in guard
    assert "draft: null" in guard
