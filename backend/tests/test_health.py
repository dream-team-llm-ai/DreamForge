"""Тесты Wave 0: health, SQLite WAL, единые ошибки, лимит тела запроса и CORS при 500."""

import asyncio
from collections.abc import AsyncIterator, Callable
from datetime import UTC, datetime, timedelta

import jwt
import pytest
from fastapi import APIRouter, FastAPI
from httpx import AsyncClient
from pydantic import BaseModel, Field, ValidationError
from sqlalchemy import text

from app.config import Settings
from app.core.concurrency import RuntimeLocks
from app.core.errors import AppError, ErrorResponse
from app.core.logging import SecretRedactingFilter, _RedactingFormatter
from app.core.security import (
    CurrentUserDep,
    create_access_token,
    decode_access_token,
    hash_password,
    verify_password,
)
from app.main import create_app
from app.services.membership import get_accessible_project
from app.storage.database import (
    begin_immediate,
    begin_read_snapshot,
    reap_stale_runs,
)
from app.storage.models import AgentRun, Dialog, Project, ProjectMember, User, utc_now
from tests.conftest import ClientOpener


class _EchoPayload(BaseModel):
    password: str = Field(min_length=8)
    count: int = Field(gt=0)


async def test_health_and_sqlite_wal(app: FastAPI, client: AsyncClient) -> None:
    """Проверяет GET /api/v1/health и активный режим SQLite WAL."""
    response = await client.get("/api/v1/health")
    assert response.status_code == 200
    assert response.headers.get("x-content-type-options") == "nosniff"
    assert response.json() == {
        "status": "ok",
        "llm_provider": "mock",
        "llm_model": "mock",
        "build_sha": "dev",
        "db": "ok",
    }

    async with app.state.session_factory() as session:
        mode = await session.scalar(text("PRAGMA journal_mode;"))
        foreign_keys = await session.scalar(text("PRAGMA foreign_keys;"))
        busy_timeout = await session.scalar(text("PRAGMA busy_timeout;"))

    assert mode == "wal"
    assert foreign_keys == 1
    assert busy_timeout == 5000

    # Проверяем реальную snapshot-изоляцию WAL в begin_read_snapshot при параллельной записи.
    async with begin_read_snapshot(app.state.session_factory) as snap_session:
        before_count = await snap_session.scalar(text("SELECT COUNT(*) FROM users"))
        assert before_count == 0
        async with begin_immediate(app.state.session_factory) as write_session:
            write_session.add(
                User(
                    id="u-snap",
                    name="Snap",
                    email="snap@example.com",
                    password_hash="not-used",
                )
            )
        # Снимок чтения продолжает видеть 0 до своего завершения.
        during_count = await snap_session.scalar(text("SELECT COUNT(*) FROM users"))
        assert during_count == 0

    async with app.state.session_factory() as after_session:
        after_count = await after_session.scalar(text("SELECT COUNT(*) FROM users"))
        assert after_count == 1


async def test_404_and_405_error_envelope(client: AsyncClient) -> None:
    """Проверяет единый ErrorResponse на 404 и 405 с сохранением заголовка Allow."""
    not_found = await client.get("/api/v1/nonexistent")
    assert not_found.status_code == 404
    parsed_404 = ErrorResponse.model_validate(not_found.json())
    assert parsed_404.error.code == "NOT_FOUND"

    method_not_allowed = await client.post("/api/v1/health")
    assert method_not_allowed.status_code == 405
    assert "allow" in method_not_allowed.headers
    assert "GET" in method_not_allowed.headers["allow"]
    parsed_405 = ErrorResponse.model_validate(method_not_allowed.json())
    assert parsed_405.error.code == "METHOD_NOT_ALLOWED"


