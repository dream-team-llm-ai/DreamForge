"""Маршрут проверки доступности сервиса и БД."""

from fastapi import APIRouter
from pydantic import BaseModel
from sqlalchemy import text

from app.api.deps import DbSessionDep, SettingsDep
from app.core.errors import COMMON_ERROR_RESPONSES, AppError

router = APIRouter(prefix="/api/v1", tags=["health"], responses=COMMON_ERROR_RESPONSES)

_REQUIRED_TABLES = frozenset(
    {"users", "projects", "artifacts", "dialogs", "backlog_items", "sprints"}
)


class HealthResponse(BaseModel):
    """Схема ответа проверки работоспособности сервиса."""

    status: str
    llm_provider: str
    llm_model: str
    build_sha: str
    db: str


@router.get("/health")
async def health_check(session: DbSessionDep, settings: SettingsDep) -> HealthResponse:
    """Проверяет соединение с SQLite, ключевые таблицы схемы и возвращает статус сервиса."""
    await session.execute(text("SELECT 1"))
    found_tables = (
        (
            await session.execute(
                text(
                    "SELECT name FROM sqlite_master "
                    "WHERE type = 'table' AND name IN "
                    "('users', 'projects', 'artifacts', 'dialogs', 'backlog_items', 'sprints')"
                )
            )
        )
        .scalars()
        .all()
    )
    missing = sorted(_REQUIRED_TABLES - set(found_tables))
    if missing:
        raise AppError(
            code="DB_SCHEMA_NOT_READY",
            message="Схема базы данных не инициализирована",
            status_code=503,
            details={"missing_tables": missing},
        )
    return HealthResponse(
        status="ok",
        llm_provider=settings.llm_provider,
        llm_model=settings.active_llm_model,
        build_sha=settings.app_build_sha,
        db="ok",
    )
