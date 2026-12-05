"""Маршруты чтения и версионированного сохранения проектных артефактов."""

from fastapi import APIRouter

from app.core.errors import COMMON_ERROR_RESPONSES
from app.core.security import CurrentUserDep
from app.schemas.artifact import ArtifactModule, ArtifactOut, ArtifactPutRequest
from app.services import artifact as artifact_service
from app.storage.database import DbSessionDep, SessionFactoryDep

router = APIRouter(prefix="/api/v1", tags=["artifacts"], responses=COMMON_ERROR_RESPONSES)


@router.get("/projects/{project_id}/artifacts/{module}")
async def get_project_artifact(
    project_id: str,
    module: ArtifactModule,
    user: CurrentUserDep,
    session: DbSessionDep,
) -> ArtifactOut:
    """Возвращает текущее состояние артефакта модуля или пустую версию 0."""
    return await artifact_service.get_artifact(session, project_id, user.id, module)


@router.put("/projects/{project_id}/artifacts/{module}")
async def put_project_artifact(
    project_id: str,
    module: ArtifactModule,
    payload: ArtifactPutRequest,
    user: CurrentUserDep,
    session_factory: SessionFactoryDep,
) -> ArtifactOut:
    """Сохраняет артефакт модуля с проверкой expected_version и записью новой версии."""
    return await artifact_service.put_artifact(
        session_factory,
        project_id,
        user.id,
        module,
        payload,
    )
