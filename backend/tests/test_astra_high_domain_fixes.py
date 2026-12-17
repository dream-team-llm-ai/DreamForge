"""TDD-тесты исправлений зоны be-domain (A-P1-3, P1-5, P1-10, P2-9, P2-10, P2-14, P3-1, P3-2)."""

from __future__ import annotations

import sqlite3
from pathlib import Path
from typing import Any

import pytest
from alembic.config import Config
from fastapi import FastAPI
from httpx import AsyncClient
from sqlalchemy import text

from alembic import command
from app.core.errors import AppError, ErrorResponse
from app.schemas.sprint import (
    SprintItemCapacityInput,
    TeamAvailability,
    TeamMemberAvailability,
    compute_sprint_capacity,
)
from app.services import sprint as sprint_service
from app.services.backlog import ensure_sprint_constraints_for_backlog_updates
from app.storage.database import begin_immediate
from app.storage.models import BacklogItem, Sprint
from tests.conftest import ClientOpener

_ALEMBIC_INI = Path(__file__).resolve().parents[1] / "alembic.ini"


def _auth(token: str) -> dict[str, str]:
    """Формирует заголовок Bearer-авторизации."""
    return {"Authorization": f"Bearer {token}"}


async def _register_and_create_project(
    client: AsyncClient,
    *,
    email: str,
    name: str = "Владелец",
    title: str = "Проект тестов",
) -> tuple[str, str, str]:
    """Регистрирует пользователя, создаёт проект и возвращает (token, user_id, project_id)."""
    reg = await client.post(
        "/api/v1/auth/register",
        json={"name": name, "email": email, "password": "strong-pass-123"},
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


async def test_a_p1_3_sprint_constraints_sp_zero_limit_completed_and_batch(
    app: FastAPI,
    client: AsyncClient,
) -> None:
    """A-P1-3: проверяет story_points, capacity_limit==0.0, completed и пакетный пересчёт."""
    token, _owner_id, project_id = await _register_and_create_project(
        client, email="a-p1-3@example.com"
    )
    headers = _auth(token)

    async def _create_item(title: str, hours: float | None, sp: int | None) -> dict[str, object]:
        resp = await client.post(
            f"/api/v1/projects/{project_id}/backlog",
            headers=headers,
            json={"title": title, "estimate_hours": hours, "story_points": sp},
        )
        assert resp.status_code == 201, resp.text
        return dict(resp.json())

    it_done_sp = await _create_item("В завершённом спринте", 2.0, 2)
    it_zero = await _create_item("В спринте с нулевым лимитом", None, None)
    it_sp_a = await _create_item("SP задача A", 2.0, 5)
    it_sp_b = await _create_item("SP задача B", 2.0, 2)

    # 1. Завершённый спринт защищает и story_points (через PATCH и через общий валидатор).
    s_comp_resp = await client.post(
        f"/api/v1/projects/{project_id}/sprints",
        headers=headers,
        json={
            "title": "Завершённый",
            "capacity_unit": "sp",
            "capacity_limit": 5,
            "backlog_item_ids": [it_done_sp["id"]],
        },
    )
    assert s_comp_resp.status_code == 201
    s_comp_id = s_comp_resp.json()["id"]
    assert (
        await client.post(
            f"/api/v1/projects/{project_id}/sprints/{s_comp_id}/start", headers=headers
        )
    ).status_code == 200
    assert (
        await client.post(
            f"/api/v1/projects/{project_id}/sprints/{s_comp_id}/complete", headers=headers
        )
    ).status_code == 200

    patch_done_sp = await client.patch(
        f"/api/v1/projects/{project_id}/backlog/{it_done_sp['id']}",
        headers=headers,
        json={"expected_version": 1, "story_points": 3},
    )
    assert patch_done_sp.status_code == 409, patch_done_sp.text
    assert ErrorResponse.model_validate(patch_done_sp.json()).error.code == "SPRINT_COMPLETED"

    # 2. Спринт с capacity_limit == 0.0 не пропускает оценку > 0 при PATCH.
    s_zero_resp = await client.post(
        f"/api/v1/projects/{project_id}/sprints",
        headers=headers,
        json={
            "title": "Нулевой лимит",
            "capacity_unit": "hours",
            "capacity_limit": 0.0,
            "backlog_item_ids": [it_zero["id"]],
        },
    )
    assert s_zero_resp.status_code == 201
    assert s_zero_resp.json()["capacity_limit"] == 0.0

    patch_zero = await client.patch(
        f"/api/v1/projects/{project_id}/backlog/{it_zero['id']}",
        headers=headers,
        json={"expected_version": 1, "estimate_hours": 1.0},
    )
    assert patch_zero.status_code == 409, patch_zero.text
    assert ErrorResponse.model_validate(patch_zero.json()).error.code == "SPRINT_CAPACITY_EXCEEDED"

    # 3. Спринт в sp проверяется и при PATCH, и при пакетном вызове.
    s_sp_resp = await client.post(
        f"/api/v1/projects/{project_id}/sprints",
        headers=headers,
        json={
            "title": "SP спринт",
            "capacity_unit": "sp",
            "capacity_limit": 7,
            "backlog_item_ids": [it_sp_a["id"], it_sp_b["id"]],
        },
    )
    assert s_sp_resp.status_code == 201

    patch_sp_over = await client.patch(
        f"/api/v1/projects/{project_id}/backlog/{it_sp_b['id']}",
        headers=headers,
        json={"expected_version": 1, "story_points": 3},
    )
    assert patch_sp_over.status_code == 409, patch_sp_over.text
    assert (
        ErrorResponse.model_validate(patch_sp_over.json()).error.code == "SPRINT_CAPACITY_EXCEEDED"
    )

    # 4. Пакет: it_sp_a (5 -> 2) и it_sp_b (2 -> 5) укладывается в 7 SP.
    async with begin_immediate(app.state.session_factory) as session:
        row_a = await session.get(BacklogItem, it_sp_a["id"])
        row_b = await session.get(BacklogItem, it_sp_b["id"])
        assert row_a is not None and row_b is not None

        await ensure_sprint_constraints_for_backlog_updates(
            session,
            [(row_a, 2.0, 2), (row_b, 2.0, 5)],
        )

        with pytest.raises(AppError) as over_exc:
            await ensure_sprint_constraints_for_backlog_updates(
                session,
                [(row_a, 2.0, 4), (row_b, 2.0, 4)],
            )
        assert over_exc.value.code == "SPRINT_CAPACITY_EXCEEDED"
        assert over_exc.value.status_code == 409


def test_a_p3_2_round_half_up_in_sprint_capacity() -> None:
    """A-P3-2: округление в compute_sprint_capacity использует ROUND_HALF_UP (1.125 -> 1.13)."""
    summary = compute_sprint_capacity(
        capacity_unit="hours",
        capacity_limit=None,
        team_availability=TeamAvailability(
            members=[TeamMemberAvailability(user_id="u1", hours=2.125)],
            reserve_hours=1.005,
        ),
        items=[SprintItemCapacityInput(id="b1", estimate_hours=1.125, story_points=None)],
    )
    assert summary.raw_member_hours == 2.13
    assert summary.reserve_hours == 1.01
    assert summary.available_hours == 1.12
    assert summary.planned_total == 1.13
    assert summary.remaining_capacity == -0.01


def test_a_p3_1_members_post_openapi_documents_200(app: FastAPI) -> None:
    """A-P3-1: POST /projects/{project_id}/members документирует 200 и 201 в OpenAPI."""
    schema = app.openapi()
    post_op = schema["paths"]["/api/v1/projects/{project_id}/members"]["post"]
    assert "200" in post_op["responses"]
    assert "201" in post_op["responses"]


async def test_a_p2_9_sprint_reads_use_consistent_wal_snapshot(
    app: FastAPI,
    client: AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A-P2-9: list_sprints и get_sprint_detail читают спринт и задачи из одного WAL-снимка."""
    token, _owner_id, project_id = await _register_and_create_project(
        client, email="a-p2-9@example.com"
    )
    headers = _auth(token)

    b1 = (
        await client.post(
            f"/api/v1/projects/{project_id}/backlog",
            headers=headers,
            json={"title": "Задача 1", "estimate_hours": 3.0},
        )
    ).json()
    b2 = (
        await client.post(
            f"/api/v1/projects/{project_id}/backlog",
            headers=headers,
            json={"title": "Задача 2", "estimate_hours": 5.0},
        )
    ).json()
    sprint = (
        await client.post(
            f"/api/v1/projects/{project_id}/sprints",
            headers=headers,
            json={"title": "Спринт WAL", "backlog_item_ids": [b1["id"]]},
        )
    ).json()
    sprint_id = sprint["id"]

    orig_load_items = sprint_service._load_sprint_items
    injected = False

    async def _interleaved_load_items(session: Any, sid: str) -> list[BacklogItem]:
        nonlocal injected
        if not injected:
            injected = True
            async with begin_immediate(app.state.session_factory) as write_session:
                await write_session.execute(
                    text("UPDATE sprints SET version = version + 1 WHERE id = :sid"),
                    {"sid": sid},
                )
                await write_session.execute(
                    text(
                        "INSERT INTO sprint_items "
                        "(id, sprint_id, backlog_item_id, position, added_at) "
                        "VALUES ('si-race', :sid, :bid, 1, '2026-12-17 12:00:00+00:00')"
                    ),
                    {"sid": sid, "bid": b2["id"]},
                )
        return await orig_load_items(session, sid)

    monkeypatch.setattr(sprint_service, "_load_sprint_items", _interleaved_load_items)

    detail = await sprint_service.get_sprint_detail(
        app.state.session_factory,
        project_id,
        (await client.get("/api/v1/auth/me", headers=headers)).json()["id"],
        sprint_id,
    )
    assert detail.version == 1
    assert [it.id for it in detail.items] == [b1["id"]]


async def test_a_p2_10_sprint_start_and_complete_expected_version(
    client: AsyncClient,
) -> None:
    """A-P2-10: start и complete проверяют query expected_version (409 при расхождении)."""
    token, _owner_id, project_id = await _register_and_create_project(
        client, email="a-p2-10@example.com"
    )
    headers = _auth(token)

    sprint_id = (
        await client.post(
            f"/api/v1/projects/{project_id}/sprints",
            headers=headers,
            json={"title": "Версионируемый спринт"},
        )
    ).json()["id"]

    # Ошибочная expected_version на start -> 409 VERSION_CONFLICT с current_version.
    bad_start = await client.post(
        f"/api/v1/projects/{project_id}/sprints/{sprint_id}/start?expected_version=2",
        headers=headers,
    )
    assert bad_start.status_code == 409, bad_start.text
    err_start = ErrorResponse.model_validate(bad_start.json()).error
    assert err_start.code == "VERSION_CONFLICT"
    assert err_start.details == {"current_version": 1}

    # Корректная expected_version=1 -> 200, version=2.
    ok_start = await client.post(
        f"/api/v1/projects/{project_id}/sprints/{sprint_id}/start?expected_version=1",
        headers=headers,
    )
    assert ok_start.status_code == 200, ok_start.text
    assert ok_start.json()["status"] == "active"
    assert ok_start.json()["version"] == 2

    # Ошибочная expected_version на complete -> 409 VERSION_CONFLICT.
    bad_complete = await client.post(
        f"/api/v1/projects/{project_id}/sprints/{sprint_id}/complete?expected_version=1",
        headers=headers,
    )
    assert bad_complete.status_code == 409, bad_complete.text
    err_comp = ErrorResponse.model_validate(bad_complete.json()).error
    assert err_comp.code == "VERSION_CONFLICT"
    assert err_comp.details == {"current_version": 2}

    # Корректная expected_version=2 -> 200, version=3.
    ok_complete = await client.post(
        f"/api/v1/projects/{project_id}/sprints/{sprint_id}/complete?expected_version=2",
        headers=headers,
    )
    assert ok_complete.status_code == 200, ok_complete.text
    assert ok_complete.json()["status"] == "completed"
    assert ok_complete.json()["version"] == 3


async def test_a_p1_5_member_removal_cleanup_and_historical_refs(
    app: FastAPI,
    client: AsyncClient,
) -> None:
    """A-P1-5: уход участника чистит незавершённые спринты/встречи, не трогая completed."""
    owner_tok, owner_id, project_id = await _register_and_create_project(
        client, email="a-p1-5-owner@example.com"
    )
    headers = _auth(owner_tok)

    reg_member = await client.post(
        "/api/v1/auth/register",
        json={"name": "Участник", "email": "a-p1-5-mem@example.com", "password": "strong-pass-123"},
    )
    assert reg_member.status_code == 201
    member_id = str(reg_member.json()["user"]["id"])
    assert (
        await client.post(
            f"/api/v1/projects/{project_id}/members",
            headers=headers,
            json={"email": "a-p1-5-mem@example.com"},
        )
    ).status_code == 201

    # 1. Completed-спринт и привязанная к нему встреча (должны остаться нетронутыми).
    comp_sprint = (
        await client.post(
            f"/api/v1/projects/{project_id}/sprints",
            headers=headers,
            json={
                "title": "Завершённый",
                "team_availability": {
                    "members": [{"user_id": member_id, "hours": 8.0}],
                    "reserve_hours": 0.0,
                },
                "implementation_plan": [{"action": "Шаг 1", "assignee_user_id": member_id}],
            },
        )
    ).json()
    assert (
        await client.post(
            f"/api/v1/projects/{project_id}/sprints/{comp_sprint['id']}/start", headers=headers
        )
    ).status_code == 200
    assert (
        await client.post(
            f"/api/v1/projects/{project_id}/sprints/{comp_sprint['id']}/complete", headers=headers
        )
    ).status_code == 200

    comp_review = (
        await client.post(
            f"/api/v1/projects/{project_id}/team-reviews",
            headers=headers,
            json={
                "kind": "retro",
                "sprint_id": comp_sprint["id"],
                "summary": "Ретро завершённого спринта",
                "items": {
                    "improvements": [{"action": "Фикс", "owner_user_id": member_id}],
                },
            },
        )
    ).json()

    # 2. Active-спринт и незавершённая встреча (без спринта) + встреча без упоминания member_id.
    active_sprint = (
        await client.post(
            f"/api/v1/projects/{project_id}/sprints",
            headers=headers,
            json={
                "title": "Активный",
                "team_availability": {
                    "members": [
                        {"user_id": owner_id, "hours": 10.0},
                        {"user_id": member_id, "hours": 8.0},
                    ],
                    "reserve_hours": 2.0,
                },
                "implementation_plan": [
                    {"action": "Шаг участника", "assignee_user_id": member_id},
                    {"action": "Шаг владельца", "assignee_user_id": owner_id},
                ],
            },
        )
    ).json()
    assert (
        await client.post(
            f"/api/v1/projects/{project_id}/sprints/{active_sprint['id']}/start", headers=headers
        )
    ).status_code == 200

    untouched_draft_sprint = (
        await client.post(
            f"/api/v1/projects/{project_id}/sprints",
            headers=headers,
            json={"title": "Незатронутый черновик"},
        )
    ).json()

    open_review = (
        await client.post(
            f"/api/v1/projects/{project_id}/team-reviews",
            headers=headers,
            json={
                "kind": "retro",
                "sprint_id": active_sprint["id"],
                "summary": "Открытая встреча",
                "items": {
                    "improvements": [
                        {"action": "Задача ушедшего", "owner_user_id": member_id},
                        {"action": "Задача владельца", "owner_user_id": owner_id},
                    ]
                },
            },
        )
    ).json()

    # Удаляем участника.
    del_resp = await client.delete(
        f"/api/v1/projects/{project_id}/members/{member_id}",
        headers=headers,
    )
    assert del_resp.status_code == 204

    # Незавершённый active-спринт очищен и получил version += 1 (был 2 -> стал 3).
    act_after = (
        await client.get(
            f"/api/v1/projects/{project_id}/sprints/{active_sprint['id']}", headers=headers
        )
    ).json()
    assert act_after["version"] == 3
    assert [m["user_id"] for m in act_after["team_availability"]["members"]] == [owner_id]
    assert act_after["implementation_plan"][0]["assignee_user_id"] is None
    assert act_after["implementation_plan"][1]["assignee_user_id"] == owner_id

    # Незатронутый черновик не менял версию.
    untouched_after = (
        await client.get(
            f"/api/v1/projects/{project_id}/sprints/{untouched_draft_sprint['id']}", headers=headers
        )
    ).json()
    assert untouched_after["version"] == 1

    # Completed-спринт сохранил исторический снимок и версию 3.
    comp_after = (
        await client.get(
            f"/api/v1/projects/{project_id}/sprints/{comp_sprint['id']}", headers=headers
        )
    ).json()
    assert comp_after["version"] == 3
    assert [m["user_id"] for m in comp_after["team_availability"]["members"]] == [member_id]
    assert comp_after["implementation_plan"][0]["assignee_user_id"] == member_id

    # Открытая встреча очищена (version == 2); историческая на completed осталась (version == 1).
    reviews_after = {
        r["id"]: r
        for r in (
            await client.get(f"/api/v1/projects/{project_id}/team-reviews", headers=headers)
        ).json()
    }
    assert reviews_after[open_review["id"]]["version"] == 2
    assert reviews_after[open_review["id"]]["items"]["improvements"][0]["owner_user_id"] is None
    assert reviews_after[open_review["id"]]["items"]["improvements"][1]["owner_user_id"] == owner_id
    assert reviews_after[comp_review["id"]]["version"] == 1
    assert (
        reviews_after[comp_review["id"]]["items"]["improvements"][0]["owner_user_id"] == member_id
    )

    # Неизменённая историческая ссылка на completed-спринте разрешается при правке полей.
    hist_ok = await client.patch(
        f"/api/v1/projects/{project_id}/team-reviews/{comp_review['id']}",
        headers=headers,
        json={
            "expected_version": 1,
            "items": {
                "improvements": [
                    {
                        "action": "Фикс",
                        "owner_user_id": member_id,
                        "status": "done",
                        "outcome_note": "Выполнено до ухода",
                    }
                ]
            },
        },
    )
    assert hist_ok.status_code == 200, hist_ok.text
    assert hist_ok.json()["items"]["improvements"][0]["owner_user_id"] == member_id

    # Новое назначение удалённого участника во встрече по-прежнему отклоняется 422.
    hist_new_bad = await client.patch(
        f"/api/v1/projects/{project_id}/team-reviews/{comp_review['id']}",
        headers=headers,
        json={
            "expected_version": 2,
            "items": {
                "improvements": [
                    {"action": "Фикс", "owner_user_id": member_id, "status": "done"},
                    {"action": "Новое улучшение", "owner_user_id": member_id},
                ]
            },
        },
    )
    assert hist_new_bad.status_code == 422

    # Историческая ссылка в draft-спринте сохраняется без новых назначений удалённого участника.
    async with begin_immediate(app.state.session_factory) as session:
        legacy_sprint = Sprint(
            project_id=project_id,
            number=99,
            title="Исторический черновик",
            status="draft",
            team_availability_json={
                "members": [{"user_id": member_id, "hours": 4.0}],
                "reserve_hours": 0.0,
                "notes": "",
            },
            implementation_plan_json=[
                {
                    "action": "Старый шаг",
                    "executor": "human",
                    "assignee_user_id": member_id,
                    "deadline": None,
                }
            ],
            version=1,
        )
        session.add(legacy_sprint)
        await session.flush()
        legacy_id = legacy_sprint.id

    keep_legacy = await client.patch(
        f"/api/v1/projects/{project_id}/sprints/{legacy_id}",
        headers=headers,
        json={
            "expected_version": 1,
            "team_availability": {
                "members": [{"user_id": member_id, "hours": 5.0}],
                "reserve_hours": 0.0,
            },
            "implementation_plan": [
                {"action": "Старый шаг", "assignee_user_id": member_id, "deadline": "2026-12-20"}
            ],
        },
    )
    assert keep_legacy.status_code == 200, keep_legacy.text

    new_bad_plan = await client.patch(
        f"/api/v1/projects/{project_id}/sprints/{legacy_id}",
        headers=headers,
        json={
            "expected_version": 2,
            "implementation_plan": [
                {"action": "Старый шаг", "assignee_user_id": member_id},
                {"action": "Новый шаг на удалённого", "assignee_user_id": member_id},
            ],
        },
    )
    assert new_bad_plan.status_code == 422


def test_a_p1_10_alembic_sqlite_rolls_back_ddl_on_failure(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A-P1-10: ошибка при миграции SQLite откатывает DDL/DML целиком в рамках BEGIN/ROLLBACK."""
    db_path = tmp_path / "alembic_rollback.sqlite"
    cfg = Config(str(_ALEMBIC_INI))
    cfg.set_main_option("sqlalchemy.url", f"sqlite:///{db_path.as_posix()}")

    command.upgrade(cfg, "0001_stage1_baseline")

    import alembic.runtime.migration as mig_mod

    orig_run_migrations = mig_mod.MigrationContext.run_migrations

    def _boom_after_ddl(self: Any, **kw: Any) -> Any:
        assert self.connection is not None
        self.connection.execute(
            text("CREATE TABLE partial_should_rollback (id INTEGER PRIMARY KEY)")
        )
        raise RuntimeError("Simulated mid-migration failure")

    monkeypatch.setattr(mig_mod.MigrationContext, "run_migrations", _boom_after_ddl)
    with pytest.raises(RuntimeError, match="Simulated mid-migration failure"):
        command.upgrade(cfg, "head")
    monkeypatch.setattr(mig_mod.MigrationContext, "run_migrations", orig_run_migrations)

    with sqlite3.connect(db_path) as conn:
        tables = {
            row[0]
            for row in conn.execute(
                "SELECT name FROM sqlite_master WHERE type = 'table'"
            ).fetchall()
        }
        assert "partial_should_rollback" not in tables
        version = conn.execute("SELECT version_num FROM alembic_version").fetchone()
        assert version == ("0001_stage1_baseline",)

    # После отката нормальный upgrade до head проходит чисто.
    command.upgrade(cfg, "head")


async def test_a_p2_14_health_checks_columns_and_alembic_version(
    app_client_factory: ClientOpener,
    test_settings_factory: Any,
    tmp_path: Path,
) -> None:
    """A-P2-14: /health проверяет столбцы backlog_items и ревизию alembic_version (0010)."""
    # 1. В dev без таблицы alembic_version (pytest create_all) -> 200 OK.
    async with app_client_factory(db_name="health_dev_no_alembic.sqlite") as (dev_app, dev_client):
        ok_dev = await dev_client.get("/api/v1/health")
        assert ok_dev.status_code == 200

        # Если есть таблица alembic_version со старой ревизией (0009) -> 503 DB_SCHEMA_NOT_READY.
        async with begin_immediate(dev_app.state.session_factory) as session:
            await session.execute(
                text("CREATE TABLE alembic_version (version_num VARCHAR(64) NOT NULL)")
            )
            await session.execute(
                text("INSERT INTO alembic_version (version_num) VALUES ('0009_material_revision')")
            )
        stale_rev = await dev_client.get("/api/v1/health")
        assert stale_rev.status_code == 503, stale_rev.text
        assert ErrorResponse.model_validate(stale_rev.json()).error.code == "DB_SCHEMA_NOT_READY"

        # С ревизией 0010 -> снова 200 OK.
        async with begin_immediate(dev_app.state.session_factory) as session:
            await session.execute(
                text(
                    "UPDATE alembic_version SET version_num = '0010_backlog_result_and_cycle_time'"
                )
            )
        ok_0010 = await dev_client.get("/api/v1/health")
        assert ok_0010.status_code == 200

        # При отсутствии столбца cycle time / result_url в backlog_items -> 503 DB_SCHEMA_NOT_READY.
        async with begin_immediate(dev_app.state.session_factory) as session:
            await session.execute(text("ALTER TABLE backlog_items DROP COLUMN result_url"))
        missing_col = await dev_client.get("/api/v1/health")
        assert missing_col.status_code == 503, missing_col.text
        assert ErrorResponse.model_validate(missing_col.json()).error.code == "DB_SCHEMA_NOT_READY"

    # 2. В prod отсутствие alembic_version (даже с таблицами) -> 503 DB_SCHEMA_NOT_READY.
    dev_seed_settings = test_settings_factory(db_name="prod_missing_alembic.sqlite", llm_env="dev")
    async with app_client_factory(settings=dev_seed_settings) as (_app_seed, _c_seed):
        pass
    prod_no_alembic = test_settings_factory(db_name="prod_missing_alembic.sqlite", llm_env="prod")
    async with app_client_factory(settings=prod_no_alembic) as (_prod_app, prod_client):
        prod_fail = await prod_client.get("/api/v1/health")
        assert prod_fail.status_code == 503, prod_fail.text
        assert ErrorResponse.model_validate(prod_fail.json()).error.code == "DB_SCHEMA_NOT_READY"

    # 3. В prod после alembic upgrade head -> 200 OK.
    prod_migrated_path = tmp_path / "prod_migrated_health.sqlite"
    cfg = Config(str(_ALEMBIC_INI))
    cfg.set_main_option("sqlalchemy.url", f"sqlite:///{prod_migrated_path.as_posix()}")
    command.upgrade(cfg, "head")
    prod_ok_settings = test_settings_factory(db_name="prod_migrated_health.sqlite", llm_env="prod")
    async with app_client_factory(settings=prod_ok_settings) as (_prod_ok_app, prod_ok_client):
        prod_ok = await prod_ok_client.get("/api/v1/health")
        assert prod_ok.status_code == 200, prod_ok.text
