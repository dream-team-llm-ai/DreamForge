"""Поиск по сохранённым данным доступных проектов."""

from typing import Annotated, Literal

from fastapi import APIRouter, Query
from pydantic import BaseModel
from sqlalchemy import Select, func, or_, select

from app.api.deps import DbSessionDep
from app.core.errors import COMMON_ERROR_RESPONSES
from app.core.security import CurrentUserDep
from app.storage.models import Artifact, BacklogItem, Material, Project, ProjectMember

router = APIRouter(prefix="/api/v1", tags=["projects"], responses=COMMON_ERROR_RESPONSES)
SearchKind = Literal["project", "artifact", "material", "task"]


class ProjectSearchHit(BaseModel):
    kind: SearchKind
    id: str
    title: str
    project_id: str
    project_title: str
    onboarding_completed: bool


@router.get("/search")
async def search_projects(
    user: CurrentUserDep,
    session: DbSessionDep,
    q: Annotated[str, Query(min_length=2, max_length=100)],
) -> list[ProjectSearchHit]:
    needle = q.strip().casefold()
    if len(needle) < 2:
        return []
    projects = (
        select(Project.id, Project.title, Project.onboarding_completed)
        .join(ProjectMember, ProjectMember.project_id == Project.id)
        .where(ProjectMember.user_id == user.id)
        .subquery()
    )
    columns = (projects.c.id, projects.c.title, projects.c.onboarding_completed)
    candidates = func.json_tree(Artifact.data_json).table_valued(
        "value", "type", joins_implicitly=True
    )
    found = (
        select(1)
        .select_from(candidates)
        .where(
            candidates.c.type == "text",
            func.instr(func.unicode_casefold(candidates.c.value), needle) > 0,
        )
        .correlate(Artifact)
        .exists()
    )
    queries: list[tuple[SearchKind, Select[str, str, str, str, bool]]] = [
        (
            "project",
            select(projects.c.id, projects.c.title, *columns)
            .join(Project, Project.id == projects.c.id)
            .where(
                func.instr(func.unicode_casefold(Project.title + " " + Project.description), needle)
                > 0
            )
            .order_by(Project.updated_at.desc(), Project.id),
        ),
        (
            "material",
            select(Material.id, Material.code + " · " + Material.title, *columns)
            .join(projects, projects.c.id == Material.project_id)
            .where(
                func.instr(
                    func.unicode_casefold(
                        Material.code + " " + Material.title + " " + Material.content
                    ),
                    needle,
                )
                > 0
            )
            .order_by(Material.updated_at.desc(), Material.id),
        ),
        (
            "artifact",
            select(Artifact.id, Artifact.module_type, *columns)
            .join(projects, projects.c.id == Artifact.project_id)
            .where(or_(func.instr(Artifact.module_type, needle) > 0, found))
            .order_by(Artifact.updated_at.desc(), Artifact.id),
        ),
        (
            "task",
            select(BacklogItem.id, BacklogItem.title, *columns)
            .join(projects, projects.c.id == BacklogItem.project_id)
            .where(
                or_(
                    func.instr(func.unicode_casefold(BacklogItem.title), needle) > 0,
                    func.instr(
                        func.unicode_casefold(BacklogItem.epic + " " + BacklogItem.executor_reason),
                        needle,
                    )
                    > 0,
                )
            )
            .order_by(BacklogItem.updated_at.desc(), BacklogItem.id),
        ),
    ]
    results: list[ProjectSearchHit] = []
    for kind, query in queries:
        rows = (await session.execute(query.limit(10))).all()
        results.extend(
            ProjectSearchHit(
                kind=kind,
                id=row[0],
                title=row[1],
                project_id=row[2],
                project_title=row[3],
                onboarding_completed=row[4],
            )
            for row in rows
        )
    return results
