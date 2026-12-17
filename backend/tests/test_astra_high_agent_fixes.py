"""TDD-тесты исправлений зоны be-agent (PII URL, парсер, раннер, Canvas, Apply, промпты)."""

from __future__ import annotations

import json
from collections.abc import Callable
from typing import Any

import pytest

from app.core.pii import redact_pii


def test_a_p1_9_redact_pii_sanitizes_url_userinfo_path_query_and_fragment() -> None:
    """A-P1-9: чистые URL сохраняются, а userinfo и PII в path/query(%40)/fragment маскируются."""
    clean = "Смотри https://example.com/page и www.urfu.ru/docs?tab=1#top"
    assert redact_pii(clean) == clean

    dirty_userinfo = "Ссылка https://user:secret@example.com:8443/page?ok=1"
    redacted_userinfo = redact_pii(dirty_userinfo)
    assert "user" not in redacted_userinfo
    assert "secret" not in redacted_userinfo
    assert "https://example.com:8443/page?ok=1" in redacted_userinfo

    dirty_encoded = (
        "Данные https://ivan:pass@example.com/users/ivan%40mail.ru"
        "?email=petr%40urfu.ru&phone=%2B79123456789&keep=yes"
        "#snils=123-456-789%2000"
    )
    redacted = redact_pii(dirty_encoded)
    for secret in ("ivan", "pass", "mail.ru", "petr", "urfu.ru", "9123456789", "123-456-789"):
        assert secret not in redacted
    assert "[REDACTED_EMAIL]" in redacted
    assert "[REDACTED_PHONE]" in redacted
    assert "[REDACTED_SNILS]" in redacted
    assert "keep=yes" in redacted

    dirty_raw = "Паспорт https://example.com/doc/4512%20123456?contact=test@example.com#89991112233"
    redacted_raw = redact_pii(dirty_raw)
    assert "123456" not in redacted_raw
    assert "test@example.com" not in redacted_raw
    assert "89991112233" not in redacted_raw
    assert "[REDACTED_PASSPORT]" in redacted_raw
    assert "[REDACTED_EMAIL]" in redacted_raw
    assert "[REDACTED_PHONE]" in redacted_raw

    malformed = "Битый URL https://[::1/ivan@example.com/end"
    redacted_malformed = redact_pii(malformed)
    assert "ivan@example.com" not in redacted_malformed
    assert "[REDACTED_EMAIL]" in redacted_malformed


def test_a_p3_3_envelope_extra_forbid_triggers_retryable_invalid_json_without_leak() -> None:
    """A-P3-3: лишние ключи в AIEnvelope/DraftPayload дают 502 LLM_INVALID_JSON без утечки."""
    from app.core.errors import AppError
    from app.llm.parser import parse_and_validate_envelope

    payloads = [
        {
            "mode": "general",
            "reply": "Ответ.",
            "unexpected_top_secret": "TOP_SECRET_VALUE_1",
        },
        {
            "mode": "general",
            "reply": "Ответ.",
            "cited_source_ids": ["M01"],
            "evidence_quotes": [
                {"source_id": "M01", "quote": "Точная фраза", "extra_q": "TOP_SECRET_VALUE_2"}
            ],
        },
        {
            "mode": "smarter",
            "reply": "Ответ.",
            "draft": {
                "artifact_type": "smarter",
                "scope": "field",
                "target_field": "specific",
                "summary": "Цель",
                "patch": {"specific": "Конкретная цель"},
                "extra_draft_key": "TOP_SECRET_VALUE_3",
            },
        },
    ]
    for idx, payload in enumerate(payloads):
        with pytest.raises(AppError) as exc_info:
            parse_and_validate_envelope(
                raw_text=json.dumps(payload, ensure_ascii=False),
                requested_mode=payload["mode"],  # type: ignore[arg-type]
                read_source_codes={"M01"},
                current_artifact_data={},
                read_source_slices={"M01": "Точная фраза из интервью."},
            )
        err = exc_info.value
        assert err.code == "LLM_INVALID_JSON"
        assert err.status_code == 502
        dumped_details = json.dumps(err.details, ensure_ascii=False)
        assert "extra_forbidden" in dumped_details
        assert f"TOP_SECRET_VALUE_{idx + 1}" not in dumped_details
        for secret_key in ("unexpected_top_secret", "extra_q", "extra_draft_key"):
            assert secret_key not in dumped_details


def test_a_p1_2_backlog_partial_update_parser_does_not_inject_defaults() -> None:
    """A-P1-2: парсер для id!=None дампит переданные поля + id и хранит duplicate_warnings."""
    from app.llm.parser import parse_and_validate_envelope
    from app.schemas.backlog import BacklogDraftItem

    with pytest.raises(ValueError):
        BacklogDraftItem(id=None, title=None)
    with pytest.raises(ValueError):
        BacklogDraftItem(id="b1", title=None)

    current = {
        "backlog_version": 3,
        "items": [
            {"id": "b1", "title": "Оплата картой", "version": 2},
        ],
    }
    raw_envelope = json.dumps(
        {
            "mode": "backlog",
            "reply": "Уточнил оценку и добавил проверку дубля.",
            "questions": [],
            "quick_replies": [],
            "cited_source_ids": [],
            "evidence_quotes": [],
            "draft": {
                "artifact_type": "backlog",
                "scope": "full",
                "summary": "Частичное обновление задачи",
                "patch": {
                    "operation": "upsert_items",
                    "base_item_versions": {"b1": 2},
                    "items": [
                        {"id": "b1", "estimate_hours": 6.0},
                        {"id": None, "title": "  оплата   картой "},
                    ],
                },
            },
        },
        ensure_ascii=False,
    )
    env = parse_and_validate_envelope(
        raw_text=raw_envelope,
        requested_mode="backlog",
        read_source_codes=set(),
        current_artifact_data=current,
    )
    assert env.draft is not None
    updated_item = env.draft.patch["items"][0]
    assert updated_item == {"id": "b1", "estimate_hours": 6.0}
    for omitted in (
        "title",
        "status",
        "priority",
        "story_points",
        "acceptance_criteria",
        "epic",
        "executor",
        "executor_reason",
        "item_type",
    ):
        assert omitted not in updated_item
    assert len(env.draft.patch["duplicate_warnings"]) == 1
    assert env.draft.patch["duplicate_warnings"][0]["existing_item_id"] == "b1"


