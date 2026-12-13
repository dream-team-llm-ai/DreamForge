"""Сервис чтения и версионированного сохранения проектных артефактов."""

import copy
from typing import Any, Literal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.errors import AppError
from app.schemas.artifact import (
    ArtifactModule,
    ArtifactOut,
    ArtifactPutRequest,
    ArtifactVersionDetail,
    ArtifactVersionInfo,
    compute_artifact_status,
    validate_artifact_data,
)
from app.services.membership import get_accessible_project
from app.storage.database import begin_immediate
from app.storage.models import Artifact, ArtifactVersion, User, utc_now


async def get_artifact(
    session: AsyncSession,
    project_id: str,
    owner_id: str,
    module: ArtifactModule,
) -> ArtifactOut:
    """Возвращает текущий артефакт модуля или пустой снимок версии 0."""
    await get_accessible_project(session, project_id, owner_id)
    stmt = select(Artifact).where(
        Artifact.project_id == project_id,
        Artifact.module_type == module,
    )
    artifact = await session.scalar(stmt)
    if artifact is None:
        return ArtifactOut(
            id=None,
            module_type=module,
            status="not_started",
            version=0,
            data={},
        )
    return ArtifactOut(
        id=artifact.id,
        module_type=module,
        status=artifact.status,
        version=artifact.current_version,
        data=copy.deepcopy(artifact.data_json),
    )


async def persist_artifact_version(
    session: AsyncSession,
    *,
    project_id: str,
    module: ArtifactModule,
    artifact: Artifact | None,
    current_version: int,
    candidate_data: dict[str, Any],
    source: Literal["manual", "ai_draft", "restore"],
    created_by: str,
    draft_id: str | None = None,
    rationale: str | None = None,
) -> tuple[Artifact, dict[str, Any]]:
    """Валидирует данные артефакта, обновляет текущую версию и пишет снимок в историю."""
    validated_data = validate_artifact_data(module, candidate_data)
    new_status = compute_artifact_status(module, validated_data)
    new_version = current_version + 1

    if artifact is None:
        artifact = Artifact(
            project_id=project_id,
            module_type=module,
            status=new_status,
            current_version=new_version,
            data_json=validated_data,
        )
        session.add(artifact)
        await session.flush()
    else:
        artifact.status = new_status
        artifact.current_version = new_version
        # Присваиваем новый dict, чтобы SQLAlchemy гарантированно отследил изменение JSON.
        artifact.data_json = validated_data
        artifact.updated_at = utc_now()

    version_row = ArtifactVersion(
        artifact_id=artifact.id,
        version_number=new_version,
        data_json=copy.deepcopy(validated_data),
        source=source,
        rationale=rationale,
        draft_id=draft_id,
        created_by=created_by,
    )
    session.add(version_row)
    return artifact, validated_data


async def put_artifact(
    session_factory: async_sessionmaker[AsyncSession],
    project_id: str,
    owner_id: str,
    module: ArtifactModule,
    payload: ArtifactPutRequest,
) -> ArtifactOut:
    """Атомарно сохраняет артефакт при совпадении expected_version и пишет снимок версии."""
    async with begin_immediate(session_factory) as session:
        await get_accessible_project(session, project_id, owner_id)
        stmt = select(Artifact).where(
            Artifact.project_id == project_id,
            Artifact.module_type == module,
        )
        artifact = await session.scalar(stmt)
        current_version = artifact.current_version if artifact is not None else 0

        if payload.expected_version != current_version:
            raise AppError(
                code="ARTIFACT_VERSION_CONFLICT",
                message="Версия артефакта устарела, обновите данные перед сохранением",
                status_code=409,
                details={
                    "expected_version": payload.expected_version,
                    "current_version": current_version,
                },
            )

        artifact, validated_data = await persist_artifact_version(
            session,
            project_id=project_id,
            module=module,
            artifact=artifact,
            current_version=current_version,
            candidate_data=payload.data,
            source="manual",
            created_by=owner_id,
            draft_id=None,
        )

        return ArtifactOut(
            id=artifact.id,
            module_type=module,
            status=artifact.status,
            version=artifact.current_version,
            data=validated_data,
        )


def _version_info(row: ArtifactVersion, author_name: str | None) -> ArtifactVersionInfo:
    return ArtifactVersionInfo(
        version=row.version_number,
        author_name=author_name,
        source=row.source,
        created_at=row.created_at,
        rationale=row.rationale,
    )


async def list_versions(
    session: AsyncSession, project_id: str, user_id: str, module: ArtifactModule, before: int | None
) -> list[ArtifactVersionInfo]:
    await get_accessible_project(session, project_id, user_id)
    query = (
        select(ArtifactVersion, User.name)
        .join(Artifact, Artifact.id == ArtifactVersion.artifact_id)
        .outerjoin(User, User.id == ArtifactVersion.created_by)
        .where(Artifact.project_id == project_id, Artifact.module_type == module)
        .order_by(ArtifactVersion.version_number.desc())
        .limit(25)
    )
    if before is not None:
        query = query.where(ArtifactVersion.version_number < before)
    return [_version_info(row, name) for row, name in (await session.execute(query)).all()]


async def _load_version(
    session: AsyncSession, project_id: str, user_id: str, module: ArtifactModule, version: int
) -> tuple[Artifact, ArtifactVersion, str | None]:
    await get_accessible_project(session, project_id, user_id)
    found = (
        await session.execute(
            select(Artifact, ArtifactVersion, User.name)
            .join(ArtifactVersion, ArtifactVersion.artifact_id == Artifact.id)
            .outerjoin(User, User.id == ArtifactVersion.created_by)
            .where(
                Artifact.project_id == project_id,
                Artifact.module_type == module,
                ArtifactVersion.version_number == version,
            )
        )
    ).one_or_none()
    if found is None:
        raise AppError("NOT_FOUND", "Версия артефакта не найдена", 404)
    return found[0], found[1], found[2]


async def get_version(
    session: AsyncSession, project_id: str, user_id: str, module: ArtifactModule, version: int
) -> ArtifactVersionDetail:
    _, row, name = await _load_version(session, project_id, user_id, module, version)
    return ArtifactVersionDetail(**_version_info(row, name).model_dump(), data=row.data_json)


async def restore_version(
    factory: async_sessionmaker[AsyncSession],
    project_id: str,
    user_id: str,
    module: ArtifactModule,
    version: int,
    expected_version: int,
) -> ArtifactOut:
    async with begin_immediate(factory) as session:
        artifact, snapshot, _ = await _load_version(session, project_id, user_id, module, version)
        if expected_version != artifact.current_version:
            raise AppError(
                "ARTIFACT_VERSION_CONFLICT",
                "Артефакт изменился. Обновите историю перед восстановлением.",
                409,
                details={
                    "expected_version": expected_version,
                    "current_version": artifact.current_version,
                },
            )
        artifact, data = await persist_artifact_version(
            session,
            project_id=project_id,
            module=module,
            artifact=artifact,
            current_version=expected_version,
            candidate_data=snapshot.data_json,
            source="restore",
            created_by=user_id,
            rationale=f"Восстановлена версия {version}",
        )
        return ArtifactOut(
            id=artifact.id,
            module_type=module,
            status=artifact.status,
            version=artifact.current_version,
            data=data,
        )