async def test_413_payload_too_large_content_length_and_chunked(
    app_client_factory: ClientOpener,
) -> None:
    """Проверяет ограничение max_body_size как по Content-Length, так и для chunked-потока."""
    extra = APIRouter(prefix="/api/v1/test", tags=["test"])

    @extra.post("/echo")
    async def echo(payload: _EchoPayload) -> dict[str, int]:
        return {"count": payload.count}

    async with app_client_factory(
        extra_routers=[extra],
        max_body_size_bytes=64,
        db_name="limit.sqlite",
    ) as (_test_app, test_client):
        oversized_json = '{"password":"secret-password-123","count":1,"pad":"' + ("x" * 100) + '"}'

        # 1. Запрос с явным Content-Length (+ проверка CORS-заголовка на 413).
        resp_len = await test_client.post(
            "/api/v1/test/echo",
            content=oversized_json.encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "Origin": "http://localhost:5173",
            },
        )
        assert resp_len.status_code == 413
        parsed_len = ErrorResponse.model_validate(resp_len.json())
        assert parsed_len.error.code == "PAYLOAD_TOO_LARGE"
        assert resp_len.headers.get("access-control-allow-origin") == "http://localhost:5173"

        # 2. Потоковый запрос без Content-Length (chunked-эквивалент в ASGI).
        async def _chunked() -> AsyncIterator[bytes]:
            raw = oversized_json.encode("utf-8")
            mid = len(raw) // 2
            yield raw[:mid]
            yield raw[mid:]

        resp_chunked = await test_client.post(
            "/api/v1/test/echo",
            content=_chunked(),
            headers={"Content-Type": "application/json"},
        )
        assert resp_chunked.status_code == 413
        parsed_chunked = ErrorResponse.model_validate(resp_chunked.json())
        assert parsed_chunked.error.code == "PAYLOAD_TOO_LARGE"


async def test_422_strips_input_and_ctx(app_client_factory: ClientOpener) -> None:
    """Гарантирует удаление input и ctx из деталей ошибки валидации (защита паролей)."""
    extra = APIRouter(prefix="/api/v1/test", tags=["test"])

    @extra.post("/validate")
    async def validate(payload: _EchoPayload) -> dict[str, int]:
        return {"count": payload.count}

    async with app_client_factory(
        extra_routers=[extra],
        db_name="val.sqlite",
    ) as (_test_app, test_client):
        resp = await test_client.post(
            "/api/v1/test/validate",
            json={"password": "123", "count": 0},
        )
        assert resp.status_code == 422
        body = resp.json()
        parsed = ErrorResponse.model_validate(body)
        assert parsed.error.code == "VALIDATION_ERROR"
        assert parsed.error.details is not None
        errors = parsed.error.details["errors"]
        assert len(errors) == 2
        for item in errors:
            assert "input" not in item
            assert "ctx" not in item
        assert "123" not in resp.text


async def test_500_internal_error_includes_cors_header(
    app_client_factory: ClientOpener,
) -> None:
    """Проверяет 500 INTERNAL_ERROR и заголовок Access-Control-Allow-Origin при CORS-запросе."""
    extra = APIRouter(prefix="/api/v1/test", tags=["test"])

    @extra.get("/boom")
    async def boom() -> dict[str, str]:
        raise RuntimeError("boom")

    async with app_client_factory(
        extra_routers=[extra],
        raise_app_exceptions=False,
        db_name="boom.sqlite",
    ) as (_test_app, test_client):
        resp = await test_client.get(
            "/api/v1/test/boom",
            headers={"Origin": "http://localhost:5173"},
        )
        assert resp.status_code == 500
        parsed = ErrorResponse.model_validate(resp.json())
        assert parsed.error.code == "INTERNAL_ERROR"
        assert resp.headers.get("access-control-allow-origin") == "http://localhost:5173"
        assert resp.headers.get("access-control-allow-credentials") == "true"
        assert resp.headers.get("x-content-type-options") == "nosniff"
        assert resp.headers.get("vary") == "Origin"


