"""Сервисный слой управления проектами, онбордингом и вычисляемым обзором фаз."""

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.schemas.project import (
    OnboardingOut,
    OnboardingPayload,
    OverviewModuleOut,
    OverviewModuleStatus,
    OverviewPhaseOut,
    ProjectCreate,
    ProjectOut,
    ProjectOverviewOut,
    ProjectUpdate,
)
from app.storage.database import begin_immediate, get_owned_project
from app.storage.models import Artifact, Dialog, Project, utc_now

_STAGE_1_RECOMMENDED_LABELS: tuple[tuple[str, str], ...] = (
    ("ikr", "Сформулировать ИКР"),
    ("research_plan", "Составить план исследования"),
    ("smarter", "Оформить цель SMARTER"),
)


def _normalize_module_status(raw_status: str | None) -> OverviewModuleStatus:
    """Приводит строковый статус артефакта к допустимому перечислению обзора."""
    if raw_status == "done":
        return "done"
    if raw_status == "in_progress":
        return "in_progress"
    return "not_started"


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
    """Возвращает проекты владельца, отсортированные по дате создания и ID."""
    stmt = (
        select(Project).where(Project.owner_id == owner_id).order_by(Project.created_at, Project.id)
    )
    rows = (await session.scalars(stmt)).all()
    return [to_project_out(project) for project in rows]


async def create_project(
    session_factory: async_sessionmaker[AsyncSession],
    owner_id: str,
    payload: ProjectCreate,
) -> ProjectOut:
    """Создаёт проект и дефолтный общий диалог в одной транзакции BEGIN IMMEDIATE."""
    async with begin_immediate(session_factory) as session:
        project = Project(
            owner_id=owner_id,
            title=payload.title,
            description=payload.description,
        )
        session.add(project)
        await session.flush()

        default_dialog = Dialog(
            project_id=project.id,
            module_type=None,
            title="Общий чат",
        )
        session.add(default_dialog)
        await session.flush()

    return to_project_out(project)


async def get_project(session: AsyncSession, project_id: str, owner_id: str) -> ProjectOut:
    """Возвращает проект владельца или 404 NOT_FOUND."""
    project = await get_owned_project(session, project_id, owner_id)
    return to_project_out(project)


async def update_project(
    session_factory: async_sessionmaker[AsyncSession],
    project_id: str,
    owner_id: str,
    payload: ProjectUpdate,
) -> ProjectOut:
    """Обновляет только явно переданные в PATCH поля проекта."""
    async with begin_immediate(session_factory) as session:
        project = await get_owned_project(session, project_id, owner_id)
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
        project = await get_owned_project(session, project_id, owner_id)
        # Присваиваем новый dict, чтобы SQLAlchemy гарантированно зафиксировал изменение JSON.
        project.onboarding_json = payload.model_dump()
        project.onboarding_completed = True
        project.updated_at = utc_now()
        await session.flush()

    return to_project_out(project)


def _compute_recommended_step(
    onboarding_json: dict[str, object],
    statuses: dict[str, OverviewModuleStatus],
) -> str:
    """Выбирает следующий рекомендованный шаг по анкете онбординга и статусам Stage 1."""
    if onboarding_json.get("needs_idea_help") is True and statuses.get("ikr") != "done":
        return "Разобрать идею"

    for module_key, label in _STAGE_1_RECOMMENDED_LABELS:
        if statuses.get(module_key, "not_started") != "done":
            return label

    return "Уточнить цели проекта"


async def get_project_overview(
    session: AsyncSession,
    project_id: str,
    owner_id: str,
) -> ProjectOverviewOut:
    """Вычисляет прогресс 3 фаз PDLC и рекомендованный шаг без обращения к отложенным таблицам."""
    project = await get_owned_project(session, project_id, owner_id)
    artifacts = (
        await session.scalars(select(Artifact).where(Artifact.project_id == project.id))
    ).all()
    statuses: dict[str, OverviewModuleStatus] = {
        artifact.module_type: _normalize_module_status(artifact.status) for artifact in artifacts
    }

    phase_1_modules = [
        OverviewModuleOut(
            key="ikr",
            title="ИКР",
            status=statuses.get("ikr", "not_started"),
        ),
        OverviewModuleOut(
            key="research_plan",
            title="План исследования",
            status=statuses.get("research_plan", "not_started"),
        ),
    ]
    phase_2_modules = [
        OverviewModuleOut(
            key="smarter",
            title="SMARTER",
            status=statuses.get("smarter", "not_started"),
        ),
        OverviewModuleOut(key="canvas", title="Lean Canvas", status="not_started"),
        OverviewModuleOut(key="story_map", title="User Story Map", status="not_started"),
    ]
    phase_3_modules = [
        OverviewModuleOut(key="backlog", title="Бэклог", status="not_started"),
        OverviewModuleOut(key="sprint", title="Спринт", status="not_started"),
    ]

    phases = [
        OverviewPhaseOut(
            key="research",
            title="Исследование",
            done=sum(1 for mod in phase_1_modules if mod.status == "done"),
            total=2,
            modules=phase_1_modules,
        ),
        OverviewPhaseOut(
            key="design",
            title="Проектирование",
            done=sum(1 for mod in phase_2_modules if mod.status == "done"),
            total=3,
            modules=phase_2_modules,
        ),
        OverviewPhaseOut(
            key="implementation",
            title="Реализация",
            done=0,
            total=2,
            modules=phase_3_modules,
        ),
    ]

    return ProjectOverviewOut(
        project_id=project.id,
        title=project.title,
        onboarding_completed=project.onboarding_completed,
        recommended_step=_compute_recommended_step(project.onboarding_json or {}, statuses),
        phases=phases,
    )
