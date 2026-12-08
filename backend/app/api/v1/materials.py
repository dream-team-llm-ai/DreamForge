"""Маршруты списка и добавления текстовых материалов проекта."""

from typing import Annotated

from fastapi import APIRouter, Query, status

from app.api.deps import DbSessionDep, SessionFactoryDep, SettingsDep
from app.core.errors import COMMON_ERROR_RESPONSES
from app.core.security import CurrentUserDep
from app.schemas.material import MaterialCreate, MaterialOut, MaterialUpdate
from app.services.material import create_material, list_materials, update_material

router = APIRouter(
    prefix="/api/v1/projects/{project_id}/materials",
    tags=["materials"],
    responses=COMMON_ERROR_RESPONSES,
)


@router.get("")
async def get_materials(
    project_id: str,
    current_user: CurrentUserDep,
    session: DbSessionDep,
    limit: Annotated[int | None, Query(ge=1, le=200)] = None,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> list[MaterialOut]:
    """Возвращает список материалов проекта в порядке создания (с опциональной пагинацией)."""
    return await list_materials(
        session=session,
        project_id=project_id,
        owner_id=current_user.id,
        limit=limit,
        offset=offset,
    )


@router.post("", status_code=status.HTTP_201_CREATED)
async def post_material(
    project_id: str,
    payload: MaterialCreate,
    current_user: CurrentUserDep,
    session_factory: SessionFactoryDep,
    settings: SettingsDep,
) -> MaterialOut:
    """Добавляет заметку или интервью и присваивает монотонный код Mxx/Rxx."""
    return await create_material(
        session_factory=session_factory,
        project_id=project_id,
        owner_id=current_user.id,
        payload=payload,
        settings=settings,
    )


@router.patch("/{material_id}")
async def patch_material(
    project_id: str,
    material_id: str,
    payload: MaterialUpdate,
    current_user: CurrentUserDep,
    session_factory: SessionFactoryDep,
) -> MaterialOut:
    """Частично обновляет метаданные, статус проведения или текст материала."""
    return await update_material(
        session_factory=session_factory,
        project_id=project_id,
        owner_id=current_user.id,
        material_id=material_id,
        payload=payload,
    )
