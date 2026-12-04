"""Маршруты применения и отклонения черновиков ИИ-тренера."""

from typing import Annotated, cast

from fastapi import APIRouter, Depends, Request

from app.core.concurrency import RuntimeLocks
from app.core.errors import COMMON_ERROR_RESPONSES
from app.core.security import CurrentUserDep
from app.schemas.dialog import DraftApplyResponse, DraftDismissResponse
from app.services import trainer as trainer_service
from app.storage.database import SessionFactoryDep

router = APIRouter(prefix="/api/v1", tags=["drafts"], responses=COMMON_ERROR_RESPONSES)


def _get_locks(request: Request) -> RuntimeLocks:
    """Извлекает контейнер блокировок приложения из app.state."""
    return cast(RuntimeLocks, request.app.state.locks)


LocksDep = Annotated[RuntimeLocks, Depends(_get_locks)]


@router.post("/projects/{project_id}/drafts/{draft_id}/apply")
async def apply_project_draft(
    project_id: str,
    draft_id: str,
    user: CurrentUserDep,
    session_factory: SessionFactoryDep,
    locks: LocksDep,
) -> DraftApplyResponse:
    """Атомарно применяет ожидающий черновик к целевому артефакту проекта."""
    return await trainer_service.apply_draft(
        session_factory=session_factory,
        locks=locks,
        project_id=project_id,
        owner_id=user.id,
        draft_id=draft_id,
    )


@router.post("/projects/{project_id}/drafts/{draft_id}/dismiss")
async def dismiss_project_draft(
    project_id: str,
    draft_id: str,
    user: CurrentUserDep,
    session_factory: SessionFactoryDep,
) -> DraftDismissResponse:
    """Отклоняет ожидающий черновик ИИ-тренера."""
    return await trainer_service.dismiss_draft(
        session_factory=session_factory,
        project_id=project_id,
        owner_id=user.id,
        draft_id=draft_id,
    )
