"""Тесты Wave 2 Шаг 2.2: API спринтов, расчёт ёмкости, машина состояний, IDOR и квоты."""

from collections.abc import Callable

from fastapi import FastAPI
from httpx import AsyncClient

from app.config import Settings
from app.core.errors import ErrorResponse
from app.storage.database import begin_immediate
from app.storage.models import BacklogItem
from tests.conftest import ClientOpener


async def _register_user(
    client: AsyncClient,
    *,
    name: str,
    email: str,
) -> tuple[str, str]:
    """Регистрирует пользователя и возвращает (token, user_id)."""
    reg = await client.post(
        "/api/v1/auth/register",
        json={"name": name, "email": email, "password": "strong-pass-123"},
    )
    assert reg.status_code == 201, reg.text
    data = reg.json()
    return data["access_token"], data["user"]["id"]


async def _register_and_create_project(
    client: AsyncClient,
    *,
    email: str,
    title: str = "Проект спринтов",
) -> tuple[str, str, str]:
    """Регистрирует владельца, создаёт проект и возвращает (token, user_id, project_id)."""
    token, user_id = await _register_user(client, name="Владелец", email=email)
    proj = await client.post(
        "/api/v1/projects",
        headers={"Authorization": f"Bearer {token}"},
        json={"title": title},
    )
    assert proj.status_code == 201, proj.text
    return token, user_id, proj.json()["id"]


async def _seed_backlog_items(
    app: FastAPI,
    project_id: str,
    specs: list[tuple[str, float | None, int | None]],
) -> list[str]:
    """Создаёт задачи бэклога напрямую в БД и возвращает список их id в порядке создания."""
    items: list[BacklogItem] = []
    async with begin_immediate(app.state.session_factory) as session:
        for idx, (title, estimate_hours, story_points) in enumerate(specs):
            item = BacklogItem(
                project_id=project_id,
                title=title,
                estimate_hours=estimate_hours,
                story_points=story_points,
                position=idx,
            )
            session.add(item)
            items.append(item)
        await session.flush()
    return [item.id for item in items]


