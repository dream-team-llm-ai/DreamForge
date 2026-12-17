"""Тесты Wave 2: team_reviews CRUD/квота/участники, реальный overview (7 модулей) и 9 диалогов."""

from collections.abc import Callable
from datetime import UTC, datetime

from fastapi import FastAPI
from httpx import AsyncClient
from sqlalchemy import select

from app.config import Settings
from app.core.errors import ErrorResponse
from app.storage.database import begin_immediate
from app.storage.models import Artifact, BacklogItem, Sprint, TeamReview, utc_now
from tests.conftest import ClientOpener


async def _register_user(
    client: AsyncClient,
    *,
    name: str,
    email: str,
) -> tuple[str, str]:
    """Регистрирует пользователя и возвращает (token, user_id)."""
    resp = await client.post(
        "/api/v1/auth/register",
        json={"name": name, "email": email, "password": "strong-pass-123"},
    )
    assert resp.status_code == 201, resp.text
    data = resp.json()
    return data["access_token"], data["user"]["id"]


async def _create_project(
    client: AsyncClient,
    *,
    token: str,
    title: str = "Проект Wave 2",
) -> str:
    """Создаёт проект и возвращает его ID."""
    resp = await client.post(
        "/api/v1/projects",
        headers={"Authorization": f"Bearer {token}"},
        json={"title": title},
    )
    assert resp.status_code == 201, resp.text
    return str(resp.json()["id"])


