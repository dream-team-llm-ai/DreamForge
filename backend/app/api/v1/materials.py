"""Маршруты списка и добавления текстовых материалов проекта."""

from fastapi import APIRouter, status

from app.core.errors import COMMON_ERROR_RESPONSES
from app.core.security import CurrentUserDep
from app.schemas.material import MaterialCreate, MaterialOut
from app.services.material import create_material, list_materials
from app.storage.database import DbSessionDep, SessionFactoryDep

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
) -> list[MaterialOut]:
    """Возвращает список материалов проекта в порядке создания."""
    return await list_materials(
        session=session,
        project_id=project_id,
        owner_id=current_user.id,
    )


@router.post("", status_code=status.HTTP_201_CREATED)
async def post_material(
    project_id: str,
    payload: MaterialCreate,
    current_user: CurrentUserDep,
    session_factory: SessionFactoryDep,
) -> MaterialOut:
    """Добавляет заметку или интервью и присваивает монотонный код Mxx/Rxx."""
    return await create_material(
        session_factory=session_factory,
        project_id=project_id,
        owner_id=current_user.id,
        payload=payload,
    )