async def test_sprints_hours_capacity_unestimated_and_lifecycle(
    app: FastAPI,
    client: AsyncClient,
) -> None:
    """Проверяет расчёт часов (sum - reserve, notes), unestimated, start и read-only completed."""
    owner_token, owner_id, project_id = await _register_and_create_project(
        client, email="sprint-owner@example.com"
    )
    headers = {"Authorization": f"Bearer {owner_token}"}

    _member_token, member_id = await _register_user(
        client, name="Разработчик", email="sprint-member@example.com"
    )
    add_member = await client.post(
        f"/api/v1/projects/{project_id}/members",
        headers=headers,
        json={"email": "sprint-member@example.com"},
    )
    assert add_member.status_code == 201, add_member.text

    item1_id, item2_id, unest_id = await _seed_backlog_items(
        app,
        project_id,
        [
            ("Реализовать авторизацию", 10.0, 5),
            ("Настроить миграции", 8.5, 3),
            ("Уточнить требования", None, None),
        ],
    )

    create_resp = await client.post(
        f"/api/v1/projects/{project_id}/sprints",
        headers=headers,
        json={
            "title": "  Спринт 1: Базовый API  ",
            "goal": "  Закрыть ядро бэкенда  ",
            "start_date": "2026-12-10",
            "end_date": "2026-12-17",
            "team_availability": {
                "members": [
                    {"user_id": owner_id, "hours": 20.0},
                    {"user_id": member_id, "hours": 10.0},
                ],
                "reserve_hours": 5.0,
                "notes": "  Учтён резерв на багфикс  ",
            },
            "capacity_unit": "hours",
            "capacity_limit": None,
            "implementation_plan": [
                {
                    "action": "Реализовать эндпоинты",
                    "executor": "human",
                    "assignee_user_id": member_id,
                    "deadline": "2026-12-14",
                }
            ],
            "definition_of_done": "  Тесты зелёные  ",
            "backlog_item_ids": [item1_id, item2_id, unest_id],
        },
    )
    assert create_resp.status_code == 201, create_resp.text
    s1 = create_resp.json()
    sprint1_id = s1["id"]
    assert s1["number"] == 1
    assert s1["title"] == "Спринт 1: Базовый API"
    assert s1["goal"] == "Закрыть ядро бэкенда"
    assert s1["status"] == "draft"
    assert s1["version"] == 1
    assert s1["capacity_unit"] == "hours"
    assert s1["capacity_limit"] == 25.0
    assert s1["team_availability"]["notes"] == "Учтён резерв на багфикс"
    assert s1["definition_of_done"] == "Тесты зелёные"
    assert [it["id"] for it in s1["items"]] == [item1_id, item2_id, unest_id]

    cap = s1["capacity_summary"]
    assert cap["capacity_unit"] == "hours"
    assert cap["raw_member_hours"] == 30.0
    assert cap["reserve_hours"] == 5.0
    assert cap["available_hours"] == 25.0
    assert cap["capacity_limit"] == 25.0
    assert cap["planned_total"] == 18.5
    assert cap["remaining_capacity"] == 6.5
    assert cap["over_capacity"] is False
    assert cap["unestimated_item_ids"] == [unest_id]
    assert cap["unestimated_count"] == 1

    # Нельзя завершить draft-спринт.
    complete_draft = await client.post(
        f"/api/v1/projects/{project_id}/sprints/{sprint1_id}/complete",
        headers=headers,
    )
    assert complete_draft.status_code == 409
    assert ErrorResponse.model_validate(complete_draft.json()).error.code == "SPRINT_INVALID_STATE"

    # Неоценённая задача не блокирует старт спринта.
    started_resp = await client.post(
        f"/api/v1/projects/{project_id}/sprints/{sprint1_id}/start",
        headers=headers,
    )
    assert started_resp.status_code == 200, started_resp.text
    started = started_resp.json()
    assert started["status"] == "active"
    assert started["version"] == 2
    assert started["capacity_summary"]["unestimated_count"] == 1

    # Повторный start уже active-спринта -> 409 SPRINT_INVALID_STATE.
    restart_active = await client.post(
        f"/api/v1/projects/{project_id}/sprints/{sprint1_id}/start",
        headers=headers,
    )
    assert restart_active.status_code == 409
    assert ErrorResponse.model_validate(restart_active.json()).error.code == "SPRINT_INVALID_STATE"

    # Завершение active -> completed.
    completed_resp = await client.post(
        f"/api/v1/projects/{project_id}/sprints/{sprint1_id}/complete",
        headers=headers,
    )
    assert completed_resp.status_code == 200, completed_resp.text
    completed = completed_resp.json()
    assert completed["status"] == "completed"
    assert completed["version"] == 3

    # completed-спринт строго read-only для всех мутаций.
    patch_completed = await client.patch(
        f"/api/v1/projects/{project_id}/sprints/{sprint1_id}",
        headers=headers,
        json={"expected_version": 3, "title": "Попытка правки"},
    )
    assert patch_completed.status_code == 409
    assert ErrorResponse.model_validate(patch_completed.json()).error.code == "SPRINT_INVALID_STATE"

    items_completed = await client.put(
        f"/api/v1/projects/{project_id}/sprints/{sprint1_id}/items",
        headers=headers,
        json={"expected_version": 3, "backlog_item_ids": []},
    )
    assert items_completed.status_code == 409
    assert ErrorResponse.model_validate(items_completed.json()).error.code == "SPRINT_INVALID_STATE"

    start_completed = await client.post(
        f"/api/v1/projects/{project_id}/sprints/{sprint1_id}/start",
        headers=headers,
    )
    assert start_completed.status_code == 409
    assert ErrorResponse.model_validate(start_completed.json()).error.code == "SPRINT_INVALID_STATE"

    complete_again = await client.post(
        f"/api/v1/projects/{project_id}/sprints/{sprint1_id}/complete",
        headers=headers,
    )
    assert complete_again.status_code == 409
    assert ErrorResponse.model_validate(complete_again.json()).error.code == "SPRINT_INVALID_STATE"

    # Второй спринт и проверка GET /sprints (number DESC) и GET /sprints/{id}.
    create_s2 = await client.post(
        f"/api/v1/projects/{project_id}/sprints",
        headers=headers,
        json={"title": "Спринт 2"},
    )
    assert create_s2.status_code == 201, create_s2.text
    sprint2_id = create_s2.json()["id"]
    assert create_s2.json()["number"] == 2

    list_resp = await client.get(f"/api/v1/projects/{project_id}/sprints", headers=headers)
    assert list_resp.status_code == 200, list_resp.text
    listed = list_resp.json()
    assert [s["number"] for s in listed] == [2, 1]
    assert [s["id"] for s in listed] == [sprint2_id, sprint1_id]

    detail_resp = await client.get(
        f"/api/v1/projects/{project_id}/sprints/{sprint1_id}",
        headers=headers,
    )
    assert detail_resp.status_code == 200, detail_resp.text
    assert [it["id"] for it in detail_resp.json()["items"]] == [item1_id, item2_id, unest_id]


