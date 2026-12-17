"""Декларативный реестр инструментов (ToolRegistry), исполнители БД и validate_draft."""

from __future__ import annotations

import json
import time
from collections.abc import Awaitable, Callable, Iterable
from dataclasses import dataclass, field
from typing import Any, Literal, cast

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.errors import AppError
from app.core.pii import redact_pii
from app.llm.parser import check_output_security, parse_and_validate_envelope
from app.llm.prompts import scan_untrusted_inputs, wrap_untrusted_data
from app.schemas.artifact import ArtifactModule
from app.schemas.backlog import BacklogStatus, compute_backlog_overview_status
from app.schemas.dialog import AIEnvelope, TrainerMode
from app.schemas.project import (
    ArtifactSnapshot,
    build_project_overview,
    compute_needs_review_map,
    normalize_module_status,
)
from app.schemas.sprint import (
    CapacityUnit,
    SprintItemCapacityInput,
    TeamAvailability,
    compute_sprint_capacity,
    compute_sprint_overview_status,
)
from app.schemas.team_review import TeamReviewItemsData
from app.services.membership import is_project_member
from app.storage.models import (
    Artifact,
    BacklogItem,
    Material,
    Project,
    ProjectMember,
    Sprint,
    SprintItem,
    TeamReview,
)

__all__ = [
    "ToolContext",
    "ToolDispatchResult",
    "ToolRegistry",
    "ToolSpec",
    "create_step12_tool_registry",
    "validate_draft",
]

_MIN_MATERIAL_ALLOWANCE = 300
_MAX_MATERIAL_TOOL_CHARS = 1800
_MAX_ARTIFACT_TOOL_CHARS = 3000


@dataclass(slots=True)
class ToolContext:
    """Доверенный серверный контекст одного хода для безопасного выполнения инструментов."""

    session_factory: async_sessionmaker[AsyncSession]
    project_id: str
    owner_id: str
    turn_nonce: str
    max_material_chars_per_source: int = 8000
    remaining_material_chars: int = 32000
    read_source_slices: dict[str, str] = field(default_factory=dict)
    read_source_codes: set[str] = field(default_factory=set)
    mode: TrainerMode = "general"


@dataclass(frozen=True, slots=True)
class ToolDispatchResult:
    """Результат вызова одного инструмента с JSON-ответом и результатами S4-сканирования."""

    tool_name: str
    status: Literal["ok", "empty", "error"]
    content_json: str
    source_codes: tuple[str, ...] = ()
    error_code: str | None = None
    injection_flagged: bool = False
    untrusted_urls: tuple[str, ...] = ()
    duration_ms: int = 0


ToolHandler = Callable[[Any, ToolContext], Awaitable[ToolDispatchResult]]


def _sanitize_gigachat_parameters(schema: dict[str, Any]) -> dict[str, Any]:
    """Убирает anyOf/null и default=null из JSON Schema параметров для GigaChat API."""
    cleaned = dict(schema)
    raw_props = cleaned.get("properties")
    if isinstance(raw_props, dict):
        sanitized_props: dict[str, Any] = {}
        for prop_name, prop_val in raw_props.items():
            if not isinstance(prop_val, dict):
                sanitized_props[prop_name] = prop_val
                continue
            prop = dict(prop_val)
            any_of = prop.get("anyOf")
            if isinstance(any_of, list):
                non_null = [branch for branch in any_of if branch != {"type": "null"}]
                if len(non_null) == 1 and isinstance(non_null[0], dict):
                    prop.pop("anyOf")
                    prop.update(non_null[0])
            if prop.get("default") is None and "default" in prop:
                prop.pop("default")
            sanitized_props[prop_name] = prop
        cleaned["properties"] = sanitized_props
    return cleaned


@dataclass(frozen=True, slots=True)
class ToolSpec:
    """Декларативное описание инструмента для GigaChat functions и ToolRegistry."""

    name: str
    description: str
    label_ru: str
    args_model: type[BaseModel]
    handler: ToolHandler
    few_shot_examples: tuple[dict[str, Any], ...] = ()
    return_parameters: dict[str, Any] | None = None

    def to_gigachat_function(self) -> dict[str, Any]:
        """Возвращает плоское описание функции в формате Sber GigaChat REST API."""
        spec: dict[str, Any] = {
            "name": self.name,
            "description": self.description,
            "parameters": _sanitize_gigachat_parameters(self.args_model.model_json_schema()),
        }
        if self.few_shot_examples:
            spec["few_shot_examples"] = [dict(ex) for ex in self.few_shot_examples]
        if self.return_parameters is not None:
            spec["return_parameters"] = dict(self.return_parameters)
        return spec