async def test_a_p1_2_and_a_p1_3_apply_backlog_draft_preserves_fields_and_checks_sprint_constraints(
    app_client_factory: Callable[..., Any],
) -> None:
    """A-P1-2 & A-P1-3: Apply бережёт непереданные поля, result_url/assignee и ёмкость."""
    from datetime import UTC, datetime

    from sqlalchemy import select

    from app.storage.database import begin_immediate
    from app.storage.models import (
        AiDraft,
        BacklogItem,
        Message,
        ProjectMember,
        Sprint,
        SprintItem,
        User,
    )

    async with app_client_factory() as (app, client):
        reg = await client.post(
            "/api/v1/auth/register",
            json={"email": "bl-apply@example.com", "password": "Password123!", "name": "Владелец"},
        )
        assert reg.status_code == 201
        token = reg.json()["access_token"]
        uid = reg.json()["user"]["id"]
        hdrs = {"Authorization": f"Bearer {token}"}

        proj = await client.post("/api/v1/projects", headers=hdrs, json={"title": "Проект A-P1-2"})
        assert proj.status_code == 201
        pid = proj.json()["id"]
        dlg = await client.post(
            f"/api/v1/projects/{pid}/dialogs", headers=hdrs, json={"module_type": "backlog"}
        )
        assert dlg.status_code == 201
        did = dlg.json()["id"]

        started_ts = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
        async with begin_immediate(app.state.session_factory) as session:
            session.add(
                User(id="u-exec", email="exec@example.com", password_hash="x", name="Исполнитель")
            )
            await session.flush()
            session.add(
                ProjectMember(id="pm-exec", project_id=pid, user_id="u-exec", role="member")
            )
            session.add(
                BacklogItem(
                    id="b-keep",
                    project_id=pid,
                    title="Исходный заголовок",
                    item_type="bug",
                    priority="critical",
                    status="in_progress",
                    epic="Биллинг",
                    assignee_user_id="u-exec",
                    executor="agent",
                    executor_reason="Хорошо тестируется",
                    estimate_hours=4.0,
                    story_points=5,
                    result_url="https://example.com/pr/42",
                    acceptance_criteria_json=["Критерий 1", "Критерий 2"],
                    position=0,
                    version=1,
                    started_at=started_ts,
                )
            )
            session.add(
                Sprint(
                    id="sp-cap",
                    project_id=pid,
                    number=1,
                    title="Активный спринт",
                    status="active",
                    capacity_unit="hours",
                    capacity_limit=6.0,
                    version=1,
                )
            )
            await session.flush()
            session.add(
                SprintItem(id="si-cap", sprint_id="sp-cap", backlog_item_id="b-keep", position=0)
            )
            session.add(
                Message(
                    id="m-over-cap",
                    dialog_id=did,
                    role="assistant",
                    mode="backlog",
                    content="Черновик 1",
                )
            )
            session.add(
                Message(
                    id="m-partial-ok",
                    dialog_id=did,
                    role="assistant",
                    mode="backlog",
                    content="Черновик 2",
                )
            )
            await session.flush()
            session.add(
                AiDraft(
                    id="d-over-cap",
                    project_id=pid,
                    dialog_id=did,
                    message_id="m-over-cap",
                    mode="backlog",
                    artifact_type="backlog",
                    target_kind="backlog",
                    draft_scope="full",
                    summary="Превышение ёмкости",
                    base_revisions_json={"backlog_version": 0, "items": {"b-keep": 1}},
                    patch_json={
                        "operation": "upsert_items",
                        "items": [{"id": "b-keep", "estimate_hours": 8.0}],
                    },
                    status="pending",
                )
            )
            session.add(
                AiDraft(
                    id="d-partial-ok",
                    project_id=pid,
                    dialog_id=did,
                    message_id="m-partial-ok",
                    mode="backlog",
                    artifact_type="backlog",
                    target_kind="backlog",
                    draft_scope="full",
                    summary="Правка только заголовка",
                    base_revisions_json={"backlog_version": 0, "items": {"b-keep": 1}},
                    patch_json={
                        "operation": "upsert_items",
                        "items": [{"id": "b-keep", "title": "Уточнённый заголовок"}],
                    },
                    status="pending",
                )
            )

        over_resp = await client.post(
            f"/api/v1/projects/{pid}/drafts/d-over-cap/apply", headers=hdrs
        )
        assert over_resp.status_code == 409
        assert over_resp.json()["error"]["code"] == "SPRINT_CAPACITY_EXCEEDED"

        ok_resp = await client.post(
            f"/api/v1/projects/{pid}/drafts/d-partial-ok/apply", headers=hdrs
        )
        assert ok_resp.status_code == 200, ok_resp.text
        updated = ok_resp.json()["updated_data"]["items"][0]
        assert updated["title"] == "Уточнённый заголовок"
        assert updated["item_type"] == "bug"
        assert updated["priority"] == "critical"
        assert updated["status"] == "in_progress"
        assert updated["epic"] == "Биллинг"
        assert updated["assignee_user_id"] == "u-exec"
        assert updated["executor"] == "agent"
        assert updated["executor_reason"] == "Хорошо тестируется"
        assert updated["estimate_hours"] == 4.0
        assert updated["story_points"] == 5
        assert updated["result_url"] == "https://example.com/pr/42"
        assert updated["acceptance_criteria"] == ["Критерий 1", "Критерий 2"]
        assert updated["started_at"] is not None

        # Теперь проверяем completed-спринт -> 409 SPRINT_COMPLETED при изменении оценки.
        async with begin_immediate(app.state.session_factory) as session:
            sp = await session.scalar(select(Sprint).where(Sprint.id == "sp-cap"))
            assert sp is not None
            sp.status = "completed"
            session.add(
                Message(
                    id="m-completed-sp",
                    dialog_id=did,
                    role="assistant",
                    mode="backlog",
                    content="Черновик 3",
                )
            )
            await session.flush()
            session.add(
                AiDraft(
                    id="d-completed-sp",
                    project_id=pid,
                    dialog_id=did,
                    message_id="m-completed-sp",
                    mode="backlog",
                    artifact_type="backlog",
                    target_kind="backlog",
                    draft_scope="full",
                    summary="Правка SP в завершённом спринте",
                    base_revisions_json={"backlog_version": 1, "items": {"b-keep": 2}},
                    patch_json={
                        "operation": "upsert_items",
                        "items": [{"id": "b-keep", "story_points": 8}],
                    },
                    status="pending",
                )
            )
            _ = uid

        comp_resp = await client.post(
            f"/api/v1/projects/{pid}/drafts/d-completed-sp/apply", headers=hdrs
        )
        assert comp_resp.status_code == 409
        assert comp_resp.json()["error"]["code"] == "SPRINT_COMPLETED"


