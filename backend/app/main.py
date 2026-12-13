"""Точка входа FastAPI и фабрика приложения DreamForge."""

import asyncio
from collections.abc import AsyncIterator, Sequence
from contextlib import asynccontextmanager

from fastapi import APIRouter, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.routing import APIRoute

from app.api.v1 import (
    admin,
    announcements,
    artifacts,
    auth,
    backlog,
    dialogs,
    drafts,
    email_codes,
    health,
    materials,
    members,
    project_invites,
    projects,
    search,
    sprints,
    team_reviews,
    workspace,
)
from app.config import Settings, get_settings
from app.core.concurrency import RuntimeLocks
from app.core.errors import (
    COMMON_ERROR_RESPONSES,
    BodySizeLimitMiddleware,
    register_exception_handlers,
)
from app.core.logging import configure_logging
from app.core.rate_limit import RateLimiter
from app.llm.base import ChatTransport
from app.llm.gigachat import GigaChatProvider
from app.llm.mock import MockLLMProvider
from app.storage.database import (
    begin_immediate,
    configure_sqlite_wal,
    create_engine_and_factory,
    init_db,
    reap_stale_runs,
)


def _generate_unique_id(route: APIRoute) -> str:
    """Формирует стабильный operationId для автогенерации OpenAPI-клиента."""
    if route.tags:
        return f"{route.tags[0]}_{route.name}"
    return route.name


def create_app(
    settings: Settings | None = None,
    extra_routers: Sequence[APIRouter] = (),
    llm_provider: ChatTransport | None = None,
) -> FastAPI:
    """Создаёт и настраивает экземпляр FastAPI с SQLite WAL, CORS и обработчиками ошибок."""
    resolved_settings = settings or get_settings()
    is_prod = resolved_settings.llm_env == "prod"
    engine, session_factory = create_engine_and_factory(resolved_settings.database_url)

    @asynccontextmanager
    async def lifespan(app_instance: FastAPI) -> AsyncIterator[None]:
        try:
            configure_logging(log_format=resolved_settings.log_format)
            if is_prod:
                # В prod схемой БД управляет Alembic до старта приложения; create_all() запрещён.
                await configure_sqlite_wal(app_instance.state.engine)
            else:
                await init_db(app_instance.state.engine)
            async with begin_immediate(app_instance.state.session_factory) as session:
                # При запуске 1 воркера все running от прошлого процесса считаются прерванными.
                await reap_stale_runs(session, stale_seconds=0)
            yield
        finally:
            try:
                while app_instance.state.locks.shielded_tasks:
                    await asyncio.gather(
                        *list(app_instance.state.locks.shielded_tasks),
                        return_exceptions=True,
                    )
            finally:
                try:
                    await app_instance.state.llm_provider.aclose()
                finally:
                    await app_instance.state.engine.dispose()

    app_instance = FastAPI(
        title="DreamForge API",
        version="0.1.0",
        lifespan=lifespan,
        docs_url=None if is_prod else "/docs",
        redoc_url=None if is_prod else "/redoc",
        openapi_url=None if is_prod else "/openapi.json",
        # Отключаем OTel-логирование в FastAPI 0.165.1 из-за несовместимого вызова
        # opentelemetry._logs.get_logger с позиционными аргументами в opentelemetry-api 1.46.0.
        telemetry={"logs": False},
        # Лимит тела запроса задаётся через BodySizeLimitMiddleware ниже, чтобы 413
        # возвращал единый JSON ErrorResponse вместо PlainTextResponse из Starlette.
        max_body_size=None,
        generate_unique_id_function=_generate_unique_id,
        responses=COMMON_ERROR_RESPONSES,
    )
    app_instance.state.settings = resolved_settings
    app_instance.state.engine = engine
    app_instance.state.session_factory = session_factory
    app_instance.state.locks = RuntimeLocks(
        argon2_semaphore=asyncio.Semaphore(resolved_settings.auth_argon2_max_concurrency)
    )
    app_instance.state.rate_limiter = RateLimiter()
    if llm_provider is None:
        if resolved_settings.llm_provider == "gigachat":
            resolved_provider: ChatTransport = GigaChatProvider(resolved_settings)
        else:
            resolved_provider = MockLLMProvider()
        app_instance.state.llm_provider = resolved_provider
    else:
        app_instance.state.llm_provider = llm_provider

    # Порядок add_middleware: BodySizeLimitMiddleware добавляется первым, чтобы
    # CORSMiddleware оборачивал его снаружи и добавлял CORS-заголовки даже на 413.
    app_instance.add_middleware(
        BodySizeLimitMiddleware,
        max_body_size=resolved_settings.max_body_size_bytes,
    )
    app_instance.add_middleware(
        CORSMiddleware,
        allow_origins=resolved_settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["Retry-After"],
    )
    register_exception_handlers(app_instance, resolved_settings.cors_origin_list)

    for router in (
        health.router,
        auth.router,
        email_codes.router,
        admin.router,
        announcements.router,
        projects.router,
        search.router,
        members.router,
        project_invites.router,
        workspace.router,
        materials.router,
        artifacts.router,
        backlog.router,
        sprints.router,
        team_reviews.router,
        dialogs.router,
        drafts.router,
    ):
        app_instance.include_router(router)
    for extra_router in extra_routers:
        app_instance.include_router(extra_router)

    return app_instance


def __getattr__(name: str) -> FastAPI:
    """Лениво создаёт app при обращении ASGI-сервера к app.main:app."""
    if name == "app":
        instance = create_app()
        globals()["app"] = instance
        return instance
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
