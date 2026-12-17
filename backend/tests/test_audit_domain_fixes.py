"""TDD-тесты аудита домена (P2-DB-1..6, P2-Deploy-3) без изменений схемы БД."""

from __future__ import annotations

from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from fastapi import FastAPI
from httpx import AsyncClient
from pydantic import ValidationError
from sqlalchemy import event, text

from app.core.errors import ErrorResponse
from app.schemas.backlog import BacklogDraftItem
from app.schemas.sprint import SprintDraftPatch
from app.services import backlog as backlog_service
from app.services import dialog as dialog_service
from app.storage.database import begin_immediate
from app.storage.models import AgentRun, AiDraft, BacklogItem, Dialog, Message


def _auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


async def _register_and_create_project(
    client: AsyncClient,
    *,
    email: str,
    title: str = "Проект аудита",
) -> tuple[str, str, str]:
    reg = await client.post(
        "/api/v1/auth/register",
        json={"name": "Владелец", "email": email, "password": "strong-pass-123"},
    )
    assert reg.status_code == 201, reg.text
    reg_data = reg.json()
    token = str(reg_data["access_token"])
    user_id = str(reg_data["user"]["id"])

    proj = await client.post(
        "/api/v1/projects",
        headers=_auth(token),
        json={"title": title},
    )
    assert proj.status_code == 201, proj.text
    return token, user_id, str(proj.json()["id"])


