"""Тесты Wave 2 Подэтап 3B: CRUD бэклога, фильтры, reorder, agent-brief и снятие участника."""

from collections.abc import Callable
from datetime import UTC, datetime, timedelta

from fastapi import FastAPI
from httpx import AsyncClient

from app.config import Settings
from app.core.errors import ErrorResponse
from app.schemas.backlog import compute_backlog_cycle_time
from app.storage.database import begin_immediate
from app.storage.models import Artifact, BacklogItem, Sprint
from tests.conftest import ClientOpener


def _auth(token: str) -> dict[str, str]:
    """Формирует заголовок Bearer-авторизации."""
    return {"Authorization": f"Bearer {token}"}


async def _register_user(
    client: AsyncClient,
    *,
    name: str,
    email: str,
) -> tuple[str, str]:
    """Регистрирует пользователя и возвращает (access_token, user_id)."""
    resp = await client.post(
        "/api/v1/auth/register",
        json={"name": name, "email": email, "password": "strong-pass-123"},
    )
    assert resp.status_code == 201, resp.text
    data = resp.json()
    return str(data["access_token"]), str(data["user"]["id"])


async def _create_project(
    client: AsyncClient,
    token: str,
    *,
    title: str = "Проект бэклога",
    description: str = "Сервис анализа подписок",
) -> str:
    """Создаёт проект и возвращает его ID."""
    resp = await client.post(
        "/api/v1/projects",
        headers=_auth(token),
        json={"title": title, "description": description},
    )
    assert resp.status_code == 201, resp.text
    return str(resp.json()["id"])