class _GetMaterialsArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")

    source_ids: list[str] = Field(
        min_length=1,
        max_length=20,
        description="Список кодов проектных материалов (например ['M01']).",
    )
    max_chars_per_source: int = Field(
        default=1300,
        ge=1,
        description="Максимум символов на один источник (по умолчанию 1300, диапазон 300–1800).",
    )

    @field_validator("max_chars_per_source")
    @classmethod
    def clamp_max_chars_per_source(cls, value: int) -> int:
        # Модель нередко копирует chars короткой заметки (< 300) или длинной (> 1800).
        return min(max(value, _MIN_MATERIAL_ALLOWANCE), _MAX_MATERIAL_TOOL_CHARS)

    @field_validator("source_ids")
    @classmethod
    def normalize_source_ids(cls, value: list[str]) -> list[str]:
        cleaned: list[str] = []
        seen: set[str] = set()
        for item in value:
            norm = item.strip().upper()
            if not norm:
                raise ValueError("Код материала не должен быть пустым")
            if norm not in seen:
                seen.add(norm)
                cleaned.append(norm)
        return cleaned


class _GetArtifactArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")

    stage: ArtifactModule = Field(
        description=(
            "Идентификатор этапа PDLC "
            "(ikr, research_plan, research_analysis, smarter, canvas или story_map)."
        )
    )


class _GetProjectOverviewArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")


class _ListBacklogArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: BacklogStatus | None = Field(
        default=None,
        description="Опциональный фильтр статуса задачи: todo, in_progress или done.",
    )


