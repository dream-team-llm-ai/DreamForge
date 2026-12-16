"""Поиск по сохранённым данным доступных проектов."""

import re
from collections.abc import Iterator
from typing import Annotated, Any, Literal, cast

from fastapi import APIRouter, Query
from pydantic import BaseModel
from sqlalchemy import ColumnElement, and_, case, func, or_, select
from sqlalchemy.orm import InstrumentedAttribute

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
_MIN_STEM_LEN = 4
_WORD_SPLIT_RE = re.compile(r"[^\w]+")
_RU_CYRILLIC_RE = re.compile(r"^[а-я]{4,}$")
_RU_SUFFIXES: tuple[str, ...] = tuple(
    sorted(
        {
            "иями",
            "ями",
            "ами",
            "иях",
            "иям",
            "ием",
            "ого",
            "его",
            "ому",
            "ему",
            "ыми",
            "ими",
            "ться",
            "тся",
            "ать",
            "ять",
            "еть",
            "ить",
            "ыть",
            "уть",
            "ою",
            "ею",
            "ия",
            "ие",
            "ий",
            "ию",
            "ии",
            "ый",
            "ой",
            "ов",
            "ев",
            "ей",
            "ем",
            "ам",
            "ям",
            "ах",
            "ях",
            "ом",
            "ым",
            "им",
            "ая",
            "яя",
            "ое",
            "ее",
            "ые",
            "ую",
            "юю",
            "ых",
            "их",
            "ок",
            "ек",
            "ти",
            "а",
            "я",
            "о",
            "е",
            "ы",
            "и",
            "у",
            "ю",
            "ь",
        },
        key=len,
        reverse=True,
    )
)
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


def _normalize_search_text(text: str) -> str:
    """Приводит строку к нижнему регистру и унифицирует ё -> е для поиска."""
    return text.casefold().replace("ё", "е")


def _stem_ru_word(word: str) -> str:
    """Усекает одно самое длинное типичное русское окончание при остатке основы >= 4 символов."""
    if not _RU_CYRILLIC_RE.match(word):
        return word
    for suffix in _RU_SUFFIXES:
        if word.endswith(suffix) and len(word) - len(suffix) >= _MIN_STEM_LEN:
            return word[: -len(suffix)]
    return word


def _build_search_terms(raw_query: str) -> tuple[str, tuple[str, ...]]:
    """Возвращает нормализованный запрос целиком и кортеж уникальных стеммированных токенов."""
    exact = " ".join(_normalize_search_text(raw_query).split())
    tokens: list[str] = []
    for part in _WORD_SPLIT_RE.split(exact):
        if len(part) < 2:
            continue
        stemmed = _stem_ru_word(part)
        if stemmed not in tokens:
            tokens.append(stemmed)
    return exact, tuple(tokens)


def _text_match_expr(
    column_expr: ColumnElement[str] | InstrumentedAttribute[str],
    exact: str,
    stem_tokens: tuple[str, ...],
) -> tuple[ColumnElement[bool], ColumnElement[bool]]:
    """Строит SQL-условия (общее совпадение, точное совпадение) поверх search_normalize."""
    haystack = func.search_normalize(column_expr)
    exact_expr = func.instr(haystack, exact) > 0
    if not stem_tokens:
        return exact_expr, exact_expr
    stem_expr = and_(*(func.instr(haystack, token) > 0 for token in stem_tokens))
    return or_(exact_expr, stem_expr), exact_expr


def _find_match_span(
    normalized_haystack: str,
    exact: str,
    stem_tokens: tuple[str, ...],
    *,
    require_all_stems: bool,
) -> tuple[int, int] | None:
    """Находит (индекс, длина) точного совпадения или стеммированных токенов."""
    idx = normalized_haystack.find(exact)
    if idx >= 0:
        return idx, len(exact)
    if not stem_tokens:
        return None
    if require_all_stems and not all(token in normalized_haystack for token in stem_tokens):
        return None
    for token in sorted(stem_tokens, key=len, reverse=True):
        tok_idx = normalized_haystack.find(token)
        if tok_idx >= 0:
            return tok_idx, len(token)
    return None