async def test_security_reaper_and_owned_project(app: FastAPI) -> None:
    """Проверяет Argon2, JWT, reap_stale_runs и изоляцию чужих проектов (404)."""
    settings: Settings = app.state.settings
    hashed = await hash_password("super-secret-pass")
    assert await verify_password("super-secret-pass", hashed) is True
    assert await verify_password("wrong-pass", hashed) is False

    token = create_access_token("user-1", settings)
    assert decode_access_token(token, settings) == "user-1"

    now = utc_now()
    stale_time = now - timedelta(seconds=120)
    fresh_time = now - timedelta(seconds=10)

    async with begin_immediate(app.state.session_factory) as session:
        owner = User(id="u1", name="Owner", email="owner@example.com", password_hash=hashed)
        other = User(id="u2", name="Other", email="other@example.com", password_hash=hashed)
        session.add_all([owner, other])
        await session.flush()

        project = Project(id="p1", owner_id="u1", title="Сканер подписок")
        session.add(project)
        await session.flush()

        session.add(ProjectMember(project_id="p1", user_id="u1", role="owner"))
        d1 = Dialog(id="d1", project_id="p1", module_type=None, title="Общий чат")
        d2 = Dialog(id="d2", project_id="p1", module_type="ikr", title="ИКР чат")
        session.add_all([d1, d2])
        await session.flush()

        stale_run = AgentRun(
            turn_id="t-stale",
            project_id="p1",
            dialog_id="d1",
            owner_id="u1",
            client_message_id="cm-1",
            provider="mock",
            model_id="mock-1",
            prompt_version="v2",
            status="running",
            created_at=stale_time,
        )
        fresh_run = AgentRun(
            turn_id="t-fresh",
            project_id="p1",
            dialog_id="d2",
            owner_id="u1",
            client_message_id="cm-2",
            provider="mock",
            model_id="mock-1",
            prompt_version="v2",
            status="running",
            created_at=fresh_time,
        )
        session.add_all([stale_run, fresh_run])

    async with begin_immediate(app.state.session_factory) as session:
        reaped = await reap_stale_runs(session, stale_seconds=75, now=now)
        assert reaped == 1

    async with app.state.session_factory() as session:
        stale_after = await session.get(AgentRun, "t-stale")
        fresh_after = await session.get(AgentRun, "t-fresh")
        assert stale_after is not None and stale_after.status == "failed"
        assert stale_after.error_code == "LLM_TIMEOUT"
        assert fresh_after is not None and fresh_after.status == "running"

        owned, _member = await get_accessible_project(session, "p1", "u1")
        assert owned.title == "Сканер подписок"

        with pytest.raises(AppError) as foreign_exc:
            await get_accessible_project(session, "p1", "u2")
        assert foreign_exc.value.status_code == 404
        assert foreign_exc.value.code == "NOT_FOUND"

    expired_token = jwt.encode(
        {"sub": "u1", "exp": datetime.now(UTC) - timedelta(minutes=1)},
        settings.jwt_secret,
        algorithm="HS256",
    )
    with pytest.raises(AppError) as expired_exc:
        decode_access_token(expired_token, settings)
    assert expired_exc.value.status_code == 401
    assert expired_exc.value.code == "AUTH_TOKEN_EXPIRED"

    with pytest.raises(AppError) as invalid_exc:
        decode_access_token("not-a-jwt", settings)
    assert invalid_exc.value.status_code == 401
    assert invalid_exc.value.code == "AUTH_INVALID_CREDENTIALS"

    locks = RuntimeLocks()
    assert locks.get_user_lock("u1") is locks.get_user_lock("u1")
    assert locks.get_user_lock("u1") is not locks.get_user_lock("u2")

    redacted = SecretRedactingFilter.redact("Authorization: Bearer abc.def password=topsecret")
    assert "abc.def" not in redacted
    assert "topsecret" not in redacted


