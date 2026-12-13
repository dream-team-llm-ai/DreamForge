"""Объявления для участников и персональные отметки прочтения."""

from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Query, Response, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import and_, select

from app.api.deps import DbSessionDep, SessionFactoryDep
from app.api.v1.admin import AdminDep
from app.core.errors import COMMON_ERROR_RESPONSES, AppError
from app.core.security import CurrentUserDep
from app.storage.database import begin_immediate
from app.storage.models import Announcement, AnnouncementRead

router = APIRouter(prefix="/api/v1", tags=["announcements"], responses=COMMON_ERROR_RESPONSES)


class AnnouncementCreate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    title: str = Field(min_length=1, max_length=100)
    text: str = Field(min_length=1, max_length=2000)


class AnnouncementOut(AnnouncementCreate):
    id: str
    created_at: datetime
    read: bool


def _output(item: Announcement, read: bool) -> AnnouncementOut:
    return AnnouncementOut(
        id=item.id, title=item.title, text=item.text, created_at=item.created_at, read=read
    )


@router.get("/notifications")
async def list_notifications(
    user: CurrentUserDep, session: DbSessionDep, offset: Annotated[int, Query(ge=0)] = 0
) -> list[AnnouncementOut]:
    result = await session.execute(
        select(Announcement, AnnouncementRead.user_id)
        .outerjoin(
            AnnouncementRead,
            and_(
                AnnouncementRead.announcement_id == Announcement.id,
                AnnouncementRead.user_id == user.id,
            ),
        )
        .order_by(Announcement.created_at.desc(), Announcement.id.desc())
        .offset(offset)
        .limit(25)
    )
    return [_output(item, reader is not None) for item, reader in result]


@router.put("/notifications/{announcement_id}/read", status_code=status.HTTP_204_NO_CONTENT)
async def mark_notification_read(
    announcement_id: str, user: CurrentUserDep, factory: SessionFactoryDep
) -> Response:
    async with begin_immediate(factory) as session:
        if await session.get(Announcement, announcement_id) is None:
            raise AppError("NOT_FOUND", "Объявление не найдено", 404)
        if await session.get(AnnouncementRead, (announcement_id, user.id)) is None:
            session.add(AnnouncementRead(announcement_id=announcement_id, user_id=user.id))
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/admin/announcements", status_code=status.HTTP_201_CREATED)
async def publish_announcement(
    payload: AnnouncementCreate, _admin: AdminDep, factory: SessionFactoryDep
) -> AnnouncementOut:
    async with begin_immediate(factory) as session:
        item = Announcement(title=payload.title, text=payload.text)
        session.add(item)
        await session.flush()
        return _output(item, False)
