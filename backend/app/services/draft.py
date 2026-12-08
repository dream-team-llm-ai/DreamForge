"""Сервисный слой атомарного применения и отклонения ИИ-черновиков (HITL)."""

import copy
from typing import cast

from sqlalchemy import select, update
from sqlalchemy.engine import CursorResult
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.concurrency import RuntimeLocks
from app.core.errors import AppError
from app.schemas.artifact import ArtifactModule
from app.schemas.dialog import DraftApplyResponse, DraftDismissResponse
from app.services.artifact import persist_artifact_version
from app.services.membership import get_accessible_project
from app.storage.database import begin_immediate
from app.storage.models import AiDraft, Artifact


async def _get_accessible_draft(
    session: AsyncSession,
    project_id: str,
    draft_id: str,
    user_id: str,
) -> AiDraft:
    await get_accessible_project(session, project_id, user_id)
    stmt = select(AiDraft).where(AiDraft.id == draft_id, AiDraft.project_id == project_id)
    draft = await session.scalar(stmt)
    if draft is None:
        raise AppError(code="NOT_FOUND", message="Черновик не найден", status_code=404)
    return draft


async def apply_draft(
    session_factory: async_sessionmaker[AsyncSession],
    locks: RuntimeLocks,
    project_id: str,
    owner_id: str,
    draft_id: str,
) -> DraftApplyResponse:
    """Атомарно применяет черновик к артефакту с защитой от устаревших ревизий и гонок."""
    async with locks.apply_draft_lock, begin_immediate(session_factory) as session:
        draft = await _get_accessible_draft(session, project_id, draft_id, owner_id)

        if draft.status == "applied" and draft.applied_ref_json is not None:
            return DraftApplyResponse.model_validate(draft.applied_ref_json)

        if draft.status == "dismissed":
            raise AppError(
                code="DRAFT_DISMISSED",
                message="Отклонённый черновик нельзя применить",
                status_code=409,
            )

        claim_result = await session.execute(
            update(AiDraft)
            .where(
                AiDraft.id == draft_id,
                AiDraft.project_id == project_id,
                AiDraft.status == "pending",
            )
            .values(status="applying")
        )
        claimed_rows = (
            int(claim_result.rowcount or 0) if isinstance(claim_result, CursorResult) else 0
        )
        if claimed_rows != 1:
            raise AppError(
                code="DRAFT_STALE",
                message="Черновик уже обрабатывается или устарел",
                status_code=409,
            )

        module = cast(ArtifactModule, draft.artifact_type)
        artifact = await session.scalar(
            select(Artifact).where(
                Artifact.project_id == project_id,
                Artifact.module_type == module,
            )
        )
        current_version = artifact.current_version if artifact is not None else 0
        base_version = int(draft.base_revisions_json.get("artifact", 0))

        if base_version != current_version:
            raise AppError(
                code="DRAFT_STALE",
                message="Артефакт был изменён после создания черновика",
                status_code=409,
                details={
                    "base_revisions": copy.deepcopy(draft.base_revisions_json),
                    "current_revisions": {"artifact": current_version},
                },
            )

        candidate_data = copy.deepcopy(artifact.data_json) if artifact is not None else {}
        candidate_data.update(copy.deepcopy(draft.patch_json))

        artifact, validated_data = await persist_artifact_version(
            session,
            project_id=project_id,
            module=module,
            artifact=artifact,
            current_version=current_version,
            candidate_data=candidate_data,
            source="ai_draft",
            created_by=owner_id,
            draft_id=draft.id,
        )

        response = DraftApplyResponse(
            draft_status="applied",
            target={"kind": "artifact", "id": artifact.id},
            artifact_version=artifact.current_version,
            updated_data=validated_data,
        )
        draft.status = "applied"
        draft.applied_ref_json = response.model_dump()
        return response


async def dismiss_draft(
    session_factory: async_sessionmaker[AsyncSession],
    project_id: str,
    owner_id: str,
    draft_id: str,
) -> DraftDismissResponse:
    """Отклоняет ожидающий черновик ИИ-тренера (идемпотентно для уже отклонённого)."""
    async with begin_immediate(session_factory) as session:
        draft = await _get_accessible_draft(session, project_id, draft_id, owner_id)

        if draft.status == "dismissed":
            return DraftDismissResponse(draft_status="dismissed", id=draft.id)

        if draft.status == "applied":
            raise AppError(
                code="DRAFT_STALE",
                message="Уже применённый черновик нельзя отклонить",
                status_code=409,
            )

        res = await session.execute(
            update(AiDraft)
            .where(
                AiDraft.id == draft_id,
                AiDraft.project_id == project_id,
                AiDraft.status == "pending",
            )
            .values(status="dismissed")
        )
        updated_rows = int(res.rowcount or 0) if isinstance(res, CursorResult) else 0
        if updated_rows != 1:
            raise AppError(
                code="DRAFT_STALE",
                message="Не удалось отклонить черновик в текущем состоянии",
                status_code=409,
            )
        return DraftDismissResponse(draft_status="dismissed", id=draft.id)
