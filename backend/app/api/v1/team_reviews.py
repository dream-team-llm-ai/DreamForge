"""Маршруты встреч команды Daily / Demo / Retro."""

from typing import Annotated

from fastapi import APIRouter, Query, status

from app.api.deps import DbSessionDep, SessionFactoryDep, SettingsDep
from app.core.errors import COMMON_ERROR_RESPONSES
from app.core.security import CurrentUserDep
from app.schemas.team_review import (
    TeamReviewCreate,
    TeamReviewKind,
    TeamReviewOut,
    TeamReviewUpdate,
)
from app.services import team_review as team_review_service

router = APIRouter(prefix="/api/v1", tags=["team-reviews"], responses=COMMON_ERROR_RESPONSES)


@router.get("/projects/{project_id}/team-reviews")
async def list_project_team_reviews(
    project_id: str,
    user: CurrentUserDep,
    session: DbSessionDep,
    kind: Annotated[TeamReviewKind | None, Query()] = None,
    sprint_id: Annotated[str | None, Query(max_length=64)] = None,
) -> list[TeamReviewOut]:
    """Возвращает записи встреч команды проекта с фильтрами по типу и спринту."""
    return await team_review_service.list_team_reviews(
        session=session,
        project_id=project_id,
        user_id=user.id,
        kind=kind,
        sprint_id=sprint_id,
    )


@router.post("/projects/{project_id}/team-reviews", status_code=status.HTTP_201_CREATED)
async def create_project_team_review(
    project_id: str,
    payload: TeamReviewCreate,
    user: CurrentUserDep,
    session_factory: SessionFactoryDep,
    settings: SettingsDep,
) -> TeamReviewOut:
    """Создаёт новую запись встречи команды (daily, demo или retro)."""
    return await team_review_service.create_team_review(
        session_factory=session_factory,
        project_id=project_id,
        user_id=user.id,
        payload=payload,
        settings=settings,
    )


@router.patch("/projects/{project_id}/team-reviews/{review_id}")
async def patch_project_team_review(
    project_id: str,
    review_id: str,
    payload: TeamReviewUpdate,
    user: CurrentUserDep,
    session_factory: SessionFactoryDep,
) -> TeamReviewOut:
    """Частично обновляет запись встречи команды с проверкой expected_version."""
    return await team_review_service.update_team_review(
        session_factory=session_factory,
        project_id=project_id,
        review_id=review_id,
        user_id=user.id,
        payload=payload,
    )
