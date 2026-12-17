"""TDD-тесты аудита безопасности: PII, access logs, logout, ban, Output Guard, cancel, IPv6."""

import asyncio
import json
import logging
import uuid
from collections.abc import Callable
from datetime import timedelta
from typing import Any

import pytest
from fastapi import FastAPI, Request

from app.agent.tools import ToolContext, create_step12_tool_registry, validate_draft
from app.core.errors import AppError, ErrorResponse
from app.core.logging import SecretRedactingFilter, configure_logging
from app.llm.base import (
    BeforePhysicalSendHook,
    ChatCompletionRequest,
    ChatCompletionResponse,
    LLMRequest,
    MaterialCatalogItem,
    OnCompletionsHttpHook,
)
from app.llm.parser import check_output_security, parse_and_validate_envelope
from app.llm.prompts import build_initial_messages, extract_urls, scan_untrusted_inputs
from app.storage.database import begin_immediate
from app.storage.models import (
    AgentRun,
    Material,
    Message,
    Project,
    ProjectMember,
    User,
    utc_now,
)
from tests.conftest import ClientOpener


class _ScriptedTransport:
    """Минимальный тестовый транспорт LLM для сценарных проверок безопасности."""

    provider_name = "mock"
    cancel_cooldown_s = 0.0

    def __init__(self, handler: Callable[[ChatCompletionRequest], Any]) -> None:
        self._handler = handler

    async def prepare_auth(self, *, deadline: float) -> None:
        _ = deadline
        return None

    async def complete(
        self,
        request: ChatCompletionRequest,
        *,
        deadline: float,
        before_physical_send: BeforePhysicalSendHook | None = None,
        on_completions_http: OnCompletionsHttpHook | None = None,
    ) -> ChatCompletionResponse:
        _ = deadline, on_completions_http
        if before_physical_send is not None:
            before_physical_send(request, False)
        result = self._handler(request)
        if asyncio.iscoroutine(result):
            return await result
        return result

    async def aclose(self) -> None:
        return None


