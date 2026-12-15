"""Поиск по сохранённым данным доступных проектов."""

from collections.abc import Iterator
from typing import Annotated, Any, Literal, cast

from fastapi import APIRouter, Query
from pydantic import BaseModel
from sqlalchemy import func, or_, select

from app.api.deps import DbSessionDep
from app.core.errors import COMMON_ERROR_RESPONSES
from app.core.security import CurrentUserDep
from app.services.membership import get_accessible_project
from app.storage.models import (
    Artifact,
    BacklogItem,
    Material,
    Project,
    ProjectMember,
    Sprint,
    TeamReview,
)

router = APIRouter(prefix="/api/v1", tags=["projects"], responses=COMMON_ERROR_RESPONSES)
SearchKind = Literal["project", "artifact", "material", "task", "sprint", "review"]

_SNIPPET_MAX_LEN = 110
_REVIEW_KIND_LABELS: dict[str, str] = {
    "daily": "Дейли",
    "demo": "Демо",
    "retro": "Ретро",
}


class ProjectSearchHit(BaseModel):
    kind: SearchKind
    id: str
    title: str
    project_id: str
    project_title: str
    onboarding_completed: bool
    snippet: str | None = None
    field_key: str | None = None


def _build_snippet(text: str | None, needle: str, max_len: int = _SNIPPET_MAX_LEN) -> str | None:
    """Формирует компактный фрагмент текста вокруг найденной подстроки."""
    if not text:
        return None
    normalized = " ".join(text.split())
    if not normalized:
        return None
    idx = normalized.casefold().find(needle)
    if idx < 0:
        return None
    if len(normalized) <= max_len:
        return normalized
    if idx + len(needle) <= max_len - 1:
        return f"{normalized[: max_len - 1].rstrip()}…"
    context_before = max(0, (max_len - len(needle) - 2) // 2)
    start = max(0, idx - context_before)
    prefix = "…" if start > 0 else ""
    budget = max_len - len(prefix)
    has_suffix = start + budget < len(normalized)
    suffix = "…" if has_suffix else ""
    body_len = max(1, budget - len(suffix))
    return f"{prefix}{normalized[start : start + body_len].strip()}{suffix}"


def _first_snippet(candidates: tuple[str | None, ...], needle: str) -> str | None:
    """Возвращает первый подходящий сниппет из набора текстовых полей."""
    for value in candidates:
        snippet = _build_snippet(value, needle)
        if snippet is not None:
            return snippet
    return None


def _iter_strings(value: Any) -> Iterator[str]:
    """Рекурсивно извлекает строковые значения из JSON-структуры."""
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for child in value.values():
            yield from _iter_strings(child)
    elif isinstance(value, list):
        for child in value:
            yield from _iter_strings(child)


def _find_json_match(data: dict[str, Any] | None, needle: str) -> tuple[str | None, str | None]:
    """Находит ключ верхнего уровня и фрагмент текста для первого совпадения в JSON."""
    if not isinstance(data, dict):
        return None, None
    for key, value in data.items():
        for text in _iter_strings(value):
            snippet = _build_snippet(text, needle)
            if snippet is not None:
                return str(key), snippet
    return None, None


@router.get("/search")
async def search_projects(
    user: CurrentUserDep,
    session: DbSessionDep,
    q: Annotated[str, Query(min_length=2, max_length=100)],
    project_id: Annotated[str | None, Query(max_length=64)] = None,
) -> list[ProjectSearchHit]:
    if project_id is not None:
        await get_accessible_project(session, project_id, user.id)

    needle = q.strip().casefold()
    if len(needle) < 2:
        return []

    project_filter = (
        [ProjectMember.user_id == user.id, Project.id == project_id]
        if project_id is not None
        else [ProjectMember.user_id == user.id]
    )
    projects = (
        select(Project.id, Project.title, Project.onboarding_completed)
        .join(ProjectMember, ProjectMember.project_id == Project.id)
        .where(*project_filter)
        .subquery()
    )
    proj_cols = (projects.c.id, projects.c.title, projects.c.onboarding_completed)

    results: list[ProjectSearchHit] = []

    if project_id is None:
        project_rows = (
            await session.execute(
                select(projects.c.id, projects.c.title, *proj_cols, Project.description)
                .join(Project, Project.id == projects.c.id)
                .where(
                    func.instr(
                        func.unicode_casefold(Project.title + " " + Project.description),
                        needle,
                    )
                    > 0
                )
                .order_by(Project.updated_at.desc(), Project.id)
                .limit(10)
            )
        ).all()
        for row in project_rows:
            results.append(
                ProjectSearchHit(
                    kind="project",
                    id=row[0],
                    title=row[1],
                    project_id=row[2],
                    project_title=row[3],
                    onboarding_completed=row[4],
                    snippet=_first_snippet((row[5], row[1]), needle),
                )
            )

    material_rows = (
        await session.execute(
            select(
                Material.id,
                Material.code + " · " + Material.title,
                *proj_cols,
                Material.content,
                Material.title,
                Material.code,
            )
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
            .order_by(Material.updated_at.desc(), Material.id)
            .limit(10)
        )
    ).all()
    for row in material_rows:
        results.append(
            ProjectSearchHit(
                kind="material",
                id=row[0],
                title=row[1],
                project_id=row[2],
                project_title=row[3],
                onboarding_completed=row[4],
                snippet=_first_snippet((row[5], row[6], row[7]), needle),
            )
        )

    artifact_tree = func.json_tree(Artifact.data_json).table_valued(
        "value", "type", joins_implicitly=True
    )
    artifact_found = (
        select(1)
        .select_from(artifact_tree)
        .where(
            artifact_tree.c.type == "text",
            func.instr(func.unicode_casefold(artifact_tree.c.value), needle) > 0,
        )
        .correlate(Artifact)
        .exists()
    )
    artifact_rows = (
        await session.execute(
            select(Artifact.id, Artifact.module_type, *proj_cols, Artifact.data_json)
            .join(projects, projects.c.id == Artifact.project_id)
            .where(or_(func.instr(Artifact.module_type, needle) > 0, artifact_found))
            .order_by(Artifact.updated_at.desc(), Artifact.id)
            .limit(10)
        )
    ).all()
    for row in artifact_rows:
        field_key, snippet = _find_json_match(cast(dict[str, Any] | None, row[5]), needle)
        results.append(
            ProjectSearchHit(
                kind="artifact",
                id=row[0],
                title=row[1],
                project_id=row[2],
                project_title=row[3],
                onboarding_completed=row[4],
                snippet=snippet,
                field_key=field_key,
            )
        )

    task_rows = (
        await session.execute(
            select(
                BacklogItem.id,
                BacklogItem.title,
                *proj_cols,
                BacklogItem.epic,
                BacklogItem.executor_reason,
            )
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
            .order_by(BacklogItem.updated_at.desc(), BacklogItem.id)
            .limit(10)
        )
    ).all()
    for row in task_rows:
        results.append(
            ProjectSearchHit(
                kind="task",
                id=row[0],
                title=row[1],
                project_id=row[2],
                project_title=row[3],
                onboarding_completed=row[4],
                snippet=_first_snippet((row[5], row[6], row[1]), needle),
            )
        )

    if project_id is not None:
        sprint_rows = (
            await session.execute(
                select(
                    Sprint.id,
                    Sprint.number,
                    Sprint.title,
                    *proj_cols,
                    Sprint.goal,
                    Sprint.definition_of_done,
                )
                .join(projects, projects.c.id == Sprint.project_id)
                .where(
                    func.instr(
                        func.unicode_casefold(
                            Sprint.title + " " + Sprint.goal + " " + Sprint.definition_of_done
                        ),
                        needle,
                    )
                    > 0
                )
                .order_by(Sprint.updated_at.desc(), Sprint.id)
                .limit(10)
            )
        ).all()
        for row in sprint_rows:
            sprint_title = row[2].strip() or f"Спринт {row[1]}"
            results.append(
                ProjectSearchHit(
                    kind="sprint",
                    id=row[0],
                    title=sprint_title,
                    project_id=row[3],
                    project_title=row[4],
                    onboarding_completed=row[5],
                    snippet=_first_snippet((row[6], row[7], sprint_title), needle),
                )
            )

        review_tree = func.json_tree(TeamReview.data_json).table_valued(
            "value", "type", joins_implicitly=True
        )
        review_found = (
            select(1)
            .select_from(review_tree)
            .where(
                review_tree.c.type == "text",
                func.instr(func.unicode_casefold(review_tree.c.value), needle) > 0,
            )
            .correlate(TeamReview)
            .exists()
        )
        review_rows = (
            await session.execute(
                select(
                    TeamReview.id,
                    TeamReview.kind,
                    TeamReview.review_date,
                    *proj_cols,
                    TeamReview.data_json,
                )
                .join(projects, projects.c.id == TeamReview.project_id)
                .where(
                    or_(
                        func.instr(TeamReview.review_date, needle) > 0,
                        review_found,
                    )
                )
                .order_by(TeamReview.review_date.desc(), TeamReview.created_at.desc())
                .limit(10)
            )
        ).all()
        for row in review_rows:
            kind_label = _REVIEW_KIND_LABELS.get(row[1], row[1])
            _, review_snippet = _find_json_match(cast(dict[str, Any] | None, row[6]), needle)
            results.append(
                ProjectSearchHit(
                    kind="review",
                    id=row[0],
                    title=f"{kind_label} · {row[2]}",
                    project_id=row[3],
                    project_title=row[4],
                    onboarding_completed=row[5],
                    snippet=review_snippet or _build_snippet(row[2], needle),
                )
            )

    return results