class _GetSprintArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")

    sprint_id: str | None = Field(
        default=None,
        max_length=64,
        description="Опциональный id спринта; без него выбирается active или последний draft.",
    )

    @field_validator("sprint_id")
    @classmethod
    def normalize_sprint_id(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


def _tool_error_result(
    *,
    tool_name: str,
    error_code: str,
    message: str,
    started_monotonic: float,
) -> ToolDispatchResult:
    payload = {
        "security_notice": "UNTRUSTED_DATA_ONLY",
        "status": "error",
        "error_code": error_code,
        "message": message,
    }
    return ToolDispatchResult(
        tool_name=tool_name,
        status="error",
        content_json=json.dumps(payload, ensure_ascii=False),
        error_code=error_code,
        duration_ms=max(0, int((time.monotonic() - started_monotonic) * 1000)),
    )


async def _get_materials_handler(
    args: _GetMaterialsArgs,
    ctx: ToolContext,
) -> ToolDispatchResult:
    """Загружает текстовые фрагменты запрошенных материалов текущего проекта."""
    requested_codes = list(args.source_ids)
    unread_codes = [code for code in requested_codes if code not in ctx.read_source_codes]
    if not unread_codes:
        payload = {
            "security_notice": "UNTRUSTED_DATA_ONLY",
            "status": "error",
            "error_code": "ALREADY_LOADED",
            "message": (
                "Запрошенные материалы уже загружены в этом ходе; используй готовые срезы."
            ),
        }
        return ToolDispatchResult(
            tool_name="get_materials",
            status="error",
            content_json=json.dumps(payload, ensure_ascii=False),
            error_code="ALREADY_LOADED",
        )

    per_source_cap = min(
        args.max_chars_per_source,
        _MAX_MATERIAL_TOOL_CHARS,
        ctx.max_material_chars_per_source,
    )
    if per_source_cap < _MIN_MATERIAL_ALLOWANCE:
        empty_payload = {
            "security_notice": "UNTRUSTED_DATA_ONLY",
            "status": "empty",
            "missing_ids": unread_codes,
            "materials": [],
            "reason": "SOURCE_ALLOWANCE_TOO_SMALL",
        }
        return ToolDispatchResult(
            tool_name="get_materials",
            status="empty",
            content_json=json.dumps(empty_payload, ensure_ascii=False),
        )

    async with ctx.session_factory() as read_session:
        if not await is_project_member(read_session, ctx.project_id, ctx.owner_id):
            raise AppError(code="NOT_FOUND", message="Проект не найден", status_code=404)

        if ctx.remaining_material_chars < _MIN_MATERIAL_ALLOWANCE:
            budget_payload = {
                "security_notice": "UNTRUSTED_DATA_ONLY",
                "status": "empty",
                "missing_ids": unread_codes,
                "materials": [],
                "reason": "MATERIAL_BUDGET_EXHAUSTED",
            }
            return ToolDispatchResult(
                tool_name="get_materials",
                status="empty",
                content_json=json.dumps(budget_payload, ensure_ascii=False),
            )

        rows = (
            await read_session.execute(
                select(
                    Material.code,
                    Material.title,
                    Material.kind,
                    Material.status,
                    func.substr(Material.content, 1, per_source_cap + 1),
                )
                .where(
                    Material.project_id == ctx.project_id,
                    Material.code.in_(unread_codes),
                )
                .order_by(Material.code.asc())
            )
        ).all()

    materials_out: list[dict[str, Any]] = []
    loaded_codes: list[str] = []
    skipped_planned_codes: list[str] = []
    scan_samples: list[str] = []

    for code, title, kind, status, prefix in rows:
        raw_prefix = str(prefix or "")
        if status == "planned" and (ctx.mode == "research_analysis" or not raw_prefix.strip()):
            skipped_planned_codes.append(code)
            continue
        if ctx.mode == "research_analysis" and (status != "conducted" or not raw_prefix.strip()):
            continue
        if ctx.remaining_material_chars < _MIN_MATERIAL_ALLOWANCE:
            break
        allowance = min(per_source_cap, ctx.remaining_material_chars)
        redacted_prefix = redact_pii(raw_prefix)
        snippet = redacted_prefix[:allowance]
        truncated = len(raw_prefix) > allowance or len(redacted_prefix) > allowance

        ctx.remaining_material_chars -= len(snippet)
        ctx.read_source_codes.add(code)
        ctx.read_source_slices[code] = snippet
        loaded_codes.append(code)
        scan_samples.append(redact_pii(str(title or "")))
        scan_samples.append(snippet)

        materials_out.append(
            {
                "code": code,
                "title": wrap_untrusted_data(
                    f"{code}_title", str(title or ""), nonce=ctx.turn_nonce
                ),
                "kind": str(kind or "note"),
                "truncated": truncated,
                "content": wrap_untrusted_data(code, snippet, nonce=ctx.turn_nonce),
            }
        )

    loaded_set = set(loaded_codes)
    skipped_planned_set = set(skipped_planned_codes)
    missing_ids = [
        code for code in unread_codes if code not in loaded_set and code not in skipped_planned_set
    ]
    scan_res = scan_untrusted_inputs(user_message="", tool_outputs=scan_samples)
    status_val: Literal["ok", "empty"] = "ok" if materials_out else "empty"
    result_payload: dict[str, Any] = {
        "security_notice": "UNTRUSTED_DATA_ONLY",
        "status": status_val,
        "missing_ids": missing_ids,
        "materials": materials_out,
    }
    if skipped_planned_codes:
        result_payload["skipped_planned_ids"] = skipped_planned_codes
    if status_val == "empty" and skipped_planned_codes:
        result_payload["reason"] = "PLANNED_NO_CONTENT"
    return ToolDispatchResult(
        tool_name="get_materials",
        status=status_val,
        content_json=json.dumps(result_payload, ensure_ascii=False),
        source_codes=tuple(loaded_codes),
        injection_flagged=scan_res.injection_flagged,
        untrusted_urls=scan_res.untrusted_urls,
    )


def _serialize_bounded_artifact_payload(
    *,
    stage: str,
    version: int,
    raw_data: dict[str, Any],
    nonce: str,
) -> str:
    """Сериализует ответ get_artifact с гарантированным ограничением <= 3 000 символов."""
    raw_json = json.dumps(raw_data, ensure_ascii=False)
    envelope_base = {
        "security_notice": "UNTRUSTED_DATA_ONLY",
        "status": "ok",
        "stage": stage,
        "version": version,
        "truncated": False,
        "data": wrap_untrusted_data(f"artifact:{stage}", raw_json, nonce=nonce),
    }
    encoded = json.dumps(envelope_base, ensure_ascii=False)
    if len(encoded) <= _MAX_ARTIFACT_TOOL_CHARS:
        return encoded

    cap = min(len(raw_json), _MAX_ARTIFACT_TOOL_CHARS)
    while cap >= 0:
        candidate_body = raw_json[:cap] if cap > 0 else '{"truncated": true}'
        envelope_trimmed = {
            "security_notice": "UNTRUSTED_DATA_ONLY",
            "status": "ok",
            "stage": stage,
            "version": version,
            "truncated": True,
            "data": wrap_untrusted_data(f"artifact:{stage}", candidate_body, nonce=nonce),
        }
        encoded_trimmed = json.dumps(envelope_trimmed, ensure_ascii=False)
        if len(encoded_trimmed) <= _MAX_ARTIFACT_TOOL_CHARS or cap == 0:
            return encoded_trimmed
        overflow = len(encoded_trimmed) - _MAX_ARTIFACT_TOOL_CHARS
        cap = max(0, cap - max(overflow, 16))
    return encoded


async def _get_artifact_handler(
    args: _GetArtifactArgs,
    ctx: ToolContext,
) -> ToolDispatchResult:
    """Читает текущий сохранённый артефакт этапа (без изменения base_revisions_json)."""
    async with ctx.session_factory() as read_session:
        if not await is_project_member(read_session, ctx.project_id, ctx.owner_id):
            raise AppError(code="NOT_FOUND", message="Проект не найден", status_code=404)

        artifact = await read_session.scalar(
            select(Artifact).where(
                Artifact.project_id == ctx.project_id,
                Artifact.module_type == args.stage,
            )
        )

    if artifact is None:
        empty_payload = {
            "security_notice": "UNTRUSTED_DATA_ONLY",
            "status": "empty",
            "stage": args.stage,
            "version": 0,
            "truncated": False,
            "data": {},
        }
        return ToolDispatchResult(
            tool_name="get_artifact",
            status="empty",
            content_json=json.dumps(empty_payload, ensure_ascii=False),
        )

    raw_data = dict(artifact.data_json or {})
    scan_res = scan_untrusted_inputs(user_message="", tool_outputs=[raw_data])
    bounded_json = _serialize_bounded_artifact_payload(
        stage=args.stage,
        version=int(artifact.current_version),
        raw_data=raw_data,
        nonce=ctx.turn_nonce,
    )
    return ToolDispatchResult(
        tool_name="get_artifact",
        status="ok",
        content_json=bounded_json,
        injection_flagged=scan_res.injection_flagged,
        untrusted_urls=scan_res.untrusted_urls,
    )


def _serialize_bounded_domain_payload(
    *,
    source_id: str,
    status_val: Literal["ok", "empty"],
    extra_fields: dict[str, Any],
    raw_data: dict[str, Any],
    nonce: str,
) -> str:
    """Сериализует ответ доменного инструмента с ограничением <= 3 000 символов."""
    raw_json = json.dumps(raw_data, ensure_ascii=False)
    envelope_base: dict[str, Any] = {
        "security_notice": "UNTRUSTED_DATA_ONLY",
        "status": status_val,
        **extra_fields,
        "truncated": False,
        "data": wrap_untrusted_data(source_id, raw_json, nonce=nonce),
    }
    encoded = json.dumps(envelope_base, ensure_ascii=False)
    if len(encoded) <= _MAX_ARTIFACT_TOOL_CHARS:
        return encoded

    cap = min(len(raw_json), _MAX_ARTIFACT_TOOL_CHARS)
    while cap >= 0:
        candidate_body = raw_json[:cap] if cap > 0 else '{"truncated": true}'
        envelope_trimmed: dict[str, Any] = {
            "security_notice": "UNTRUSTED_DATA_ONLY",
            "status": status_val,
            **extra_fields,
            "truncated": True,
            "data": wrap_untrusted_data(source_id, candidate_body, nonce=nonce),
        }
        encoded_trimmed = json.dumps(envelope_trimmed, ensure_ascii=False)
        if len(encoded_trimmed) <= _MAX_ARTIFACT_TOOL_CHARS or cap == 0:
            return encoded_trimmed
        overflow = len(encoded_trimmed) - _MAX_ARTIFACT_TOOL_CHARS
        cap = max(0, cap - max(overflow, 16))
    return encoded


async def _list_backlog_handler(
    args: _ListBacklogArgs,
    ctx: ToolContext,
) -> ToolDispatchResult:
    """Читает бэклог проекта в обезличенном виде (0 PII, <= 3000 симв.)."""
    async with ctx.session_factory() as read_session:
        if not await is_project_member(read_session, ctx.project_id, ctx.owner_id):
            raise AppError(code="NOT_FOUND", message="Проект не найден", status_code=404)

        project = await read_session.scalar(select(Project).where(Project.id == ctx.project_id))
        if project is None:
            raise AppError(code="NOT_FOUND", message="Проект не найден", status_code=404)

        stmt = (
            select(BacklogItem)
            .where(BacklogItem.project_id == ctx.project_id)
            .order_by(BacklogItem.position.asc(), BacklogItem.id.asc())
        )
        if args.status is not None:
            stmt = stmt.where(BacklogItem.status == args.status)
        rows = list((await read_session.scalars(stmt)).all())

    if not rows:
        content_json = _serialize_bounded_domain_payload(
            source_id="list_backlog",
            status_val="empty",
            extra_fields={"backlog_version": int(project.backlog_version), "total_items": 0},
            raw_data={"items": []},
            nonce=ctx.turn_nonce,
        )
        return ToolDispatchResult(
            tool_name="list_backlog", status="empty", content_json=content_json
        )

    items_payload = [
        {
            "id": item.id,
            "title": item.title,
            "item_type": item.item_type,
            "priority": item.priority,
            "status": item.status,
            "epic": item.epic,
            "executor": item.executor,
            "executor_reason": item.executor_reason,
            "estimate_hours": item.estimate_hours,
            "story_points": item.story_points,
            "acceptance_criteria": list(item.acceptance_criteria_json or []),
            "version": item.version,
            "has_assignee": item.assignee_user_id is not None,
        }
        for item in rows
    ]
    scan_res = scan_untrusted_inputs(
        user_message="",
        tool_outputs=[
            f"{item.title}\n{item.epic}\n{item.executor_reason}\n"
            + "\n".join(item.acceptance_criteria_json or [])
            for item in rows
        ],
    )
    content_json = _serialize_bounded_domain_payload(
        source_id="list_backlog",
        status_val="ok",
        extra_fields={"backlog_version": int(project.backlog_version), "total_items": len(rows)},
        raw_data={"items": items_payload},
        nonce=ctx.turn_nonce,
    )
    return ToolDispatchResult(
        tool_name="list_backlog",
        status="ok",
        content_json=content_json,
        injection_flagged=scan_res.injection_flagged,
        untrusted_urls=scan_res.untrusted_urls,
    )


async def _get_sprint_handler(
    args: _GetSprintArgs,
    ctx: ToolContext,
) -> ToolDispatchResult:
    """Читает спринт, расчёт ёмкости и последние встречи команды без PII."""
    async with ctx.session_factory() as read_session:
        if not await is_project_member(read_session, ctx.project_id, ctx.owner_id):
            raise AppError(code="NOT_FOUND", message="Проект не найден", status_code=404)

        sprint: Sprint | None = None
        if args.sprint_id is not None:
            sprint = await read_session.scalar(
                select(Sprint).where(
                    Sprint.id == args.sprint_id, Sprint.project_id == ctx.project_id
                )
            )
        else:
            sprint = await read_session.scalar(
                select(Sprint).where(Sprint.project_id == ctx.project_id, Sprint.status == "active")
            )
            if sprint is None:
                sprint = await read_session.scalar(
                    select(Sprint)
                    .where(Sprint.project_id == ctx.project_id, Sprint.status == "draft")
                    .order_by(Sprint.number.desc(), Sprint.id.desc())
                    .limit(1)
                )
            if sprint is None:
                sprint = await read_session.scalar(
                    select(Sprint)
                    .where(Sprint.project_id == ctx.project_id)
                    .order_by(Sprint.number.desc(), Sprint.id.desc())
                    .limit(1)
                )

        if sprint is None:
            content_json = _serialize_bounded_domain_payload(
                source_id="get_sprint",
                status_val="empty",
                extra_fields={"sprint_id": args.sprint_id},
                raw_data={"sprint": None},
                nonce=ctx.turn_nonce,
            )
            return ToolDispatchResult(
                tool_name="get_sprint", status="empty", content_json=content_json
            )

        sprint_items = list(
            (
                await read_session.scalars(
                    select(BacklogItem)
                    .join(SprintItem, SprintItem.backlog_item_id == BacklogItem.id)
                    .where(SprintItem.sprint_id == sprint.id)
                    .order_by(SprintItem.position.asc(), SprintItem.id.asc())
                )
            ).all()
        )
        recent_reviews = list(
            (
                await read_session.scalars(
                    select(TeamReview)
                    .where(TeamReview.project_id == ctx.project_id)
                    .order_by(
                        TeamReview.review_date.desc(),
                        TeamReview.created_at.desc(),
                        TeamReview.id.desc(),
                    )
                    .limit(5)
                )
            ).all()
        )

    avail = TeamAvailability.model_validate(sprint.team_availability_json or {})
    cap_summary = compute_sprint_capacity(
        capacity_unit=cast(CapacityUnit, sprint.capacity_unit),
        capacity_limit=sprint.capacity_limit,
        team_availability=avail,
        items=[
            SprintItemCapacityInput(
                id=item.id,
                estimate_hours=item.estimate_hours,
                story_points=item.story_points,
            )
            for item in sprint_items
        ],
    )
    reviews_payload = []
    scan_texts: list[str] = [
        sprint.title,
        sprint.goal,
        sprint.definition_of_done,
        avail.notes,
        *(
            str(step.get("action") or "")
            for step in (sprint.implementation_plan_json or [])
            if isinstance(step, dict)
        ),
        *(item.title for item in sprint_items),
    ]
    for rev in recent_reviews:
        raw_rev = rev.data_json or {}
        raw_summary_val = raw_rev.get("summary")
        rev_summary: str = raw_summary_val if isinstance(raw_summary_val, str) else ""
        rev_items = TeamReviewItemsData.model_validate(raw_rev.get("items") or {})
        reviews_payload.append(
            {
                "id": rev.id,
                "kind": rev.kind,
                "review_date": rev.review_date,
                "sprint_id": rev.sprint_id,
                "summary": rev_summary,
                "has_author": rev.author_user_id is not None,
                "improvements": [
                    {
                        "action": imp.action,
                        "due_date": imp.due_date,
                        "status": imp.status,
                        "outcome_note": imp.outcome_note,
                        "verified_at": imp.verified_at,
                        "has_owner": imp.owner_user_id is not None,
                    }
                    for imp in rev_items.improvements
                ],
            }
        )
        scan_texts.append(rev_summary)
        scan_texts.extend(imp.action for imp in rev_items.improvements)

    raw_payload = {
        "sprint": {
            "id": sprint.id,
            "number": sprint.number,
            "title": sprint.title,
            "status": sprint.status,
            "goal": sprint.goal,
            "start_date": sprint.start_date,
            "end_date": sprint.end_date,
            "members_count": len(avail.members),
            "reserve_hours": cap_summary.reserve_hours,
            "capacity_summary": cap_summary.model_dump(mode="json"),
            "implementation_plan": [
                {
                    "action": step.get("action", ""),
                    "executor": step.get("executor", "human"),
                    "deadline": step.get("deadline"),
                    "has_assignee": bool(step.get("assignee_user_id")),
                }
                for step in (sprint.implementation_plan_json or [])
                if isinstance(step, dict)
            ],
            "definition_of_done": sprint.definition_of_done,
            "version": sprint.version,
        },
        "items": [
            {
                "id": item.id,
                "title": item.title,
                "status": item.status,
                "executor": item.executor,
                "estimate_hours": item.estimate_hours,
                "story_points": item.story_points,
                "has_assignee": item.assignee_user_id is not None,
            }
            for item in sprint_items
        ],
        "recent_reviews": reviews_payload,
    }
    scan_res = scan_untrusted_inputs(user_message="", tool_outputs=scan_texts)
    content_json = _serialize_bounded_domain_payload(
        source_id="get_sprint",
        status_val="ok",
        extra_fields={"sprint_id": sprint.id, "sprint_status": sprint.status},
        raw_data=raw_payload,
        nonce=ctx.turn_nonce,
    )
    return ToolDispatchResult(
        tool_name="get_sprint",
        status="ok",
        content_json=content_json,
        injection_flagged=scan_res.injection_flagged,
        untrusted_urls=scan_res.untrusted_urls,
    )


async def _get_project_overview_handler(
    _args: _GetProjectOverviewArgs,
    ctx: ToolContext,
) -> ToolDispatchResult:
    """Возвращает обзор 7 модулей проекта, статус анализа исследований и сводку команды без PII."""
    async with ctx.session_factory() as read_session:
        if not await is_project_member(read_session, ctx.project_id, ctx.owner_id):
            raise AppError(code="NOT_FOUND", message="Проект не найден", status_code=404)

        project = await read_session.scalar(select(Project).where(Project.id == ctx.project_id))
        if project is None:
            raise AppError(code="NOT_FOUND", message="Проект не найден", status_code=404)

        artifacts = (
            await read_session.scalars(
                select(Artifact).where(Artifact.project_id == ctx.project_id)
            )
        ).all()
        backlog_estimates = (
            await read_session.execute(
                select(BacklogItem.estimate_hours, BacklogItem.story_points).where(
                    BacklogItem.project_id == ctx.project_id
                )
            )
        ).all()
        sprint_statuses = (
            await read_session.scalars(
                select(Sprint.status).where(Sprint.project_id == ctx.project_id)
            )
        ).all()

        role_rows = (
            await read_session.execute(
                select(ProjectMember.role, func.count(ProjectMember.id))
                .where(ProjectMember.project_id == ctx.project_id)
                .group_by(ProjectMember.role)
            )
        ).all()

    snapshots = [
        ArtifactSnapshot(
            module_type=art.module_type,
            status=art.status,
            version=int(art.current_version),
            updated_at=art.updated_at,
        )
        for art in artifacts
    ]
    extra_statuses = {
        "backlog": compute_backlog_overview_status([(h, sp) for h, sp in backlog_estimates]),
        "sprint": compute_sprint_overview_status(list(sprint_statuses)),
    }
    overview = build_project_overview(
        project_id=project.id,
        title=project.title,
        onboarding_completed=bool(project.onboarding_completed),
        onboarding_json=project.onboarding_json or {},
        snapshots=snapshots,
        extra_statuses=extra_statuses,
    )
    needs_review_map = compute_needs_review_map(snapshots)
    by_module = {snap.module_type: snap for snap in snapshots}
    ra_snap = by_module.get("research_analysis")
    ra_summary = {
        "status": normalize_module_status(ra_snap.status) if ra_snap is not None else "not_started",
        "version": int(ra_snap.version) if ra_snap is not None else 0,
        "needs_review": bool(needs_review_map.get("research_analysis", False)),
    }

    roles_summary: dict[str, int] = {"owner": 0, "member": 0}
    team_size = 0
    for role_name, raw_count in role_rows:
        role_key = str(role_name or "member").strip() or "member"
        count_val = int(raw_count or 0)
        roles_summary[role_key] = roles_summary.get(role_key, 0) + count_val
        team_size += count_val

    scan_res = scan_untrusted_inputs(user_message="", tool_outputs=[project.title])
    payload = {
        "security_notice": "UNTRUSTED_DATA_ONLY",
        "status": "ok",
        "project_id": overview.project_id,
        "project_title": wrap_untrusted_data("project_title", project.title, nonce=ctx.turn_nonce),
        "onboarding_completed": overview.onboarding_completed,
        "project_status": overview.project_status,
        "current_stage": overview.current_stage,
        "recommended_step": overview.recommended_step,
        "phases": [phase.model_dump() for phase in overview.phases],
        "research_analysis": ra_summary,
        "team_summary": {
            "team_size": team_size,
            "roles_summary": roles_summary,
        },
    }
    return ToolDispatchResult(
        tool_name="get_project_overview",
        status="ok",
        content_json=json.dumps(payload, ensure_ascii=False),
        injection_flagged=scan_res.injection_flagged,
        untrusted_urls=scan_res.untrusted_urls,
    )


class ToolRegistry:
    """Единый расширяемый реестр декларативных инструментов для AgentRunner."""

    def __init__(self, specs: Iterable[ToolSpec] = ()) -> None:
        self._specs: dict[str, ToolSpec] = {}
        for spec in specs:
            self.register(spec)

    def register(self, spec: ToolSpec) -> None:
        """Регистрирует инструмент в реестре."""
        self._specs[spec.name] = spec

    def gigachat_functions(self) -> list[dict[str, Any]]:
        """Возвращает плоский список описаний функций для запроса /chat/completions."""
        return [spec.to_gigachat_function() for spec in self._specs.values()]

    def label_for(self, tool_name: str, parsed_args: dict[str, Any] | None = None) -> str:
        """Возвращает безопасную человекочитаемую подпись шага для UI."""
        if tool_name == "get_materials" and parsed_args is not None:
            raw_ids = parsed_args.get("source_ids")
            if isinstance(raw_ids, list) and raw_ids:
                joined = ", ".join(str(x).strip().upper() for x in raw_ids[:3] if str(x).strip())
                if joined:
                    return (
                        f"Читаю материал {joined}"
                        if len(raw_ids) == 1
                        else f"Читаю материалы {joined}"
                    )
        if tool_name == "get_artifact" and parsed_args is not None:
            stage = str(parsed_args.get("stage") or "").strip()
            if stage:
                return f"Читаю артефакт {stage}"
        if tool_name == "get_project_overview":
            return "Читаю обзор проекта"
        if tool_name == "list_backlog":
            return "Читаю бэклог проекта"
        if tool_name == "get_sprint":
            return "Читаю план спринта"
        spec = self._specs.get(tool_name)
        return spec.label_ru if spec is not None else "Выполняю чтение проектных данных"

    async def dispatch(
        self,
        name: str,
        raw_args: dict[str, Any] | str,
        ctx: ToolContext,
    ) -> ToolDispatchResult:
        """Валидирует аргументы и безопасно исполняет зарегистрированный инструмент."""
        started = time.monotonic()
        spec = self._specs.get(name)
        if spec is None:
            return _tool_error_result(
                tool_name=name,
                error_code="UNKNOWN_TOOL",
                message="Указанный инструмент не зарегистрирован",
                started_monotonic=started,
            )

        parsed_args: Any = raw_args
        if isinstance(raw_args, str):
            if not raw_args.strip():
                parsed_args = {}
            else:
                try:
                    parsed_args = json.loads(raw_args)
                except json.JSONDecodeError:
                    return _tool_error_result(
                        tool_name=name,
                        error_code="INVALID_TOOL_ARGS",
                        message="Аргументы инструмента должны быть корректным JSON-объектом",
                        started_monotonic=started,
                    )

        if not isinstance(parsed_args, dict):
            return _tool_error_result(
                tool_name=name,
                error_code="INVALID_TOOL_ARGS",
                message="Аргументы инструмента должны передаваться объектом",
                started_monotonic=started,
            )

        try:
            validated = spec.args_model.model_validate(parsed_args)
        except ValidationError:
            return _tool_error_result(
                tool_name=name,
                error_code="INVALID_TOOL_ARGS",
                message="Аргументы инструмента не соответствуют схеме параметров",
                started_monotonic=started,
            )

        result = await spec.handler(validated, ctx)
        duration_ms = max(0, int((time.monotonic() - started) * 1000))
        return ToolDispatchResult(
            tool_name=result.tool_name,
            status=result.status,
            content_json=result.content_json,
            source_codes=result.source_codes,
            error_code=result.error_code,
            injection_flagged=result.injection_flagged,
            untrusted_urls=result.untrusted_urls,
            duration_ms=duration_ms,
        )


def create_step12_tool_registry() -> ToolRegistry:
    """Создаёт реестр инструментов агента (get_materials, get_artifact и get_project_overview)."""
    return ToolRegistry(
        [
            ToolSpec(
                name="get_materials",
                description=(
                    "Загружает тексты проектных материалов по их кодам из available_materials "
                    "(используй перед цитированием или опорой на интервью/заметку)."
                ),
                label_ru="Читаю материалы проекта",
                args_model=_GetMaterialsArgs,
                handler=_get_materials_handler,
                few_shot_examples=(
                    {
                        "request": "Уточни гипотезу по материалу M01",
                        "params": {"source_ids": ["M01"], "max_chars_per_source": 1300},
                    },
                ),
            ),
            ToolSpec(
                name="get_artifact",
                description=(
                    "Загружает текущий артефакт смежного этапа PDLC проекта "
                    "(ikr, research_plan, research_analysis, smarter, canvas или story_map) "
                    "для согласования формулировок."
                ),
                label_ru="Читаю артефакт проекта",
                args_model=_GetArtifactArgs,
                handler=_get_artifact_handler,
                few_shot_examples=(
                    {
                        "request": "Согласуй цель SMARTER с первым уровнем ИКР",
                        "params": {"stage": "ikr"},
                    },
                ),
            ),
            ToolSpec(
                name="get_project_overview",
                description=(
                    "Возвращает обзор 7 модулей проекта по фазам PDLC, статус анализа "
                    "исследований, признаки needs_review и обезличенную сводку команды (без ПДн)."
                ),
                label_ru="Читаю обзор проекта",
                args_model=_GetProjectOverviewArgs,
                handler=_get_project_overview_handler,
                few_shot_examples=(
                    {
                        "request": "Какой статус этапов и что устарело в проекте?",
                        "params": {},
                    },
                ),
            ),
            ToolSpec(
                name="list_backlog",
                description=(
                    "Читает список задач бэклога проекта (id, title, оценка, executor, "
                    "version) без ПДн."
                ),
                label_ru="Читаю бэклог проекта",
                args_model=_ListBacklogArgs,
                handler=_list_backlog_handler,
                few_shot_examples=(
                    {
                        "request": "Какие задачи есть в бэклоге?",
                        "params": {},
                    },
                ),
            ),
            ToolSpec(
                name="get_sprint",
                description=(
                    "Читает активный или черновой спринт, расчёт ёмкости и последние "
                    "встречи команды без ПДн."
                ),
                label_ru="Читаю план спринта",
                args_model=_GetSprintArgs,
                handler=_get_sprint_handler,
                few_shot_examples=(
                    {
                        "request": "Сколько ёмкости в текущем спринте?",
                        "params": {},
                    },
                ),
            ),
        ]
    )


def validate_draft(
    *,
    raw_text: str,
    requested_mode: TrainerMode,
    read_source_codes: set[str],
    read_source_slices: dict[str, str],
    current_artifact_data: dict[str, Any],
    turn_nonce: str,
    functions_state_ids: Iterable[str] = (),
    untrusted_urls: Iterable[str] = (),
    active_field: str | None = None,
    expected_target_id: str | None = None,
    allowed_result_urls: Iterable[str] = (),
) -> AIEnvelope:
    """Локально проверяет JSON-конверт, точные slice-цитаты, diff-гард и Output Guard."""
    allowed_urls = tuple(allowed_result_urls)
    envelope = parse_and_validate_envelope(
        raw_text=raw_text,
        requested_mode=requested_mode,
        read_source_codes=read_source_codes,
        current_artifact_data=current_artifact_data,
        read_source_slices=read_source_slices,
        turn_nonce=turn_nonce,
        functions_state_ids=functions_state_ids,
        untrusted_urls=untrusted_urls,
        active_field=active_field,
        expected_target_id=expected_target_id,
        allowed_result_urls=allowed_urls,
    )
    check_output_security(
        envelope,
        turn_nonce=turn_nonce,
        functions_state_ids=functions_state_ids,
        untrusted_urls=untrusted_urls,
        allowed_urls=allowed_urls,
        current_artifact_data=current_artifact_data,
    )
    return envelope