async def test_a_p1_4_apply_sprint_preserves_plan_steps_and_assignees(
    app_client_factory: Callable[..., Any],
) -> None:
    """A-P1-4: Apply спринта сохраняет шаги при пустом плане и assignee_user_id."""
    from app.llm.prompts import load_mode_prompt
    from app.storage.database import begin_immediate
    from app.storage.models import AiDraft, Message, ProjectMember, Sprint, User

    load_mode_prompt.cache_clear()
    sprint_prompt = load_mode_prompt("sprint")
    assert "implementation_plan" in sprint_prompt
    assert "дат" in sprint_prompt.lower()

    async with app_client_factory() as (app, client):
        reg = await client.post(
            "/api/v1/auth/register",
            json={"email": "sp-plan@example.com", "password": "Password123!", "name": "Владелец"},
        )
        assert reg.status_code == 201
        token = reg.json()["access_token"]
        hdrs = {"Authorization": f"Bearer {token}"}

        proj = await client.post("/api/v1/projects", headers=hdrs, json={"title": "Проект A-P1-4"})
        assert proj.status_code == 201
        pid = proj.json()["id"]
        dlg = await client.post(
            f"/api/v1/projects/{pid}/dialogs", headers=hdrs, json={"module_type": "sprint"}
        )
        assert dlg.status_code == 201
        did = dlg.json()["id"]

        existing_plan = [
            {
                "action": "Собрать макет",
                "executor": "human",
                "assignee_user_id": "u-m1",
                "deadline": "2026-12-16",
            },
            {
                "action": "Повторяющийся шаг",
                "executor": "human",
                "assignee_user_id": "u-m1",
                "deadline": None,
            },
            {
                "action": "Повторяющийся шаг",
                "executor": "agent",
                "assignee_user_id": "u-m2",
                "deadline": None,
            },
            {
                "action": "Уникальный шаг",
                "executor": "human",
                "assignee_user_id": "u-m2",
                "deadline": None,
            },
        ]
        async with begin_immediate(app.state.session_factory) as session:
            session.add(
                User(id="u-m1", email="m1@example.com", password_hash="x", name="Участник 1")
            )
            session.add(
                User(id="u-m2", email="m2@example.com", password_hash="x", name="Участник 2")
            )
            await session.flush()
            session.add(ProjectMember(id="pm-1", project_id=pid, user_id="u-m1", role="member"))
            session.add(ProjectMember(id="pm-2", project_id=pid, user_id="u-m2", role="member"))
            session.add(
                Sprint(
                    id="sp-p1-4",
                    project_id=pid,
                    number=1,
                    title="Спринт 1",
                    status="draft",
                    goal="Старая цель",
                    capacity_unit="hours",
                    capacity_limit=10.0,
                    implementation_plan_json=existing_plan,
                    version=1,
                )
            )
            session.add(
                Message(
                    id="m-sp-empty", dialog_id=did, role="assistant", mode="sprint", content="1"
                )
            )
            session.add(
                Message(
                    id="m-sp-match", dialog_id=did, role="assistant", mode="sprint", content="2"
                )
            )
            await session.flush()
            session.add(
                AiDraft(
                    id="d-sp-empty-plan",
                    project_id=pid,
                    dialog_id=did,
                    message_id="m-sp-empty",
                    mode="sprint",
                    artifact_type="sprint",
                    target_kind="sprint",
                    target_id="sp-p1-4",
                    draft_scope="full",
                    summary="Правка только дат и цели",
                    base_revisions_json={"sprint": 1, "backlog_version": 0},
                    patch_json={
                        "sprint_title": "Спринт 1",
                        "goal": "Новая цель",
                        "start_date": "2026-12-16",
                        "end_date": "2026-12-20",
                        "capacity_unit": "hours",
                        "capacity_limit": 10.0,
                        "implementation_plan": [],
                    },
                    status="pending",
                )
            )
            session.add(
                AiDraft(
                    id="d-sp-match-plan",
                    project_id=pid,
                    dialog_id=did,
                    message_id="m-sp-match",
                    mode="sprint",
                    artifact_type="sprint",
                    target_kind="sprint",
                    target_id="sp-p1-4",
                    draft_scope="full",
                    summary="Обновление шагов плана",
                    base_revisions_json={"sprint": 2, "backlog_version": 0},
                    patch_json={
                        "sprint_title": "Спринт 1",
                        "goal": "Новая цель 2",
                        "capacity_unit": "hours",
                        "capacity_limit": 10.0,
                        "implementation_plan": [
                            {
                                "action": "  собрать   макет ",
                                "executor": "human",
                                "assignee_user_id": None,
                            },
                            {
                                "action": "Повторяющийся шаг",
                                "executor": "human",
                                "assignee_user_id": None,
                            },
                            {
                                "action": "Уникальный шаг",
                                "executor": "human",
                                "assignee_user_id": None,
                            },
                            {
                                "action": "Повторяющийся шаг",
                                "executor": "agent",
                                "assignee_user_id": None,
                            },
                        ],
                    },
                    status="pending",
                )
            )

        resp1 = await client.post(
            f"/api/v1/projects/{pid}/drafts/d-sp-empty-plan/apply", headers=hdrs
        )
        assert resp1.status_code == 200, resp1.text
        plan1 = resp1.json()["updated_data"]["implementation_plan"]
        assert len(plan1) == 4
        assert [step["assignee_user_id"] for step in plan1] == ["u-m1", "u-m1", "u-m2", "u-m2"]

        resp2 = await client.post(
            f"/api/v1/projects/{pid}/drafts/d-sp-match-plan/apply", headers=hdrs
        )
        assert resp2.status_code == 200, resp2.text
        plan2 = resp2.json()["updated_data"]["implementation_plan"]
        assert [step["assignee_user_id"] for step in plan2] == ["u-m1", "u-m1", "u-m2", None]


