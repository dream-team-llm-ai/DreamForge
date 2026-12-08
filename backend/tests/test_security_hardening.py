"""TDD-тесты периметра безопасности: S2/S3, S4/Storage DoS, prod и защита логов."""

import io
import logging
import uuid
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest
from alembic.config import Config
from fastapi import APIRouter
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError, OperationalError

from alembic import command
from app.config import Settings
from app.core import security
from app.core.errors import AppError, ErrorResponse
from app.core.logging import SecretRedactingFilter, _JsonRedactingFormatter, configure_logging
from app.core.rate_limit import RateLimiter
from app.core.security import hash_password
from app.llm.parser import parse_and_validate_envelope
from app.main import create_app
from app.storage.database import begin_immediate
from app.storage.models import AgentRun, Dialog, Material, Project, ProjectMember, User
from tests.conftest import ClientOpener

_ALEMBIC_INI = Path(__file__).resolve().parents[1] / "alembic.ini"


async def test_prod_mode_hides_docs_skips_create_all_and_sets_synchronous_normal(
    app_client_factory: ClientOpener,
    test_settings_factory: Callable[..., Settings],
    tmp_path: Path,
) -> None:
    """При LLM_ENV=prod: без create_all(), без /docs и /openapi.json, synchronous=NORMAL."""
    # 1. Пустая не мигрированная БД в LLM_ENV=prod не создаёт таблицы через create_all().
    empty_prod = test_settings_factory(db_name="empty_prod.sqlite", llm_env="prod")
    empty_app = create_app(settings=empty_prod)
    with pytest.raises(OperationalError, match="no such table"):
        async with empty_app.router.lifespan_context(empty_app):
            pass

    # 2. После alembic upgrade head prod стартует, скрывает /docs и включает synchronous=NORMAL.
    prod_db = tmp_path / "migrated_prod.sqlite"
    cfg = Config(str(_ALEMBIC_INI))
    cfg.set_main_option("sqlalchemy.url", f"sqlite:///{prod_db.as_posix()}")
    command.upgrade(cfg, "head")

    prod_settings = test_settings_factory(db_name="migrated_prod.sqlite", llm_env="prod")
    async with app_client_factory(settings=prod_settings) as (prod_app, client):
        for hidden_path in ("/docs", "/redoc", "/openapi.json"):
            resp = await client.get(hidden_path)
            assert resp.status_code == 404

        async with prod_app.state.session_factory() as session:
            sync_mode = await session.scalar(text("PRAGMA synchronous;"))
            assert sync_mode == 1  # NORMAL == 1


async def test_startup_reaper_clears_fresh_running_and_auth_401_edges(
    app_client_factory: ClientOpener,
    test_settings_factory: Callable[..., Settings],
) -> None:
    """Startup reaper при 1 воркере сбрасывает любые running; удалённый юзер и не-Bearer -> 401."""
    settings = test_settings_factory(db_name="startup_reap.sqlite", rate_limit_enabled=False)
    async with app_client_factory(settings=settings) as (app1, client1):
        reg = await client1.post(
            "/api/v1/auth/register",
            json={"name": "Reap", "email": "reap@example.com", "password": "strong-password-123"},
        )
        assert reg.status_code == 201
        tok = reg.json()["access_token"]
        uid = reg.json()["user"]["id"]

        # Не-Bearer заголовок -> 401.
        non_bearer = await client1.get(
            "/api/v1/auth/me",
            headers={"Authorization": f"Basic {tok}"},
        )
        assert non_bearer.status_code == 401

        async with begin_immediate(app1.state.session_factory) as session:
            session.add(Project(id="p-reap", owner_id=uid, title="Reap"))
            await session.flush()
            session.add(ProjectMember(project_id="p-reap", user_id=uid, role="owner"))
            session.add(Dialog(id="d-reap", project_id="p-reap", module_type=None, title="Общий"))
            await session.flush()
            session.add(
                AgentRun(
                    turn_id="t-reap",
                    project_id="p-reap",
                    dialog_id="d-reap",
                    owner_id=uid,
                    client_message_id="cm-reap",
                    provider="mock",
                    model_id="mock-1",
                    prompt_version="v2",
                    status="running",
                )
            )

    # Перезапуск приложения сразу сбрасывает даже свежий running-ход (stale_seconds=0).
    async with app_client_factory(settings=settings) as (app2, client2):
        async with app2.state.session_factory() as session:
            run = await session.get(AgentRun, "t-reap")
            assert run is not None
            assert run.status == "failed"
            assert run.error_code == "LLM_TIMEOUT"

        # Удаление пользователя аннулирует существующий валидный JWT -> 401.
        async with begin_immediate(app2.state.session_factory) as session:
            user_row = await session.get(User, uid)
            assert user_row is not None
            await session.delete(user_row)

        deleted_me = await client2.get(
            "/api/v1/auth/me",
            headers={"Authorization": f"Bearer {tok}"},
        )
        assert deleted_me.status_code == 401
        assert ErrorResponse.model_validate(deleted_me.json()).error.code == (
            "AUTH_INVALID_CREDENTIALS"
        )


