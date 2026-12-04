"""Сервисный слой работы с проектными материалами и монотонной нумерацией Mxx/Rxx."""

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.schemas.material import MaterialCreate, MaterialOut
from app.storage.database import begin_immediate, get_owned_project
from app.storage.models import Material, utc_now


async def list_materials(
    session: AsyncSession,
    project_id: str,
    owner_id: str,
) -> list[MaterialOut]:
    """Возвращает материалы проекта владельца в детерминированном порядке создания."""
    await get_owned_project(session, project_id, owner_id)
    stmt = (
        select(Material)
        .where(Material.project_id == project_id)
        .order_by(Material.created_at, Material.id)
    )
    rows = (await session.scalars(stmt)).all()
    return [MaterialOut.model_validate(item) for item in rows]


async def create_material(
    session_factory: async_sessionmaker[AsyncSession],
    project_id: str,
    owner_id: str,
    payload: MaterialCreate,
) -> MaterialOut:
    """Создаёт материал и монотонно увеличивает счётчик next_material_no внутри BEGIN IMMEDIATE."""
    async with begin_immediate(session_factory) as session:
        project = await get_owned_project(session, project_id, owner_id)
        no = project.next_material_no
        project.next_material_no = no + 1
        project.updated_at = utc_now()

        prefix = "M" if payload.kind == "note" else "R"
        code = f"{prefix}{no:02d}"

        material = Material(
            project_id=project.id,
            code=code,
            title=payload.title,
            kind=payload.kind,
            content=payload.content,
        )
        session.add(material)
        await session.flush()

    return MaterialOut.model_validate(material)