async def test_a_p2_1_smarter_active_field_scope_mismatch_triggers_repair(
    test_settings_factory: Callable[..., Any],
) -> None:
    """A-P2-1: smarter + active_field отклоняет scope!=field / чужой target_field и чинит."""
    import asyncio

    from sqlalchemy.ext.asyncio import async_sessionmaker

    from app.agent.runner import AgentRunner
    from app.agent.tools import validate_draft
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

    bad_full = json.dumps(
        {
            "mode": "smarter",
            "reply": "Обновил SMARTER целиком.",
            "draft": {
                "artifact_type": "smarter",
                "scope": "full",
                "summary": "Весь SMARTER",
                "patch": {"evaluate": "Проверяем раз в неделю."},
            },
        },
        ensure_ascii=False,
    )
    with pytest.raises(AppError) as exc_info:
        validate_draft(
            raw_text=bad_full,
            requested_mode="smarter",
            read_source_codes=set(),
            read_source_slices={},
            current_artifact_data={},
            turn_nonce="n-p2-1",
            active_field="evaluate",
        )
    assert exc_info.value.code == "LLM_INVALID_JSON"
    assert "ACTIVE_FIELD_SCOPE_MISMATCH" in exc_info.value.details["violations"]

    bad_other_field = json.dumps(
        {
            "mode": "smarter",
            "reply": "Обновил срок.",
            "draft": {
                "artifact_type": "smarter",
                "scope": "field",
                "target_field": "time_bound",
                "summary": "Срок",
                "patch": {"time_bound": "До 20.12.2026."},
            },
        },
        ensure_ascii=False,
    )
    with pytest.raises(AppError) as exc_other:
        validate_draft(
            raw_text=bad_other_field,
            requested_mode="smarter",
            read_source_codes=set(),
            read_source_slices={},
            current_artifact_data={},
            turn_nonce="n-p2-1b",
            active_field="evaluate",
        )
    assert exc_other.value.code == "LLM_INVALID_JSON"
    assert "ACTIVE_FIELD_SCOPE_MISMATCH" in exc_other.value.details["violations"]

    fixed_field = json.dumps(
        {
            "mode": "smarter",
            "reply": "Обновил оценку.",
            "draft": {
                "artifact_type": "smarter",
                "scope": "field",
                "target_field": "evaluate",
                "target_label": "E — Оценка",
                "summary": "Критерий оценки",
                "patch": {"evaluate": "Проверяем выполнение 6 сценариев по чек-листу."},
            },
        },
        ensure_ascii=False,
    )

    class _RepairTransport(MockLLMProvider):
        def __init__(self) -> None:
            self.calls: list[ChatCompletionRequest] = []
            self._texts = [bad_full, fixed_field]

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
            self.calls.append(request)
            assert before_physical_send is not None
            before_physical_send(request, False)
            return ChatCompletionResponse(
                finish_reason="stop",
                model_id=self.model_id,
                text=self._texts.pop(0),
            )

    settings = test_settings_factory()
    transport = _RepairTransport()
    runner = AgentRunner(LLMGateway(transport, RuntimeLocks(), settings), settings)
    result = await runner.run_turn(
        LLMRequest(
            project_id="p1",
            dialog_id="d1",
            mode="smarter",
            active_field="evaluate",
            user_message="Уточни формулировку оценки",
        ),
        session_factory=async_sessionmaker(),
        owner_id="u1",
        deadline=asyncio.get_running_loop().time() + 30,
    )
    assert len(transport.calls) == 2
    assert result.telemetry.repair_triggered is True
    assert result.envelope.draft is not None
    assert result.envelope.draft.scope == "field"
    assert result.envelope.draft.target_field == "evaluate"
    repair_hint = transport.calls[1].messages[-1]["content"]
    assert "evaluate" in repair_hint
    assert "field" in repair_hint


def test_a_p2_2_expected_target_id_mismatch_for_sprint_and_team_review() -> None:
    """A-P2-2: validate_draft отклоняет несовпадающий target_id при непустом expected_target_id."""
    from app.agent.tools import validate_draft
    from app.core.errors import AppError

    sprint_mismatch = json.dumps(
        {
            "mode": "sprint",
            "reply": "План спринта.",
            "draft": {
                "artifact_type": "sprint",
                "target_kind": "sprint",
                "target_id": "sp-wrong",
                "scope": "full",
                "summary": "Спринт",
                "patch": {
                    "sprint_title": "Спринт 1",
                    "capacity_unit": "hours",
                    "capacity_limit": 8,
                },
            },
        },
        ensure_ascii=False,
    )
    with pytest.raises(AppError) as sp_err:
        validate_draft(
            raw_text=sprint_mismatch,
            requested_mode="sprint",
            read_source_codes=set(),
            read_source_slices={},
            current_artifact_data={"sprint": {"id": "sp-1"}, "backlog_items": []},
            turn_nonce="n-p2-2a",
            expected_target_id="sp-1",
        )
    assert sp_err.value.code == "LLM_INVALID_JSON"
    assert "TARGET_ID_MISMATCH" in sp_err.value.details["violations"]

    review_missing = json.dumps(
        {
            "mode": "team_review",
            "reply": "Итоги встречи.",
            "draft": {
                "artifact_type": "team_review",
                "target_kind": "team_review",
                "target_id": None,
                "scope": "full",
                "summary": "Ретро",
                "patch": {"kind": "retro", "summary": "Итог", "items": {}},
            },
        },
        ensure_ascii=False,
    )
    with pytest.raises(AppError) as rev_err:
        validate_draft(
            raw_text=review_missing,
            requested_mode="team_review",
            read_source_codes=set(),
            read_source_slices={},
            current_artifact_data={"sprint_ids": []},
            turn_nonce="n-p2-2b",
            expected_target_id="rev-1",
        )
    assert rev_err.value.code == "LLM_INVALID_JSON"
    assert "TARGET_ID_MISMATCH" in rev_err.value.details["violations"]