async def test_backlog_crud_filters_cyrillic_and_positions(client: AsyncClient) -> None:
    """Проверяет CRUD бэклога, кириллический поиск q, alias type и нормализацию position."""
    owner_tok, _owner_id = await _register_user(client, name="Лид", email="bl-lead@example.com")
    member_tok, member_id = await _register_user(
        client, name="Разработчик", email="bl-dev@example.com"
    )
    project_id = await _create_project(client, owner_tok)

    add_member = await client.post(
        f"/api/v1/projects/{project_id}/members",
        headers=_auth(owner_tok),
        json={"email": "bl-dev@example.com"},
    )
    assert add_member.status_code == 201, add_member.text

    # Пустой бэклог на старте.
    empty_list = await client.get(
        f"/api/v1/projects/{project_id}/backlog", headers=_auth(member_tok)
    )
    assert empty_list.status_code == 200, empty_list.text
    assert empty_list.json() == {
        "backlog_version": 0,
        "items": [],
        "cycle_time": {"median_hours": None, "sample_size": 0},
    }

    # Создаём 3 задачи с разными типами, приоритетами, исполнителями и кириллицей.
    r1 = await client.post(
        f"/api/v1/projects/{project_id}/backlog",
        headers=_auth(owner_tok),
        json={
            "title": "Парсер банковских Подписок",
            "item_type": "story",
            "priority": "high",
            "status": "in_progress",
            "epic": "Импорт Выписок",
            "assignee_user_id": member_id,
            "executor": "human",
            "executor_reason": "Нужна ручная проверка формата CSV",
            "estimate_hours": 6.5,
            "story_points": 5,
            "acceptance_criteria": ["Загружается CSV без ошибок"],
        },
    )
    assert r1.status_code == 201, r1.text
    item1 = r1.json()
    assert item1["position"] == 0
    assert item1["version"] == 1
    assert item1["assignee_user_id"] == member_id

    r2 = await client.post(
        f"/api/v1/projects/{project_id}/backlog",
        headers=_auth(member_tok),
        json={
            "title": "Исправить падение при пустом файле",
            "item_type": "bug",
            "priority": "critical",
            "status": "todo",
            "epic": "Надёжность",
            "executor": "agent",
            "executor_reason": "Требует Автогенерации unit-тестов",
            "story_points": 2,
            "acceptance_criteria": ["Возвращается 422 VALIDATION_ERROR"],
        },
    )
    assert r2.status_code == 201, r2.text
    item2 = r2.json()
    assert item2["position"] == 1

    r3 = await client.post(
        f"/api/v1/projects/{project_id}/backlog",
        headers=_auth(owner_tok),
        json={
            "title": "Настроить метрики удержания",
            "item_type": "task",
            "priority": "medium",
            "status": "done",
            "epic": "Аналитика Продукта",
            "executor": "human",
            "executor_reason": "Согласование с командой",
        },
    )
    assert r3.status_code == 201, r3.text
    item3 = r3.json()
    assert item3["position"] == 2

    # Полный список и проверка backlog_version == 3.
    all_resp = await client.get(f"/api/v1/projects/{project_id}/backlog", headers=_auth(owner_tok))
    assert all_resp.status_code == 200
    all_data = all_resp.json()
    assert all_data["backlog_version"] == 3
    assert [it["id"] for it in all_data["items"]] == [item1["id"], item2["id"], item3["id"]]

    # Фильтр по alias `type`, priority, status, assignee_user_id, executor.
    by_type = await client.get(
        f"/api/v1/projects/{project_id}/backlog",
        headers=_auth(owner_tok),
        params={"type": "bug", "priority": "critical", "status": "todo", "executor": "agent"},
    )
    assert by_type.status_code == 200
    assert [it["id"] for it in by_type.json()["items"]] == [item2["id"]]

    by_assignee = await client.get(
        f"/api/v1/projects/{project_id}/backlog",
        headers=_auth(owner_tok),
        params={"assignee_user_id": member_id},
    )
    assert by_assignee.status_code == 200
    assert [it["id"] for it in by_assignee.json()["items"]] == [item1["id"]]

    # Кириллический регистронезависимый поиск q по title, epic и executor_reason.
    q_title = await client.get(
        f"/api/v1/projects/{project_id}/backlog",
        headers=_auth(owner_tok),
        params={"q": "подписок"},
    )
    assert [it["id"] for it in q_title.json()["items"]] == [item1["id"]]

    q_epic = await client.get(
        f"/api/v1/projects/{project_id}/backlog",
        headers=_auth(owner_tok),
        params={"q": "АНАЛИТИКА"},
    )
    assert [it["id"] for it in q_epic.json()["items"]] == [item3["id"]]

    q_reason = await client.get(
        f"/api/v1/projects/{project_id}/backlog",
        headers=_auth(owner_tok),
        params={"q": "автогенерации"},
    )
    assert [it["id"] for it in q_reason.json()["items"]] == [item2["id"]]

    # Частичное обновление PATCH: unset сохраняет поля, null сбрасывает nullable.
    patch_ok = await client.patch(
        f"/api/v1/projects/{project_id}/backlog/{item1['id']}",
        headers=_auth(owner_tok),
        json={
            "expected_version": 1,
            "title": "Парсер подписок v2",
            "estimate_hours": None,
            "assignee_user_id": None,
        },
    )
    assert patch_ok.status_code == 200, patch_ok.text
    patched = patch_ok.json()
    assert patched["title"] == "Парсер подписок v2"
    assert patched["epic"] == "Импорт Выписок"
    assert patched["estimate_hours"] is None
    assert patched["assignee_user_id"] is None
    assert patched["story_points"] == 5
    assert patched["version"] == 2

    # Конфликт версий при PATCH -> 409 BACKLOG_VERSION_CONFLICT.
    patch_conflict = await client.patch(
        f"/api/v1/projects/{project_id}/backlog/{item1['id']}",
        headers=_auth(owner_tok),
        json={"expected_version": 1, "title": "Устаревшая правка"},
    )
    assert patch_conflict.status_code == 409
    assert (
        ErrorResponse.model_validate(patch_conflict.json()).error.code == "BACKLOG_VERSION_CONFLICT"
    )

    # Удаление средней карточки -> 204 и пересчёт position в 0..1, backlog_version == 5.
    del_resp = await client.delete(
        f"/api/v1/projects/{project_id}/backlog/{item2['id']}",
        headers=_auth(owner_tok),
    )
    assert del_resp.status_code == 204
    assert del_resp.content == b""

    after_del = await client.get(f"/api/v1/projects/{project_id}/backlog", headers=_auth(owner_tok))
    assert after_del.status_code == 200
    after_del_data = after_del.json()
    assert after_del_data["backlog_version"] == 5
    assert [(it["id"], it["position"]) for it in after_del_data["items"]] == [
        (item1["id"], 0),
        (item3["id"], 1),
    ]


