"""Маршруты спринтов и расчёта доступной ёмкости команды."""

from typing import Annotated

from fastapi import APIRouter, Query, status

from app.api.deps import SessionFactoryDep, SettingsDep
from app.core.errors import COMMON_ERROR_RESPONSES
from app.core.security import CurrentUserDep
from app.schemas.sprint import (
    SprintCreate,
    SprintDetailOut,
    SprintItemsReplaceRequest,
    SprintOut,
    SprintUpdate,
)
from app.services.sprint import (
    complete_sprint,
    create_sprint,
    get_sprint_detail,
    list_sprints,
    replace_sprint_items,
    start_sprint,
    update_sprint,
)

router = APIRouter(prefix="/api/v1", tags=["sprints"], responses=COMMON_ERROR_RESPONSES)


@router.get("/projects/{project_id}/sprints")
async def get_sprints(
    project_id: str,
    current_user: CurrentUserDep,
    session_factory: SessionFactoryDep,
) -> list[SprintOut]:
    """Возвращает список спринтов проекта в порядке убывания номера."""
    return await list_sprints(
        session_factory=session_factory,
        project_id=project_id,
        user_id=current_user.id,
    )


@router.post("/projects/{project_id}/sprints", status_code=status.HTTP_201_CREATED)
async def post_sprint(
    project_id: str,
    payload: SprintCreate,
    current_user: CurrentUserDep,
    session_factory: SessionFactoryDep,
    settings: SettingsDep,
) -> SprintDetailOut:
    """Создаёт черновик спринта с расчётом ёмкости и проверкой квоты проекта."""
    return await create_sprint(
        session_factory=session_factory,
        project_id=project_id,
        user_id=current_user.id,
        payload=payload,
        settings=settings,
    )


@router.get("/projects/{project_id}/sprints/{sprint_id}")
async def get_sprint(
    project_id: str,
    sprint_id: str,
    current_user: CurrentUserDep,
    session_factory: SessionFactoryDep,
) -> SprintDetailOut:
    """Возвращает детальную карточку спринта с задачами и сводкой ёмкости."""
    return await get_sprint_detail(
        session_factory=session_factory,
        project_id=project_id,
        user_id=current_user.id,
        sprint_id=sprint_id,
    )


@router.patch("/projects/{project_id}/sprints/{sprint_id}")
async def patch_sprint(
    project_id: str,
    sprint_id: str,
    payload: SprintUpdate,
    current_user: CurrentUserDep,
    session_factory: SessionFactoryDep,
) -> SprintDetailOut:
    """Частично обновляет параметры спринта с проверкой версии и инвариантов ёмкости."""
    return await update_sprint(
        session_factory=session_factory,
        project_id=project_id,
        user_id=current_user.id,
        sprint_id=sprint_id,
        payload=payload,
    )


@router.put("/projects/{project_id}/sprints/{sprint_id}/items")
async def put_sprint_items(
    project_id: str,
    sprint_id: str,
    payload: SprintItemsReplaceRequest,
    current_user: CurrentUserDep,
    session_factory: SessionFactoryDep,
) -> SprintDetailOut:
    """Полностью заменяет состав задач спринта с проверкой версии и ёмкости."""
    return await replace_sprint_items(
        session_factory=session_factory,
        project_id=project_id,
        user_id=current_user.id,
        sprint_id=sprint_id,
        payload=payload,
    )


@router.post("/projects/{project_id}/sprints/{sprint_id}/start")
async def post_sprint_start(
    project_id: str,
    sprint_id: str,
    current_user: CurrentUserDep,
    session_factory: SessionFactoryDep,
    expected_version: Annotated[int | None, Query(ge=1)] = None,
) -> SprintDetailOut:
    """Запускает черновик спринта (draft -> active), проверяя перегруз и активные спринты."""
    return await start_sprint(
        session_factory=session_factory,
        project_id=project_id,
        user_id=current_user.id,
        sprint_id=sprint_id,
        expected_version=expected_version,
    )


@router.post("/projects/{project_id}/sprints/{sprint_id}/complete")
async def post_sprint_complete(
    project_id: str,
    sprint_id: str,
    current_user: CurrentUserDep,
    session_factory: SessionFactoryDep,
    expected_version: Annotated[int | None, Query(ge=1)] = None,
) -> SprintDetailOut:
    """Завершает активный спринт (active -> completed), переводя его в режим только чтения."""
    return await complete_sprint(
        session_factory=session_factory,
        project_id=project_id,
        user_id=current_user.id,
        sprint_id=sprint_id,
        expected_version=expected_version,
    )