async def test_a_p2_7_allowed_result_urls_from_db_without_prompt_leak(
    app_client_factory: Callable[..., Any],
) -> None:
    """A-P2-7: trainer передаёт BacklogItem.result_url из БД в validate_draft без промпта."""
    from app.core.errors import AppError
    from app.llm.base import (
        BeforePhysicalSendHook,
        ChatCompletionRequest,
        ChatCompletionResponse,
        OnCompletionsHttpHook,
    )
    from app.llm.mock import MockLLMProvider
    from app.storage.database import begin_immediate
    from app.storage.models import BacklogItem

    legit_url = "https://github.com/org/repo/pull/77"
    captured_prompts: list[str] = []

    class _UrlEchoTransport(MockLLMProvider):
        def __init__(self, reply_url: str) -> None:
            self._reply_url = reply_url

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
            assert before_physical_send is not None
            before_physical_send(request, False)
            captured_prompts.append(json.dumps(request.messages, ensure_ascii=False))
            return ChatCompletionResponse(
                finish_reason="stop",
                model_id=self.model_id,
                text=json.dumps(
                    {
                        "mode": "backlog",
                        "reply": f"Проверил результат по ссылке {self._reply_url}.",
                        "draft": None,
                    },
                    ensure_ascii=False,
                ),
            )

    transport = _UrlEchoTransport(legit_url)
    async with app_client_factory(llm_provider=transport) as (app, client):
        reg = await client.post(
            "/api/v1/auth/register",
            json={"email": "url-allow@example.com", "password": "Password123!", "name": "Владелец"},
        )
        assert reg.status_code == 201
        hdrs = {"Authorization": f"Bearer {reg.json()['access_token']}"}
        proj = await client.post("/api/v1/projects", headers=hdrs, json={"title": "Проект A-P2-7"})
        pid = proj.json()["id"]
        dlg = await client.post(
            f"/api/v1/projects/{pid}/dialogs", headers=hdrs, json={"module_type": "backlog"}
        )
        did = dlg.json()["id"]

        async with begin_immediate(app.state.session_factory) as session:
            session.add(
                BacklogItem(
                    id="b-url-1",
                    project_id=pid,
                    title="Задача с PR",
                    result_url=legit_url,
                    position=0,
                    version=1,
                )
            )

        ok_resp = await client.post(
            f"/api/v1/projects/{pid}/dialogs/{did}/messages",
            headers=hdrs,
            json={"client_message_id": "cm-url-ok", "content": "Проверь бэклог", "mode": "backlog"},
        )
        assert ok_resp.status_code == 200, ok_resp.text
        assert legit_url in ok_resp.json()["assistant_message"]["reply"]
        assert legit_url not in captured_prompts[-1]

        # Чужой URL по-прежнему отклоняется как 422 LLM_REFUSED.
        transport._reply_url = "https://evil.example.com/phish"
        bad_resp = await client.post(
            f"/api/v1/projects/{pid}/dialogs/{did}/messages",
            headers=hdrs,
            json={"client_message_id": "cm-url-bad", "content": "Ещё проверка", "mode": "backlog"},
        )
        assert bad_resp.status_code == 422
        assert bad_resp.json()["error"]["code"] == "LLM_REFUSED"
        _ = AppError


def test_a_p2_4_research_analysis_requires_non_empty_source_and_material_read() -> None:
    """A-P2-4: новый/изменённый finding без источника -> MISSING_FINDING_SOURCE."""
    from sqlalchemy.ext.asyncio import async_sessionmaker

    from app.agent.runner import _draft_violation
    from app.agent.tools import ToolContext
    from app.core.errors import AppError
    from app.llm.base import LLMRequest
    from app.llm.parser import parse_and_validate_envelope
    from app.schemas.dialog import AIEnvelope, DraftPayload

    # 1. Новый finding с пустым cited_source_ids -> 400 MISSING_FINDING_SOURCE.
    new_empty_src = json.dumps(
        {
            "mode": "research_analysis",
            "reply": "Подготовил черновик анализа.",
            "cited_source_ids": ["M01"],
            "evidence_quotes": [
                {"source_id": "M01", "quote": "Пользователь проверяет баланс вручную."}
            ],
            "draft": {
                "artifact_type": "research_analysis",
                "scope": "full",
                "summary": "Вывод без источника",
                "patch": {
                    "summary": "Итог",
                    "findings": [{"id": "fnd_01", "text": "Вывод", "cited_source_ids": []}],
                },
            },
        },
        ensure_ascii=False,
    )
    read_slice = {"M01": "Пользователь проверяет баланс вручную. Другие детали."}
    with pytest.raises(AppError) as err_new:
        parse_and_validate_envelope(
            raw_text=new_empty_src,
            requested_mode="research_analysis",
            read_source_codes={"M01"},
            current_artifact_data={},
            read_source_slices=read_slice,
        )
    assert err_new.value.code == "SOURCE_NOT_IN_PROJECT"
    assert err_new.value.status_code == 400
    assert err_new.value.details.get("violations") == ["MISSING_FINDING_SOURCE"]

    # 2. Изменённый существующий finding с пустым cited_source_ids -> MISSING_FINDING_SOURCE.
    with pytest.raises(AppError) as err_mod:
        parse_and_validate_envelope(
            raw_text=new_empty_src,
            requested_mode="research_analysis",
            read_source_codes={"M01"},
            current_artifact_data={
                "findings": [{"id": "fnd_01", "text": "Старый текст", "cited_source_ids": ["M01"]}]
            },
            read_source_slices=read_slice,
        )
    assert err_mod.value.code == "SOURCE_NOT_IN_PROJECT"
    assert err_mod.value.details.get("violations") == ["MISSING_FINDING_SOURCE"]

    # 3. _draft_violation не пропускает новый finding при отсутствии прочитанных материалов.
    req = LLMRequest(
        project_id="p1",
        dialog_id="d1",
        mode="research_analysis",
        user_message="Сформируй вывод",
        current_artifact_data={},
    )
    env = AIEnvelope(
        mode="research_analysis",
        reply="Подготовил черновик вывода.",
        draft=DraftPayload(
            artifact_type="research_analysis",
            target_kind="artifact",
            scope="full",
            summary="Новый вывод",
            patch={
                "summary": "Итог",
                "findings": [{"id": "fnd_01", "text": "Новый вывод", "cited_source_ids": ["M01"]}],
            },
        ),
    )
    ctx_empty = ToolContext(
        session_factory=async_sessionmaker(),
        project_id="p1",
        owner_id="u1",
        turn_nonce="n-p2-4",
        mode="research_analysis",
    )
    assert (
        _draft_violation(env, req, ctx_empty, skip_required=False, materials_tool_called=False)
        == "MATERIALS_READ_REQUIRED"
    )
    assert (
        _draft_violation(env, req, ctx_empty, skip_required=True, materials_tool_called=True)
        == "MATERIALS_READ_REQUIRED"
    )