async def test_backlog_reorder_and_conflicts(client: AsyncClient) -> None:
    """Проверяет перестановку в начало списка, после карточки, 409 и 404 при reorder."""
    token, _user_id = await _register_user(client, name="Менеджер", email="bl-reorder@example.com")
    project_id = await _create_project(client, token)

    created_ids: list[str] = []
    for title in ("Задача A", "Задача B", "Задача C"):
        resp = await client.post(
            f"/api/v1/projects/{project_id}/backlog",
            headers=_auth(token),
            json={"title": title},
        )
        assert resp.status_code == 201
        created_ids.append(resp.json()["id"])

    id_a, id_b, id_c = created_ids

    # Перенос C в начало (after_item_id=None).
    move_top = await client.post(
        f"/api/v1/projects/{project_id}/backlog/reorder",
        headers=_auth(token),
        json={"item_id": id_c, "after_item_id": None, "backlog_version": 3},
    )
    assert move_top.status_code == 200, move_top.text
    top_data = move_top.json()
    assert top_data["backlog_version"] == 4
    assert [(it["id"], it["position"]) for it in top_data["items"]] == [
        (id_c, 0),
        (id_a, 1),
        (id_b, 2),
    ]

    # Перенос A после B -> [C, B, A].
    move_after = await client.post(
        f"/api/v1/projects/{project_id}/backlog/reorder",
        headers=_auth(token),
        json={"item_id": id_a, "after_item_id": id_b, "backlog_version": 4},
    )
    assert move_after.status_code == 200, move_after.text
    after_data = move_after.json()
    assert after_data["backlog_version"] == 5
    assert [(it["id"], it["position"]) for it in after_data["items"]] == [
        (id_c, 0),
        (id_b, 1),
        (id_a, 2),
    ]

    # Устаревший backlog_version -> 409 BACKLOG_VERSION_CONFLICT.
    stale = await client.post(
        f"/api/v1/projects/{project_id}/backlog/reorder",
        headers=_auth(token),
        json={"item_id": id_a, "after_item_id": None, "backlog_version": 4},
    )
    assert stale.status_code == 409
    assert ErrorResponse.model_validate(stale.json()).error.code == "BACKLOG_VERSION_CONFLICT"

    # Несуществующий item_id или after_item_id -> 404 NOT_FOUND.
    missing_item = await client.post(
        f"/api/v1/projects/{project_id}/backlog/reorder",
        headers=_auth(token),
        json={"item_id": "nonexistent-id", "after_item_id": None, "backlog_version": 5},
    )
    assert missing_item.status_code == 404
    assert ErrorResponse.model_validate(missing_item.json()).error.code == "NOT_FOUND"

    missing_after = await client.post(
        f"/api/v1/projects/{project_id}/backlog/reorder",
        headers=_auth(token),
        json={"item_id": id_a, "after_item_id": "nonexistent-anchor", "backlog_version": 5},
    )
    assert missing_after.status_code == 404
    assert ErrorResponse.model_validate(missing_after.json()).error.code == "NOT_FOUND"


