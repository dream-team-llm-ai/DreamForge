"""Сервисный слой управления проектами, онбордингом и вычисляемым обзором фаз."""

from uuid import NAMESPACE_URL, uuid5

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.config import Settings
from app.core.errors import AppError
from app.schemas.backlog import compute_backlog_overview_status
from app.schemas.project import (
    ArtifactSnapshot,
    OnboardingOut,
    OnboardingPayload,
    ProjectCreate,
    ProjectOut,
    ProjectOverviewOut,
    ProjectUpdate,
    build_project_overview,
)
from app.schemas.sprint import compute_sprint_overview_status
from app.seed import (
    DEMO_MATERIAL_CONTENT,
    DEMO_MATERIAL_TITLE,
    DEMO_ONBOARDING,
    DEMO_PROJECT_DESCRIPTION,
    DEMO_PROJECT_TITLE,
)
from app.services.membership import get_accessible_project
from app.storage.database import begin_immediate
from app.storage.models import (
    Artifact,
    BacklogItem,
    Dialog,
    Material,
    Project,
    ProjectMember,
    Sprint,
    utc_now,
)


def to_project_out(project: Project) -> ProjectOut:
    """Преобразует ORM-модель Project в DTO ответа API."""
    return ProjectOut(
        id=project.id,
        title=project.title,
        description=project.description,
        onboarding_completed=project.onboarding_completed,
        onboarding=OnboardingOut.model_validate(project.onboarding_json or {}),
        backlog_version=project.backlog_version,
        created_at=project.created_at,
        updated_at=project.updated_at,
    )


async def list_projects(session: AsyncSession, owner_id: str) -> list[ProjectOut]:
    """Возвращает доступные пользователю проекты, отсортированные по дате создания и ID."""
    stmt = (
        select(Project)
        .join(ProjectMember, ProjectMember.project_id == Project.id)
        .where(ProjectMember.user_id == owner_id)
        .order_by(Project.created_at, Project.id)
    )
    rows = (await session.scalars(stmt)).all()
    return [to_project_out(project) for project in rows]


async def create_project(
    session_factory: async_sessionmaker[AsyncSession],
    owner_id: str,
    payload: ProjectCreate,
    settings: Settings | None = None,
    *,
    demo: bool = False,
) -> ProjectOut:
    """Создаёт проект, запись owner в project_members и дефолтный общий чат."""
    async with begin_immediate(session_factory) as session:
        demo_id = str(uuid5(NAMESPACE_URL, f"dreamforge:demo:{owner_id}")) if demo else None
        if demo_id:
            existing = await session.get(Project, demo_id)
            if existing is not None and existing.owner_id == owner_id:
                return to_project_out(existing)
        if settings is not None:
            current_projects = int(
                (
                    await session.scalar(
                        select(func.count(Project.id)).where(Project.owner_id == owner_id)
                    )
                )
                or 0
            )
            if current_projects >= settings.max_projects_per_user:
                raise AppError(
                    code="QUOTA_EXCEEDED",
                    message="Превышен лимит количества проектов для одного аккаунта",
                    status_code=409,
                    details={"resource": "projects", "limit": settings.max_projects_per_user},
                )

        now = utc_now()
        project = Project(
            id=demo_id,
            owner_id=owner_id,
            title=payload.title,
            description=payload.description,
        )
        session.add(project)
        await session.flush()

        session.add(
            ProjectMember(
                project_id=project.id,
                user_id=owner_id,
                role="owner",
                joined_at=now,
            )
        )
        default_dialog = Dialog(
            project_id=project.id,
            module_type=None,
            title="Общий чат",
            last_activity_at=now,
        )
        session.add(default_dialog)
        if demo:
            project.onboarding_json = dict(DEMO_ONBOARDING)
            project.onboarding_completed = True
            project.next_material_no = 2
            session.add(
                Material(
                    project_id=project.id,
                    code="M01",
                    title=DEMO_MATERIAL_TITLE,
                    content=DEMO_MATERIAL_CONTENT,
                    kind="note",
                    status="conducted",
                    created_by=owner_id,
                    conducted_at=now,
                )
            )
        await session.flush()

    return to_project_out(project)


async def open_demo_project(
    factory: async_sessionmaker[AsyncSession], owner_id: str, settings: Settings
) -> ProjectOut:
    return await create_project(
        factory,
        owner_id,
        ProjectCreate(title=f"Демо · {DEMO_PROJECT_TITLE}", description=DEMO_PROJECT_DESCRIPTION),
        settings,
        demo=True,
    )


async def get_project(session: AsyncSession, project_id: str, owner_id: str) -> ProjectOut:
    """Возвращает проект участника или 404 NOT_FOUND."""
    project, _member = await get_accessible_project(session, project_id, owner_id)
    return to_project_out(project)


async def update_project(
    session_factory: async_sessionmaker[AsyncSession],
    project_id: str,
    owner_id: str,
    payload: ProjectUpdate,
) -> ProjectOut:
    """Обновляет только явно переданные в PATCH поля проекта."""
    async with begin_immediate(session_factory) as session:
        project, _member = await get_accessible_project(session, project_id, owner_id)
        if "title" in payload.model_fields_set and payload.title is not None:
            project.title = payload.title
        if "description" in payload.model_fields_set and payload.description is not None:
            project.description = payload.description
        project.updated_at = utc_now()
        await session.flush()

    return to_project_out(project)


async def update_onboarding(
    session_factory: async_sessionmaker[AsyncSession],
    project_id: str,
    owner_id: str,
    payload: OnboardingPayload,
) -> ProjectOut:
    """Сохраняет ответы анкеты онбординга в новый dict и отмечает шаг завершённым."""
    async with begin_immediate(session_factory) as session:
        project, _member = await get_accessible_project(session, project_id, owner_id)
        # Присваиваем новый dict, чтобы SQLAlchemy гарантированно зафиксировал изменение JSON.
        project.onboarding_json = payload.model_dump()
        project.onboarding_completed = True
        project.updated_at = utc_now()
        await session.flush()

    return to_project_out(project)


async def get_project_overview(
    session: AsyncSession,
    project_id: str,
    owner_id: str,
) -> ProjectOverviewOut:
    """Вычисляет прогресс 3 фаз PDLC, needs_review, current_stage и project_status."""
    project, _member = await get_accessible_project(session, project_id, owner_id)
    artifacts = (
        await session.scalars(select(Artifact).where(Artifact.project_id == project.id))
    ).all()
    snapshots = [
        ArtifactSnapshot(
            module_type=artifact.module_type,
            status=artifact.status,
            version=artifact.current_version,
            updated_at=artifact.updated_at,
        )
        for artifact in artifacts
    ]
    backlog_rows = (
        await session.execute(
            select(BacklogItem.estimate_hours, BacklogItem.story_points).where(
                BacklogItem.project_id == project.id
            )
        )
    ).all()
    backlog_estimates = [(est_h, sp) for est_h, sp in backlog_rows]
    sprint_statuses = list(
        (await session.scalars(select(Sprint.status).where(Sprint.project_id == project.id))).all()
    )
    backlog_status = compute_backlog_overview_status(backlog_estimates)
    sprint_status = compute_sprint_overview_status(sprint_statuses)
    return build_project_overview(
        project_id=project.id,
        title=project.title,
        onboarding_completed=project.onboarding_completed,
        onboarding_json=project.onboarding_json or {},
        snapshots=snapshots,
        extra_statuses={"backlog": backlog_status, "sprint": sprint_status},
    )
