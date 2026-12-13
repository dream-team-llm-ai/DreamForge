"""Сервисный слой рабочего пространства 320:3 (per project+user) и preferences (per user)."""

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.errors import AppError
from app.schemas.workspace import (
    MAX_SEEN_TOOLS,
    UserPreferencesOut,
    UserPreferencesPutRequest,
    WorkspaceOut,
    WorkspacePutRequest,
    WorkspaceState,
)
from app.services.membership import get_accessible_project
from app.storage.database import begin_immediate
from app.storage.models import Dialog, ProjectWorkspace, UserPreference, utc_now


async def get_workspace(
    session: AsyncSession,
    project_id: str,
    user_id: str,
) -> WorkspaceOut:
    """Возвращает сохранённое рабочее пространство 320:3 либо пустую ревизию 0."""
    await get_accessible_project(session, project_id, user_id)
    row = await session.scalar(
        select(ProjectWorkspace).where(
            ProjectWorkspace.project_id == project_id,
            ProjectWorkspace.user_id == user_id,
        )
    )
    if row is None:
        return WorkspaceOut(
            project_id=project_id,
            schema_version=1,
            revision=0,
            state=WorkspaceState(),
            updated_at=None,
        )
    return WorkspaceOut(
        project_id=project_id,
        schema_version=row.schema_version,
        revision=row.revision,
        state=WorkspaceState.model_validate(row.state_json),
        updated_at=row.updated_at,
    )


async def put_workspace(
    session_factory: async_sessionmaker[AsyncSession],
    project_id: str,
    user_id: str,
    payload: WorkspacePutRequest,
) -> WorkspaceOut:
    """Атомарно сохраняет workspace с проверкой expected_revision и монотонным trainer_seen."""
    async with begin_immediate(session_factory) as session:
        await get_accessible_project(session, project_id, user_id)

        if payload.state.active_dialog_id is not None:
            dialog_exists = await session.scalar(
                select(Dialog.id).where(
                    Dialog.id == payload.state.active_dialog_id,
                    Dialog.project_id == project_id,
                )
            )
            if dialog_exists is None:
                raise AppError(
                    code="VALIDATION_ERROR",
                    message="Выбранный active_dialog_id не принадлежит данному проекту",
                    status_code=422,
                )

        row = await session.scalar(
            select(ProjectWorkspace).where(
                ProjectWorkspace.project_id == project_id,
                ProjectWorkspace.user_id == user_id,
            )
        )
        current_revision = row.revision if row is not None else 0
        current_state = (
            WorkspaceState.model_validate(row.state_json) if row is not None else WorkspaceState()
        )
        if payload.expected_revision != current_revision:
            raise AppError(
                code="WORKSPACE_VERSION_CONFLICT",
                message="Состояние рабочего пространства устарело, обновите данные",
                status_code=409,
                details={
                    "expected_revision": payload.expected_revision,
                    "current_revision": current_revision,
                    "current_state": current_state.model_dump(mode="json"),
                },
            )

        merged_seen = sorted(
            {item.strip() for item in current_state.trainer_seen_tools if item.strip()}
            | {item.strip() for item in payload.state.trainer_seen_tools if item.strip()}
        )
        if len(merged_seen) > MAX_SEEN_TOOLS:
            raise AppError(
                code="VALIDATION_ERROR",
                message=f"Превышен лимит записей trainer_seen_tools (максимум {MAX_SEEN_TOOLS})",
                status_code=422,
            )
        state_dump = {**payload.state.model_dump(mode="json"), "trainer_seen_tools": merged_seen}
        merged_state = WorkspaceState.model_validate(state_dump)
        now = utc_now()
        new_revision = current_revision + 1

        if row is None:
            row = ProjectWorkspace(
                project_id=project_id,
                user_id=user_id,
                schema_version=payload.schema_version,
                revision=new_revision,
                state_json=state_dump,
                updated_at=now,
            )
            session.add(row)
        else:
            row.schema_version = payload.schema_version
            row.revision = new_revision
            row.state_json = state_dump
            row.updated_at = now
        await session.flush()

        return WorkspaceOut(
            project_id=project_id,
            schema_version=row.schema_version,
            revision=row.revision,
            state=merged_state,
            updated_at=row.updated_at,
        )


async def get_user_preferences(session: AsyncSession, user_id: str) -> UserPreferencesOut:
    """Возвращает глобальные флаги показа теории для пользователя."""
    row = await session.scalar(select(UserPreference).where(UserPreference.user_id == user_id))
    if row is None:
        return UserPreferencesOut(theory_seen_tools=[], updated_at=None)
    return UserPreferencesOut(
        theory_seen_tools=list(row.theory_seen_tools_json or []),
        updated_at=row.updated_at,
    )


async def put_user_preferences(
    session_factory: async_sessionmaker[AsyncSession],
    user_id: str,
    payload: UserPreferencesPutRequest,
) -> UserPreferencesOut:
    """Монотонно объединяет и сохраняет просмотренные инструменты теории."""
    async with begin_immediate(session_factory) as session:
        row = await session.scalar(select(UserPreference).where(UserPreference.user_id == user_id))
        existing = list(row.theory_seen_tools_json or []) if row is not None else []
        merged = sorted(
            {item.strip() for item in existing if item.strip()}
            | {item.strip() for item in payload.theory_seen_tools if item.strip()}
        )
        if len(merged) > MAX_SEEN_TOOLS:
            raise AppError(
                code="VALIDATION_ERROR",
                message=f"Превышен лимит записей theory_seen_tools (максимум {MAX_SEEN_TOOLS})",
                status_code=422,
            )
        now = utc_now()
        if row is None:
            row = UserPreference(
                user_id=user_id,
                theory_seen_tools_json=merged,
                updated_at=now,
            )
            session.add(row)
        else:
            row.theory_seen_tools_json = merged
            row.updated_at = now
        await session.flush()

        return UserPreferencesOut(
            theory_seen_tools=merged,
            updated_at=row.updated_at,
        )