async def test_backlog_validation_idor_and_quota(
    app_client_factory: ClientOpener,
    test_settings_factory: Callable[..., Settings],
) -> None:
    """Проверяет 422 для чужого assignee, 404 IDOR и 409 QUOTA_EXCEEDED."""
    settings = test_settings_factory(db_name="backlog_quota.sqlite").model_copy(
        update={"max_backlog_items_per_project": 2}
    )
    async with app_client_factory(settings=settings) as (_app, client):
        owner_tok, _owner_id = await _register_user(
            client, name="Владелец", email="bl-q-owner@example.com"
        )
        stranger_tok, stranger_id = await _register_user(
            client, name="Посторонний", email="bl-q-stranger@example.com"
        )

        project_id = await _create_project(client, owner_tok)
        stranger_proj_id = await _create_project(client, stranger_tok, title="Чужой проект")

        # Не-участник проекта в assignee_user_id при POST -> 422 VALIDATION_ERROR.
        bad_assignee_create = await client.post(
            f"/api/v1/projects/{project_id}/backlog",
            headers=_auth(owner_tok),
            json={"title": "Чужой исполнитель", "assignee_user_id": stranger_id},
        )
        assert bad_assignee_create.status_code == 422
        assert (
            ErrorResponse.model_validate(bad_assignee_create.json()).error.code
            == "VALIDATION_ERROR"
        )

        # Создаём 2 карточки (лимит квоты = 2).
        c1 = await client.post(
            f"/api/v1/projects/{project_id}/backlog",
            headers=_auth(owner_tok),
            json={"title": "Карточка 1"},
        )
        assert c1.status_code == 201
        item1_id = c1.json()["id"]

        c2 = await client.post(
            f"/api/v1/projects/{project_id}/backlog",
            headers=_auth(owner_tok),
            json={"title": "Карточка 2"},
        )
        assert c2.status_code == 201

        # 3-я карточка -> 409 QUOTA_EXCEEDED.
        quota_resp = await client.post(
            f"/api/v1/projects/{project_id}/backlog",
            headers=_auth(owner_tok),
            json={"title": "Лишняя карточка"},
        )
        assert quota_resp.status_code == 409
        assert ErrorResponse.model_validate(quota_resp.json()).error.code == "QUOTA_EXCEEDED"

        # Не-участник проекта в assignee_user_id при PATCH -> 422 VALIDATION_ERROR.
        bad_assignee_patch = await client.patch(
            f"/api/v1/projects/{project_id}/backlog/{item1_id}",
            headers=_auth(owner_tok),
            json={"expected_version": 1, "assignee_user_id": stranger_id},
        )
        assert bad_assignee_patch.status_code == 422
        assert (
            ErrorResponse.model_validate(bad_assignee_patch.json()).error.code == "VALIDATION_ERROR"
        )

        # Создаём карточку в чужом проекте и проверяем IDOR 404 со всех маршрутов.
        stranger_item = await client.post(
            f"/api/v1/projects/{stranger_proj_id}/backlog",
            headers=_auth(stranger_tok),
            json={"title": "Секретная карточка"},
        )
        assert stranger_item.status_code == 201
        stranger_item_id = stranger_item.json()["id"]

        idor_checks = [
            await client.get(
                f"/api/v1/projects/{stranger_proj_id}/backlog", headers=_auth(owner_tok)
            ),
            await client.post(
                f"/api/v1/projects/{stranger_proj_id}/backlog",
                headers=_auth(owner_tok),
                json={"title": "Взлом"},
            ),
            await client.patch(
                f"/api/v1/projects/{project_id}/backlog/{stranger_item_id}",
                headers=_auth(owner_tok),
                json={"expected_version": 1, "title": "Подмена"},
            ),
            await client.delete(
                f"/api/v1/projects/{project_id}/backlog/{stranger_item_id}",
                headers=_auth(owner_tok),
            ),
            await client.post(
                f"/api/v1/projects/{project_id}/backlog/reorder",
                headers=_auth(owner_tok),
                json={"item_id": item1_id, "after_item_id": stranger_item_id, "backlog_version": 2},
            ),
            await client.post(
                f"/api/v1/projects/{project_id}/backlog/{stranger_item_id}/agent-brief",
                headers=_auth(owner_tok),
            ),
        ]
        for resp in idor_checks:
            assert resp.status_code == 404, resp.text
            assert ErrorResponse.model_validate(resp.json()).error.code == "NOT_FOUND"