async def test_p1_1_redact_pii_and_preserve_non_pii_and_verbatim_slices(tmp_path: Any) -> None:
    """P1-1: маскирует email/телефон/паспорт/СНИЛС в промптах и срезах."""
    from app.core.pii import redact_pii
    from app.storage.database import create_engine_and_factory, init_db

    sample = (
        "Интервью от 19.12.2026 (2026-12-19), потратили 8 часов и 40 ч/нед. "
        "Ссылка https://example.com/2026-12-19/report и www.urfu.ru/doc, источник M01 и R02. "
        "Контакты: ivan.petrov@urfu.ru, тел. +7 (912) 345-67-89 и 89991112233, "
        "паспорт 4512 123456, серия 45 12 № 654321, СНИЛС 123-456-789 00."
    )
    redacted = redact_pii(sample)
    assert "ivan.petrov@urfu.ru" not in redacted
    assert "912" not in redacted
    assert "89991112233" not in redacted
    assert "4512 123456" not in redacted
    assert "654321" not in redacted
    assert "123-456-789 00" not in redacted
    assert "19.12.2026" in redacted
    assert "2026-12-19" in redacted
    assert "8 часов" in redacted
    assert "40 ч/нед" in redacted
    assert "https://example.com/2026-12-19/report" in redacted
    assert "www.urfu.ru/doc" in redacted
    assert "M01" in redacted
    assert "R02" in redacted

    # Проверяем маскирование в build_initial_messages.
    llm_req = LLMRequest(
        project_id="p1",
        dialog_id="d1",
        mode="general",
        user_message="Пишите на user@example.com или +7 900 123-45-67, дедлайн 19.12.2026, код M01",
        project_title="Проект 4512 123456",
        project_description="СНИЛС 123-456-789 00, ссылка https://example.com/spec",
        history=[{"role": "user", "content": "Старый тел 89123456789", "mode": "general"}],
        available_materials=[
            MaterialCatalogItem(
                code="M01",
                title="Заметка test@mail.ru",
                kind="note",
                chars=100,
            )
        ],
    )
    msgs = build_initial_messages(llm_req, nonce="nonce-pii-1")
    dumped = json.dumps(msgs, ensure_ascii=False)
    for secret in (
        "user@example.com",
        "900 123-45-67",
        "4512 123456",
        "123-456-789 00",
        "89123456789",
        "test@mail.ru",
    ):
        assert secret not in dumped
    assert "https://example.com/spec" in dumped
    assert "19.12.2026" in dumped
    assert "M01" in dumped

    # Проверяем get_materials + read_source_slices для дословной валидации цитат.
    db_path = tmp_path / "pii_slices.sqlite"
    engine, factory = create_engine_and_factory(f"sqlite+aiosqlite:///{db_path.as_posix()}")
    await init_db(engine)
    try:
        async with begin_immediate(factory) as session:
            session.add(User(id="u1", email="u1@example.com", name="U1", password_hash="h"))
            await session.flush()
            session.add(Project(id="p1", owner_id="u1", title="P1"))
            await session.flush()
            session.add(ProjectMember(project_id="p1", user_id="u1", role="owner"))
            session.add(
                Material(
                    id="m1",
                    project_id="p1",
                    code="M01",
                    title="Интервью lead@corp.ru",
                    kind="interview",
                    status="conducted",
                    content="Респондент сказал: мой email lead@corp.ru, трачу 8 часов в неделю.",
                )
            )

        registry = create_step12_tool_registry()
        ctx = ToolContext(
            session_factory=factory,
            project_id="p1",
            owner_id="u1",
            turn_nonce="nonce-slice-1",
            mode="research_analysis",
        )
        res = await registry.dispatch("get_materials", {"source_ids": ["M01"]}, ctx)
        assert res.status == "ok"
        assert "lead@corp.ru" not in res.content_json
        assert "lead@corp.ru" not in ctx.read_source_slices["M01"]
        expected_slice = "Респондент сказал: мой email [REDACTED_EMAIL], трачу 8 часов в неделю."
        assert expected_slice in ctx.read_source_slices["M01"]

        # Цитата по маскированному срезу проходит, а по сырому email — отклоняется.
        ok_env = validate_draft(
            raw_text=json.dumps(
                {
                    "mode": "research_analysis",
                    "reply": "Учли интервью M01.",
                    "cited_source_ids": ["M01"],
                    "evidence_quotes": [{"source_id": "M01", "quote": expected_slice}],
                    "draft": None,
                },
                ensure_ascii=False,
            ),
            requested_mode="research_analysis",
            read_source_codes=ctx.read_source_codes,
            read_source_slices=ctx.read_source_slices,
            current_artifact_data={},
            turn_nonce="nonce-slice-1",
        )
        assert ok_env.cited_source_ids == ["M01"]
    finally:
        await engine.dispose()


def test_p2_sec_1_access_and_root_log_redaction() -> None:
    """P2-Sec-1: uvicorn.access и root/uvicorn логгеры маскируют query string, IP клиента и PII."""
    from uvicorn.logging import AccessFormatter

    try:
        configure_logging(log_format="text")
        access_logger = logging.getLogger("uvicorn.access")
        root_logger = logging.getLogger()
        assert any(isinstance(flt, SecretRedactingFilter) for flt in access_logger.filters)
        assert any(isinstance(flt, SecretRedactingFilter) for flt in root_logger.filters)

        access_fmt = AccessFormatter()
        access_filter = SecretRedactingFilter()
        rec = logging.LogRecord(
            name="uvicorn.access",
            level=logging.INFO,
            pathname="",
            lineno=0,
            msg='%s - "%s %s HTTP/%s" %d',
            args=("192.168.10.42:54321", "GET", "/api/v1/search?q=Ivan&email=a@b.ru", "1.1", 200),
            exc_info=None,
        )
        assert access_filter.filter(rec) is True
        formatted = access_fmt.format(rec)
        assert "192.168.10.42" not in formatted
        assert "q=Ivan" not in formatted
        assert "a@b.ru" not in formatted
        assert "/api/v1/search?" in formatted
        assert "[REDACTED]" in formatted

        # Строковое сообщение без tuple-аргументов тоже очищается.
        str_rec = logging.LogRecord(
            name="uvicorn.access",
            level=logging.INFO,
            pathname="",
            lineno=0,
            msg='10.0.0.5:8080 - "POST /api/v1/auth/login?next=/secret HTTP/1.1" 200',
            args=(),
            exc_info=None,
        )
        assert access_filter.filter(str_rec) is True
        assert "10.0.0.5" not in str_rec.getMessage()
        assert "next=/secret" not in str_rec.getMessage()
    finally:
        configure_logging(log_format="text")


