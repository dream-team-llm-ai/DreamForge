"""Маршруты чтения и версионированного сохранения проектных артефактов."""

from typing import Annotated

from fastapi import APIRouter, Path, Query

from app.api.deps import DbSessionDep, SessionFactoryDep
from app.core.errors import COMMON_ERROR_RESPONSES
from app.core.security import CurrentUserDep
from app.schemas.artifact import (
    ArtifactModule,
    ArtifactOut,
    ArtifactPutRequest,
    ArtifactRestoreRequest,
    ArtifactVersionDetail,
    ArtifactVersionInfo,
)
from app.services import artifact as artifact_service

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


@router.get("/projects/{project_id}/artifacts/{module}/versions")
async def get_artifact_versions(
    project_id: str,
    module: ArtifactModule,
    user: CurrentUserDep,
    session: DbSessionDep,
    before: Annotated[int | None, Query(ge=1)] = None,
) -> list[ArtifactVersionInfo]:
    return await artifact_service.list_versions(session, project_id, user.id, module, before)


@router.get("/projects/{project_id}/artifacts/{module}/versions/{version}")
async def get_artifact_version(
    project_id: str,
    module: ArtifactModule,
    version: Annotated[int, Path(ge=1)],
    user: CurrentUserDep,
    session: DbSessionDep,
) -> ArtifactVersionDetail:
    return await artifact_service.get_version(session, project_id, user.id, module, version)


@router.post("/projects/{project_id}/artifacts/{module}/versions/{version}/restore")
async def restore_artifact_version(
    project_id: str,
    module: ArtifactModule,
    version: Annotated[int, Path(ge=1)],
    user: CurrentUserDep,
    factory: SessionFactoryDep,
    payload: ArtifactRestoreRequest,
) -> ArtifactOut:
    return await artifact_service.restore_version(
        factory, project_id, user.id, module, version, payload.expected_version
    )