async def test_team_reviews_crud_filters_conflicts_idor_and_member_validation(
    app: FastAPI,
    client: AsyncClient,
) -> None:
    """Проверяет CRUD daily/demo/retro, фильтры, REVIEW_VERSION_CONFLICT, IDOR и owner_user_id."""
    owner_token, owner_id = await _register_user(
        client, name="Владелец", email="tr-owner@example.com"
    )
    member_token, member_id = await _register_user(
        client, name="Участник", email="tr-member@example.com"
    )
    outsider_token, outsider_id = await _register_user(
        client, name="Посторонний", email="tr-outsider@example.com"
    )

    owner_headers = {"Authorization": f"Bearer {owner_token}"}
    member_headers = {"Authorization": f"Bearer {member_token}"}
    outsider_headers = {"Authorization": f"Bearer {outsider_token}"}

    project_id = await _create_project(client, token=owner_token, title="Командный проект")
    foreign_project_id = await _create_project(client, token=outsider_token, title="Чужой проект")

    # Добавляем второго участника в проект.
    add_member_resp = await client.post(
        f"/api/v1/projects/{project_id}/members",
        headers=owner_headers,
        json={"email": "tr-member@example.com"},
    )
    assert add_member_resp.status_code == 201, add_member_resp.text

    # Сидируем спринты напрямую в БД (HTTP /sprints отсутствует в этом worktree).
    async with begin_immediate(app.state.session_factory) as session:
        sprint_1 = Sprint(
            project_id=project_id,
            number=1,
            title="Спринт 1",
            status="active",
        )
        sprint_2 = Sprint(
            project_id=project_id,
            number=2,
            title="Спринт 2",
            status="draft",
        )
        foreign_sprint = Sprint(
            project_id=foreign_project_id,
            number=1,
            title="Чужой спринт",
            status="draft",
        )
        session.add_all([sprint_1, sprint_2, foreign_sprint])
        await session.flush()
        sprint_1_id = sprint_1.id
        sprint_2_id = sprint_2.id
        foreign_sprint_id = foreign_sprint.id

    today_iso = utc_now().date().isoformat()

    # 1. Создание daily без review_date -> авто-дата сегодня, version == 1.
    daily_resp = await client.post(
        f"/api/v1/projects/{project_id}/team-reviews",
        headers=owner_headers,
        json={
            "kind": "daily",
            "sprint_id": sprint_1_id,
            "summary": "  Утренний синк  ",
            "items": {
                "completed": ["Сделан парсер CSV"],
                "planned": ["Подключить фильтры"],
                "blockers": ["Ждём макет"],
            },
        },
    )
    assert daily_resp.status_code == 201, daily_resp.text
    daily = daily_resp.json()
    assert daily["kind"] == "daily"
    assert daily["sprint_id"] == sprint_1_id
    assert daily["review_date"] == today_iso
    assert daily["author_user_id"] == owner_id
    assert daily["version"] == 1
    assert daily["summary"] == "Утренний синк"
    assert daily["items"]["completed"] == ["Сделан парсер CSV"]
    assert daily["items"]["planned"] == ["Подключить фильтры"]
    assert daily["items"]["blockers"] == ["Ждём макет"]

    # 2. Создание demo от имени участника команды с явной датой.
    demo_resp = await client.post(
        f"/api/v1/projects/{project_id}/team-reviews",
        headers=member_headers,
        json={
            "kind": "demo",
            "sprint_id": sprint_1_id,
            "review_date": "2026-12-08",
            "summary": "Показали загрузку выписок",
            "items": {
                "demonstrated": ["Импорт CSV"],
                "feedback": ["Нужен прогресс-бар"],
            },
        },
    )
    assert demo_resp.status_code == 201, demo_resp.text
    demo = demo_resp.json()
    assert demo["kind"] == "demo"
    assert demo["review_date"] == "2026-12-08"
    assert demo["author_user_id"] == member_id

    # 3. Создание retro с улучшением на участника проекта.
    retro_resp = await client.post(
        f"/api/v1/projects/{project_id}/team-reviews",
        headers=owner_headers,
        json={
            "kind": "retro",
            "sprint_id": sprint_2_id,
            "review_date": "2026-12-09",
            "summary": "Итоги спринта",
            "items": {
                "improvements": [
                    {
                        "action": "Писать тесты до рефакторинга",
                        "owner_user_id": member_id,
                        "due_date": "2026-12-15",
                    }
                ]
            },
        },
    )
    assert retro_resp.status_code == 201, retro_resp.text
    retro = retro_resp.json()
    assert retro["kind"] == "retro"
    assert retro["items"]["improvements"][0]["owner_user_id"] == member_id

    # 4. Проверка сортировки (review_date DESC, created_at DESC) и фильтров ?kind= & ?sprint_id=.
    list_all = await client.get(
        f"/api/v1/projects/{project_id}/team-reviews",
        headers=owner_headers,
    )
    assert list_all.status_code == 200, list_all.text
    all_items = list_all.json()
    assert len(all_items) == 3
    dates = [item["review_date"] for item in all_items]
    assert dates == sorted(dates, reverse=True)

    list_retro = await client.get(
        f"/api/v1/projects/{project_id}/team-reviews",
        headers=owner_headers,
        params={"kind": "retro"},
    )
    assert list_retro.status_code == 200
    assert [item["id"] for item in list_retro.json()] == [retro["id"]]

    list_sprint1_demo = await client.get(
        f"/api/v1/projects/{project_id}/team-reviews",
        headers=owner_headers,
        params={"kind": "demo", "sprint_id": sprint_1_id},
    )
    assert list_sprint1_demo.status_code == 200
    assert [item["id"] for item in list_sprint1_demo.json()] == [demo["id"]]

    # 5. 422 VALIDATION_ERROR при owner_user_id не из project_members.
    bad_owner_create = await client.post(
        f"/api/v1/projects/{project_id}/team-reviews",
        headers=owner_headers,
        json={
            "kind": "retro",
            "summary": "Невалидный ответственный",
            "items": {
                "improvements": [
                    {
                        "action": "Назначить чужого",
                        "owner_user_id": outsider_id,
                    }
                ]
            },
        },
    )
    assert bad_owner_create.status_code == 422
    assert ErrorResponse.model_validate(bad_owner_create.json()).error.code == "VALIDATION_ERROR"

    # 6. IDOR 404: чужой project_id, чужой sprint_id, чужой review_id.
    foreign_get = await client.get(
        f"/api/v1/projects/{foreign_project_id}/team-reviews",
        headers=owner_headers,
    )
    assert foreign_get.status_code == 404
    assert ErrorResponse.model_validate(foreign_get.json()).error.code == "NOT_FOUND"

    foreign_sprint_post = await client.post(
        f"/api/v1/projects/{project_id}/team-reviews",
        headers=owner_headers,
        json={
            "kind": "daily",
            "sprint_id": foreign_sprint_id,
            "summary": "Чужой спринт",
        },
    )
    assert foreign_sprint_post.status_code == 404
    assert ErrorResponse.model_validate(foreign_sprint_post.json()).error.code == "NOT_FOUND"

    foreign_review_post = await client.post(
        f"/api/v1/projects/{foreign_project_id}/team-reviews",
        headers=outsider_headers,
        json={"kind": "daily", "summary": "Встреча чужого проекта"},
    )
    assert foreign_review_post.status_code == 201
    foreign_review_id = foreign_review_post.json()["id"]

    cross_patch = await client.patch(
        f"/api/v1/projects/{project_id}/team-reviews/{foreign_review_id}",
        headers=owner_headers,
        json={"expected_version": 1, "summary": "Попытка IDOR"},
    )
    assert cross_patch.status_code == 404
    assert ErrorResponse.model_validate(cross_patch.json()).error.code == "NOT_FOUND"

    foreign_proj_patch = await client.patch(
        f"/api/v1/projects/{foreign_project_id}/team-reviews/{retro['id']}",
        headers=owner_headers,
        json={"expected_version": 1, "summary": "Чужой проект"},
    )
    assert foreign_proj_patch.status_code == 404
    assert ErrorResponse.model_validate(foreign_proj_patch.json()).error.code == "NOT_FOUND"

    # 7. REVIEW_VERSION_CONFLICT при неверном expected_version.
    conflict_patch = await client.patch(
        f"/api/v1/projects/{project_id}/team-reviews/{retro['id']}",
        headers=owner_headers,
        json={"expected_version": 99, "summary": "Старая версия"},
    )
    assert conflict_patch.status_code == 409
    assert (
        ErrorResponse.model_validate(conflict_patch.json()).error.code == "REVIEW_VERSION_CONFLICT"
    )

    # Проверка чужого sprint_id в PATCH -> 404.
    bad_sprint_patch = await client.patch(
        f"/api/v1/projects/{project_id}/team-reviews/{retro['id']}",
        headers=owner_headers,
        json={"expected_version": 1, "sprint_id": foreign_sprint_id},
    )
    assert bad_sprint_patch.status_code == 404
    assert ErrorResponse.model_validate(bad_sprint_patch.json()).error.code == "NOT_FOUND"

    # 8. Удаляем участника из проекта -> owner_user_id в открытом ретро обнуляется и version == 2.
    del_member_resp = await client.delete(
        f"/api/v1/projects/{project_id}/members/{member_id}",
        headers=owner_headers,
    )
    assert del_member_resp.status_code == 204

    patch_summary_resp = await client.patch(
        f"/api/v1/projects/{project_id}/team-reviews/{retro['id']}",
        headers=owner_headers,
        json={
            "expected_version": 2,
            "summary": "Обновлённое резюме после ухода участника",
            "sprint_id": None,
        },
    )
    assert patch_summary_resp.status_code == 200, patch_summary_resp.text
    patched_retro = patch_summary_resp.json()
    assert patched_retro["version"] == 3
    assert patched_retro["sprint_id"] is None
    assert patched_retro["summary"] == "Обновлённое резюме после ухода участника"
    assert patched_retro["items"]["improvements"][0]["owner_user_id"] is None

    # А вот PATCH с items, назначающим удалённого участника, должен вернуть 422 VALIDATION_ERROR.
    invalid_items = patched_retro["items"]
    invalid_items["improvements"][0]["owner_user_id"] = member_id
    patch_items_removed = await client.patch(
        f"/api/v1/projects/{project_id}/team-reviews/{retro['id']}",
        headers=owner_headers,
        json={
            "expected_version": 3,
            "items": invalid_items,
        },
    )
    assert patch_items_removed.status_code == 422
    assert ErrorResponse.model_validate(patch_items_removed.json()).error.code == "VALIDATION_ERROR"