async def test_sprints_sp_mode_over_capacity_rollback_and_active_conflict(
    app: FastAPI,
    client: AsyncClient,
) -> None:
    """Проверяет sp-лимит, over_capacity в draft vs active/start и ACTIVE_SPRINT_EXISTS."""
    token, _owner_id, project_id = await _register_and_create_project(
        client, email="sprint-sp@example.com"
    )
    headers = {"Authorization": f"Bearer {token}"}

    sp5_id, sp4_id, sp3_id, unest_id = await _seed_backlog_items(
        app,
        project_id,
        [
            ("Задача 5 SP", 10.0, 5),
            ("Задача 4 SP", 8.0, 4),
            ("Задача 3 SP", 6.0, 3),
            ("Задача без SP", 2.0, None),
        ],
    )

    # В режиме sp без capacity_limit -> 422.
    bad_sp = await client.post(
        f"/api/v1/projects/{project_id}/sprints",
        headers=headers,
        json={"title": "Без лимита SP", "capacity_unit": "sp"},
    )
    assert bad_sp.status_code == 422
    assert ErrorResponse.model_validate(bad_sp.json()).error.code == "VALIDATION_ERROR"

    # В draft допускается over_capacity=True (5 + 4 = 9 > 8).
    s1_resp = await client.post(
        f"/api/v1/projects/{project_id}/sprints",
        headers=headers,
        json={
            "title": "SP спринт",
            "capacity_unit": "sp",
            "capacity_limit": 8,
            "backlog_item_ids": [sp5_id, sp4_id],
        },
    )
    assert s1_resp.status_code == 201, s1_resp.text
    s1 = s1_resp.json()
    s1_id = s1["id"]
    assert s1["capacity_summary"]["planned_total"] == 9.0
    assert s1["capacity_summary"]["remaining_capacity"] == -1.0
    assert s1["capacity_summary"]["over_capacity"] is True

    # Старт перегруженного draft-спринта запрещён -> 409 SPRINT_CAPACITY_EXCEEDED.
    over_start = await client.post(
        f"/api/v1/projects/{project_id}/sprints/{s1_id}/start",
        headers=headers,
    )
    assert over_start.status_code == 409
    assert ErrorResponse.model_validate(over_start.json()).error.code == "SPRINT_CAPACITY_EXCEEDED"

    # Заменяем состав на [sp5, sp3, unest] (5 + 3 = 8 <= 8) и стартуем.
    replace_ok = await client.put(
        f"/api/v1/projects/{project_id}/sprints/{s1_id}/items",
        headers=headers,
        json={"expected_version": 1, "backlog_item_ids": [sp5_id, sp3_id, unest_id]},
    )
    assert replace_ok.status_code == 200, replace_ok.text
    assert replace_ok.json()["version"] == 2
    assert replace_ok.json()["capacity_summary"]["over_capacity"] is False
    assert replace_ok.json()["capacity_summary"]["unestimated_item_ids"] == [unest_id]

    start_ok = await client.post(
        f"/api/v1/projects/{project_id}/sprints/{s1_id}/start",
        headers=headers,
    )
    assert start_ok.status_code == 200, start_ok.text
    assert start_ok.json()["status"] == "active"
    assert start_ok.json()["version"] == 3

    # В active-спринте PUT /items с перегрузом откатывается и даёт 409 SPRINT_CAPACITY_EXCEEDED.
    over_items = await client.put(
        f"/api/v1/projects/{project_id}/sprints/{s1_id}/items",
        headers=headers,
        json={"expected_version": 3, "backlog_item_ids": [sp5_id, sp4_id]},
    )
    assert over_items.status_code == 409
    assert ErrorResponse.model_validate(over_items.json()).error.code == "SPRINT_CAPACITY_EXCEEDED"

    # В active-спринте PATCH с уменьшением capacity_limit ниже planned_total откатывается.
    over_patch = await client.patch(
        f"/api/v1/projects/{project_id}/sprints/{s1_id}",
        headers=headers,
        json={"expected_version": 3, "capacity_limit": 7},
    )
    assert over_patch.status_code == 409
    assert ErrorResponse.model_validate(over_patch.json()).error.code == "SPRINT_CAPACITY_EXCEEDED"

    # Проверяем, что откат сохранил прежние items, limit и version == 3.
    check_s1 = await client.get(f"/api/v1/projects/{project_id}/sprints/{s1_id}", headers=headers)
    assert check_s1.status_code == 200
    assert check_s1.json()["version"] == 3
    assert check_s1.json()["capacity_limit"] == 8.0
    assert [it["id"] for it in check_s1.json()["items"]] == [sp5_id, sp3_id, unest_id]

    # Второй спринт нельзя стартовать, пока первый active -> 409 ACTIVE_SPRINT_EXISTS.
    s2_resp = await client.post(
        f"/api/v1/projects/{project_id}/sprints",
        headers=headers,
        json={"title": "Второй спринт"},
    )
    assert s2_resp.status_code == 201
    s2_id = s2_resp.json()["id"]

    conflict_start = await client.post(
        f"/api/v1/projects/{project_id}/sprints/{s2_id}/start",
        headers=headers,
    )
    assert conflict_start.status_code == 409
    assert ErrorResponse.model_validate(conflict_start.json()).error.code == "ACTIVE_SPRINT_EXISTS"

    # После завершения первого второй успешно стартует.
    comp_s1 = await client.post(
        f"/api/v1/projects/{project_id}/sprints/{s1_id}/complete",
        headers=headers,
    )
    assert comp_s1.status_code == 200
    start_s2 = await client.post(
        f"/api/v1/projects/{project_id}/sprints/{s2_id}/start",
        headers=headers,
    )
    assert start_s2.status_code == 200
    assert start_s2.json()["status"] == "active"