async def test_backlog_agent_brief_and_member_removal(
    app: FastAPI,
    client: AsyncClient,
) -> None:
    """Проверяет agent-brief (с SMARTER + активным спринтом) и сброс assignee при удалении."""
    owner_tok, _owner_id = await _register_user(
        client, name="Владелец", email="bl-brief-owner@example.com"
    )
    m1_tok, m1_id = await _register_user(client, name="Участник 1", email="bl-m1@example.com")
    _m2_tok, m2_id = await _register_user(client, name="Участник 2", email="bl-m2@example.com")

    project_id = await _create_project(
        client,
        owner_tok,
        title="Трекер подписок",
        description="Помогает находить забытые регулярные списания",
    )

    for email in ("bl-m1@example.com", "bl-m2@example.com"):
        added = await client.post(
            f"/api/v1/projects/{project_id}/members",
            headers=_auth(owner_tok),
            json={"email": email},
        )
        assert added.status_code == 201

    onb = await client.put(
        f"/api/v1/projects/{project_id}/onboarding",
        headers=_auth(owner_tok),
        json={
            "idea_summary": "Автоматический сканер выписок студентов",
            "needs_idea_help": False,
            "team_info": "3 разработчика и аналитик",
            "experience_level": "Junior+",
        },
    )
    assert onb.status_code == 200

    # Засеваем SMARTER-артефакт и активный спринт напрямую через app.state.session_factory.
    async with begin_immediate(app.state.session_factory) as session:
        session.add(
            Artifact(
                project_id=project_id,
                module_type="smarter",
                status="done",
                current_version=1,
                data_json={
                    "specific": "Собрать MVP парсера CSV за 2 недели",
                    "measurable": "Точность определения подписок >= 90%",
                    "final_statement": "Запустить пилот сканера CSV среди 50 студентов",
                },
            )
        )
        session.add(
            Sprint(
                project_id=project_id,
                number=1,
                title="Спринт 1: Ядро импорта",
                status="active",
                goal="Реализовать загрузку и разбор банковской выписки",
                start_date="2026-12-09",
                end_date="2026-12-16",
                definition_of_done="Юнит-тесты и код-ревью пройдены",
            )
        )

    # Создаём задачи с executor="human" (назначен m1) и executor="agent" (без исполнителя).
    human_resp = await client.post(
        f"/api/v1/projects/{project_id}/backlog",
        headers=_auth(owner_tok),
        json={
            "title": "Реализовать импорт CSV",
            "item_type": "story",
            "priority": "high",
            "epic": "Импорт",
            "assignee_user_id": m1_id,
            "executor": "human",
            "executor_reason": "Требует согласования с банком",
            "estimate_hours": 8.0,
            "story_points": 5,
            "acceptance_criteria": ["Файл до 5 МБ разбирается за 1 секунду"],
        },
    )
    assert human_resp.status_code == 201
    human_item = human_resp.json()

    agent_resp = await client.post(
        f"/api/v1/projects/{project_id}/backlog",
        headers=_auth(m1_tok),
        json={
            "title": "Покрыть парсер тестами",
            "item_type": "task",
            "priority": "medium",
            "executor": "agent",
            "executor_reason": "Изолированная алгоритмическая задача",
            "acceptance_criteria": ["Покрытие >= 90%"],
        },
    )
    assert agent_resp.status_code == 201
    agent_item = agent_resp.json()

    # Детерминированный agent-brief работает и для human, и для agent без изменения версии.
    for item in (human_item, agent_item):
        brief_resp = await client.post(
            f"/api/v1/projects/{project_id}/backlog/{item['id']}/agent-brief",
            headers=_auth(owner_tok),
        )
        assert brief_resp.status_code == 200, brief_resp.text
        brief = brief_resp.json()
        assert brief["item_id"] == item["id"]
        assert brief["executor"] == item["executor"]
        assert brief["title"] == item["title"]
        assert brief["acceptance_criteria"] == item["acceptance_criteria"]
        assert "Трекер подписок" in brief["context_summary"]
        assert "Автоматический сканер выписок студентов" in brief["brief_markdown"]
        assert "Запустить пилот сканера CSV среди 50 студентов" in brief["brief_markdown"]
        assert "Спринт 1: Ядро импорта" in brief["brief_markdown"]
        assert item["title"] in brief["brief_markdown"]
        assert "Передача внешнему агенту и приёмка" in brief["brief_markdown"]
        assert "вне DreamForge" in brief["brief_markdown"]
        assert "подтвердите статус задачи в бэклоге DreamForge" in brief["brief_markdown"]

    # Удаляем m1 (у него есть задача human_item) -> assignee_user_id сбрасывается,
    # version у human_item становится 2, version у agent_item остаётся 1, backlog_version 2 -> 3.
    del_m1 = await client.delete(
        f"/api/v1/projects/{project_id}/members/{m1_id}",
        headers=_auth(owner_tok),
    )
    assert del_m1.status_code == 204

    list_after_m1 = await client.get(
        f"/api/v1/projects/{project_id}/backlog", headers=_auth(owner_tok)
    )
    assert list_after_m1.status_code == 200
    data_m1 = list_after_m1.json()
    assert data_m1["backlog_version"] == 3
    by_id = {it["id"]: it for it in data_m1["items"]}
    assert by_id[human_item["id"]]["assignee_user_id"] is None
    assert by_id[human_item["id"]]["version"] == 2
    assert by_id[agent_item["id"]]["assignee_user_id"] is None
    assert by_id[agent_item["id"]]["version"] == 1

    # Удаляем m2 (у него нет назначенных задач) -> project.backlog_version НЕ меняется (остаётся 3).
    del_m2 = await client.delete(
        f"/api/v1/projects/{project_id}/members/{m2_id}",
        headers=_auth(owner_tok),
    )
    assert del_m2.status_code == 204

    list_after_m2 = await client.get(
        f"/api/v1/projects/{project_id}/backlog", headers=_auth(owner_tok)
    )
    assert list_after_m2.status_code == 200
    assert list_after_m2.json()["backlog_version"] == 3