async def test_team_reviews_quota_exceeded(
    app_client_factory: ClientOpener,
    test_settings_factory: Callable[..., Settings],
) -> None:
    """Проверяет срабатывание квоты max_team_reviews_per_project -> 409 QUOTA_EXCEEDED."""
    base_settings = test_settings_factory(db_name="quota_reviews.sqlite")
    settings = base_settings.model_copy(update={"max_team_reviews_per_project": 2})

    async with app_client_factory(settings=settings) as (_app, quota_client):
        token, _uid = await _register_user(quota_client, name="Квота", email="quota-tr@example.com")
        headers = {"Authorization": f"Bearer {token}"}
        project_id = await _create_project(quota_client, token=token, title="Проект с квотой")

        for idx in range(2):
            resp = await quota_client.post(
                f"/api/v1/projects/{project_id}/team-reviews",
                headers=headers,
                json={"kind": "daily", "summary": f"Дейли {idx + 1}"},
            )
            assert resp.status_code == 201, resp.text

        over_quota = await quota_client.post(
            f"/api/v1/projects/{project_id}/team-reviews",
            headers=headers,
            json={"kind": "daily", "summary": "Лишняя встреча"},
        )
        assert over_quota.status_code == 409
        assert ErrorResponse.model_validate(over_quota.json()).error.code == "QUOTA_EXCEEDED"