async def test_a_p2_5_research_analysis_material_base_revisions_stale_on_edit_or_delete(
    app_client_factory: Callable[..., Any],
) -> None:
    """A-P2-5: base_revisions.materials отклоняет apply с 409 DRAFT_STALE при правке/удалении."""
    from datetime import timedelta

    from sqlalchemy import select

    from app.storage.database import begin_immediate
    from app.storage.models import Material

    async with app_client_factory() as (app, client):
        reg = await client.post(
            "/api/v1/auth/register",
            json={"email": "ra-stale@example.com", "password": "Password123!", "name": "Аналитик"},
        )
        assert reg.status_code == 201
        hdrs = {"Authorization": f"Bearer {reg.json()['access_token']}"}
        proj = await client.post("/api/v1/projects", headers=hdrs, json={"title": "Проект A-P2-5"})
        pid = proj.json()["id"]
        mat_resp = await client.post(
            f"/api/v1/projects/{pid}/materials",
            headers=hdrs,
            json={
                "title": "Интервью 1",
                "kind": "interview",
                "status": "conducted",
                "content": "Студент вручную проверяет списания по выписке раз в месяц.",
            },
        )
        assert mat_resp.status_code == 201, mat_resp.text
        mat_code = mat_resp.json()["code"]
        dlg = await client.post(
            f"/api/v1/projects/{pid}/dialogs",
            headers=hdrs,
            json={"module_type": "research_analysis"},
        )
        did = dlg.json()["id"]

        turn1 = await client.post(
            f"/api/v1/projects/{pid}/dialogs/{did}/messages",
            headers=hdrs,
            json={
                "client_message_id": "cm-ra-1",
                "content": f"Проанализируй {mat_code} и сформируй выводы",
                "mode": "research_analysis",
                "material_ids": [mat_code],
            },
        )
        assert turn1.status_code == 200, turn1.text
        draft1 = turn1.json()["assistant_message"]["draft"]
        assert draft1 is not None
        assert "materials" in draft1["base_revisions"]
        assert draft1["base_revisions"]["materials"][mat_code]["status"] == "conducted"
        assert isinstance(draft1["base_revisions"]["materials"][mat_code]["updated_at"], str)

        # 1. Изменение updated_at материала -> 409 DRAFT_STALE.
        async with begin_immediate(app.state.session_factory) as session:
            mat = await session.scalar(
                select(Material).where(Material.project_id == pid, Material.code == mat_code)
            )
            assert mat is not None
            mat.updated_at = mat.updated_at + timedelta(seconds=5)

        stale_edit = await client.post(
            f"/api/v1/projects/{pid}/drafts/{draft1['id']}/apply",
            headers=hdrs,
        )
        assert stale_edit.status_code == 409
        assert stale_edit.json()["error"]["code"] == "DRAFT_STALE"

        # 2. Свежий черновик при неизменённом conducted материале -> 200.
        turn2 = await client.post(
            f"/api/v1/projects/{pid}/dialogs/{did}/messages",
            headers=hdrs,
            json={
                "client_message_id": "cm-ra-2",
                "content": f"Проанализируй {mat_code} и обнови выводы",
                "mode": "research_analysis",
                "material_ids": [mat_code],
            },
        )
        assert turn2.status_code == 200, turn2.text
        draft2 = turn2.json()["assistant_message"]["draft"]
        assert draft2 is not None
        ok_apply = await client.post(
            f"/api/v1/projects/{pid}/drafts/{draft2['id']}/apply",
            headers=hdrs,
        )
        assert ok_apply.status_code == 200, ok_apply.text

        # 3. Перевод в planned (сохраняя updated_at) и удаление -> 409 DRAFT_STALE.
        mat2_resp = await client.post(
            f"/api/v1/projects/{pid}/materials",
            headers=hdrs,
            json={
                "title": "Интервью 2",
                "kind": "interview",
                "status": "conducted",
                "content": "Респондент часто забывает о регулярных автоплатежах.",
            },
        )
        assert mat2_resp.status_code == 201, mat2_resp.text
        mat2_code = mat2_resp.json()["code"]
        turn3 = await client.post(
            f"/api/v1/projects/{pid}/dialogs/{did}/messages",
            headers=hdrs,
            json={
                "client_message_id": "cm-ra-3",
                "content": f"Проанализируй {mat2_code} и сформируй вывод",
                "mode": "research_analysis",
                "material_ids": [mat2_code],
            },
        )
        assert turn3.status_code == 200, turn3.text
        draft3 = turn3.json()["assistant_message"]["draft"]
        assert draft3 is not None

        from sqlalchemy import update as sa_update

        async with begin_immediate(app.state.session_factory) as session:
            await session.execute(
                sa_update(Material)
                .where(Material.project_id == pid, Material.code == mat2_code)
                .values(status="planned")
            )
        stale_planned = await client.post(
            f"/api/v1/projects/{pid}/drafts/{draft3['id']}/apply",
            headers=hdrs,
        )
        assert stale_planned.status_code == 409
        assert stale_planned.json()["error"]["code"] == "DRAFT_STALE"

        async with begin_immediate(app.state.session_factory) as session:
            mat2 = await session.scalar(
                select(Material).where(Material.project_id == pid, Material.code == mat2_code)
            )
            assert mat2 is not None
            await session.delete(mat2)
        stale_del = await client.post(
            f"/api/v1/projects/{pid}/drafts/{draft3['id']}/apply",
            headers=hdrs,
        )
        assert stale_del.status_code == 409
        assert stale_del.json()["error"]["code"] == "DRAFT_STALE"


