"""Закрытое API администратора для модерации и учёта расходов."""

from datetime import UTC, datetime, time, timedelta, timezone
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Response, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import case, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import DbSessionDep, SessionFactoryDep, SettingsDep
from app.core.errors import COMMON_ERROR_RESPONSES, AppError
from app.core.security import CurrentUserDep
from app.services.accounts import erase_account
from app.storage.database import begin_immediate
from app.storage.models import AgentRun, ModerationEvent, Project, User, utc_now

router = APIRouter(prefix="/api/v1/admin", tags=["admin"], responses=COMMON_ERROR_RESPONSES)


def _require_admin(user: CurrentUserDep, settings: SettingsDep) -> User:
    if user.id not in settings.admin_user_id_set:
        raise AppError("FORBIDDEN", "Требуются права администратора", 403)
    return user


AdminDep = Annotated[User, Depends(_require_admin)]


class AdminAccount(BaseModel):
    id: str
    name: str
    email: str
    is_admin: bool
    banned_until: datetime | None
    ban_reason: str | None
    turns: int
    model_requests: int
    prompt_tokens: int | None
    completion_tokens: int | None
    measured_turns: int


class AdminDayUsage(BaseModel):
    day: str
    attempts: int = 0
    new_requests: int = 0
    retries: int = 0
    model_requests: int = 0
    errors: int = 0
    prompt_tokens: int | None = None
    completion_tokens: int | None = None
    measured_attempts: int = 0
    avg_response_ms: float | None = None


class AdminMetrics(BaseModel):
    timezone: str = "Asia/Yekaterinburg"
    build_sha: str = "dev"
    llm_model: str = "mock"
    retained_projects_created: int
    retained_projects_total: int
    days: list[AdminDayUsage]
    errors_by_code: dict[str, int]


