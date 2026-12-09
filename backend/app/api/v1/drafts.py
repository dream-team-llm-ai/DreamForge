"""Маршруты применения и отклонения черновиков ИИ-тренера."""

from typing import Annotated

from fastapi import APIRouter, Body

from app.api.deps import LocksDep, SessionFactoryDep, SettingsDep
from app.core.errors import COMMON_ERROR_RESPONSES
from app.core.security import CurrentUserDep
from app.schemas.dialog import DraftApplyRequest, DraftApplyResponse, DraftDismissResponse
from app.services import draft as draft_service

router = APIRouter(prefix="/api/v1", tags=["drafts"], responses=COMMON_ERROR_RESPONSES)


@router.post("/projects/{project_id}/drafts/{draft_id}/apply")
async def apply_project_draft(
    project_id: str,
    draft_id: str,
    user: CurrentUserDep,
    session_factory: SessionFactoryDep,
    locks: LocksDep,
    settings: SettingsDep,
    payload: Annotated[DraftApplyRequest | None, Body()] = None,
) -> DraftApplyResponse:
    """Атомарно применяет ожидающий черновик к целевому артефакту или домену проекта."""
    return await draft_service.apply_draft(
        session_factory=session_factory,
        locks=locks,
        project_id=project_id,
        owner_id=user.id,
        draft_id=draft_id,
        settings=settings,
        rationale=payload.rationale if payload is not None else None,
    )


@router.post("/projects/{project_id}/drafts/{draft_id}/dismiss")
async def dismiss_project_draft(
    project_id: str,
    draft_id: str,
    user: CurrentUserDep,
    session_factory: SessionFactoryDep,
) -> DraftDismissResponse:
    """Отклоняет ожидающий черновик ИИ-тренера."""
    return await draft_service.dismiss_draft(
        session_factory=session_factory,
        project_id=project_id,
        owner_id=user.id,
        draft_id=draft_id,
    )