async def test_sprints_version_conflict_idor_and_membership_patch(
    app: FastAPI,
    client: AsyncClient,
) -> None:
    """Проверяет SPRINT_VERSION_CONFLICT, 404 IDOR и PATCH после удаления участника."""
    owner_token, owner_id, project_id = await _register_and_create_project(
        client, email="sprint-sec-owner@example.com"
    )
    headers = {"Authorization": f"Bearer {owner_token}"}

    _member_token, member_id = await _register_user(
        client, name="Участник", email="sprint-sec-member@example.com"
    )
    add_resp = await client.post(
        f"/api/v1/projects/{project_id}/members",
        headers=headers,
        json={"email": "sprint-sec-member@example.com"},
    )
    assert add_resp.status_code == 201

    other_token, other_user_id, other_project_id = await _register_and_create_project(
        client, email="sprint-other@example.com", title="Чужой проект"
    )
    other_headers = {"Authorization": f"Bearer {other_token}"}

    (own_item_id,) = await _seed_backlog_items(app, project_id, [("Своя задача", 4.0, 2)])
    (foreign_item_id,) = await _seed_backlog_items(
        app, other_project_id, [("Чужая задача", 4.0, 2)]
    )

    # 1. Чужой user_id в team_availability или implementation_plan -> 422 VALIDATION_ERROR.
    bad_avail = await client.post(
        f"/api/v1/projects/{project_id}/sprints",
        headers=headers,
        json={
            "title": "Чужой в команде",
            "team_availability": {"members": [{"user_id": other_user_id, "hours": 10}]},
        },
    )
    assert bad_avail.status_code == 422
    assert ErrorResponse.model_validate(bad_avail.json()).error.code == "VALIDATION_ERROR"

    bad_assignee = await client.post(
        f"/api/v1/projects/{project_id}/sprints",
        headers=headers,
        json={
            "title": "Чужой в плане",
            "implementation_plan": [{"action": "Сделать шаг", "assignee_user_id": other_user_id}],
        },
    )
    assert bad_assignee.status_code == 422
    assert ErrorResponse.model_validate(bad_assignee.json()).error.code == "VALIDATION_ERROR"

    # 2. Чужой backlog_item_id при создании -> 404 NOT_FOUND.
    bad_item_create = await client.post(
        f"/api/v1/projects/{project_id}/sprints",
        headers=headers,
        json={"title": "Чужая задача", "backlog_item_ids": [foreign_item_id]},
    )
    assert bad_item_create.status_code == 404
    assert ErrorResponse.model_validate(bad_item_create.json()).error.code == "NOT_FOUND"

    # 3. Создаём спринт с member_id в team_availability и implementation_plan.
    create_resp = await client.post(
        f"/api/v1/projects/{project_id}/sprints",
        headers=headers,
        json={
            "title": "Спринт команды",
            "goal": "Начальная цель",
            "start_date": "2026-12-10",
            "end_date": "2026-12-20",
            "team_availability": {
                "members": [
                    {"user_id": owner_id, "hours": 16},
                    {"user_id": member_id, "hours": 12},
                ],
                "reserve_hours": 4,
            },
            "implementation_plan": [{"action": "Провести ревью", "assignee_user_id": member_id}],
            "backlog_item_ids": [own_item_id],
        },
    )
    assert create_resp.status_code == 201, create_resp.text
    sprint_id = create_resp.json()["id"]

    # 4. SPRINT_VERSION_CONFLICT на PATCH и PUT /items при устаревшей версии.
    stale_patch = await client.patch(
        f"/api/v1/projects/{project_id}/sprints/{sprint_id}",
        headers=headers,
        json={"expected_version": 99, "goal": "Устаревшая версия"},
    )
    assert stale_patch.status_code == 409
    assert ErrorResponse.model_validate(stale_patch.json()).error.code == "SPRINT_VERSION_CONFLICT"

    stale_items = await client.put(
        f"/api/v1/projects/{project_id}/sprints/{sprint_id}/items",
        headers=headers,
        json={"expected_version": 99, "backlog_item_ids": []},
    )
    assert stale_items.status_code == 409
    assert ErrorResponse.model_validate(stale_items.json()).error.code == "SPRINT_VERSION_CONFLICT"

    # 5. Чужой backlog_item_id в PUT /items -> 404 NOT_FOUND.
    foreign_items_put = await client.put(
        f"/api/v1/projects/{project_id}/sprints/{sprint_id}/items",
        headers=headers,
        json={"expected_version": 1, "backlog_item_ids": [foreign_item_id]},
    )
    assert foreign_items_put.status_code == 404
    assert ErrorResponse.model_validate(foreign_items_put.json()).error.code == "NOT_FOUND"

    # 6. Удаляем member_id из проекта: незавершённый спринт очищается и получает version == 2.
    del_member = await client.delete(
        f"/api/v1/projects/{project_id}/members/{member_id}",
        headers=headers,
    )
    assert del_member.status_code == 204

    after_del = await client.get(
        f"/api/v1/projects/{project_id}/sprints/{sprint_id}",
        headers=headers,
    )
    assert after_del.status_code == 200, after_del.text
    after_del_data = after_del.json()
    assert after_del_data["version"] == 2
    assert [m["user_id"] for m in after_del_data["team_availability"]["members"]] == [owner_id]
    assert after_del_data["implementation_plan"][0]["assignee_user_id"] is None

    stale_after_del = await client.patch(
        f"/api/v1/projects/{project_id}/sprints/{sprint_id}",
        headers=headers,
        json={"expected_version": 1, "goal": "Устаревшая версия после удаления"},
    )
    assert stale_after_del.status_code == 409
    assert (
        ErrorResponse.model_validate(stale_after_del.json()).error.code == "SPRINT_VERSION_CONFLICT"
    )

    patch_goal = await client.patch(
        f"/api/v1/projects/{project_id}/sprints/{sprint_id}",
        headers=headers,
        json={"expected_version": 2, "goal": "Обновлённая цель после ухода участника"},
    )
    assert patch_goal.status_code == 200, patch_goal.text
    assert patch_goal.json()["goal"] == "Обновлённая цель после ухода участника"
    assert patch_goal.json()["version"] == 3

    # Но явная передача удалённого member_id в team_availability или implementation_plan -> 422.
    patch_removed_avail = await client.patch(
        f"/api/v1/projects/{project_id}/sprints/{sprint_id}",
        headers=headers,
        json={
            "expected_version": 3,
            "team_availability": {"members": [{"user_id": member_id, "hours": 8}]},
        },
    )
    assert patch_removed_avail.status_code == 422
    assert ErrorResponse.model_validate(patch_removed_avail.json()).error.code == "VALIDATION_ERROR"

    patch_removed_plan = await client.patch(
        f"/api/v1/projects/{project_id}/sprints/{sprint_id}",
        headers=headers,
        json={
            "expected_version": 3,
            "implementation_plan": [{"action": "Шаг", "assignee_user_id": member_id}],
        },
    )
    assert patch_removed_plan.status_code == 422
    assert ErrorResponse.model_validate(patch_removed_plan.json()).error.code == "VALIDATION_ERROR"

    # 7. IDOR: чужой пользователь не видит чужой спринт, и нельзя подставить чужой sprint_id.
    other_sprint_resp = await client.post(
        f"/api/v1/projects/{other_project_id}/sprints",
        headers=other_headers,
        json={"title": "Чужой спринт"},
    )
    assert other_sprint_resp.status_code == 201
    other_sprint_id = other_sprint_resp.json()["id"]

    for method, url, body in (
        ("get", f"/api/v1/projects/{other_project_id}/sprints", None),
        ("get", f"/api/v1/projects/{other_project_id}/sprints/{other_sprint_id}", None),
        ("get", f"/api/v1/projects/{project_id}/sprints/{other_sprint_id}", None),
        (
            "patch",
            f"/api/v1/projects/{project_id}/sprints/{other_sprint_id}",
            {"expected_version": 1, "title": "Взлом"},
        ),
        (
            "put",
            f"/api/v1/projects/{project_id}/sprints/{other_sprint_id}/items",
            {"expected_version": 1, "backlog_item_ids": []},
        ),
        ("post", f"/api/v1/projects/{project_id}/sprints/{other_sprint_id}/start", None),
        ("post", f"/api/v1/projects/{project_id}/sprints/{other_sprint_id}/complete", None),
    ):
        resp = await client.request(method, url, headers=headers, json=body)
        assert resp.status_code == 404, f"{method} {url}: {resp.status_code} {resp.text}"
        assert ErrorResponse.model_validate(resp.json()).error.code == "NOT_FOUND"