async def test_backlog_result_url_validation_and_agent_brief(client: AsyncClient) -> None:
    """Проверяет строгую валидацию result_url (http/https), очистку и вывод в agent-brief."""
    owner_tok, _owner_id = await _register_user(
        client, name="Владелец URL", email="url-own@example.com"
    )
    project_id = await _create_project(client, owner_tok, title="Проект ссылок")

    for bad_url in (
        "javascript:alert(1)",
        "data:text/html,<script>alert(1)</script>",
        "file:///etc/passwd",
        "/relative/path",
        "https://",
        "https://example.com/with space",
        "https://example.com/" + "a" * 490,
    ):
        bad_post = await client.post(
            f"/api/v1/projects/{project_id}/backlog",
            headers=_auth(owner_tok),
            json={"title": "Некорректная ссылка", "result_url": bad_url},
        )
        assert bad_post.status_code == 422, (bad_url, bad_post.text)

    created = await client.post(
        f"/api/v1/projects/{project_id}/backlog",
        headers=_auth(owner_tok),
        json={
            "title": "Ссылка с пробелами",
            "executor": "agent",
            "result_url": "  https://github.com/org/repo/pull/42  ",
            "acceptance_criteria": ["PR открыт"],
        },
    )
    assert created.status_code == 201, created.text
    item = created.json()
    assert item["result_url"] == "https://github.com/org/repo/pull/42"

    brief_resp = await client.post(
        f"/api/v1/projects/{project_id}/backlog/{item['id']}/agent-brief",
        headers=_auth(owner_tok),
    )
    assert brief_resp.status_code == 200, brief_resp.text
    brief = brief_resp.json()
    assert brief["result_url"] == "https://github.com/org/repo/pull/42"
    assert "Ссылка на результат: https://github.com/org/repo/pull/42" in brief["brief_markdown"]

    bad_patch = await client.patch(
        f"/api/v1/projects/{project_id}/backlog/{item['id']}",
        headers=_auth(owner_tok),
        json={"expected_version": 1, "result_url": "javascript:void(0)"},
    )
    assert bad_patch.status_code == 422

    for bad_url in ("https:example.com", "https://example.com:99999"):
        bad_scheme_or_port = await client.patch(
            f"/api/v1/projects/{project_id}/backlog/{item['id']}",
            headers=_auth(owner_tok),
            json={"expected_version": 1, "result_url": bad_url},
        )
        assert bad_scheme_or_port.status_code == 422, bad_url

    # Обновляем на http:// и затем очищаем через "" и null.
    http_patch = await client.patch(
        f"/api/v1/projects/{project_id}/backlog/{item['id']}",
        headers=_auth(owner_tok),
        json={"expected_version": 1, "result_url": "http://localhost:8000/artifact"},
    )
    assert http_patch.status_code == 200, http_patch.text
    assert http_patch.json()["result_url"] == "http://localhost:8000/artifact"

    clear_empty = await client.patch(
        f"/api/v1/projects/{project_id}/backlog/{item['id']}",
        headers=_auth(owner_tok),
        json={"expected_version": 2, "result_url": "   "},
    )
    assert clear_empty.status_code == 200
    assert clear_empty.json()["result_url"] is None

    set_again = await client.patch(
        f"/api/v1/projects/{project_id}/backlog/{item['id']}",
        headers=_auth(owner_tok),
        json={"expected_version": 3, "result_url": "https://example.com/demo"},
    )
    assert set_again.status_code == 200
    assert set_again.json()["result_url"] == "https://example.com/demo"

    clear_null = await client.patch(
        f"/api/v1/projects/{project_id}/backlog/{item['id']}",
        headers=_auth(owner_tok),
        json={"expected_version": 4, "result_url": None},
    )
    assert clear_null.status_code == 200
    assert clear_null.json()["result_url"] is None