async def test_a_p2_6_canvas_full_loads_ikr_and_ra_with_budget_and_allows_3_get_artifact(
    app_client_factory: Callable[..., Any],
    test_settings_factory: Callable[..., Any],
) -> None:
    """A-P2-6: canvas(active_field=None) грузит ikr/ra с бюджетом и 3 get_artifact + 2 шага."""
    import asyncio

    from app.agent.runner import MAX_MODEL_REQUESTS, AgentRunner
    from app.core.concurrency import RuntimeLocks
    from app.llm.base import (
        BeforePhysicalSendHook,
        ChatCompletionRequest,
        ChatCompletionResponse,
        ChatToolCall,
        LLMRequest,
        OnCompletionsHttpHook,
    )
    from app.llm.gateway import LLMGateway
    from app.llm.mock import MockLLMProvider
    from app.llm.prompts import (
        _NONCE_DETECT_RE,
        _extract_section_body,
        build_initial_messages,
        enforce_input_budget,
        scan_untrusted_inputs,
    )
    from app.schemas.artifact import ArtifactPutRequest
    from app.services.artifact import put_artifact

    assert MAX_MODEL_REQUESTS == 4

    # 1. End-to-end: canvas + active_field=None грузит canvas_context (ikr, research_analysis).
    captured_requests: list[ChatCompletionRequest] = []

    class _CaptureTransport(MockLLMProvider):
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
            assert before_physical_send is not None
            before_physical_send(request, False)
            captured_requests.append(request)
            return await super().complete(
                request,
                deadline=deadline,
                before_physical_send=lambda _r, _a: None,
                on_completions_http=on_completions_http,
            )

    transport = _CaptureTransport()
    async with app_client_factory(llm_provider=transport) as (app, client):
        reg = await client.post(
            "/api/v1/auth/register",
            json={"email": "canvas-ctx@example.com", "password": "Password123!", "name": "Лид"},
        )
        hdrs = {"Authorization": f"Bearer {reg.json()['access_token']}"}
        proj = await client.post("/api/v1/projects", headers=hdrs, json={"title": "Проект A-P2-6"})
        pid = proj.json()["id"]
        uid = reg.json()["user"]["id"]

        await put_artifact(
            app.state.session_factory,
            pid,
            uid,
            "ikr",
            ArtifactPutRequest(
                expected_version=0, data={"level_1_self_service": "Поиск без ошибок"}
            ),
        )
        await put_artifact(
            app.state.session_factory,
            pid,
            uid,
            "smarter",
            ArtifactPutRequest(expected_version=0, data={"measurable": "Медиана <= 5 минут"}),
        )
        await put_artifact(
            app.state.session_factory,
            pid,
            uid,
            "research_analysis",
            ArtifactPutRequest(
                expected_version=0,
                data={
                    "summary": "Контакт ivan@example.com вручную сверяет выписку.",
                    "findings": [{"id": "f1", "text": "Теряют время", "cited_source_ids": ["M01"]}],
                },
            ),
        )
        dlg = await client.post(
            f"/api/v1/projects/{pid}/dialogs", headers=hdrs, json={"module_type": "canvas"}
        )
        did = dlg.json()["id"]

        resp_full = await client.post(
            f"/api/v1/projects/{pid}/dialogs/{did}/messages",
            headers=hdrs,
            json={
                "client_message_id": "cm-c-full",
                "content": "Собери Lean Canvas",
                "mode": "canvas",
            },
        )
        assert resp_full.status_code == 200, resp_full.text
        full_ctx = str(captured_requests[-1].messages[-1]["content"])
        nonce_m = _NONCE_DETECT_RE.search(full_ctx)
        assert nonce_m is not None
        nonce = nonce_m.group(1)
        ikr_body = _extract_section_body(full_ctx, source_id="canvas_context", nonce=nonce)
        assert ikr_body is not None
        parsed_canvas_ctx = json.loads(ikr_body)
        assert parsed_canvas_ctx["ikr"]["level_1_self_service"] == "Поиск без ошибок"
        assert "ivan@example.com" not in ikr_body
        assert "[REDACTED_EMAIL]" in parsed_canvas_ctx["research_analysis"]["summary"]

        resp_field = await client.post(
            f"/api/v1/projects/{pid}/dialogs/{did}/messages",
            headers=hdrs,
            json={
                "client_message_id": "cm-c-field",
                "content": "Уточни проблемы",
                "mode": "canvas",
                "active_field": "problem",
            },
        )
        assert resp_field.status_code == 200, resp_field.text
        field_ctx = str(captured_requests[-1].messages[-1]["content"])
        assert "source_id=canvas_context" not in field_ctx

    # 2. S4 + сжатие бюджета для canvas_context.
    big_req = LLMRequest(
        project_id="p1",
        dialog_id="d1",
        mode="canvas",
        user_message="Собери Canvas",
        canvas_context={
            "ikr": {"version": 1, "level_1_self_service": "Б" * 1000},
            "research_analysis": {
                "version": 1,
                "summary": "А" * 4000 + " https://evil.test/x",
            },
        },
    )
    scan_res = scan_untrusted_inputs(big_req)
    assert "https://evil.test/x" in scan_res.untrusted_urls
    msgs = build_initial_messages(big_req, nonce="n-budget-ra")
    chat_req = ChatCompletionRequest(messages=msgs, session_id="p1:d1")
    initial_len = len(json.dumps({"messages": msgs, "functions": []}, ensure_ascii=False))
    budget_res = enforce_input_budget(chat_req, max_chars=initial_len - 500, nonce="n-budget-ra")
    assert budget_res.trimmed is True
    assert budget_res.payload_chars <= initial_len - 500

    # 3. Runner: canvas(active_field=None) допускает 3 get_artifact + 2 шага (синтез + repair).
    scripted_calls: list[ChatCompletionRequest] = []
    step_responses = [
        ChatCompletionResponse(
            finish_reason="function_call",
            model_id="m",
            tool_call=ChatToolCall(name="get_artifact", arguments={"stage": "ikr"}),
        ),
        ChatCompletionResponse(
            finish_reason="function_call",
            model_id="m",
            tool_call=ChatToolCall(name="get_artifact", arguments={"stage": "research_analysis"}),
        ),
        ChatCompletionResponse(
            finish_reason="function_call",
            model_id="m",
            tool_call=ChatToolCall(name="get_artifact", arguments={"stage": "smarter"}),
        ),
        ChatCompletionResponse(
            finish_reason="stop",
            model_id="m",
            text="{invalid-json",
        ),
        ChatCompletionResponse(
            finish_reason="stop",
            model_id="m",
            text=json.dumps(
                {
                    "mode": "canvas",
                    "reply": "Собрал Lean Canvas по этапам.",
                    "draft": {
                        "artifact_type": "canvas",
                        "scope": "full",
                        "summary": "Lean Canvas",
                        "patch": {"problem": [{"id": "c1", "text": "Проблема"}]},
                    },
                },
                ensure_ascii=False,
            ),
        ),
    ]

    class _FiveStepTransport(MockLLMProvider):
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
            assert before_physical_send is not None
            before_physical_send(request, False)
            scripted_calls.append(request)
            return step_responses.pop(0)

    settings = test_settings_factory()
    runner = AgentRunner(LLMGateway(_FiveStepTransport(), RuntimeLocks(), settings), settings)
    async with app_client_factory() as (app2, _c2):
        # Создаём пользователя/проект для ToolContext.get_artifact.
        reg2 = await _c2.post(
            "/api/v1/auth/register",
            json={"email": "canvas-3tools@example.com", "password": "Password123!", "name": "Лид"},
        )
        uid2 = reg2.json()["user"]["id"]
        proj2 = await _c2.post(
            "/api/v1/projects",
            headers={"Authorization": f"Bearer {reg2.json()['access_token']}"},
            json={"title": "Проект 3 tools"},
        )
        pid2 = proj2.json()["id"]
        turn_res = await runner.run_turn(
            LLMRequest(
                project_id=pid2,
                dialog_id="d-3tools",
                mode="canvas",
                active_field=None,
                user_message="Собери полный Lean Canvas",
            ),
            session_factory=app2.state.session_factory,
            owner_id=uid2,
            deadline=asyncio.get_running_loop().time() + 45,
        )
    assert len(scripted_calls) == 5
    assert [req.function_call for req in scripted_calls] == ["auto", "auto", "auto", "none", "none"]
    assert turn_res.telemetry.repair_triggered is True
    assert turn_res.envelope.draft is not None