async def test_s2_s3_invite_domain_precheck_and_rate_limits_before_argon2(
    app_client_factory: ClientOpener,
    test_settings_factory: Callable[..., Settings],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """S2/S3: invite/domain, дубль email, per-IP rate-limit и login backoff работают до Argon2."""
    settings = test_settings_factory(
        db_name="sec_auth.sqlite",
        registration_invite_code="SECRET-2026",
        registration_allowed_email_domains="urfu.ru",
        rate_limit_enabled=True,
        auth_register_rate_limit_per_min=20,
        auth_login_rate_limit_per_min=20,
        trainer_message_rate_limit_per_min=1,
        auth_login_backoff_threshold=2,
    )
    async with app_client_factory(settings=settings) as (_app, client):
        argon_calls = 0
        orig_hash = security._password_hash.hash
        orig_verify = security._password_hash.verify

        def _spy_hash(password: Any) -> str:
            nonlocal argon_calls
            argon_calls += 1
            return orig_hash(password)

        def _spy_verify(password: Any, hashed: Any) -> bool:
            nonlocal argon_calls
            argon_calls += 1
            return orig_verify(password, hashed)

        monkeypatch.setattr(security._password_hash, "hash", _spy_hash)
        monkeypatch.setattr(security._password_hash, "verify", _spy_verify)

        # 1. Неверный инвайт (включая кириллицу / non-ASCII) -> 403 без 500 и без Argon2.
        for bad_code in ("wrong", "кириллица-код"):
            bad_inv = await client.post(
                "/api/v1/auth/register",
                json={
                    "name": "A",
                    "email": "student@urfu.ru",
                    "password": "strong-password-123",
                    "invite_code": bad_code,
                },
            )
            assert bad_inv.status_code == 403
            assert (
                ErrorResponse.model_validate(bad_inv.json()).error.code
                == "REGISTRATION_INVITE_REQUIRED"
            )
        assert argon_calls == 0

        # 2. Неразрешённый домен -> 403 без вызова Argon2.
        bad_dom = await client.post(
            "/api/v1/auth/register",
            json={
                "name": "A",
                "email": "student@gmail.com",
                "password": "strong-password-123",
                "invite_code": "SECRET-2026",
            },
        )
        assert bad_dom.status_code == 403
        assert argon_calls == 0

        # 3. Успешная регистрация -> 1 вызов Argon2.
        ok_reg = await client.post(
            "/api/v1/auth/register",
            json={
                "name": "Студент",
                "email": "student@urfu.ru",
                "password": "strong-password-123",
                "invite_code": "SECRET-2026",
            },
        )
        assert ok_reg.status_code == 201
        assert argon_calls == 1
        token = ok_reg.json()["access_token"]

        # 4. Дубль email -> 409 ДО Argon2 (счётчик не растёт!).
        dup_reg = await client.post(
            "/api/v1/auth/register",
            json={
                "name": "Дубль",
                "email": "STUDENT@URFU.RU",
                "password": "strong-password-123",
                "invite_code": "SECRET-2026",
            },
        )
        assert dup_reg.status_code == 409
        assert argon_calls == 1

        # 5. Backoff на /login: 1 неудача, затем успех сбрасывает счётчик; 2 неудачи -> блок.
        fail_1 = await client.post(
            "/api/v1/auth/login",
            json={"email": "student@urfu.ru", "password": "wrong-password"},
        )
        assert fail_1.status_code == 401
        reset_ok = await client.post(
            "/api/v1/auth/login",
            json={"email": "student@urfu.ru", "password": "strong-password-123"},
        )
        assert reset_ok.status_code == 200

        for _ in range(2):
            bad_try = await client.post(
                "/api/v1/auth/login",
                json={"email": "student@urfu.ru", "password": "wrong-password"},
            )
            assert bad_try.status_code == 401

        calls_before_block = argon_calls
        blocked_login = await client.post(
            "/api/v1/auth/login",
            json={"email": "student@urfu.ru", "password": "strong-password-123"},
        )
        assert blocked_login.status_code == 429
        assert ErrorResponse.model_validate(blocked_login.json()).error.code == (
            "AUTH_RATE_LIMITED"
        )
        assert int(blocked_login.headers["retry-after"]) >= 1
        assert argon_calls == calls_before_block

        # 6. Per-IP rate limit на сообщения тренера (limit=1).
        pid = (
            await client.post(
                "/api/v1/projects",
                headers={"Authorization": f"Bearer {token}"},
                json={"title": "RL"},
            )
        ).json()["id"]
        fm1 = await client.post(
            f"/api/v1/projects/{pid}/dialogs/first-message",
            headers={"Authorization": f"Bearer {token}"},
            json={
                "dialog_id": str(uuid.uuid4()),
                "client_message_id": "cm-1",
                "content": "Первый",
                "mode": "general",
            },
        )
        assert fm1.status_code == 200
        fm2 = await client.post(
            f"/api/v1/projects/{pid}/dialogs/first-message",
            headers={"Authorization": f"Bearer {token}"},
            json={
                "dialog_id": str(uuid.uuid4()),
                "client_message_id": "cm-2",
                "content": "Второй",
                "mode": "general",
            },
        )
        assert fm2.status_code == 429
        assert ErrorResponse.model_validate(fm2.json()).error.code == "RATE_LIMITED"
        assert int(fm2.headers["retry-after"]) >= 1


async def test_storage_dos_s4_envelope_and_sanitized_logs(
    app_client_factory: ClientOpener,
    test_settings_factory: Callable[..., Settings],
) -> None:
    """Проверяет P1 Storage DoS лимиты артефакта, S4 парсер и защиту логов (SQL + httpx/uvicorn)."""
    settings = test_settings_factory(db_name="storage_dos.sqlite", log_format="json")
    extra = APIRouter(prefix="/api/v1/test-sec", tags=["test"])

    @extra.get("/sql-boom")
    async def sql_boom() -> dict[str, str]:
        raise OperationalError(
            "INSERT INTO materials (content) VALUES (?)",
            params={"content": "SENSITIVE_MATERIAL_BODY_SHOULD_NOT_LOG"},
            orig=RuntimeError("db fail"),
        )

    uv_handler = logging.StreamHandler(io.StringIO())
    uv_logger = logging.getLogger("uvicorn.error")
    uv_logger.addHandler(uv_handler)
    log_buf = io.StringIO()
    try:
        async with app_client_factory(
            settings=settings,
            extra_routers=[extra],
            raise_app_exceptions=False,
        ) as (_test_app, client):
            df_logger = logging.getLogger("dreamforge")
            df_handler = df_logger.handlers[0]
            assert isinstance(df_handler, logging.StreamHandler)
            old_stream = df_handler.setStream(log_buf)
            try:
                boom = await client.get("/api/v1/test-sec/sql-boom")
                assert boom.status_code == 500
            finally:
                df_handler.setStream(old_stream)

            # Фильтры подключены и на uvicorn.error / httpx / httpcore.
            assert any(isinstance(f, SecretRedactingFilter) for f in uv_logger.filters)
            assert isinstance(uv_handler.formatter, _JsonRedactingFormatter)
            assert any(
                isinstance(f, SecretRedactingFilter) for f in logging.getLogger("httpx").filters
            )
            assert any(
                isinstance(f, SecretRedactingFilter) for f in logging.getLogger("httpcore").filters
            )

            assert "SENSITIVE_MATERIAL_BODY_SHOULD_NOT_LOG" not in log_buf.getvalue()

            reg = await client.post(
                "/api/v1/auth/register",
                json={
                    "name": "DoS",
                    "email": "dos@example.com",
                    "password": "strong-password-123",
                },
            )
            tok = reg.json()["access_token"]
            pid = (
                await client.post(
                    "/api/v1/projects",
                    headers={"Authorization": f"Bearer {tok}"},
                    json={"title": "Bounds"},
                )
            ).json()["id"]

            # 1. Строка > max_length в ИКР -> 422.
            over_len = await client.put(
                f"/api/v1/projects/{pid}/artifacts/ikr",
                headers={"Authorization": f"Bearer {tok}"},
                json={"expected_version": 0, "data": {"level_1_self_service": "Б" * 4001}},
            )
            assert over_len.status_code == 422

            # 2. > 500 узлов в target_audience -> 422.
            huge_dict = {f"seg_{i}": [1, 2, 3, 4, 5, 6] for i in range(90)}
            over_nodes = await client.put(
                f"/api/v1/projects/{pid}/artifacts/research_plan",
                headers={"Authorization": f"Bearer {tok}"},
                json={"expected_version": 0, "data": {"target_audience": huge_dict}},
            )
            assert over_nodes.status_code == 422

            # 3. Раздутый > 64 КБ JSON план исследования -> 422.
            huge_goals = ["Г" * 490 for _ in range(45)]
            huge_questions = ["В" * 490 for _ in range(45)]
            over_64kb = await client.put(
                f"/api/v1/projects/{pid}/artifacts/research_plan",
                headers={"Authorization": f"Bearer {tok}"},
                json={
                    "expected_version": 0,
                    "data": {"goals": huge_goals, "research_questions": huge_questions},
                },
            )
            assert over_64kb.status_code == 422

        # 4. S4: пустой reply, reply > 8000, и scope='full' с пустым patch -> 502 LLM_INVALID_JSON.
        for bad_json in (
            '{"mode": "general", "reply": "   "}',
            '{"mode": "general", "reply": "' + ("x" * 8001) + '"}',
            (
                '{"mode": "ikr", "reply": "ok", "draft": {"artifact_type": "ikr", '
                '"scope": "full", "summary": "пусто", "patch": {}}}'
            ),
        ):
            with pytest.raises(AppError) as exc_info:
                parse_and_validate_envelope(
                    raw_text=bad_json,
                    requested_mode="ikr" if '"ikr"' in bad_json else "general",
                    read_source_codes=set(),
                    current_artifact_data={},
                )
            assert exc_info.value.code == "LLM_INVALID_JSON"

        # Проверка ленивого хеша в helper.
        assert await hash_password("x" * 8)
    finally:
        uv_logger.removeHandler(uv_handler)
        configure_logging(log_format="text")


async def test_logging_text_access_formatter_httpcore_children_and_rate_limit_edges(
    app_client_factory: ClientOpener,
    test_settings_factory: Callable[..., Settings],
) -> None:
    """Проверяет uvicorn.access AccessFormatter, httpcore.http11, '@' домен и IP rate limit."""
    from uvicorn.logging import AccessFormatter

    # 1. Настройка '@' не должна давать frozenset({""}).
    at_only = Settings(  # type: ignore[call-arg]
        _env_file=None,
        jwt_secret=test_settings_factory().jwt_secret,
        registration_allowed_email_domains=" @ , ",
    )
    assert at_only.allowed_email_domain_set == frozenset()

    # 2. RateLimiter LRU eviction (max_keys=2).
    limiter = RateLimiter(max_keys=2)
    limiter.check_ip_limit("auth_login", "10.0.0.1", 5)
    limiter.check_ip_limit("auth_login", "10.0.0.2", 5)
    limiter.check_ip_limit("auth_login", "10.0.0.3", 5)
    assert len(limiter._ip_windows) == 2
    assert ("auth_login", "10.0.0.1") not in limiter._ip_windows

    # 3. AccessFormatter в text-режиме + httpcore.http11 на root handler.
    root_buf = io.StringIO()
    root_handler = logging.StreamHandler(root_buf)
    root_logger = logging.getLogger()
    root_logger.addHandler(root_handler)
    old_root_level = root_logger.level
    root_logger.setLevel(logging.DEBUG)
    settings = test_settings_factory(
        db_name="rl_auth.sqlite",
        auth_register_rate_limit_per_min=1,
        auth_login_rate_limit_per_min=1,
        log_format="text",
    )
    try:
        async with app_client_factory(settings=settings) as (_app, client):
            access_fmt = AccessFormatter()
            access_filter = SecretRedactingFilter()
            rec = logging.LogRecord(
                name="uvicorn.access",
                level=logging.INFO,
                pathname="",
                lineno=0,
                msg='%s - "%s %s HTTP/%s" %d',
                args=("127.0.0.1:1234", "GET", "/api/v1/health?token=secret123", "1.1", 200),
                exc_info=None,
            )
            assert access_filter.filter(rec) is True
            formatted_access = access_fmt.format(rec)
            assert "secret123" not in formatted_access
            assert "[REDACTED]" in formatted_access

            logging.getLogger("httpcore.http11").debug("send Authorization: Bearer leak-token-123")
            assert "leak-token-123" not in root_buf.getvalue()

            # active_field > 100 символов в mode="general" отклоняется (422).
            reg1 = await client.post(
                "/api/v1/auth/register",
                json={"name": "A", "email": "rl1@example.com", "password": "strong-password-123"},
            )
            assert reg1.status_code == 201
            tok1 = reg1.json()["access_token"]
            reg2 = await client.post(
                "/api/v1/auth/register",
                json={"name": "B", "email": "rl2@example.com", "password": "strong-password-123"},
            )
            assert reg2.status_code == 429
            assert ErrorResponse.model_validate(reg2.json()).error.code == "RATE_LIMITED"

            l1 = await client.post(
                "/api/v1/auth/login",
                json={"email": "rl1@example.com", "password": "strong-password-123"},
            )
            assert l1.status_code == 200
            l2 = await client.post(
                "/api/v1/auth/login",
                json={"email": "rl1@example.com", "password": "strong-password-123"},
            )
            assert l2.status_code == 429
            assert ErrorResponse.model_validate(l2.json()).error.code == "RATE_LIMITED"

            pid = (
                await client.post(
                    "/api/v1/projects",
                    headers={"Authorization": f"Bearer {tok1}"},
                    json={"title": "P"},
                )
            ).json()["id"]
            did = (
                await client.get(
                    f"/api/v1/projects/{pid}/dialogs",
                    headers={"Authorization": f"Bearer {tok1}"},
                )
            ).json()[0]["id"]
            over_af = await client.post(
                f"/api/v1/projects/{pid}/dialogs/{did}/messages",
                headers={"Authorization": f"Bearer {tok1}"},
                json={
                    "client_message_id": "cm-over-af",
                    "content": "Привет",
                    "mode": "general",
                    "active_field": "f" * 101,
                },
            )
            assert over_af.status_code == 422
    finally:
        root_logger.removeHandler(root_handler)
        root_logger.setLevel(old_root_level)
        configure_logging(log_format="text")


async def test_parameterized_log_redaction_and_sqlalchemy_hide_parameters(
    app_client_factory: ClientOpener,
    test_settings_factory: Callable[..., Settings],
) -> None:
    """Параметризованные логи не падают TypeError, а SQL-параметры скрыты и в uvicorn parent."""
    import sys

    settings = test_settings_factory(db_name="hide_params.sqlite", log_format="json")
    uv_parent = logging.getLogger("uvicorn")
    uv_parent_buf = io.StringIO()
    uv_parent_handler = logging.StreamHandler(uv_parent_buf)
    uv_parent.addHandler(uv_parent_handler)
    df_buf = io.StringIO()
    try:
        async with app_client_factory(settings=settings) as (test_app, client):
            df_logger = logging.getLogger("dreamforge")
            df_handler = df_logger.handlers[0]
            assert isinstance(df_handler, logging.StreamHandler)
            old_stream = df_handler.setStream(df_buf)
            try:
                # 1. Обычный параметризованный лог с token=%s и invite_code=%s не бросает TypeError.
                df_logger.info("token=%s invite_code=%s", "super-secret-value", "MY-INVITE")
            finally:
                df_handler.setStream(old_stream)

            df_out = df_buf.getvalue()
            assert "super-secret-value" not in df_out
            assert "MY-INVITE" not in df_out
            assert "[REDACTED]" in df_out

            # 2. Сбой Material: hide_parameters=True скрывает content из str(exc) и traceback.
            assert test_app.state.engine.engine.hide_parameters is True
            reg = await client.post(
                "/api/v1/auth/register",
                json={"name": "U", "email": "hp@example.com", "password": "strong-password-123"},
            )
            assert reg.status_code == 201
            tok = reg.json()["access_token"]
            pid = (
                await client.post(
                    "/api/v1/projects",
                    headers={"Authorization": f"Bearer {tok}"},
                    json={"title": "HideParams"},
                )
            ).json()["id"]

            async with begin_immediate(test_app.state.session_factory) as session:
                session.add(
                    Material(
                        project_id=pid,
                        code="M01",
                        title="Первый",
                        kind="note",
                        content="NORMAL_CONTENT",
                    )
                )

            with pytest.raises(IntegrityError) as exc_info:
                async with begin_immediate(test_app.state.session_factory) as session:
                    session.add(
                        Material(
                            project_id=pid,
                            code="M01",
                            title="Дубль",
                            kind="note",
                            content="SUPER_SECRET_MATERIAL_BODY_999",
                        )
                    )

            err_text = str(exc_info.value)
            assert "SUPER_SECRET_MATERIAL_BODY_999" not in err_text

            try:
                raise exc_info.value
            except IntegrityError:
                logging.getLogger("uvicorn.error").error(
                    "Exception in ASGI application",
                    exc_info=sys.exc_info(),
                )

            assert "SUPER_SECRET_MATERIAL_BODY_999" not in uv_parent_buf.getvalue()
    finally:
        uv_parent.removeHandler(uv_parent_handler)
        configure_logging(log_format="text")