async def test_backlog_cycle_time_transitions_and_overview(
    app: FastAPI,
    client: AsyncClient,
) -> None:
    """Проверяет переходы started_at/completed_at, чистый расчёт медианы и /overview."""
    # Чистые edge-case расчёты медианы с округлением до 2 знаков.
    t0 = datetime(2026, 12, 15, 10, 0, tzinfo=UTC)
    assert compute_backlog_cycle_time([]).model_dump() == {"median_hours": None, "sample_size": 0}

    sample_items = [
        BacklogItem(
            id="s1",
            project_id="p",
            title="1h",
            status="done",
            started_at=t0,
            completed_at=t0 + timedelta(hours=1, minutes=20),
        ),
        BacklogItem(
            id="s2",
            project_id="p",
            title="3.5h",
            status="done",
            started_at=t0,
            completed_at=t0 + timedelta(hours=3, minutes=30),
        ),
        BacklogItem(
            id="s3",
            project_id="p",
            title="direct done",
            status="done",
            started_at=None,
            completed_at=None,
        ),
        BacklogItem(
            id="s4",
            project_id="p",
            title="still active",
            status="in_progress",
            started_at=t0,
            completed_at=None,
        ),
    ]
    ct = compute_backlog_cycle_time(sample_items)
    # Медиана (1.3333..., 3.5) = 2.4166... -> 2.42
    assert ct.sample_size == 2
    assert ct.median_hours == 2.42

    owner_tok, _owner_id = await _register_user(
        client, name="Лид цикла", email="cycle-lead@example.com"
    )
    project_id = await _create_project(client, owner_tok, title="Проект цикла")

    # 1. Создание в todo/done -> без меток; в in_progress -> ставится started_at.
    r_todo = await client.post(
        f"/api/v1/projects/{project_id}/backlog",
        headers=_auth(owner_tok),
        json={"title": "Из todo в work", "status": "todo"},
    )
    assert r_todo.status_code == 201
    d_todo = r_todo.json()
    assert d_todo["started_at"] is None
    assert d_todo["completed_at"] is None

    r_direct_done = await client.post(
        f"/api/v1/projects/{project_id}/backlog",
        headers=_auth(owner_tok),
        json={"title": "Сразу done при создании", "status": "done"},
    )
    assert r_direct_done.status_code == 201
    assert r_direct_done.json()["started_at"] is None
    assert r_direct_done.json()["completed_at"] is None

    r_direct_bypass = await client.post(
        f"/api/v1/projects/{project_id}/backlog",
        headers=_auth(owner_tok),
        json={"title": "Прямой todo -> done", "status": "todo"},
    )
    assert r_direct_bypass.status_code == 201
    p_bypass = await client.patch(
        f"/api/v1/projects/{project_id}/backlog/{r_direct_bypass.json()['id']}",
        headers=_auth(owner_tok),
        json={"expected_version": 1, "status": "done"},
    )
    assert p_bypass.status_code == 200
    assert p_bypass.json()["started_at"] is None
    assert p_bypass.json()["completed_at"] is None

    r_in_prog = await client.post(
        f"/api/v1/projects/{project_id}/backlog",
        headers=_auth(owner_tok),
        json={"title": "Сразу в работе", "status": "in_progress"},
    )
    assert r_in_prog.status_code == 201
    assert r_in_prog.json()["started_at"] is not None
    assert r_in_prog.json()["completed_at"] is None

    # Пока нет пар (started_at & completed_at) -> median_hours is None, sample_size == 0.
    ov0 = await client.get(f"/api/v1/projects/{project_id}/overview", headers=_auth(owner_tok))
    assert ov0.status_code == 200
    assert ov0.json()["cycle_time"] == {"median_hours": None, "sample_size": 0}

    # 2. Переход todo -> in_progress -> done и проверка возвратов done -> in_progress -> todo.
    start_todo = await client.patch(
        f"/api/v1/projects/{project_id}/backlog/{d_todo['id']}",
        headers=_auth(owner_tok),
        json={"expected_version": 1, "status": "in_progress"},
    )
    assert start_todo.status_code == 200
    started_val = start_todo.json()["started_at"]
    assert started_val is not None
    assert start_todo.json()["completed_at"] is None

    done_todo = await client.patch(
        f"/api/v1/projects/{project_id}/backlog/{d_todo['id']}",
        headers=_auth(owner_tok),
        json={"expected_version": 2, "status": "done"},
    )
    assert done_todo.status_code == 200
    assert done_todo.json()["started_at"] == started_val
    assert done_todo.json()["completed_at"] is not None

    # Возврат done -> in_progress сбрасывает completed_at, но сохраняет первый started_at.
    reopen = await client.patch(
        f"/api/v1/projects/{project_id}/backlog/{d_todo['id']}",
        headers=_auth(owner_tok),
        json={"expected_version": 3, "status": "in_progress"},
    )
    assert reopen.status_code == 200
    assert reopen.json()["started_at"] == started_val
    assert reopen.json()["completed_at"] is None

    # Перевод done -> todo после done тоже сбрасывает completed_at.
    done_again = await client.patch(
        f"/api/v1/projects/{project_id}/backlog/{d_todo['id']}",
        headers=_auth(owner_tok),
        json={"expected_version": 4, "status": "done"},
    )
    assert done_again.status_code == 200
    assert done_again.json()["completed_at"] is not None

    back_to_todo = await client.patch(
        f"/api/v1/projects/{project_id}/backlog/{d_todo['id']}",
        headers=_auth(owner_tok),
        json={"expected_version": 5, "status": "todo"},
    )
    assert back_to_todo.status_code == 200
    assert back_to_todo.json()["started_at"] == started_val
    assert back_to_todo.json()["completed_at"] is None

    # Прямое завершение todo -> done после возврата в очередь не должно попадать в медиану.
    direct_done_after_return = await client.patch(
        f"/api/v1/projects/{project_id}/backlog/{d_todo['id']}",
        headers=_auth(owner_tok),
        json={"expected_version": 6, "status": "done"},
    )
    assert direct_done_after_return.status_code == 200
    assert direct_done_after_return.json()["completed_at"] is None

    # Завершаем r_in_prog и задаём разницу 2.5 часа в БД для проверки медианы.
    finish_in_prog = await client.patch(
        f"/api/v1/projects/{project_id}/backlog/{r_in_prog.json()['id']}",
        headers=_auth(owner_tok),
        json={"expected_version": 1, "status": "done"},
    )
    assert finish_in_prog.status_code == 200
    assert finish_in_prog.json()["completed_at"] is not None

    async with begin_immediate(app.state.session_factory) as session:
        db_item = await session.get(BacklogItem, r_in_prog.json()["id"])
        assert db_item is not None
        db_item.started_at = t0
        db_item.completed_at = t0 + timedelta(hours=2, minutes=30)

    # Фильтр status=todo скрывает done из items, но cycle_time считается по всему проекту.
    bl_filtered = await client.get(
        f"/api/v1/projects/{project_id}/backlog?status=todo", headers=_auth(owner_tok)
    )
    assert bl_filtered.status_code == 200
    assert bl_filtered.json()["cycle_time"] == {"median_hours": 2.5, "sample_size": 1}

    ov1 = await client.get(f"/api/v1/projects/{project_id}/overview", headers=_auth(owner_tok))
    assert ov1.status_code == 200
    assert ov1.json()["cycle_time"] == {"median_hours": 2.5, "sample_size": 1}
