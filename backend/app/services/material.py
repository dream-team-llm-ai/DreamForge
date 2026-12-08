"""Сервисный слой работы с проектными материалами и монотонной нумерацией Mxx/Rxx."""

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.config import Settings
from app.core.errors import AppError
from app.schemas.material import MaterialCreate, MaterialOut
from app.services.membership import get_accessible_project
from app.storage.database import begin_immediate
from app.storage.models import Material, utc_now


async def list_materials(
    session: AsyncSession,
    project_id: str,
    owner_id: str,
    *,
    limit: int | None = None,
    offset: int = 0,
) -> list[MaterialOut]:
    """Возвращает материалы проекта в порядке создания с опциональной пагинацией."""
    await get_accessible_project(session, project_id, owner_id)
    stmt = (
        select(Material)
        .where(Material.project_id == project_id)
        .order_by(Material.created_at, Material.id)
        .offset(offset)
    )
    if limit is not None:
        stmt = stmt.limit(limit)
    rows = (await session.scalars(stmt)).all()
    return [MaterialOut.model_validate(item) for item in rows]


async def create_material(
    session_factory: async_sessionmaker[AsyncSession],
    project_id: str,
    owner_id: str,
    payload: MaterialCreate,
    settings: Settings | None = None,
) -> MaterialOut:
    """Создаёт материал, проверяет квоту и увеличивает next_material_no в BEGIN IMMEDIATE."""
    async with begin_immediate(session_factory) as session:
        project, _member = await get_accessible_project(session, project_id, owner_id)
        if settings is not None:
            current_count = int(
                (
                    await session.scalar(
                        select(func.count(Material.id)).where(Material.project_id == project_id)
                    )
                )
                or 0
            )
            if current_count >= settings.max_materials_per_project:
                raise AppError(
                    code="QUOTA_EXCEEDED",
                    message="Превышен лимит количества материалов в одном проекте",
                    status_code=409,
                    details={
                        "resource": "materials",
                        "limit": settings.max_materials_per_project,
                    },
                )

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