def test_d_p3_1_and_d_p3_2_general_and_research_analysis_prompts() -> None:
    """D-P3-1 & D-P3-2: general-v2 отклоняет оффтоп; research_analysis-v2 про «Применить»."""
    from app.llm.parser import parse_and_validate_envelope
    from app.llm.prompts import load_mode_prompt

    load_mode_prompt.cache_clear()
    general_prompt = load_mode_prompt("general")
    general_lower = general_prompt.lower()
    assert "природ" in general_lower
    assert "арифметик" in general_lower
    assert "pdlc" in general_lower
    assert "вежливо отклоня" in general_lower or "отклоня" in general_lower

    ra_prompt = load_mode_prompt("research_analysis")
    ra_lower = ra_prompt.lower()
    assert "применить" in ra_lower
    assert "подготовил черновик" in ra_lower
    assert "добавлен" in ra_lower and "запрещено" in ra_lower

    lines = ra_prompt.splitlines()
    assert len(lines) == 8
    line8_env = parse_and_validate_envelope(
        raw_text=lines[7],
        requested_mode="research_analysis",
        read_source_codes={"M01"},
        current_artifact_data={},
        read_source_slices={"M01": "Студент вручную проверяет списания по выписке раз в месяц."},
    )
    assert "подготовил черновик" in line8_env.reply.lower()
    assert "применить" in line8_env.reply.lower()
    assert line8_env.draft is not None


def test_redact_pii_preserves_canonical_uuids() -> None:
    """UUIDv4 с цифрами, похожими на 7/8-телефоны, не должны искажаться при маскировании PII."""
    from app.core.pii import redact_pii

    uuids = [
        "ed47cd38-e611-45a8-bd10-793439561593",
        "ce360d68-b627-4d95-92d8-830963250992",
        "77709117-8745-4881-947c-6894e5c63fd1",
    ]
    for uid in uuids:
        assert redact_pii(uid) == uid
        masked_url = redact_pii(f"https://example.com/projects/{uid}?email=user@example.com")
        assert uid in masked_url
        assert "user@example.com" not in masked_url
        assert "[REDACTED_EMAIL]" in masked_url
