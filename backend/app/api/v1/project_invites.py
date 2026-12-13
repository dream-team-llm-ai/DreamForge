"""Выдача и отзыв временных приглашений в проект."""

import hashlib
import secrets
from datetime import datetime, timedelta

from fastapi import APIRouter, Response, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select

from app.api.deps import RateLimiterDep, SessionFactoryDep, SettingsDep
from app.core.errors import COMMON_ERROR_RESPONSES, AppError
from app.core.security import CurrentUserDep, check_account_ban
from app.schemas.project import ProjectOut
from app.services.membership import join_project, require_project_owner
from app.services.project import to_project_out
from app.storage.database import begin_immediate
from app.storage.models import Project, ProjectInvite, User, utc_now

router = APIRouter(prefix="/api/v1", tags=["members"], responses=COMMON_ERROR_RESPONSES)


class ProjectInviteOut(BaseModel):
    token: str
    expires_at: datetime


class ProjectInviteStatusOut(BaseModel):
    expires_at: datetime | None


class InviteJoinRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    token: str = Field(pattern=r"^[A-Za-z0-9_-]{43}$")


def _digest(token: str) -> str:
    return hashlib.sha256(token.encode("ascii")).hexdigest()


@router.get("/projects/{project_id}/invite")
async def get_project_invite_status(
    project_id: str, user: CurrentUserDep, factory: SessionFactoryDep
) -> ProjectInviteStatusOut:
    async with factory() as session:
        await require_project_owner(session, project_id, user.id)
        expires_at = await session.scalar(
            select(ProjectInvite.expires_at).where(
                ProjectInvite.project_id == project_id,
                ProjectInvite.created_by == user.id,
                ProjectInvite.expires_at > utc_now(),
            )
        )
    return ProjectInviteStatusOut(expires_at=expires_at)


@router.post("/projects/{project_id}/invite", status_code=status.HTTP_201_CREATED)
async def create_project_invite(
    project_id: str, user: CurrentUserDep, factory: SessionFactoryDep
) -> ProjectInviteOut:
    token = secrets.token_urlsafe(32)
    expires = utc_now() + timedelta(days=7)
    async with begin_immediate(factory) as session:
        await require_project_owner(session, project_id, user.id)
        invite = await session.get(ProjectInvite, project_id)
        if invite is None:
            invite = ProjectInvite(project_id=project_id)
            session.add(invite)
        invite.created_by = user.id
        invite.token_digest = _digest(token)
        invite.expires_at = expires
    return ProjectInviteOut(token=token, expires_at=expires)


@router.delete("/projects/{project_id}/invite", status_code=status.HTTP_204_NO_CONTENT)
async def revoke_project_invite(
    project_id: str, user: CurrentUserDep, factory: SessionFactoryDep
) -> Response:
    async with begin_immediate(factory) as session:
        await require_project_owner(session, project_id, user.id)
        invite = await session.get(ProjectInvite, project_id)
        if invite:
            await session.delete(invite)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/project-invites/join")
async def accept_project_invite(
    payload: InviteJoinRequest,
    user: CurrentUserDep,
    factory: SessionFactoryDep,
    settings: SettingsDep,
    limiter: RateLimiterDep,
) -> ProjectOut:
    limiter.check_ip_limit("project_invite_join", user.id, 20, enabled=settings.rate_limit_enabled)
    async with begin_immediate(factory) as session:
        project = await session.scalar(
            select(Project)
            .join(ProjectInvite, ProjectInvite.project_id == Project.id)
            .where(
                ProjectInvite.token_digest == _digest(payload.token),
                ProjectInvite.expires_at > utc_now(),
                ProjectInvite.created_by == Project.owner_id,
            )
        )
        if project is None:
            raise AppError("NOT_FOUND", "Приглашение недействительно или истекло", 404)
        refreshed = await session.get(User, user.id)
        if refreshed is None or refreshed.auth_version != user.auth_version:
            raise AppError("AUTH_TOKEN_EXPIRED", "Сессия завершена. Войдите повторно.", 401)
        check_account_ban(refreshed)
        await join_project(session, project.id, refreshed)
        return to_project_out(project)
