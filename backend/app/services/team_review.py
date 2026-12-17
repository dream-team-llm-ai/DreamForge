"""Сервисный слой встреч команды (daily, demo, retro) с проверкой участников и версий."""

from typing import cast

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.config import Settings
from app.core.errors import AppError
from app.schemas.team_review import (
    TeamReviewCreate,
    TeamReviewItemsData,
    TeamReviewKind,
    TeamReviewOut,
    TeamReviewUpdate,
)
from app.services.membership import collect_new_member_references, get_accessible_project
from app.storage.database import begin_immediate
from app.storage.models import ProjectMember, Sprint, TeamReview, utc_now


def to_team_review_out(row: TeamReview) -> TeamReviewOut:
    """Преобразует ORM-модель TeamReview в DTO ответа API."""
    raw_data = row.data_json or {}
    raw_summary = raw_data.get("summary")
    summary = raw_summary if isinstance(raw_summary, str) else ""
    items = TeamReviewItemsData.model_validate(raw_data.get("items") or {})
    return TeamReviewOut(
        id=row.id,
        project_id=row.project_id,
        sprint_id=row.sprint_id,
        kind=cast(TeamReviewKind, row.kind),
        review_date=row.review_date,
        author_user_id=row.author_user_id,
        version=row.version,
        summary=summary,
        items=items,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


async def _validate_sprint_belongs_to_project(
    session: AsyncSession,
    project_id: str,
    sprint_id: str | None,
) -> None:
    """Проверяет, что указанный спринт существует и принадлежит текущему проекту."""
    if sprint_id is None:
        return
    sprint_exists = await session.scalar(
        select(Sprint.id).where(
            Sprint.id == sprint_id,
            Sprint.project_id == project_id,
        )
    )
    if sprint_exists is None:
        raise AppError(
            code="NOT_FOUND",
            message="Спринт проекта не найден",
            status_code=404,
        )


async def _validate_improvement_owner_ids(
    session: AsyncSession,
    project_id: str,
    owner_ids: set[str],
) -> None:
    """Проверяет, что указанные owner_user_id улучшений входят в состав участников проекта."""
    if not owner_ids:
        return
    member_ids = set(
        (
            await session.scalars(
                select(ProjectMember.user_id).where(
                    ProjectMember.project_id == project_id,
                    ProjectMember.user_id.in_(owner_ids),
                )
            )
        ).all()
    )
    missing = sorted(owner_ids - member_ids)
    if missing:
        raise AppError(
            code="VALIDATION_ERROR",
            message="Ответственный за улучшение должен быть участником проекта",
            status_code=422,
            details={"owner_user_ids": missing},
        )


async def _validate_improvement_owners(
    session: AsyncSession,
    project_id: str,
    items: TeamReviewItemsData,
) -> None:
    """Проверяет, что все непустые owner_user_id улучшений входят в состав участников проекта."""
    owner_ids = {
        item.owner_user_id for item in items.improvements if item.owner_user_id is not None
    }
    await _validate_improvement_owner_ids(session, project_id, owner_ids)


async def _validate_improvement_verified_reviews(
    session: AsyncSession,
    project_id: str,
    items: TeamReviewItemsData,
) -> None:
    """Проверяет, что все verified_in_review_id принадлежат текущему проекту."""
    verified_ids = {
        item.verified_in_review_id
        for item in items.improvements
        if item.verified_in_review_id is not None
    }
    if not verified_ids:
        return
    known_ids = set(
        (
            await session.scalars(
                select(TeamReview.id).where(
                    TeamReview.project_id == project_id,
                    TeamReview.id.in_(verified_ids),
                )
            )
        ).all()
    )
    if verified_ids - known_ids:
        raise AppError(
            code="NOT_FOUND",
            message="Указанная встреча проверки улучшения не найдена в проекте",
            status_code=404,
        )


async def list_team_reviews(
    session: AsyncSession,
    project_id: str,
    user_id: str,
    *,
    kind: TeamReviewKind | None = None,
    sprint_id: str | None = None,
) -> list[TeamReviewOut]:
    """Возвращает встречи команды проекта с опциональными фильтрами kind и sprint_id."""
    await get_accessible_project(session, project_id, user_id)
    stmt = select(TeamReview).where(TeamReview.project_id == project_id)
    if kind is not None:
        stmt = stmt.where(TeamReview.kind == kind)
    if sprint_id is not None:
        cleaned_sprint = sprint_id.strip()
        if cleaned_sprint:
            stmt = stmt.where(TeamReview.sprint_id == cleaned_sprint)
    stmt = stmt.order_by(
        TeamReview.review_date.desc(),
        TeamReview.created_at.desc(),
        TeamReview.id.desc(),
    )
    rows = (await session.scalars(stmt)).all()
    return [to_team_review_out(row) for row in rows]


async def create_team_review(
    session_factory: async_sessionmaker[AsyncSession],
    project_id: str,
    user_id: str,
    payload: TeamReviewCreate,
    settings: Settings | None = None,
) -> TeamReviewOut:
    """Создаёт запись встречи команды с проверкой квоты, спринта и участников проекта."""
    async with begin_immediate(session_factory) as session:
        await get_accessible_project(session, project_id, user_id)
        if settings is not None:
            current_count = int(
                (
                    await session.scalar(
                        select(func.count(TeamReview.id)).where(TeamReview.project_id == project_id)
                    )
                )
                or 0
            )
            if current_count >= settings.max_team_reviews_per_project:
                raise AppError(
                    code="QUOTA_EXCEEDED",
                    message="Превышен лимит количества записей встреч команды в одном проекте",
                    status_code=409,
                    details={
                        "resource": "team_reviews",
                        "limit": settings.max_team_reviews_per_project,
                    },
                )

        await _validate_sprint_belongs_to_project(session, project_id, payload.sprint_id)
        await _validate_improvement_owners(session, project_id, payload.items)
        await _validate_improvement_verified_reviews(session, project_id, payload.items)

        review_date = payload.review_date or utc_now().date().isoformat()
        data_json = {
            "summary": payload.summary,
            "items": payload.items.model_dump(mode="json"),
        }
        review = TeamReview(
            project_id=project_id,
            sprint_id=payload.sprint_id,
            kind=payload.kind,
            review_date=review_date,
            author_user_id=user_id,
            version=1,
            data_json=data_json,
        )
        session.add(review)
        await session.flush()

    return to_team_review_out(review)


async def update_team_review(
    session_factory: async_sessionmaker[AsyncSession],
    project_id: str,
    review_id: str,
    user_id: str,
    payload: TeamReviewUpdate,
) -> TeamReviewOut:
    """Частично обновляет запись встречи с оптимистичной блокировкой по версии."""
    async with begin_immediate(session_factory) as session:
        await get_accessible_project(session, project_id, user_id)
        review = await session.scalar(
            select(TeamReview).where(
                TeamReview.id == review_id,
                TeamReview.project_id == project_id,
            )
        )
        if review is None:
            raise AppError(
                code="NOT_FOUND",
                message="Запись встречи команды не найдена",
                status_code=404,
            )

        if payload.expected_version != review.version:
            raise AppError(
                code="REVIEW_VERSION_CONFLICT",
                message="Версия записи встречи устарела, обновите данные перед сохранением",
                status_code=409,
                details={
                    "expected_version": payload.expected_version,
                    "current_version": review.version,
                },
            )

        fields = payload.model_fields_set
        if "sprint_id" in fields:
            await _validate_sprint_belongs_to_project(session, project_id, payload.sprint_id)
            review.sprint_id = payload.sprint_id
        if "kind" in fields and payload.kind is not None:
            review.kind = payload.kind
        if "review_date" in fields and payload.review_date is not None:
            review.review_date = payload.review_date

        existing_data = review.data_json or {}
        existing_summary = existing_data.get("summary")
        summary = (
            payload.summary
            if "summary" in fields and payload.summary is not None
            else (existing_summary if isinstance(existing_summary, str) else "")
        )
        existing_items = TeamReviewItemsData.model_validate(existing_data.get("items") or {})
        # Разрешаем неизменённые исторические ссылки, но отклоняем 422 любое новое назначение.
        if "items" in fields and payload.items is not None:
            new_owner_ids = collect_new_member_references(
                [(imp.action, imp.owner_user_id) for imp in payload.items.improvements],
                [(imp.action, imp.owner_user_id) for imp in existing_items.improvements],
            )
            await _validate_improvement_owner_ids(session, project_id, new_owner_ids)
            await _validate_improvement_verified_reviews(session, project_id, payload.items)
            items_dict = payload.items.model_dump(mode="json")
        else:
            items_dict = existing_items.model_dump(mode="json")

        review.data_json = {"summary": summary, "items": items_dict}
        review.version += 1
        review.updated_at = utc_now()
        await session.flush()

    return to_team_review_out(review)
