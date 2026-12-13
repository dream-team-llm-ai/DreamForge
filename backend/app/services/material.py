"""Сервисный слой работы с проектными материалами и монотонной нумерацией Mxx/Rxx."""

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.config import Settings
from app.core.errors import AppError
from app.schemas.material import MaterialCreate, MaterialOut, MaterialUpdate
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
        conducted_at = (
            (payload.conducted_at or utc_now()) if payload.status == "conducted" else None
        )

        material = Material(
            project_id=project.id,
            code=code,
            title=payload.title,
            kind=payload.kind,
            status=payload.status,
            conducted_at=conducted_at,
            plan_action_ref=payload.plan_action_ref,
            created_by=owner_id,
            content=payload.content,
        )
        session.add(material)
        await session.flush()

    return MaterialOut.model_validate(material)


async def update_material(
    session_factory: async_sessionmaker[AsyncSession],
    project_id: str,
    owner_id: str,
    material_id: str,
    payload: MaterialUpdate,
) -> MaterialOut:
    """Частично обновляет материал проекта, валидируя статус, дату проведения и права доступа."""
    async with begin_immediate(session_factory) as session:
        await get_accessible_project(session, project_id, owner_id)
        material = await session.scalar(
            select(Material).where(
                Material.id == material_id,
                Material.project_id == project_id,
            )
        )
        if material is None:
            raise AppError(
                code="NOT_FOUND",
                message="Материал проекта не найден",
                status_code=404,
            )

        if (
            payload.expected_updated_at is not None
            and payload.expected_updated_at != material.updated_at
        ):
            raise AppError(
                "MATERIAL_VERSION_CONFLICT",
                "Материал уже изменён. Сохраните свой текст отдельно и откройте свежую версию.",
                409,
            )
        fields = payload.model_fields_set
        effective_status = (
            payload.status if "status" in fields and payload.status is not None else material.status
        )
        effective_content = (
            payload.content
            if "content" in fields and payload.content is not None
            else material.content
        )

        if effective_status == "conducted" and not effective_content.strip():
            raise AppError(
                code="VALIDATION_ERROR",
                message="Содержимое проведённого материала не должно быть пустым",
                status_code=422,
            )

        if effective_status == "planned":
            if "conducted_at" in fields and payload.conducted_at is not None:
                raise AppError(
                    code="VALIDATION_ERROR",
                    message="Запланированный материал не может иметь дату проведения",
                    status_code=422,
                )
            material.conducted_at = None
        elif "conducted_at" in fields:
            material.conducted_at = payload.conducted_at
        elif material.status == "planned" and material.conducted_at is None:
            material.conducted_at = utc_now()

        if "title" in fields and payload.title is not None:
            material.title = payload.title
        if "kind" in fields and payload.kind is not None:
            material.kind = payload.kind
        if "status" in fields and payload.status is not None:
            material.status = payload.status
        if "content" in fields and payload.content is not None:
            material.content = payload.content
        if "plan_action_ref" in fields:
            material.plan_action_ref = payload.plan_action_ref

        await session.flush()

    return MaterialOut.model_validate(material)