async def test_module_dialogs_for_backlog_sprint_and_team_review(client: AsyncClient) -> None:
    """Проверяет GET /modules/{backlog,sprint,team_review}/dialog, заголовки и идемпотентность."""
    token, _uid = await _register_user(client, name="Диалоги", email="w2-9dlg@example.com")
    headers = {"Authorization": f"Bearer {token}"}
    project_id = await _create_project(client, token=token, title="Проект с 9 диалогами")

    expected = {
        "backlog": "Диалог: Бэклог продукта",
        "sprint": "Диалог: Спринт",
        "team_review": "Диалог: Встреча команды",
    }

    created_ids: dict[str, str] = {}
    for module_name, expected_title in expected.items():
        resp = await client.get(
            f"/api/v1/projects/{project_id}/modules/{module_name}/dialog",
            headers=headers,
        )
        assert resp.status_code == 200, resp.text
        data = resp.json()
        assert data["module_type"] == module_name
        assert data["title"] == expected_title
        created_ids[module_name] = data["id"]

        # Повторный вызов возвращает тот же самый диалог.
        second = await client.get(
            f"/api/v1/projects/{project_id}/modules/{module_name}/dialog",
            headers=headers,
        )
        assert second.status_code == 200
        assert second.json()["id"] == created_ids[module_name]

        # Детали диалога возвращают корректный module_type.
        detail = await client.get(
            f"/api/v1/projects/{project_id}/dialogs/{created_ids[module_name]}",
            headers=headers,
        )
        assert detail.status_code == 200, detail.text
        assert detail.json()["module_type"] == module_name
        assert detail.json()["title"] == expected_title

    # Список диалогов проекта содержит все созданные модульные диалоги.
    dialogs_list = await client.get(f"/api/v1/projects/{project_id}/dialogs", headers=headers)
    assert dialogs_list.status_code == 200
    by_id = {d["id"]: d for d in dialogs_list.json()}
    for module_name, dialog_id in created_ids.items():
        assert by_id[dialog_id]["module_type"] == module_name