def _slice_snippet(
    normalized: str,
    idx: int,
    match_len: int,
    max_len: int = _SNIPPET_MAX_LEN,
) -> str:
    """Обрезает нормализованный текст до компактного сниппета вокруг найденной позиции."""
    if len(normalized) <= max_len:
        return normalized
    if idx + match_len <= max_len - 1:
        return f"{normalized[: max_len - 1].rstrip()}…"
    context_before = max(0, (max_len - match_len - 2) // 2)
    start = max(0, idx - context_before)
    prefix = "…" if start > 0 else ""
    budget = max_len - len(prefix)
    has_suffix = start + budget < len(normalized)
    suffix = "…" if has_suffix else ""
    body_len = max(1, budget - len(suffix))
    return f"{prefix}{normalized[start : start + body_len].strip()}{suffix}"


def _build_snippet(
    text: str | None,
    exact: str,
    stem_tokens: tuple[str, ...] = (),
    max_len: int = _SNIPPET_MAX_LEN,
    *,
    require_all_stems: bool = False,
) -> str | None:
    """Формирует компактный фрагмент текста вокруг точного или морфологического совпадения."""
    if not text:
        return None
    normalized = " ".join(text.split())
    if not normalized:
        return None
    span = _find_match_span(
        _normalize_search_text(normalized),
        exact,
        stem_tokens,
        require_all_stems=require_all_stems,
    )
    if span is None:
        return None
    return _slice_snippet(normalized, span[0], span[1], max_len=max_len)


def _first_snippet(
    candidates: tuple[str | None, ...],
    exact: str,
    stem_tokens: tuple[str, ...] = (),
) -> str | None:
    """Возвращает первый сниппет: сперва точное совпадение, затем все основы, затем любую основу."""
    for value in candidates:
        snippet = _build_snippet(value, exact)
        if snippet is not None:
            return snippet
    if stem_tokens:
        for require_all in (True, False):
            for value in candidates:
                snippet = _build_snippet(value, exact, stem_tokens, require_all_stems=require_all)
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


def _find_json_match(
    data: dict[str, Any] | None,
    exact: str,
    stem_tokens: tuple[str, ...] = (),
) -> tuple[str | None, str | None]:
    """Находит ключ верхнего уровня и фрагмент текста для лучшего совпадения в JSON."""
    if not isinstance(data, dict):
        return None, None
    passes: tuple[tuple[tuple[str, ...], bool], ...] = (
        ((), False),
        (stem_tokens, True),
        (stem_tokens, False),
    )
    for tokens_for_pass, require_all in passes:
        if tokens_for_pass is not stem_tokens:
            pass
        elif not stem_tokens:
            continue
        for key, value in data.items():
            for text in _iter_strings(value):
                snippet = _build_snippet(
                    text, exact, tokens_for_pass, require_all_stems=require_all
                )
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

    exact, stem_tokens = _build_search_terms(q)
    if len(exact) < 2:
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
        proj_match, proj_exact = _text_match_expr(
            Project.title + " " + Project.description, exact, stem_tokens
        )
        project_rows = (
            await session.execute(
                select(projects.c.id, projects.c.title, *proj_cols, Project.description)
                .join(Project, Project.id == projects.c.id)
                .where(proj_match)
                .order_by(case((proj_exact, 0), else_=1), Project.updated_at.desc(), Project.id)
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
                    snippet=_first_snippet((row[5], row[1]), exact, stem_tokens),
                )
            )

    mat_match, mat_exact = _text_match_expr(
        Material.code + " " + Material.title + " " + Material.content, exact, stem_tokens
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
            .where(mat_match)
            .order_by(case((mat_exact, 0), else_=1), Material.updated_at.desc(), Material.id)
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
                snippet=_first_snippet((row[5], row[6], row[7]), exact, stem_tokens),
            )
        )

    artifact_tree = func.json_tree(Artifact.data_json).table_valued(
        "value", "type", joins_implicitly=True
    )
    art_tree_match, art_tree_exact = _text_match_expr(artifact_tree.c.value, exact, stem_tokens)
    artifact_found = (
        select(1)
        .select_from(artifact_tree)
        .where(artifact_tree.c.type == "text", art_tree_match)
        .correlate(Artifact)
        .exists()
    )
    artifact_exact_found = (
        select(1)
        .select_from(artifact_tree)
        .where(artifact_tree.c.type == "text", art_tree_exact)
        .correlate(Artifact)
        .exists()
    )
    artifact_exact_expr = or_(func.instr(Artifact.module_type, exact) > 0, artifact_exact_found)
    artifact_rows = (
        await session.execute(
            select(Artifact.id, Artifact.module_type, *proj_cols, Artifact.data_json)
            .join(projects, projects.c.id == Artifact.project_id)
            .where(or_(func.instr(Artifact.module_type, exact) > 0, artifact_found))
            .order_by(
                case((artifact_exact_expr, 0), else_=1),
                Artifact.updated_at.desc(),
                Artifact.id,
            )
            .limit(10)
        )
    ).all()
    for row in artifact_rows:
        field_key, snippet = _find_json_match(
            cast(dict[str, Any] | None, row[5]), exact, stem_tokens
        )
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

    task_match, task_exact = _text_match_expr(
        BacklogItem.title + " " + BacklogItem.epic + " " + BacklogItem.executor_reason,
        exact,
        stem_tokens,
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
            .where(task_match)
            .order_by(
                case((task_exact, 0), else_=1),
                BacklogItem.updated_at.desc(),
                BacklogItem.id,
            )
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
                snippet=_first_snippet((row[5], row[6], row[1]), exact, stem_tokens),
            )
        )

    if project_id is not None:
        sprint_match, sprint_exact = _text_match_expr(
            Sprint.title + " " + Sprint.goal + " " + Sprint.definition_of_done,
            exact,
            stem_tokens,
        )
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
                .where(sprint_match)
                .order_by(
                    case((sprint_exact, 0), else_=1),
                    Sprint.updated_at.desc(),
                    Sprint.id,
                )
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
                    snippet=_first_snippet((row[6], row[7], sprint_title), exact, stem_tokens),
                )
            )

        review_tree = func.json_tree(TeamReview.data_json).table_valued(
            "value", "type", joins_implicitly=True
        )
        rev_tree_match, rev_tree_exact = _text_match_expr(review_tree.c.value, exact, stem_tokens)
        review_found = (
            select(1)
            .select_from(review_tree)
            .where(review_tree.c.type == "text", rev_tree_match)
            .correlate(TeamReview)
            .exists()
        )
        review_exact_found = (
            select(1)
            .select_from(review_tree)
            .where(review_tree.c.type == "text", rev_tree_exact)
            .correlate(TeamReview)
            .exists()
        )
        review_exact_expr = or_(func.instr(TeamReview.review_date, exact) > 0, review_exact_found)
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
                .where(or_(func.instr(TeamReview.review_date, exact) > 0, review_found))
                .order_by(
                    case((review_exact_expr, 0), else_=1),
                    TeamReview.review_date.desc(),
                    TeamReview.created_at.desc(),
                )
                .limit(10)
            )
        ).all()
        for row in review_rows:
            kind_label = _REVIEW_KIND_LABELS.get(row[1], row[1])
            _, review_snippet = _find_json_match(
                cast(dict[str, Any] | None, row[6]), exact, stem_tokens
            )
            results.append(
                ProjectSearchHit(
                    kind="review",
                    id=row[0],
                    title=f"{kind_label} · {row[2]}",
                    project_id=row[3],
                    project_title=row[4],
                    onboarding_completed=row[5],
                    snippet=review_snippet or _build_snippet(row[2], exact, stem_tokens),
                )
            )

    return results