async def test_sprints_patch_post_merge_invariants_and_quota(
    app_client_factory: ClientOpener,
    test_settings_factory: Callable[..., Settings],
) -> None:
    """Проверяет post-merge проверки дат/sp на PATCH, автопересчёт ёмкости и квоту спринтов."""
    settings = test_settings_factory(db_name="sprint_quota.sqlite").model_copy(
        update={"max_sprints_per_project": 2}
    )
    async with app_client_factory(settings=settings) as (_app, client):
        token, owner_id, project_id = await _register_and_create_project(
            client, email="sprint-quota@example.com"
        )
        headers = {"Authorization": f"Bearer {token}"}

        s1_resp = await client.post(
            f"/api/v1/projects/{project_id}/sprints",
            headers=headers,
            json={
                "title": "Спринт 1",
                "start_date": "2026-12-10",
                "end_date": "2026-12-20",
                "team_availability": {
                    "members": [{"user_id": owner_id, "hours": 30}],
                    "reserve_hours": 6,
                },
            },
        )
        assert s1_resp.status_code == 201, s1_resp.text
        s1 = s1_resp.json()
        s1_id = s1["id"]
        assert s1["capacity_limit"] == 24.0

        # Post-merge: end_date < start_date при частичном обновлении одной из дат -> 422.
        bad_start = await client.patch(
            f"/api/v1/projects/{project_id}/sprints/{s1_id}",
            headers=headers,
            json={"expected_version": 1, "start_date": "2026-12-25"},
        )
        assert bad_start.status_code == 422
        assert ErrorResponse.model_validate(bad_start.json()).error.code == "VALIDATION_ERROR"

        bad_end = await client.patch(
            f"/api/v1/projects/{project_id}/sprints/{s1_id}",
            headers=headers,
            json={"expected_version": 1, "end_date": "2026-12-05"},
        )
        assert bad_end.status_code == 422
        assert ErrorResponse.model_validate(bad_end.json()).error.code == "VALIDATION_ERROR"

        # Post-merge: переключение hours -> sp без capacity_limit -> 422.
        bad_sp_switch = await client.patch(
            f"/api/v1/projects/{project_id}/sprints/{s1_id}",
            headers=headers,
            json={"expected_version": 1, "capacity_unit": "sp"},
        )
        assert bad_sp_switch.status_code == 422
        assert ErrorResponse.model_validate(bad_sp_switch.json()).error.code == "VALIDATION_ERROR"

        # Переключение в sp с явным capacity_limit -> 200, затем сброс limit=null в sp -> 422.
        good_sp_switch = await client.patch(
            f"/api/v1/projects/{project_id}/sprints/{s1_id}",
            headers=headers,
            json={"expected_version": 1, "capacity_unit": "sp", "capacity_limit": 13},
        )
        assert good_sp_switch.status_code == 200, good_sp_switch.text
        assert good_sp_switch.json()["capacity_limit"] == 13.0

        null_sp_limit = await client.patch(
            f"/api/v1/projects/{project_id}/sprints/{s1_id}",
            headers=headers,
            json={"expected_version": 2, "capacity_limit": None},
        )
        assert null_sp_limit.status_code == 422
        assert ErrorResponse.model_validate(null_sp_limit.json()).error.code == "VALIDATION_ERROR"

        # Возврат в hours с явным сбросом capacity_limit=None пересчитывает available_hours.
        back_to_hours = await client.patch(
            f"/api/v1/projects/{project_id}/sprints/{s1_id}",
            headers=headers,
            json={"expected_version": 2, "capacity_unit": "hours", "capacity_limit": None},
        )
        assert back_to_hours.status_code == 200, back_to_hours.text
        assert back_to_hours.json()["capacity_limit"] == 24.0

        # Изменение team_availability без capacity_limit пересчитывает авто-лимит.
        recalc_avail = await client.patch(
            f"/api/v1/projects/{project_id}/sprints/{s1_id}",
            headers=headers,
            json={
                "expected_version": 3,
                "team_availability": {
                    "members": [{"user_id": owner_id, "hours": 20}],
                    "reserve_hours": 4,
                    "notes": "Обновлённый резерв",
                },
            },
        )
        assert recalc_avail.status_code == 200, recalc_avail.text
        assert recalc_avail.json()["capacity_limit"] == 16.0
        assert recalc_avail.json()["capacity_summary"]["available_hours"] == 16.0
        assert recalc_avail.json()["team_availability"]["notes"] == "Обновлённый резерв"

        # Второй спринт в пределах квоты (2/2) -> 201, третий -> 409 QUOTA_EXCEEDED.
        s2_resp = await client.post(
            f"/api/v1/projects/{project_id}/sprints",
            headers=headers,
            json={"title": "Спринт 2"},
        )
        assert s2_resp.status_code == 201

        s3_resp = await client.post(
            f"/api/v1/projects/{project_id}/sprints",
            headers=headers,
            json={"title": "Спринт 3 сверх квоты"},
        )
        assert s3_resp.status_code == 409
        assert ErrorResponse.model_validate(s3_resp.json()).error.code == "QUOTA_EXCEEDED"