async def test_overview_real_backlog_and_sprint_transitions_and_completed_project(
    app: FastAPI,
    client: AsyncClient,
) -> None:
    """Проверяет реальные переходы backlog/sprint в /overview и project_status == 'completed'."""
    token, _uid = await _register_user(client, name="Обзор", email="w2-real-ov@example.com")
    headers = {"Authorization": f"Bearer {token}"}
    project_id = await _create_project(client, token=token, title="Проект с реальным обзором")

    # 1. Пустой проект: backlog и sprint в статусе not_started.
    ov0 = await client.get(f"/api/v1/projects/{project_id}/overview", headers=headers)
    assert ov0.status_code == 200, ov0.text
    ov0_data = ov0.json()
    assert ov0_data["project_status"] == "not_started"
    mods0 = {m["key"]: m for p in ov0_data["phases"] for m in p["modules"]}
    assert mods0["backlog"]["status"] == "not_started"
    assert mods0["sprint"]["status"] == "not_started"

    # 2. Неоценённый BacklogItem и draft Sprint -> backlog=in_progress, sprint=in_progress.
    async with begin_immediate(app.state.session_factory) as session:
        backlog_item = BacklogItem(
            project_id=project_id,
            title="Настроить импорт CSV",
            estimate_hours=None,
            story_points=None,
        )
        sprint = Sprint(
            project_id=project_id,
            number=1,
            title="Спринт 1",
            status="draft",
        )
        session.add_all([backlog_item, sprint])
        await session.flush()
        backlog_item_id = backlog_item.id
        sprint_id = sprint.id

    ov1 = await client.get(f"/api/v1/projects/{project_id}/overview", headers=headers)
    assert ov1.status_code == 200, ov1.text
    ov1_data = ov1.json()
    assert ov1_data["project_status"] == "in_progress"
    mods1 = {m["key"]: m for p in ov1_data["phases"] for m in p["modules"]}
    assert mods1["backlog"]["status"] == "in_progress"
    assert mods1["sprint"]["status"] == "in_progress"
    assert ov1_data["phases"][2]["done"] == 0

    # 3. Оцениваем задачу и активируем спринт -> backlog=done, sprint=done.
    async with begin_immediate(app.state.session_factory) as session:
        item_row = await session.scalar(
            select(BacklogItem).where(BacklogItem.id == backlog_item_id)
        )
        sprint_row = await session.scalar(select(Sprint).where(Sprint.id == sprint_id))
        assert item_row is not None
        assert sprint_row is not None
        item_row.estimate_hours = 4.0
        sprint_row.status = "active"

    ov2 = await client.get(f"/api/v1/projects/{project_id}/overview", headers=headers)
    assert ov2.status_code == 200, ov2.text
    ov2_data = ov2.json()
    mods2 = {m["key"]: m for p in ov2_data["phases"] for m in p["modules"]}
    assert mods2["backlog"]["status"] == "done"
    assert mods2["sprint"]["status"] == "done"
    assert ov2_data["phases"][2]["done"] == 2
    assert ov2_data["project_status"] == "in_progress"

    # 4. Закрываем остальные 5 модулей -> все 7 модулей done, project_status == "completed".
    now = datetime.now(UTC)
    async with begin_immediate(app.state.session_factory) as session:
        for mod_name in ("ikr", "research_plan", "smarter", "canvas", "story_map"):
            session.add(
                Artifact(
                    project_id=project_id,
                    module_type=mod_name,
                    status="done",
                    current_version=1,
                    data_json={"ok": True},
                    updated_at=now,
                )
            )

    ov3 = await client.get(f"/api/v1/projects/{project_id}/overview", headers=headers)
    assert ov3.status_code == 200, ov3.text
    ov3_data = ov3.json()
    assert ov3_data["project_status"] == "completed"
    assert ov3_data["current_stage"] is None
    assert [p["done"] for p in ov3_data["phases"]] == [2, 3, 2]


