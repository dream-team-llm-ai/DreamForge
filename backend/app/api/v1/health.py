"""Маршрут проверки доступности сервиса и БД."""

from fastapi import APIRouter
from pydantic import BaseModel
from sqlalchemy import text

from app.api.deps import DbSessionDep, SettingsDep
from app.core.errors import COMMON_ERROR_RESPONSES

router = APIRouter(prefix="/api/v1", tags=["health"], responses=COMMON_ERROR_RESPONSES)


class HealthResponse(BaseModel):
    """Схема ответа проверки работоспособности сервиса."""

    status: str
    llm_provider: str
    llm_model: str
    build_sha: str
    db: str


@router.get("/health")
async def health_check(session: DbSessionDep, settings: SettingsDep) -> HealthResponse:
    """Проверяет соединение с SQLite и возвращает статус сервиса."""
    await session.execute(text("SELECT 1"))
    return HealthResponse(
        status="ok",
        llm_provider=settings.llm_provider,
        llm_model=settings.active_llm_model,
        build_sha=settings.app_build_sha,
        db="ok",
    )
