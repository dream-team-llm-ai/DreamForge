"""Маршрут проверки доступности сервиса и БД."""

from fastapi import APIRouter, Request
from pydantic import BaseModel
from sqlalchemy import text

from app.config import Settings
from app.core.errors import COMMON_ERROR_RESPONSES
from app.storage.database import DbSessionDep

router = APIRouter(prefix="/api/v1", tags=["health"], responses=COMMON_ERROR_RESPONSES)


class HealthResponse(BaseModel):
    """Схема ответа проверки работоспособности сервиса."""

    status: str
    llm_provider: str
    db: str


@router.get("/health")
async def health_check(request: Request, session: DbSessionDep) -> HealthResponse:
    """Проверяет соединение с SQLite и возвращает статус сервиса."""
    await session.execute(text("SELECT 1"))
    settings: Settings = request.app.state.settings
    return HealthResponse(status="ok", llm_provider=settings.llm_provider, db="ok")