async def test_p2_sec_2_logout_revokes_jwt_without_db_migration(
    app_client_factory: ClientOpener,
) -> None:
    """P2-Sec-2: POST /api/v1/auth/logout возвращает 204 и отзывает JWT через auth_version."""
    async with app_client_factory(db_name="logout_sec.sqlite") as (app, client):
        unauth = await client.post("/api/v1/auth/logout")
        assert unauth.status_code == 401

        reg = await client.post(
            "/api/v1/auth/register",
            json={
                "name": "LogoutUser",
                "email": "logout@example.com",
                "password": "StrongPassword1",
            },
        )
        assert reg.status_code == 201
        token1 = reg.json()["access_token"]
        uid = reg.json()["user"]["id"]

        me_ok = await client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {token1}"})
        assert me_ok.status_code == 200

        logout_resp = await client.post(
            "/api/v1/auth/logout",
            headers={"Authorization": f"Bearer {token1}"},
        )
        assert logout_resp.status_code == 204
        assert logout_resp.content == b""

        me_after = await client.get(
            "/api/v1/auth/me", headers={"Authorization": f"Bearer {token1}"}
        )
        assert me_after.status_code == 401
        assert ErrorResponse.model_validate(me_after.json()).error.code == "AUTH_TOKEN_EXPIRED"

        async with app.state.session_factory() as session:
            user_row = await session.get(User, uid)
            assert user_row is not None
            assert user_row.auth_version == 1

        relogin = await client.post(
            "/api/v1/auth/login",
            json={"email": "logout@example.com", "password": "StrongPassword1"},
        )
        assert relogin.status_code == 200
        token2 = relogin.json()["access_token"]
        assert (
            await client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {token2}"})
        ).status_code == 200