class BanRequest(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    until: datetime
    reason: str = Field(min_length=3, max_length=300)


class AdminDeleteRequest(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    reason: str = Field(min_length=3, max_length=300)


@router.get("/metrics")
async def admin_metrics(
    _admin: AdminDep,
    session: DbSessionDep,
    settings: SettingsDep,
    days: Annotated[int, Query(ge=1, le=90)] = 14,
) -> AdminMetrics:
    zone = timezone(timedelta(hours=5))
    today = utc_now().astimezone(zone).date()
    first = today - timedelta(days=days - 1)
    start = datetime.combine(first, time.min, tzinfo=zone).astimezone(UTC)
    counted = (
        AgentRun.provider == "gigachat",
        AgentRun.created_at >= start,
        AgentRun.model_requests_cnt > 0,
    )
    day = func.date(AgentRun.created_at, "+5 hours")
    failed = AgentRun.status == "failed"
    rows = (
        await session.execute(
            select(
                day.label("day"),
                func.count().label("attempts"),
                func.sum(case((AgentRun.attempt_no == 1, 1), else_=0)).label("new_requests"),
                func.sum(case((AgentRun.attempt_no > 1, 1), else_=0)).label("retries"),
                func.sum(AgentRun.model_requests_cnt).label("model_requests"),
                func.sum(case((failed, 1), else_=0)).label("errors"),
                func.sum(AgentRun.prompt_tokens).label("prompt_tokens"),
                func.sum(AgentRun.completion_tokens).label("completion_tokens"),
                func.count(AgentRun.prompt_tokens).label("measured_attempts"),
                func.avg(case((AgentRun.total_duration_ms > 0, AgentRun.total_duration_ms))).label(
                    "avg_response_ms"
                ),
            )
            .where(*counted, AgentRun.status.in_(("succeeded", "failed")))
            .group_by(day)
        )
    ).mappings()
    by_day = {row["day"]: AdminDayUsage.model_validate(row) for row in rows}
    error_rows = (
        await session.execute(
            select(func.coalesce(AgentRun.error_code, "UNKNOWN"), func.count())
            .where(*counted, failed)
            .group_by(AgentRun.error_code)
        )
    ).all()
    return AdminMetrics(
        build_sha=settings.app_build_sha,
        llm_model=settings.active_llm_model,
        retained_projects_created=(
            await session.scalar(select(func.count(Project.id)).where(Project.created_at >= start))
        )
        or 0,
        retained_projects_total=(await session.scalar(select(func.count(Project.id)))) or 0,
        days=[
            by_day.get(date_string, AdminDayUsage(day=date_string))
            for i in range(days)
            for date_string in [(first + timedelta(days=i)).isoformat()]
        ],
        errors_by_code={code: count for code, count in error_rows},
    )


@router.get("/users")
async def list_accounts(
    _admin: AdminDep,
    session: DbSessionDep,
    settings: SettingsDep,
    offset: Annotated[int, Query(ge=0)] = 0,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> list[AdminAccount]:
    users = (
        await session.scalars(
            select(User).order_by(User.created_at.desc(), User.id).offset(offset).limit(limit)
        )
    ).all()
    totals = (
        await session.execute(
            select(
                AgentRun.owner_id,
                func.count(),
                func.sum(AgentRun.model_requests_cnt),
                func.sum(AgentRun.prompt_tokens),
                func.sum(AgentRun.completion_tokens),
                func.count(AgentRun.prompt_tokens),
            )
            .where(
                AgentRun.owner_id.in_([user.id for user in users]), AgentRun.provider == "gigachat"
            )
            .group_by(AgentRun.owner_id)
        )
    ).all()
    usage = {row[0]: tuple(row[1:]) for row in totals}
    return [
        AdminAccount(
            id=user.id,
            name=user.name,
            email=user.email,
            is_admin=user.id in settings.admin_user_id_set,
            banned_until=user.banned_until,
            ban_reason=user.ban_reason,
            turns=values[0] or 0,
            model_requests=values[1] or 0,
            prompt_tokens=values[2],
            completion_tokens=values[3],
            measured_turns=values[4] or 0,
        )
        for user in users
        for values in [usage.get(user.id, (0, 0, None, None, 0))]
    ]


async def _load_target(session: AsyncSession, user_id: str, settings: SettingsDep) -> User:
    if user_id in settings.admin_user_id_set:
        raise AppError("ADMIN_ACCOUNT_PROTECTED", "Действие над администратором запрещено", 409)
    user = await session.get(User, user_id)
    if user is None:
        raise AppError("NOT_FOUND", "Аккаунт не найден", 404)
    return user


@router.put("/users/{user_id}/ban", status_code=status.HTTP_204_NO_CONTENT)
async def ban_account(
    user_id: str,
    payload: BanRequest,
    admin: AdminDep,
    factory: SessionFactoryDep,
    settings: SettingsDep,
) -> Response:
    if payload.until.utcoffset() is None or payload.until <= utc_now():
        raise AppError(
            "INVALID_BAN_EXPIRATION", "Укажите будущие дату и время с часовым поясом", 422
        )
    async with begin_immediate(factory) as session:
        target = await _load_target(session, user_id, settings)
        target.banned_until = payload.until
        target.ban_reason = payload.reason
        target.auth_version += 1
        session.add(
            ModerationEvent(
                actor_id=admin.id, target_id=user_id, action="ban", reason=payload.reason
            )
        )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete("/users/{user_id}/ban", status_code=status.HTTP_204_NO_CONTENT)
async def unban_account(
    user_id: str, admin: AdminDep, factory: SessionFactoryDep, settings: SettingsDep
) -> Response:
    async with begin_immediate(factory) as session:
        target = await _load_target(session, user_id, settings)
        target.banned_until = target.ban_reason = None
        session.add(ModerationEvent(actor_id=admin.id, target_id=user_id, action="unban"))
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete("/users/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_account(
    user_id: str,
    payload: AdminDeleteRequest,
    admin: AdminDep,
    factory: SessionFactoryDep,
    settings: SettingsDep,
) -> Response:
    async with begin_immediate(factory) as session:
        target = await _load_target(session, user_id, settings)
        await erase_account(session, target, settings)
        session.add(
            ModerationEvent(
                actor_id=admin.id, target_id=user_id, action="delete", reason=payload.reason
            )
        )
    return Response(status_code=status.HTTP_204_NO_CONTENT)