async def test_retro_improvement_promises_backcompat_verification_and_project_isolation(
    app: FastAPI,
    client: AsyncClient,
) -> None:
    """Проверяет обратную совместимость улучшений, закрытие обещаний и изоляцию между проектами."""
    owner_token, _owner_id = await _register_user(
        client, name="Владелец Ретро", email="retro-owner@example.com"
    )
    member_token, member_id = await _register_user(
        client, name="Участник Ретро", email="retro-member@example.com"
    )
    outsider_token, _outsider_id = await _register_user(
        client, name="Чужой Ретро", email="retro-outsider@example.com"
    )
    owner_headers = {"Authorization": f"Bearer {owner_token}"}
    member_headers = {"Authorization": f"Bearer {member_token}"}
    outsider_headers = {"Authorization": f"Bearer {outsider_token}"}

    project_id = await _create_project(client, token=owner_token, title="Проект с ретро-обещаниями")
    foreign_project_id = await _create_project(
        client, token=outsider_token, title="Чужой проект ретро"
    )

    add_member_resp = await client.post(
        f"/api/v1/projects/{project_id}/members",
        headers=owner_headers,
        json={"email": "retro-member@example.com"},
    )
    assert add_member_resp.status_code == 201, add_member_resp.text

    # 1. Старая запись без 4 новых полей валидируется с дефолтами status="open", остальное None.
    async with begin_immediate(app.state.session_factory) as session:
        legacy_row = TeamReview(
            project_id=project_id,
            sprint_id=None,
            kind="retro",
            review_date="2026-12-01",
            author_user_id=_owner_id,
            version=1,
            data_json={
                "summary": "Старое ретро",
                "items": {
                    "improvements": [
                        {
                            "action": "Старое обещание",
                            "owner_user_id": None,
                            "due_date": "2026-12-10",
                        }
                    ]
                },
            },
        )
        session.add(legacy_row)
        await session.flush()
        legacy_id = legacy_row.id

    list_legacy = await client.get(
        f"/api/v1/projects/{project_id}/team-reviews",
        headers=owner_headers,
        params={"kind": "retro"},
    )
    assert list_legacy.status_code == 200, list_legacy.text
    legacy_out = next(row for row in list_legacy.json() if row["id"] == legacy_id)
    assert legacy_out["items"]["improvements"] == [
        {
            "action": "Старое обещание",
            "owner_user_id": None,
            "due_date": "2026-12-10",
            "status": "open",
            "outcome_note": None,
            "verified_in_review_id": None,
            "verified_at": None,
        }
    ]

    # 2. Создаём Retro 1 с обещанием и Retro 2, затем второй участник закрывает обещание.
    retro1_resp = await client.post(
        f"/api/v1/projects/{project_id}/team-reviews",
        headers=owner_headers,
        json={
            "kind": "retro",
            "review_date": "2026-12-10",
            "summary": "Ретро 1",
            "items": {
                "improvements": [
                    {
                        "action": "Добавлять критерий приёмки в каждую агентную задачу",
                        "owner_user_id": member_id,
                        "due_date": "2026-12-15",
                    }
                ]
            },
        },
    )
    assert retro1_resp.status_code == 201, retro1_resp.text
    retro1 = retro1_resp.json()

    retro2_resp = await client.post(
        f"/api/v1/projects/{project_id}/team-reviews",
        headers=owner_headers,
        json={
            "kind": "retro",
            "review_date": "2026-12-14",
            "summary": "Ретро 2",
        },
    )
    assert retro2_resp.status_code == 201, retro2_resp.text
    retro2 = retro2_resp.json()

    verify_patch = await client.patch(
        f"/api/v1/projects/{project_id}/team-reviews/{retro1['id']}",
        headers=member_headers,
        json={
            "expected_version": 1,
            "items": {
                **retro1["items"],
                "improvements": [
                    {
                        "action": "Добавлять критерий приёмки в каждую агентную задачу",
                        "owner_user_id": member_id,
                        "due_date": "2026-12-15",
                        "status": "done",
                        "outcome_note": "  в 4 из 5 агентных задач был критерий приёмки  ",
                        "verified_in_review_id": retro2["id"],
                        "verified_at": "2026-12-14",
                    }
                ],
            },
        },
    )
    assert verify_patch.status_code == 200, verify_patch.text
    verified = verify_patch.json()
    assert verified["version"] == 2
    assert verified["items"]["improvements"][0] == {
        "action": "Добавлять критерий приёмки в каждую агентную задачу",
        "owner_user_id": member_id,
        "due_date": "2026-12-15",
        "status": "done",
        "outcome_note": "в 4 из 5 агентных задач был критерий приёмки",
        "verified_in_review_id": retro2["id"],
        "verified_at": "2026-12-14",
    }

    # Владелец видит подтверждённое обещание в общем списке встреч.
    owner_list = await client.get(
        f"/api/v1/projects/{project_id}/team-reviews",
        headers=owner_headers,
        params={"kind": "retro"},
    )
    assert owner_list.status_code == 200, owner_list.text
    owner_retro1 = next(row for row in owner_list.json() if row["id"] == retro1["id"])
    assert owner_retro1["items"]["improvements"][0]["status"] == "done"
    assert (
        owner_retro1["items"]["improvements"][0]["outcome_note"]
        == "в 4 из 5 агентных задач был критерий приёмки"
    )
    assert owner_retro1["items"]["improvements"][0]["verified_in_review_id"] == retro2["id"]

    # 3. Пустая строка outcome_note -> None, невалидная дата или лишнее поле -> 422.
    blank_note_patch = await client.patch(
        f"/api/v1/projects/{project_id}/team-reviews/{retro1['id']}",
        headers=owner_headers,
        json={
            "expected_version": 2,
            "items": {
                **verified["items"],
                "improvements": [
                    {
                        **verified["items"]["improvements"][0],
                        "outcome_note": "   ",
                    }
                ],
            },
        },
    )
    assert blank_note_patch.status_code == 200, blank_note_patch.text
    assert blank_note_patch.json()["items"]["improvements"][0]["outcome_note"] is None

    bad_date_patch = await client.patch(
        f"/api/v1/projects/{project_id}/team-reviews/{retro1['id']}",
        headers=owner_headers,
        json={
            "expected_version": 3,
            "items": {
                "improvements": [
                    {
                        "action": "Тест даты",
                        "verified_at": "14.12.2026",
                    }
                ]
            },
        },
    )
    assert bad_date_patch.status_code == 422

    extra_key_patch = await client.patch(
        f"/api/v1/projects/{project_id}/team-reviews/{retro1['id']}",
        headers=owner_headers,
        json={
            "expected_version": 3,
            "items": {
                "improvements": [
                    {
                        "action": "Тест extra",
                        "unknown_flag": True,
                    }
                ]
            },
        },
    )
    assert extra_key_patch.status_code == 422

    # 4. Cross-project isolation: чужой или несуществующий verified_in_review_id -> 404 NOT_FOUND.
    foreign_review_resp = await client.post(
        f"/api/v1/projects/{foreign_project_id}/team-reviews",
        headers=outsider_headers,
        json={"kind": "retro", "summary": "Чужое ретро"},
    )
    assert foreign_review_resp.status_code == 201, foreign_review_resp.text
    foreign_review_id = foreign_review_resp.json()["id"]

    for target_ref in (foreign_review_id, "missing-review-id-999"):
        cross_post = await client.post(
            f"/api/v1/projects/{project_id}/team-reviews",
            headers=owner_headers,
            json={
                "kind": "retro",
                "summary": "Попытка чужой ссылки",
                "items": {
                    "improvements": [
                        {
                            "action": "Проверка изоляции POST",
                            "status": "done",
                            "verified_in_review_id": target_ref,
                        }
                    ]
                },
            },
        )
        assert cross_post.status_code == 404
        assert ErrorResponse.model_validate(cross_post.json()).error.code == "NOT_FOUND"

        cross_patch = await client.patch(
            f"/api/v1/projects/{project_id}/team-reviews/{retro1['id']}",
            headers=owner_headers,
            json={
                "expected_version": 3,
                "items": {
                    "improvements": [
                        {
                            "action": "Проверка изоляции PATCH",
                            "status": "done",
                            "verified_in_review_id": target_ref,
                        }
                    ]
                },
            },
        )
        assert cross_patch.status_code == 404
        assert ErrorResponse.model_validate(cross_patch.json()).error.code == "NOT_FOUND"