async def test_current_user_dependency(app_client_factory: ClientOpener) -> None:
    """Проверяет зависимость CurrentUserDep: 401 без токена и 200 с валидным JWT."""
    extra = APIRouter(prefix="/api/v1/test", tags=["test"])

    @extra.get("/me")
    async def whoami(user: CurrentUserDep) -> dict[str, str]:
        return {"id": user.id, "email": user.email}

    async with app_client_factory(extra_routers=[extra], db_name="auth.sqlite") as (
        test_app,
        test_client,
    ):
        unauth = await test_client.get("/api/v1/test/me")
        assert unauth.status_code == 401
        assert ErrorResponse.model_validate(unauth.json()).error.code == "AUTH_INVALID_CREDENTIALS"
        assert unauth.headers.get("www-authenticate") == "Bearer"

        hashed = await hash_password("password-1234")
        async with begin_immediate(test_app.state.session_factory) as session:
            session.add(User(id="u-me", name="Me", email="me@example.com", password_hash=hashed))

        token = create_access_token("u-me", test_app.state.settings)
        authed = await test_client.get(
            "/api/v1/test/me",
            headers={"Authorization": f"Bearer {token}"},
        )
        assert authed.status_code == 200
        assert authed.json() == {"id": "u-me", "email": "me@example.com"}


def test_settings_reject_placeholder_jwt_and_fail_fast_non_mock(
    test_settings_factory: Callable[..., Settings],
) -> None:
    """Отклоняет заглушки JWT_SECRET (без утечки значения), CORS/лимиты и gigachat на Stage 1."""
    with pytest.raises(ValidationError) as stub_exc:
        Settings(_env_file=None, jwt_secret="change-me-at-least-32-bytes-secret-key")  # type: ignore[call-arg]
    assert "change-me-at-least-32-bytes-secret-key" not in str(stub_exc.value)
    with pytest.raises(ValidationError) as short_exc:
        Settings(_env_file=None, jwt_secret="short-secret")  # type: ignore[call-arg]
    assert "short-secret" not in str(short_exc.value)

    base = test_settings_factory()
    with pytest.raises(ValidationError):
        Settings(  # type: ignore[call-arg]
            _env_file=None,
            jwt_secret=base.jwt_secret,
            cors_origins="*,http://localhost:5173",
        )
    with pytest.raises(ValidationError):
        Settings(_env_file=None, jwt_secret=base.jwt_secret, jwt_expire_hours=0)  # type: ignore[call-arg]
    with pytest.raises(ValidationError):
        Settings(_env_file=None, jwt_secret=base.jwt_secret, llm_turn_deadline_s=1)  # type: ignore[call-arg]
    with pytest.raises(ValidationError):
        Settings(  # type: ignore[call-arg]
            _env_file=None,
            jwt_secret=base.jwt_secret,
            llm_turn_deadline_s=60,
            stale_run_seconds=60,
        )

    import logging
    import time

    formatter = _RedactingFormatter("%(asctime)s %(levelname)s %(message)s", "%Y-%m-%dT%H:%M:%SZ")
    try:
        raise ValueError("Authorization: Bearer secret-jwt-token password=leakpass")
    except ValueError as exc:
        record = logging.LogRecord(
            name="dreamforge",
            level=logging.ERROR,
            pathname=__file__,
            lineno=1,
            msg="Failure",
            args=(),
            exc_info=(type(exc), exc, exc.__traceback__),
        )
        record.created = 0.0
        formatted = formatter.format(record)
        assert formatted.startswith(time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(0.0)))
        assert "secret-jwt-token" not in formatted
        assert "leakpass" not in formatted

    non_mock = Settings(  # type: ignore[call-arg]
        _env_file=None,
        llm_env=base.llm_env,
        llm_provider="gigachat",
        database_url=base.database_url,
        jwt_secret=base.jwt_secret,
    )
    with pytest.raises(RuntimeError, match="GIGACHAT_AUTH_KEY"):
        create_app(settings=non_mock)

    with_key = Settings(  # type: ignore[call-arg]
        _env_file=None,
        llm_env=base.llm_env,
        llm_provider="gigachat",
        gigachat_auth_key="test-auth-key",
        database_url=base.database_url,
        jwt_secret=base.jwt_secret,
    )
    gigachat_app = create_app(settings=with_key)
    assert gigachat_app.state.llm_provider.provider_name == "gigachat"

    async def _close_gigachat_app() -> None:
        try:
            await gigachat_app.state.llm_provider.aclose()
        finally:
            await gigachat_app.state.engine.dispose()

    asyncio.run(_close_gigachat_app())