async def test_p2_db_1_backlog_list_consistent_wal_snapshot(
    app: FastAPI,
    client: AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """P2-DB-1: list_backlog_items читает project и items в едином WAL-снимке."""
    token, user_id, project_id = await _register_and_create_project(
        client, email="db1-snapshot@example.com"
    )
    _ = token
    orig_loader = backlog_service._load_project_backlog_items
    injected = False

    async def _interleaved_loader(session: Any, pid: str) -> list[BacklogItem]:
        nonlocal injected
        if not injected:
            injected = True
            async with begin_immediate(app.state.session_factory) as write_session:
                await write_session.execute(
                    text(
                        "UPDATE projects SET backlog_version = backlog_version + 1 WHERE id = :pid"
                    ),
                    {"pid": pid},
                )
                write_session.add(
                    BacklogItem(
                        project_id=pid,
                        title="Конкурентная задача",
                        position=0,
                    )
                )
        return await orig_loader(session, pid)

    monkeypatch.setattr(backlog_service, "_load_project_backlog_items", _interleaved_loader)

    async with app.state.session_factory() as read_session:
        result = await backlog_service.list_backlog_items(read_session, project_id, user_id)

    assert result.backlog_version == 0
    assert len(result.items) == 0


async def test_p2_db_2_completed_sprint_protects_item_estimate_and_delete(
    client: AsyncClient,
) -> None:
    """P2-DB-2: задачи из completed-спринта нельзя удалить или сменить estimate_hours (409)."""
    token, _user_id, project_id = await _register_and_create_project(
        client, email="db2-completed@example.com"
    )
    headers = _auth(token)

    r1 = await client.post(
        f"/api/v1/projects/{project_id}/backlog",
        headers=headers,
        json={"title": "Задача в завершённом спринте", "estimate_hours": 4.0},
    )
    assert r1.status_code == 201, r1.text
    item1 = r1.json()

    r2 = await client.post(
        f"/api/v1/projects/{project_id}/backlog",
        headers=headers,
        json={"title": "Свободная задача", "estimate_hours": 2.0},
    )
    assert r2.status_code == 201, r2.text
    item2 = r2.json()

    sprint_resp = await client.post(
        f"/api/v1/projects/{project_id}/sprints",
        headers=headers,
        json={
            "title": "Спринт 1",
            "capacity_unit": "hours",
            "capacity_limit": 10.0,
            "backlog_item_ids": [item1["id"]],
        },
    )
    assert sprint_resp.status_code == 201, sprint_resp.text
    sprint_id = sprint_resp.json()["id"]

    start_resp = await client.post(
        f"/api/v1/projects/{project_id}/sprints/{sprint_id}/start",
        headers=headers,
    )
    assert start_resp.status_code == 200, start_resp.text

    complete_resp = await client.post(
        f"/api/v1/projects/{project_id}/sprints/{sprint_id}/complete",
        headers=headers,
    )
    assert complete_resp.status_code == 200, complete_resp.text

    # Удаление задачи из completed-спринта -> 409 SPRINT_COMPLETED.
    del_resp = await client.delete(
        f"/api/v1/projects/{project_id}/backlog/{item1['id']}",
        headers=headers,
    )
    assert del_resp.status_code == 409, del_resp.text
    assert ErrorResponse.model_validate(del_resp.json()).error.code == "SPRINT_COMPLETED"

    # Изменение estimate_hours (в т.ч. на null) -> 409 SPRINT_COMPLETED.
    patch_est = await client.patch(
        f"/api/v1/projects/{project_id}/backlog/{item1['id']}",
        headers=headers,
        json={"expected_version": 1, "estimate_hours": 8.0},
    )
    assert patch_est.status_code == 409, patch_est.text
    assert ErrorResponse.model_validate(patch_est.json()).error.code == "SPRINT_COMPLETED"

    patch_null = await client.patch(
        f"/api/v1/projects/{project_id}/backlog/{item1['id']}",
        headers=headers,
        json={"expected_version": 1, "estimate_hours": None},
    )
    assert patch_null.status_code == 409, patch_null.text
    assert ErrorResponse.model_validate(patch_null.json()).error.code == "SPRINT_COMPLETED"

    # Обновление других полей (status/title) с неизменным estimate_hours по-прежнему разрешено.
    patch_title = await client.patch(
        f"/api/v1/projects/{project_id}/backlog/{item1['id']}",
        headers=headers,
        json={"expected_version": 1, "title": "Уточнённый заголовок", "status": "done"},
    )
    assert patch_title.status_code == 200, patch_title.text

    # Свободная задача удаляется штатно.
    del_free = await client.delete(
        f"/api/v1/projects/{project_id}/backlog/{item2['id']}",
        headers=headers,
    )
    assert del_free.status_code == 204


async def test_p2_db_3_estimate_hours_checks_active_and_planned_sprint_capacity(
    client: AsyncClient,
) -> None:
    """P2-DB-3: смена estimate_hours проверяет ёмкость draft/active спринта с limit > 0."""
    token, _user_id, project_id = await _register_and_create_project(
        client, email="db3-capacity@example.com"
    )
    headers = _auth(token)

    a_resp = await client.post(
        f"/api/v1/projects/{project_id}/backlog",
        headers=headers,
        json={"title": "Задача A", "estimate_hours": 4.0, "story_points": 2},
    )
    b_resp = await client.post(
        f"/api/v1/projects/{project_id}/backlog",
        headers=headers,
        json={"title": "Задача B", "estimate_hours": 4.0, "story_points": 2},
    )
    assert a_resp.status_code == 201 and b_resp.status_code == 201
    item_a = a_resp.json()
    item_b = b_resp.json()

    # 1. Планируемый (draft) спринт с capacity_limit = 10.0 часов.
    s_resp = await client.post(
        f"/api/v1/projects/{project_id}/sprints",
        headers=headers,
        json={
            "title": "Спринт 1",
            "capacity_unit": "hours",
            "capacity_limit": 10.0,
            "backlog_item_ids": [item_a["id"], item_b["id"]],
        },
    )
    assert s_resp.status_code == 201, s_resp.text
    sprint_id = s_resp.json()["id"]

    # Превышение в draft-спринте (7 + 4 = 11 > 10) -> 409 SPRINT_CAPACITY_EXCEEDED.
    over_draft = await client.patch(
        f"/api/v1/projects/{project_id}/backlog/{item_a['id']}",
        headers=headers,
        json={"expected_version": 1, "estimate_hours": 7.0},
    )
    assert over_draft.status_code == 409, over_draft.text
    assert ErrorResponse.model_validate(over_draft.json()).error.code == "SPRINT_CAPACITY_EXCEEDED"

    # В пределах лимита (6 + 4 = 10 <= 10) -> 200.
    ok_draft = await client.patch(
        f"/api/v1/projects/{project_id}/backlog/{item_a['id']}",
        headers=headers,
        json={"expected_version": 1, "estimate_hours": 6.0},
    )
    assert ok_draft.status_code == 200, ok_draft.text

    # 2. Запускаем спринт -> active.
    started = await client.post(
        f"/api/v1/projects/{project_id}/sprints/{sprint_id}/start",
        headers=headers,
    )
    assert started.status_code == 200, started.text

    # Превышение в active-спринте (6.5 + 4 = 10.5 > 10) -> 409 SPRINT_CAPACITY_EXCEEDED.
    over_active = await client.patch(
        f"/api/v1/projects/{project_id}/backlog/{item_a['id']}",
        headers=headers,
        json={"expected_version": 2, "estimate_hours": 6.5},
    )
    assert over_active.status_code == 409, over_active.text
    assert ErrorResponse.model_validate(over_active.json()).error.code == "SPRINT_CAPACITY_EXCEEDED"

    # Уменьшение оценки (5 + 4 = 9 <= 10) -> 200.
    ok_active = await client.patch(
        f"/api/v1/projects/{project_id}/backlog/{item_a['id']}",
        headers=headers,
        json={"expected_version": 2, "estimate_hours": 5.0},
    )
    assert ok_active.status_code == 200, ok_active.text


async def test_p2_db_4_versioned_backlog_item_deletion(client: AsyncClient) -> None:
    """P2-DB-4: DELETE /backlog/{item_id} с expected_version возвращает 409 VERSION_CONFLICT."""
    token, _user_id, project_id = await _register_and_create_project(
        client, email="db4-del-ver@example.com"
    )
    headers = _auth(token)

    c1 = await client.post(
        f"/api/v1/projects/{project_id}/backlog",
        headers=headers,
        json={"title": "Версионируемая задача"},
    )
    assert c1.status_code == 201
    item_id = c1.json()["id"]

    patched = await client.patch(
        f"/api/v1/projects/{project_id}/backlog/{item_id}",
        headers=headers,
        json={"expected_version": 1, "title": "Версия 2"},
    )
    assert patched.status_code == 200
    assert patched.json()["version"] == 2

    bad_q = await client.delete(
        f"/api/v1/projects/{project_id}/backlog/{item_id}?expected_version=0",
        headers=headers,
    )
    assert bad_q.status_code == 422

    stale = await client.delete(
        f"/api/v1/projects/{project_id}/backlog/{item_id}?expected_version=1",
        headers=headers,
    )
    assert stale.status_code == 409, stale.text
    assert ErrorResponse.model_validate(stale.json()).error.code == "VERSION_CONFLICT"

    ok_ver = await client.delete(
        f"/api/v1/projects/{project_id}/backlog/{item_id}?expected_version=2",
        headers=headers,
    )
    assert ok_ver.status_code == 204

    # Без expected_version (обратная совместимость) удаление продолжает работать.
    c2 = await client.post(
        f"/api/v1/projects/{project_id}/backlog",
        headers=headers,
        json={"title": "Без expected_version"},
    )
    assert c2.status_code == 201
    ok_compat = await client.delete(
        f"/api/v1/projects/{project_id}/backlog/{c2.json()['id']}",
        headers=headers,
    )
    assert ok_compat.status_code == 204


async def test_p2_db_5_dialog_detail_sql_limit_and_scoped_loads(
    app: FastAPI,
    client: AsyncClient,
) -> None:
    """P2-DB-5: get_dialog_detail применяет SQL ORDER BY DESC LIMIT и фильтрует drafts/runs."""
    _token, user_id, project_id = await _register_and_create_project(
        client, email="db5-dialog@example.com"
    )

    t0 = datetime(2026, 12, 17, 10, 0, tzinfo=UTC)
    dialog_id = "dlg-limit-sql"
    async with begin_immediate(app.state.session_factory) as session:
        session.add(
            Dialog(
                id=dialog_id,
                project_id=project_id,
                module_type="ikr",
                title="Диалог с историей",
                last_activity_at=t0,
            )
        )
        await session.flush()
        for idx in range(1, 6):
            u_id = f"msg-u-{idx}"
            a_id = f"msg-a-{idx}"
            cm_id = f"cm-{idx}"
            session.add(
                Message(
                    id=u_id,
                    dialog_id=dialog_id,
                    author_user_id=user_id,
                    role="user",
                    mode="ikr",
                    content=f"Вопрос {idx}",
                    meta_json={},
                    client_message_id=cm_id,
                    created_at=t0 + timedelta(seconds=idx * 10),
                )
            )
            await session.flush()
            session.add(
                Message(
                    id=a_id,
                    dialog_id=dialog_id,
                    author_user_id=None,
                    role="assistant",
                    mode="ikr",
                    content=f"Ответ {idx}",
                    meta_json={"turn_id": f"turn-{idx}"},
                    reply_to_id=u_id,
                    created_at=t0 + timedelta(seconds=idx * 10 + 1),
                )
            )
            await session.flush()
            session.add(
                AiDraft(
                    id=f"draft-{idx}",
                    project_id=project_id,
                    dialog_id=dialog_id,
                    message_id=a_id,
                    mode="ikr",
                    artifact_type="ikr",
                    target_kind="artifact",
                    draft_scope="full",
                    summary=f"Черновик {idx}",
                    base_revisions_json={"artifact": 0},
                    patch_json={"level_1_self_service": f"Уровень {idx}"},
                    cited_source_ids_json=[],
                    status="pending",
                )
            )
            session.add(
                AgentRun(
                    turn_id=f"turn-{idx}",
                    project_id=project_id,
                    dialog_id=dialog_id,
                    owner_id=user_id,
                    client_message_id=cm_id,
                    attempt_no=1,
                    provider="mock",
                    model_id="mock",
                    prompt_version="v2",
                    status="succeeded",
                    created_at=t0 + timedelta(seconds=idx * 10),
                )
            )

    executed_sql: list[tuple[str, Any]] = []

    def _capture_sql(
        _conn: Any,
        _cursor: Any,
        statement: str,
        parameters: Any,
        _context: Any,
        _executemany: bool,
    ) -> None:
        executed_sql.append((statement, parameters))

    sync_engine = app.state.engine.sync_engine
    event.listen(sync_engine, "before_cursor_execute", _capture_sql)
    try:
        detail = await dialog_service.get_dialog_detail(
            app.state.session_factory,
            project_id,
            user_id,
            dialog_id,
            limit=2,
        )
    finally:
        event.remove(sync_engine, "before_cursor_execute", _capture_sql)

    assert [t.user_message.client_message_id for t in detail.turns] == ["cm-4", "cm-5"]
    assert [
        t.assistant_message.draft.id if t.assistant_message and t.assistant_message.draft else None
        for t in detail.turns
    ] == ["draft-4", "draft-5"]
    assert [t.run_status for t in detail.turns] == ["succeeded", "succeeded"]

    msg_queries = [stmt for stmt, _p in executed_sql if "FROM messages" in stmt]
    assert any("DESC" in stmt and "LIMIT" in stmt for stmt in msg_queries), msg_queries

    draft_queries = [stmt for stmt, _p in executed_sql if "FROM ai_drafts" in stmt]
    assert draft_queries and any("message_id IN" in stmt for stmt in draft_queries), draft_queries

    run_queries = [stmt for stmt, _p in executed_sql if "FROM agent_runs" in stmt]
    assert run_queries and any("client_message_id IN" in stmt for stmt in run_queries), run_queries


async def test_p2_db_6_numeric_fields_array_object_return_422_not_500(
    client: AsyncClient,
) -> None:
    """P2-DB-6: передача [] или {} в числовые поля возвращает 422, а не 500 TypeError."""
    token, user_id, project_id = await _register_and_create_project(
        client, email="db6-num422@example.com"
    )
    headers = _auth(token)

    for bad_val in ([], {}):
        r_bl_hours = await client.post(
            f"/api/v1/projects/{project_id}/backlog",
            headers=headers,
            json={"title": "Плохие часы", "estimate_hours": bad_val},
        )
        assert r_bl_hours.status_code == 422, (bad_val, r_bl_hours.text)

        r_bl_sp = await client.post(
            f"/api/v1/projects/{project_id}/backlog",
            headers=headers,
            json={"title": "Плохие SP", "story_points": bad_val},
        )
        assert r_bl_sp.status_code == 422, (bad_val, r_bl_sp.text)

        r_sp_limit = await client.post(
            f"/api/v1/projects/{project_id}/sprints",
            headers=headers,
            json={"title": "Плохой лимит", "capacity_limit": bad_val},
        )
        assert r_sp_limit.status_code == 422, (bad_val, r_sp_limit.text)

        r_sp_avail = await client.post(
            f"/api/v1/projects/{project_id}/sprints",
            headers=headers,
            json={
                "title": "Плохая доступность",
                "team_availability": {
                    "members": [{"user_id": user_id, "hours": bad_val}],
                    "reserve_hours": bad_val,
                },
            },
        )
        assert r_sp_avail.status_code == 422, (bad_val, r_sp_avail.text)

        with pytest.raises(ValidationError):
            BacklogDraftItem(title="Черновик", estimate_hours=bad_val)  # type: ignore[arg-type]
        with pytest.raises(ValidationError):
            BacklogDraftItem(title="Черновик", story_points=bad_val)  # type: ignore[arg-type]
        with pytest.raises(ValidationError):
            SprintDraftPatch(sprint_title="Спринт", capacity_limit=bad_val)  # type: ignore[arg-type]


async def test_p2_deploy_3_health_checks_core_tables(
    app_client_factory: Callable[..., Any],
) -> None:
    """P2-Deploy-3: /api/v1/health проверяет наличие ключевых таблиц и возвращает 503 без них."""
    async with app_client_factory(db_name="health_schema.sqlite") as (test_app, test_client):
        ok_resp = await test_client.get("/api/v1/health")
        assert ok_resp.status_code == 200

        async with begin_immediate(test_app.state.session_factory) as session:
            await session.execute(text("DROP TABLE sprints"))

        broken_resp = await test_client.get("/api/v1/health")
        assert broken_resp.status_code == 503, broken_resp.text
        parsed = ErrorResponse.model_validate(broken_resp.json())
        assert parsed.error.code