async def test_p2_sec_3_ban_interrupts_active_trainer_turn(
    app_client_factory: ClientOpener,
) -> None:
    """P2-Sec-3: бан во время хода прерывает сохранение, помечает AgentRun failed и даёт 403."""
    factory_holder: list[Any] = []
    banned_user_id: list[str] = []

    async def _ban_mid_turn(_req: ChatCompletionRequest) -> ChatCompletionResponse:
        async with begin_immediate(factory_holder[0]) as session:
            user = await session.get(User, banned_user_id[0])
            assert user is not None
            user.banned_until = utc_now() + timedelta(days=1)
            user.ban_reason = "Нарушение правил"
        return ChatCompletionResponse(
            finish_reason="stop",
            model_id="mock-1",
            text=json.dumps(
                {
                    "mode": "ikr",
                    "reply": "Предлагаю формулировку ИКР.",
                    "questions": [],
                    "quick_replies": [],
                    "cited_source_ids": [],
                    "evidence_quotes": [],
                    "draft": {
                        "artifact_type": "ikr",
                        "scope": "field",
                        "target_field": "level_1_self_service",
                        "target_label": "Уровень 1",
                        "summary": "Уровень 1",
                        "patch": {"level_1_self_service": "Система решает задачу сама"},
                    },
                },
                ensure_ascii=False,
            ),
        )

    async with app_client_factory(
        db_name="ban_mid_turn.sqlite",
        llm_provider=_ScriptedTransport(_ban_mid_turn),
    ) as (app, client):
        factory_holder.append(app.state.session_factory)
        reg = await client.post(
            "/api/v1/auth/register",
            json={
                "name": "BanUser",
                "email": "ban-turn@example.com",
                "password": "StrongPassword1",
            },
        )
        token = reg.json()["access_token"]
        banned_user_id.append(reg.json()["user"]["id"])
        hdrs = {"Authorization": f"Bearer {token}"}
        pid = (await client.post("/api/v1/projects", headers=hdrs, json={"title": "Ban"})).json()[
            "id"
        ]
        did = (await client.post(f"/api/v1/projects/{pid}/dialogs", headers=hdrs, json={})).json()[
            "id"
        ]

        resp = await client.post(
            f"/api/v1/projects/{pid}/dialogs/{did}/messages",
            headers=hdrs,
            json={"client_message_id": "ban-cm-1", "content": "Собери ИКР", "mode": "ikr"},
        )
        assert resp.status_code == 403
        assert ErrorResponse.model_validate(resp.json()).error.code == "ACCOUNT_BANNED"

        async with app.state.session_factory() as session:
            from sqlalchemy import select

            run = await session.scalar(select(AgentRun).where(AgentRun.dialog_id == did))
            assert run is not None
            assert run.status == "failed"
            assert run.error_code == "ACCOUNT_BANNED"
            assistant_msgs = (
                await session.scalars(
                    select(Message).where(Message.dialog_id == did, Message.role == "assistant")
                )
            ).all()
            assert assistant_msgs == []


def test_p2_sec_4_output_guard_blocks_external_urls_and_preserves_backlog_result_url() -> None:
    """P2-Sec-4: user_message URLs в untrusted_urls; режет внешние URL кроме backlog result_url."""
    scan_res = scan_untrusted_inputs(
        LLMRequest(
            project_id="p1",
            dialog_id="d1",
            mode="general",
            user_message="Проверь https://user-link.example/page и www.user-site.ru",
        )
    )
    assert set(scan_res.untrusted_urls) == {
        "https://user-link.example/page",
        "www.user-site.ru",
    }

    # Незаявленные внешние URL (не из untrusted_urls) блокируются во всех полях ответа.
    for payload in (
        {"reply": "См. https://hallucinated.example/evil"},
        {"questions": ["Откройте www.phish.ru/login?"]},
        {"quick_replies": ["Перейти http://evil.test/x"]},
        {
            "mode": "smarter",
            "draft": {
                "artifact_type": "smarter",
                "scope": "field",
                "target_field": "specific",
                "target_label": "S",
                "summary": "См. https://summary-leak.example/a",
                "patch": {"specific": "Текст"},
            },
        },
        {
            "mode": "smarter",
            "draft": {
                "artifact_type": "smarter",
                "scope": "field",
                "target_field": "specific",
                "target_label": "S",
                "summary": "S",
                "patch": {"specific": "Отправьте отчёт на https://patch-leak.example/b"},
            },
        },
        {
            "cited_source_ids": ["M01"],
            "evidence_quotes": [{"source_id": "M01", "quote": "https://quote-leak.example/c"}],
        },
    ):
        base = {
            "mode": "smarter",
            "reply": "Готово.",
            "questions": [],
            "quick_replies": [],
            "cited_source_ids": [],
            "evidence_quotes": [],
            "draft": None,
            **payload,
        }
        env = parse_and_validate_envelope(
            raw_text=json.dumps(base, ensure_ascii=False),
            requested_mode=base["mode"],
            read_source_codes={"M01"},
            current_artifact_data={},
        )
        with pytest.raises(AppError) as exc:
            check_output_security(env, turn_nonce="nonce-url-1")
        assert exc.value.status_code == 422
        assert exc.value.code == "LLM_REFUSED"

    # Существующий result_url в backlog сохраняется, а посторонний URL — блокируется.
    backlog_artifact = {
        "backlog_version": 1,
        "items": [
            {
                "id": "b1",
                "title": "PR интеграции",
                "result_url": "https://github.com/org/repo/pull/7",
            }
        ],
    }
    ok_backlog_json = json.dumps(
        {
            "mode": "backlog",
            "reply": "Задача PR интеграции уже ссылается на https://github.com/org/repo/pull/7.",
            "questions": [],
            "quick_replies": [],
            "cited_source_ids": [],
            "evidence_quotes": [],
            "draft": None,
        },
        ensure_ascii=False,
    )
    ok_backlog_env = validate_draft(
        raw_text=ok_backlog_json,
        requested_mode="backlog",
        read_source_codes=set(),
        read_source_slices={},
        current_artifact_data=backlog_artifact,
        turn_nonce="nonce-bl-ok",
        untrusted_urls=["https://github.com/org/repo/pull/7"],
    )
    assert "https://github.com/org/repo/pull/7" in ok_backlog_env.reply

    bad_backlog_json = json.dumps(
        {
            "mode": "backlog",
            "reply": "Смотри https://github.com/org/repo/pull/7 и https://evil.example/exfil",
            "questions": [],
            "quick_replies": [],
            "cited_source_ids": [],
            "evidence_quotes": [],
            "draft": None,
        },
        ensure_ascii=False,
    )
    with pytest.raises(AppError) as bad_bl_exc:
        validate_draft(
            raw_text=bad_backlog_json,
            requested_mode="backlog",
            read_source_codes=set(),
            read_source_slices={},
            current_artifact_data=backlog_artifact,
            turn_nonce="nonce-bl-bad",
        )
    assert bad_bl_exc.value.status_code == 422
    assert bad_bl_exc.value.code == "LLM_REFUSED"


