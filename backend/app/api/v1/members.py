"""Маршруты управления составом команды проекта (5–7 человек)."""

from fastapi import APIRouter, Response, status

from app.api.deps import DbSessionDep, SessionFactoryDep
from app.core.errors import COMMON_ERROR_RESPONSES
from app.core.security import CurrentUserDep
from app.schemas.membership import ProjectMemberAddRequest, ProjectMemberOut
from app.services.membership import (
    add_project_member,
    list_project_members,
    remove_project_member,
)

router = APIRouter(
    prefix="/api/v1/projects/{project_id}/members",
    tags=["members"],
    responses=COMMON_ERROR_RESPONSES,
)


@router.get("")
async def get_project_members(
    project_id: str,
    current_user: CurrentUserDep,
    session: DbSessionDep,
) -> list[ProjectMemberOut]:
    """Возвращает список участников проекта."""
    return await list_project_members(session, project_id, current_user.id)


@router.post(
    "",
    status_code=status.HTTP_201_CREATED,
    responses={200: {"model": ProjectMemberOut, "description": "Участник уже состоит в проекте"}},
)
async def post_project_member(
    project_id: str,
    payload: ProjectMemberAddRequest,
    response: Response,
    current_user: CurrentUserDep,
    session_factory: SessionFactoryDep,
) -> ProjectMemberOut:
    """Добавляет участника по точному email (201 новый, 200 если уже в команде)."""
    member, created = await add_project_member(
        session_factory=session_factory,
        project_id=project_id,
        actor_user_id=current_user.id,
        payload=payload,
    )
    if not created:
        response.status_code = status.HTTP_200_OK
    return member


@router.delete("/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_project_member(
    project_id: str,
    user_id: str,
    current_user: CurrentUserDep,
    session_factory: SessionFactoryDep,
) -> None:
    """Удаляет участника из команды (владелец удаляет любого, участник — только себя)."""
    await remove_project_member(
        session_factory=session_factory,
        project_id=project_id,
        actor_user_id=current_user.id,
        target_user_id=user_id,
    )
