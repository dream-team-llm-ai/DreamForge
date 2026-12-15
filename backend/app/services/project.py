"""Сервисный слой управления проектами, онбордингом и вычисляемым обзором фаз."""

from dataclasses import dataclass
from datetime import datetime
from uuid import NAMESPACE_URL, uuid5

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.config import Settings
from app.core.errors import AppError
from app.schemas.backlog import compute_backlog_cycle_time, compute_backlog_overview_status
from app.schemas.project import (
    ArtifactSnapshot,
    OnboardingOut,
    OnboardingPayload,
    ProjectCreate,
    ProjectOut,
    ProjectOverviewOut,
    ProjectRecapOut,
    ProjectUpdate,
    RecapActionItemOut,
    RecapDecisionOut,
    RecapFirstStepOut,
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
from app.services.artifact import clean_optional_text, extract_cited_source_ids
from app.services.membership import get_accessible_project
from app.services.team_review import to_team_review_out
from app.storage.database import begin_immediate
from app.storage.models import (
    AiDraft,
    Artifact,
    ArtifactVersion,
    BacklogItem,
    Dialog,
    Material,
    Message,
    Project,
    ProjectMember,
    Sprint,
    TeamReview,
    User,
    utc_now,
)


@dataclass(frozen=True, slots=True)
class _BacklogCycleSample:
    status: str
    started_at: datetime | None
    completed_at: datetime | None


_RECAP_PRIORITY_RANK: dict[str, int] = {
    "critical": 0,
    "high": 1,
    "medium": 2,
    "low": 3,
}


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
            select(
                BacklogItem.estimate_hours,
                BacklogItem.story_points,
                BacklogItem.status,
                BacklogItem.started_at,
                BacklogItem.completed_at,
            ).where(BacklogItem.project_id == project.id)
        )
    ).all()
    backlog_estimates = [(est_h, sp) for est_h, sp, _st, _sa, _ca in backlog_rows]
    cycle_time = compute_backlog_cycle_time(
        [
            _BacklogCycleSample(status=st, started_at=started_at, completed_at=completed_at)
            for _eh, _sp, st, started_at, completed_at in backlog_rows
        ]
    )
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
        cycle_time=cycle_time,
    )


async def get_project_recap(
    session: AsyncSession,
    project_id: str,
    user_id: str,
) -> ProjectRecapOut:
    """Собирает персональный read-only recap изменений коллег и открытых задач участника."""
    project, _member = await get_accessible_project(session, project_id, user_id)

    decisions_stmt = (
        select(
            Artifact.module_type,
            ArtifactVersion,
            User.name,
            AiDraft.summary,
            AiDraft.cited_source_ids_json,
            Message.meta_json,
        )
        .join(Artifact, Artifact.id == ArtifactVersion.artifact_id)
        .outerjoin(User, User.id == ArtifactVersion.created_by)
        .outerjoin(
            AiDraft,
            (AiDraft.id == ArtifactVersion.draft_id)
            & (AiDraft.project_id == project.id)
            & (AiDraft.status == "applied"),
        )
        .outerjoin(
            Message,
            (Message.id == AiDraft.message_id) & (Message.dialog_id == AiDraft.dialog_id),
        )
        .where(
            Artifact.project_id == project.id,
            ArtifactVersion.created_by.is_not(None),
            ArtifactVersion.created_by != user_id,
        )
        .order_by(
            ArtifactVersion.created_at.desc(),
            ArtifactVersion.version_number.desc(),
            ArtifactVersion.id.desc(),
        )
        .limit(3)
    )
    decision_rows = (await session.execute(decisions_stmt)).all()
    recent_team_decisions = [
        RecapDecisionOut(
            module=module_type,
            version=version_row.version_number,
            author_user_id=str(version_row.created_by),
            author_name=clean_optional_text(author_name),
            source=version_row.source,
            summary=clean_optional_text(draft_summary),
            rationale=clean_optional_text(version_row.rationale),
            cited_source_ids=extract_cited_source_ids(draft_cited, message_meta),
            created_at=version_row.created_at,
        )
        for (
            module_type,
            version_row,
            author_name,
            draft_summary,
            draft_cited,
            message_meta,
        ) in decision_rows
        if version_row.created_by is not None
    ]

    backlog_stmt = (
        select(BacklogItem)
        .where(
            BacklogItem.project_id == project.id,
            BacklogItem.assignee_user_id == user_id,
            BacklogItem.status != "done",
        )
        .order_by(BacklogItem.position, BacklogItem.created_at, BacklogItem.id)
    )
    backlog_rows = sorted(
        (await session.scalars(backlog_stmt)).all(),
        key=lambda item: (
            _RECAP_PRIORITY_RANK.get(item.priority, 4),
            item.position,
            item.created_at,
            item.id,
        ),
    )
    my_action_items: list[RecapActionItemOut] = [
        RecapActionItemOut(
            kind="backlog",
            id=item.id,
            title=item.title,
            target_tool="backlog",
            status=item.status,
            priority=item.priority,
        )
        for item in backlog_rows
    ]

    retro_stmt = (
        select(TeamReview)
        .where(TeamReview.project_id == project.id, TeamReview.kind == "retro")
        .order_by(TeamReview.review_date.desc(), TeamReview.created_at.desc(), TeamReview.id.desc())
    )
    for review in (await session.scalars(retro_stmt)).all():
        review_out = to_team_review_out(review)
        for idx, imp in enumerate(review_out.items.improvements):
            if imp.owner_user_id != user_id or imp.status == "done":
                continue
            action_title = clean_optional_text(imp.action)
            if action_title is None:
                continue
            my_action_items.append(
                RecapActionItemOut(
                    kind="retro_improvement",
                    id=f"{review.id}:{idx}",
                    title=action_title,
                    target_tool="team_reviews",
                    status="open",
                    due_date=clean_optional_text(imp.due_date),
                    review_id=review.id,
                )
            )

    has_personal_updates = bool(recent_team_decisions and my_action_items)
    first_step: RecapFirstStepOut | None = None
    if has_personal_updates:
        first_item = my_action_items[0]
        step_label = (
            "Открыть задачу в бэклоге"
            if first_item.target_tool == "backlog"
            else "Открыть обещание во встречах"
        )
        first_step = RecapFirstStepOut(
            target_tool=first_item.target_tool,
            item_kind=first_item.kind,
            item_id=first_item.id,
            item_title=first_item.title,
            label=step_label,
        )

    return ProjectRecapOut(
        project_id=project.id,
        has_personal_updates=has_personal_updates,
        recent_team_decisions=recent_team_decisions,
        my_action_items=my_action_items,
        first_step=first_step,
    )
