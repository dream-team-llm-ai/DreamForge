"""Инициализация асинхронной БД SQLite WAL, управление транзакциями и хелперы доступа."""

import asyncio
import contextlib
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import datetime, timedelta
from typing import Annotated, Any

from fastapi import Depends, Request
from sqlalchemy import event, select, text, update
from sqlalchemy.engine import CursorResult
from sqlalchemy.exc import OperationalError
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

from app.core.errors import AppError
from app.storage.models import AgentRun, Base, Project, utc_now


def create_engine_and_factory(
    database_url: str,
) -> tuple[AsyncEngine, async_sessionmaker[AsyncSession]]:
    """Создаёт AsyncEngine с PRAGMA-настройками SQLite и фабрику AsyncSession."""
    is_sqlite = database_url.startswith("sqlite")
    connect_args: dict[str, Any] = {"isolation_level": None} if is_sqlite else {}
    engine = create_async_engine(database_url, connect_args=connect_args, echo=False)

    if is_sqlite:

        @event.listens_for(engine.sync_engine, "connect")
        def _configure_sqlite_connection(dbapi_connection: Any, _connection_record: Any) -> None:
            # Порядок важен: сначала таймаут ожидания блокировок, затем внешние ключи.
            cursor = dbapi_connection.cursor()
            try:
                cursor.execute("PRAGMA busy_timeout=5000;")
                cursor.execute("PRAGMA foreign_keys=ON;")
            finally:
                cursor.close()

    session_factory = async_sessionmaker(engine, expire_on_commit=False, autoflush=False)
    return engine, session_factory


async def init_db(engine: AsyncEngine) -> None:
    """Включает SQLite WAL вне транзакции записи и создаёт таблицы Stage 1."""
    if engine.dialect.name == "sqlite":
        async with engine.connect() as conn:
            autocommit_conn = await conn.execution_options(isolation_level="AUTOCOMMIT")
            await autocommit_conn.execute(text("PRAGMA journal_mode=WAL;"))

    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)


@asynccontextmanager
async def begin_immediate(
    session_factory: async_sessionmaker[AsyncSession],
    max_attempts: int = 5,
    busy_timeout_ms: int | None = None,
) -> AsyncIterator[AsyncSession]:
    """Открывает транзакцию записи с явным BEGIN IMMEDIATE и ограниченным повтором при lock."""
    bind = session_factory.kw.get("bind")
    if (
        busy_timeout_ms is not None
        and isinstance(bind, AsyncEngine)
        and bind.dialect.name == "sqlite"
    ):
        bounded_ms = max(1, min(5000, int(busy_timeout_ms)))
        # Закрепляем одно соединение пула; PRAGMA выполняем в AUTOCOMMIT без открытия транзакции.
        async with bind.connect() as conn:
            autocommit_conn = await conn.execution_options(isolation_level="AUTOCOMMIT")
            try:
                for attempt in range(max_attempts):
                    await autocommit_conn.execute(text(f"PRAGMA busy_timeout={bounded_ms};"))
                    async with AsyncSession(
                        bind=conn,
                        expire_on_commit=False,
                        autoflush=False,
                        join_transaction_mode="control_fully",
                    ) as session:
                        try:
                            await session.execute(text("BEGIN IMMEDIATE"))
                        except OperationalError as exc:
                            await session.rollback()
                            msg = str(exc).lower()
                            is_lock_error = "locked" in msg or "busy" in msg
                            if not is_lock_error or attempt == max_attempts - 1:
                                raise
                            await asyncio.sleep(0.05 * (attempt + 1))
                            continue

                        try:
                            yield session
                            await session.commit()
                        except Exception:
                            await session.rollback()
                            raise
                        return
            finally:
                reset_ok = False
                try:
                    # Не подавляем CancelledError, чтобы внешний asyncio.timeout() мог завершиться.
                    await autocommit_conn.execute(text("PRAGMA busy_timeout=5000;"))
                    reset_ok = True
                except Exception:
                    pass
                finally:
                    if not reset_ok and conn.sync_connection is not None:
                        with contextlib.suppress(Exception):
                            conn.sync_connection.invalidate()
        return

    async with session_factory() as session:
        for attempt in range(max_attempts):
            try:
                await session.execute(text("BEGIN IMMEDIATE"))
                break
            except OperationalError as exc:
                await session.rollback()
                msg = str(exc).lower()
                is_lock_error = "locked" in msg or "busy" in msg
                if not is_lock_error or attempt == max_attempts - 1:
                    raise
                await asyncio.sleep(0.05 * (attempt + 1))

        try:
            yield session
            await session.commit()
        except Exception:
            await session.rollback()
            raise


@asynccontextmanager
async def begin_read_snapshot(
    session_factory: async_sessionmaker[AsyncSession],
) -> AsyncIterator[AsyncSession]:
    """Открывает явную транзакцию чтения BEGIN для согласованного снимка SQLite WAL."""
    async with session_factory() as session:
        await session.execute(text("BEGIN"))
        try:
            yield session
        finally:
            await session.rollback()


async def get_db_session(request: Request) -> AsyncIterator[AsyncSession]:
    """Зависимость FastAPI, предоставляющая короткую AsyncSession для чтения."""
    session_factory: async_sessionmaker[AsyncSession] = request.app.state.session_factory
    async with session_factory() as session:
        yield session


def get_session_factory(request: Request) -> async_sessionmaker[AsyncSession]:
    """Зависимость FastAPI для получения фабрики сессий (используется с begin_immediate)."""
    factory: async_sessionmaker[AsyncSession] = request.app.state.session_factory
    return factory


DbSessionDep = Annotated[AsyncSession, Depends(get_db_session)]
SessionFactoryDep = Annotated[
    async_sessionmaker[AsyncSession],
    Depends(get_session_factory),
]


async def get_owned_project(
    session: AsyncSession,
    project_id: str,
    owner_id: str,
) -> Project:
    """Возвращает проект текущего владельца либо 404 NOT_FOUND без раскрытия чужих ID."""
    stmt = select(Project).where(Project.id == project_id, Project.owner_id == owner_id)
    project = await session.scalar(stmt)
    if project is None:
        raise AppError(code="NOT_FOUND", message="Проект не найден", status_code=404)
    return project


async def reap_stale_runs(
    session: AsyncSession,
    stale_seconds: int,
    now: datetime | None = None,
) -> int:
    """Переводит зависшие запуски running старше stale_seconds в failed с кодом LLM_TIMEOUT."""
    current_time = now or utc_now()
    cutoff = current_time - timedelta(seconds=stale_seconds)
    stmt = (
        update(AgentRun)
        .where(AgentRun.status == "running", AgentRun.created_at < cutoff)
        .values(status="failed", error_code="LLM_TIMEOUT", finished_at=current_time)
    )
    result = await session.execute(stmt)
    if isinstance(result, CursorResult):
        return int(result.rowcount or 0)
    return 0
