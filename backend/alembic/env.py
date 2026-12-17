"""Среда выполнения миграций Alembic с защитой SQLite batch_alter_table от CASCADE."""

from __future__ import annotations

import contextlib
import os
from logging.config import fileConfig
from typing import Any

from sqlalchemy import create_engine, event, text

from alembic import context
from app.config import get_settings
from app.storage.models import Base

config = context.config
if config.config_file_name is not None:
    fileConfig(config.config_file_name, disable_existing_loggers=False)

target_metadata = Base.metadata


def _resolve_sync_database_url() -> str:
    """Возвращает синхронный URL БД (ALEMBIC_DATABASE_URL -> alembic.ini -> Settings)."""
    raw_url = (
        os.getenv("ALEMBIC_DATABASE_URL")
        or config.get_main_option("sqlalchemy.url")
        or get_settings().database_url
    )
    if raw_url.startswith("sqlite+aiosqlite://"):
        return raw_url.replace("sqlite+aiosqlite://", "sqlite://", 1)
    return raw_url


def run_migrations_offline() -> None:
    """Генерирует SQL миграций в offline-режиме без подключения к БД."""
    url = _resolve_sync_database_url()
    context.configure(
        url=url,
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
        render_as_batch=url.startswith("sqlite"),
        compare_type=True,
    )
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    """Выполняет миграции с отключением SQLite FK-каскадов и явным BEGIN/COMMIT/ROLLBACK."""
    url = _resolve_sync_database_url()
    is_sqlite_url = url.startswith("sqlite")
    connect_args: dict[str, Any] = {"isolation_level": None} if is_sqlite_url else {}
    connectable = create_engine(url, connect_args=connect_args)
    is_sqlite = connectable.dialect.name == "sqlite"

    if is_sqlite:

        @event.listens_for(connectable, "connect")
        def _disable_sqlite_fks(dbapi_connection: Any, _record: Any) -> None:
            # Выключаем FK до транзакции, чтобы batch_alter_table не запускал CASCADE.
            cursor = dbapi_connection.cursor()
            try:
                cursor.execute("PRAGMA busy_timeout=5000;")
                cursor.execute("PRAGMA foreign_keys=OFF;")
            finally:
                cursor.close()

    try:
        with connectable.connect() as connection:
            if is_sqlite:
                # При isolation_level=None явный BEGIN запускает транзакцию до context.configure,
                # чтобы Alembic видел внешнюю транзакцию и не коммитил DDL пошагово.
                connection.execute(text("BEGIN"))
                context.configure(
                    connection=connection,
                    target_metadata=target_metadata,
                    render_as_batch=True,
                    compare_type=True,
                )
                try:
                    with context.begin_transaction():
                        context.run_migrations()
                        fk_violations = connection.execute(
                            text("PRAGMA foreign_key_check")
                        ).fetchall()
                        if fk_violations:
                            raise RuntimeError(
                                "Нарушена целостность внешних ключей после миграции: "
                                f"{fk_violations}"
                            )
                    connection.commit()
                except BaseException:
                    with contextlib.suppress(Exception):
                        connection.rollback()
                    raise
                finally:
                    with (
                        contextlib.suppress(Exception),
                        connection.execution_options(isolation_level="AUTOCOMMIT") as restore_conn,
                    ):
                        restore_conn.execute(text("PRAGMA foreign_keys=ON;"))
            else:
                context.configure(
                    connection=connection,
                    target_metadata=target_metadata,
                    render_as_batch=False,
                    compare_type=True,
                )
                with context.begin_transaction():
                    context.run_migrations()
                if connection.in_transaction():
                    connection.commit()
    finally:
        connectable.dispose()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
