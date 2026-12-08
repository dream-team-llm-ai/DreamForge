"""Фикстуры pytest для проверки FastAPI, SQLite WAL и изоляции от внешней сети."""

import socket
from collections.abc import AsyncIterator, Callable, Coroutine, Sequence
from contextlib import AbstractAsyncContextManager, asynccontextmanager
from pathlib import Path
from typing import Any, Literal

import pytest
from fastapi import APIRouter, FastAPI
from httpx import ASGITransport, AsyncClient

from app.config import Settings
from app.llm.base import ChatTransport
from app.main import create_app


@pytest.fixture(autouse=True)
def block_non_loopback_sockets(monkeypatch: pytest.MonkeyPatch) -> None:
    """Блокирует любые исходящие сетевые соединения кроме loopback (127.0.0.1 / ::1)."""
    orig_connect = socket.socket.connect

    def _guarded_connect(self: socket.socket, address: Any) -> Any:
        if isinstance(address, tuple) and address:
            host = str(address[0])
            if host not in {"127.0.0.1", "::1", "localhost"}:
                raise RuntimeError(f"Внешние сетевые соединения в тестах запрещены: {address}")
        return orig_connect(self, address)

    monkeypatch.setattr(socket.socket, "connect", _guarded_connect)


@pytest.fixture
def test_settings_factory(tmp_path: Path) -> Callable[..., Settings]:
    """Фабрика тестовых настроек с временной файловой SQLite БД."""

    def _make_settings(
        *,
        db_name: str = "test.sqlite",
        llm_env: Literal["dev", "prod"] = "dev",
        max_body_size_bytes: int = 1_048_576,
        cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173",
        llm_turn_deadline_s: int = 60,
        llm_queue_wait_cap_s: float = 10.0,
        stale_run_seconds: int = 75,
        auth_argon2_max_concurrency: int = 1,
        auth_argon2_wait_timeout_s: float = 2.0,
        registration_invite_code: str | None = None,
        registration_allowed_email_domains: str = "",
        rate_limit_enabled: bool = True,
        auth_register_rate_limit_per_min: int = 30,
        auth_login_rate_limit_per_min: int = 60,
        trainer_message_rate_limit_per_min: int = 60,
        auth_login_backoff_threshold: int = 5,
        daily_turn_limit_per_user: int | None = 100,
        daily_turn_limit_global: int | None = 500,
        llm_max_material_chars_per_source: int = 8000,
        llm_max_total_material_chars: int = 32000,
        max_projects_per_user: int = 20,
        max_materials_per_project: int = 100,
        max_dialogs_per_project: int = 100,
        log_format: Literal["text", "json"] = "text",
    ) -> Settings:
        db_path = tmp_path / db_name
        return Settings(  # type: ignore[call-arg]
            _env_file=None,
            llm_env=llm_env,
            llm_provider="mock",
            llm_turn_deadline_s=llm_turn_deadline_s,
            llm_queue_wait_cap_s=llm_queue_wait_cap_s,
            database_url=f"sqlite+aiosqlite:///{db_path.as_posix()}",
            jwt_secret="test-secret-key-at-least-32-bytes-long",
            jwt_expire_hours=24,
            cors_origins=cors_origins,
            stale_run_seconds=stale_run_seconds,
            max_body_size_bytes=max_body_size_bytes,
            auth_argon2_max_concurrency=auth_argon2_max_concurrency,
            auth_argon2_wait_timeout_s=auth_argon2_wait_timeout_s,
            registration_invite_code=registration_invite_code,
            registration_allowed_email_domains=registration_allowed_email_domains,
            rate_limit_enabled=rate_limit_enabled,
            auth_register_rate_limit_per_min=auth_register_rate_limit_per_min,
            auth_login_rate_limit_per_min=auth_login_rate_limit_per_min,
            trainer_message_rate_limit_per_min=trainer_message_rate_limit_per_min,
            auth_login_backoff_threshold=auth_login_backoff_threshold,
            daily_turn_limit_per_user=daily_turn_limit_per_user,
            daily_turn_limit_global=daily_turn_limit_global,
            llm_max_material_chars_per_source=llm_max_material_chars_per_source,
            llm_max_total_material_chars=llm_max_total_material_chars,
            max_projects_per_user=max_projects_per_user,
            max_materials_per_project=max_materials_per_project,
            max_dialogs_per_project=max_dialogs_per_project,
            log_format=log_format,
        )

    return _make_settings


@pytest.fixture
def app_client_factory(
    test_settings_factory: Callable[..., Settings],
) -> Callable[..., AbstractAsyncContextManager[tuple[FastAPI, AsyncClient]]]:
    """Вспомогательная фабрика для запуска изолированного приложения и AsyncClient с lifespan."""

    @asynccontextmanager
    async def _open_client(
        *,
        settings: Settings | None = None,
        extra_routers: Sequence[APIRouter] = (),
        llm_provider: ChatTransport | None = None,
        raise_app_exceptions: bool = True,
        db_name: str = "test.sqlite",
        max_body_size_bytes: int = 1_048_576,
    ) -> AsyncIterator[tuple[FastAPI, AsyncClient]]:
        resolved = settings or test_settings_factory(
            db_name=db_name,
            max_body_size_bytes=max_body_size_bytes,
        )
        test_app = create_app(
            settings=resolved,
            extra_routers=extra_routers,
            llm_provider=llm_provider,
        )
        async with (
            test_app.router.lifespan_context(test_app),
            AsyncClient(
                transport=ASGITransport(app=test_app, raise_app_exceptions=raise_app_exceptions),
                base_url="http://test",
            ) as async_client,
        ):
            yield test_app, async_client

    return _open_client


@pytest.fixture
async def app(test_settings_factory: Callable[..., Settings]) -> AsyncIterator[FastAPI]:
    """Поднимает основное тестовое приложение с реальным lifespan."""
    test_app = create_app(settings=test_settings_factory())
    async with test_app.router.lifespan_context(test_app):
        yield test_app


@pytest.fixture
async def client(app: FastAPI) -> AsyncIterator[AsyncClient]:
    """HTTP-клиент ASGI поверх запущенного тестового приложения."""
    async with AsyncClient(
        transport=ASGITransport(app=app),
        base_url="http://test",
    ) as async_client:
        yield async_client


ClientOpener = Callable[..., AbstractAsyncContextManager[tuple[FastAPI, AsyncClient]]]
AsyncVoid = Coroutine[Any, Any, None]