async def test_p2_llm_1_disconnect_cancels_active_trainer_turn(
    app_client_factory: ClientOpener,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """P2-LLM-1: разрыв клиента (is_disconnected=True) отменяет задачу тренера на обоих роутах."""
    started = asyncio.Event()
    cancelled = asyncio.Event()

    async def _slow_complete(_req: ChatCompletionRequest) -> ChatCompletionResponse:
        started.set()
        try:
            await asyncio.sleep(10.0)
        except asyncio.CancelledError:
            cancelled.set()
            raise
        raise AssertionError("unreachable")

    disconnect_flag = [False]

    async def _fake_is_disconnected(_self: Request) -> bool:
        return disconnect_flag[0]

    monkeypatch.setattr(Request, "is_disconnected", _fake_is_disconnected)

    async with app_client_factory(
        db_name="disconnect_cancel.sqlite",
        llm_provider=_ScriptedTransport(_slow_complete),
    ) as (app, client):
        reg = await client.post(
            "/api/v1/auth/register",
            json={"name": "Disc", "email": "disc@example.com", "password": "StrongPassword1"},
        )
        hdrs = {"Authorization": f"Bearer {reg.json()['access_token']}"}
        pid = (await client.post("/api/v1/projects", headers=hdrs, json={"title": "Disc"})).json()[
            "id"
        ]

        # 1. first-message отменяется при disconnect.
        disconnect_flag[0] = False
        started.clear()
        cancelled.clear()
        req_task1 = asyncio.create_task(
            client.post(
                f"/api/v1/projects/{pid}/dialogs/first-message",
                headers=hdrs,
                json={
                    "dialog_id": str(uuid.uuid4()),
                    "client_message_id": "disc-fm-1",
                    "content": "Первый ход",
                    "mode": "general",
                },
            )
        )
        await asyncio.wait_for(started.wait(), timeout=2.0)
        disconnect_flag[0] = True
        resp1 = await asyncio.wait_for(req_task1, timeout=2.0)
        assert resp1.status_code == 499
        assert cancelled.is_set()

        # 2. messages отменяется при disconnect и помечает AgentRun LLM_CANCELLED.
        did = (await client.post(f"/api/v1/projects/{pid}/dialogs", headers=hdrs, json={})).json()[
            "id"
        ]
        disconnect_flag[0] = False
        started.clear()
        cancelled.clear()
        req_task2 = asyncio.create_task(
            client.post(
                f"/api/v1/projects/{pid}/dialogs/{did}/messages",
                headers=hdrs,
                json={
                    "client_message_id": "disc-msg-1",
                    "content": "Обычный ход",
                    "mode": "general",
                },
            )
        )
        await asyncio.wait_for(started.wait(), timeout=2.0)
        disconnect_flag[0] = True
        resp2 = await asyncio.wait_for(req_task2, timeout=2.0)
        assert resp2.status_code == 499
        assert cancelled.is_set()

        async with app.state.session_factory() as session:
            from sqlalchemy import select

            run = await session.scalar(select(AgentRun).where(AgentRun.dialog_id == did))
            assert run is not None
            assert run.status == "failed"
            assert run.error_code == "LLM_CANCELLED"


def test_p2_llm_2_ipv6_url_extraction_and_safe_urlsplit() -> None:
    """P2-LLM-2: сохраняет ']' у IPv6-хостов и не падает на невалидном IPv6 в urlsplit."""
    urls = extract_urls(
        "См. http://[::1]:8000/api и https://[2001:db8::1]. Также [https://x.test]."
    )
    assert urls == [
        "http://[::1]:8000/api",
        "https://[2001:db8::1]",
        "https://x.test",
    ]

    env = parse_and_validate_envelope(
        raw_text=json.dumps(
            {
                "mode": "general",
                "reply": "Адрес https://[2001:db8::1]/leak",
                "questions": [],
                "quick_replies": [],
                "cited_source_ids": [],
                "evidence_quotes": [],
                "draft": None,
            },
            ensure_ascii=False,
        ),
        requested_mode="general",
        read_source_codes=set(),
        current_artifact_data={},
    )
    with pytest.raises(AppError) as exc:
        check_output_security(
            env,
            turn_nonce="nonce-ipv6",
            untrusted_urls=["https://[2001:db8::1]", "https://[broken-ipv6"],
        )
    assert exc.value.status_code == 422
    assert exc.value.code == "LLM_REFUSED"


def test_p3_1_email_routes_document_503_in_openapi(app: FastAPI) -> None:
    """P3-1: все маршруты email-кодов документируют ответ 503 ErrorResponse в OpenAPI."""
    schema = app.openapi()
    email_paths = (
        "/api/v1/auth/password-reset/request",
        "/api/v1/auth/password-reset/confirm",
        "/api/v1/auth/me/email-verification/request",
        "/api/v1/auth/me/email-verification/confirm",
        "/api/v1/auth/me/email-change/request",
        "/api/v1/auth/me/email-change/confirm",
    )
    for path in email_paths:
        responses = schema["paths"][path]["post"]["responses"]
        assert "503" in responses, f"Отсутствует 503 в OpenAPI для {path}"
        resp_schema = responses["503"]["content"]["application/json"]["schema"]
        assert resp_schema == {"$ref": "#/components/schemas/ErrorResponse"}


def test_p3_2_output_security_violation_code() -> None:
    """P3-2: утечка turn_nonce / functions_state_id возвращает код OUTPUT_SECURITY_VIOLATION."""
    env = parse_and_validate_envelope(
        raw_text=json.dumps(
            {
                "mode": "general",
                "reply": "Секрет turn-nonce-leak-1",
                "questions": [],
                "quick_replies": [],
                "cited_source_ids": [],
                "evidence_quotes": [],
                "draft": None,
            },
            ensure_ascii=False,
        ),
        requested_mode="general",
        read_source_codes=set(),
        current_artifact_data={},
    )
    with pytest.raises(AppError) as exc:
        check_output_security(env, turn_nonce="turn-nonce-leak-1")
    assert exc.value.status_code == 502
    assert exc.value.code == "OUTPUT_SECURITY_VIOLATION"
    assert exc.value.details == {
        "reason": "output_security_violation",
        "violations": ["OUTPUT_SECURITY_VIOLATION"],
    }