async def test_messages_history_query_uses_composite_index(app: FastAPI) -> None:
    """Проверяет, что выборка последних 6 ходов диалога идёт по индексу без TEMP B-TREE."""
    async with app.state.session_factory() as session:
        plan_rows = (
            await session.execute(
                text(
                    "EXPLAIN QUERY PLAN "
                    "SELECT m_u.content, m_a.content "
                    "FROM messages m_a "
                    "JOIN messages m_u ON m_a.reply_to_id = m_u.id "
                    "AND m_u.dialog_id = 'd1' AND m_u.role = 'user' "
                    "WHERE m_a.dialog_id = 'd1' AND m_a.role = 'assistant' "
                    "ORDER BY m_a.created_at DESC, m_a.id DESC LIMIT 6"
                )
            )
        ).all()
        plan_text = " ".join(str(row[-1]) for row in plan_rows)
        assert "ix_messages_dialog_role_created_id" in plan_text
        assert "TEMP B-TREE" not in plan_text


def test_secret_redacting_filter_masks_quoted_passwords_with_spaces() -> None:
    """Гарантирует полное скрытие паролей и токенов в кавычках с пробелами и экранированием."""
    double_quoted = SecretRedactingFilter.redact(
        '{"password": "alpha \\"secret\\" phrase", "count": 1}'
    )
    single_quoted = SecretRedactingFilter.redact("token='beta \\'secret\\' phrase' user=ok")
    assert "alpha" not in double_quoted
    assert "secret" not in double_quoted
    assert "phrase" not in double_quoted
    assert '"count": 1' in double_quoted
    assert "[REDACTED]" in double_quoted
    assert "beta" not in single_quoted
    assert "secret" not in single_quoted
    assert "phrase" not in single_quoted
    assert "user=ok" in single_quoted


async def test_health_and_settings_build_sha_and_llm_model(
    app_client_factory: ClientOpener,
    test_settings_factory: Callable[..., Settings],
) -> None:
    """Проверяет app_build_sha, active_llm_model и отдачу build_sha/llm_model в /health."""
    base = test_settings_factory()
    blank_sha = Settings(  # type: ignore[call-arg]
        _env_file=None,
        jwt_secret=base.jwt_secret,
        database_url=base.database_url,
        app_build_sha="   ",
    )
    assert blank_sha.app_build_sha == "dev"
    assert blank_sha.active_llm_model == "mock"

    with pytest.raises(ValidationError):
        Settings(  # type: ignore[call-arg]
            _env_file=None,
            jwt_secret=base.jwt_secret,
            database_url=base.database_url,
            app_build_sha="/etc/secret env=1",
        )

    gigachat_settings = Settings(  # type: ignore[call-arg]
        _env_file=None,
        llm_env=base.llm_env,
        llm_provider="gigachat",
        gigachat_auth_key="test-auth-key",
        database_url=base.database_url,
        jwt_secret=base.jwt_secret,
        app_build_sha="a29fa1e",
    )
    assert gigachat_settings.active_llm_model == "GigaChat-3-Ultra"
    async with app_client_factory(settings=gigachat_settings, db_name="health_meta.sqlite") as (
        _test_app,
        test_client,
    ):
        resp = await test_client.get("/api/v1/health")
        assert resp.status_code == 200
        assert resp.json() == {
            "status": "ok",
            "llm_provider": "gigachat",
            "llm_model": "GigaChat-3-Ultra",
            "build_sha": "a29fa1e",
            "db": "ok",
        }
