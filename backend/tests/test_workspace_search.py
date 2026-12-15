"""TDD-тесты живого поиска внутри проекта (`GET /api/v1/search?project_id=...`)."""

from httpx import AsyncClient


async def _register(client: AsyncClient, idx: int) -> tuple[dict[str, str], str]:
    resp = await client.post(
        "/api/v1/auth/register",
        json={
            "name": f"Search User {idx}",
            "email": f"search-user-{idx}@example.com",
            "password": "Password12345!",
        },
    )
    assert resp.status_code == 201
    data = resp.json()
    return {"Authorization": f"Bearer {data['access_token']}"}, data["user"]["id"]


async def _create_project(client: AsyncClient, headers: dict[str, str], title: str) -> str:
    resp = await client.post(
        "/api/v1/projects",
        headers=headers,
        json={"title": title, "description": f"Описание {title}"},
    )
    assert resp.status_code == 201
    return str(resp.json()["id"])


async def test_workspace_search_filters_by_project_and_enforces_404_isolation(
    client: AsyncClient,
) -> None:
    owner_h, _ = await _register(client, 1)
    outsider_h, _ = await _register(client, 2)
    project_a = await _create_project(client, owner_h, "Альфа Поиск Уникальный")
    project_b = await _create_project(client, owner_h, "Бета Поиск Уникальный")
    foreign_p = await _create_project(client, outsider_h, "Чужой Поиск")

    mat_a = await client.post(
        f"/api/v1/projects/{project_a}/materials",
        headers=owner_h,
        json={"title": "Заметка Альфа Квант", "kind": "note", "content": "Текст альфа"},
    )
    assert mat_a.status_code == 201
    mat_b = await client.post(
        f"/api/v1/projects/{project_b}/materials",
        headers=owner_h,
        json={"title": "Заметка Бета Квант", "kind": "note", "content": "Текст бета"},
    )
    assert mat_b.status_code == 201

    scoped = await client.get(
        "/api/v1/search",
        headers=owner_h,
        params={"q": "Квант", "project_id": project_a},
    )
    assert scoped.status_code == 200
    hits = scoped.json()
    assert len(hits) == 1
    assert hits[0]["kind"] == "material"
    assert hits[0]["project_id"] == project_a
    assert hits[0]["snippet"] is not None

    no_project_hits = await client.get(
        "/api/v1/search",
        headers=owner_h,
        params={"q": "Альфа Поиск", "project_id": project_a},
    )
    assert no_project_hits.status_code == 200
    assert all(item["kind"] != "project" for item in no_project_hits.json())

    global_hits = await client.get("/api/v1/search", headers=owner_h, params={"q": "Квант"})
    assert global_hits.status_code == 200
    assert {item["project_id"] for item in global_hits.json()} == {project_a, project_b}

    for forbidden_id in (foreign_p, "nonexistent-project-id"):
        denied = await client.get(
            "/api/v1/search",
            headers=owner_h,
            params={"q": "Поиск", "project_id": forbidden_id},
        )
        assert denied.status_code == 404
        assert denied.json()["error"]["code"] == "NOT_FOUND"


async def test_workspace_search_finds_sprints_reviews_and_artifact_field_keys(
    client: AsyncClient,
) -> None:
    owner_h, _ = await _register(client, 3)
    project_id = await _create_project(client, owner_h, "Поиск Сущностей")
    base = f"/api/v1/projects/{project_id}"

    put_smarter = await client.put(
        f"{base}/artifacts/smarter",
        headers=owner_h,
        json={
            "expected_version": 0,
            "data": {
                "specific": "Чёткая цель команды на пилот",
                "measurable": (
                    "Довести конверсию онбординга до 85 процентов среди "
                    "тестовых студенческих групп к концу декабря"
                ),
            },
        },
    )
    assert put_smarter.status_code == 200

    put_ikr = await client.put(
        f"{base}/artifacts/ikr",
        headers=owner_h,
        json={
            "expected_version": 0,
            "data": {"level_2_no_system": "Напоминание приходит автоматически без трекера"},
        },
    )
    assert put_ikr.status_code == 200

    sprint_resp = await client.post(
        f"{base}/sprints",
        headers=owner_h,
        json={
            "title": "Спринт Пилота",
            "goal": "Запустить телеметрию воронки онбординга в проде",
            "definition_of_done": "Покрытие тестами и проверка критериев качества",
        },
    )
    assert sprint_resp.status_code == 201
    sprint_id = sprint_resp.json()["id"]

    review_resp = await client.post(
        f"{base}/team-reviews",
        headers=owner_h,
        json={
            "kind": "retro",
            "review_date": "2026-12-14",
            "sprint_id": sprint_id,
            "summary": "Разобрали ретроспективный телемост и договорённости",
            "items": {
                "completed": ["Закрыли фичу навигации"],
                "improvements": [{"action": "Проверять критерии приёмки перед сдачей"}],
            },
        },
    )
    assert review_resp.status_code == 201
    review_id = review_resp.json()["id"]

    art_resp = await client.get(
        "/api/v1/search",
        headers=owner_h,
        params={"q": "85 процентов", "project_id": project_id},
    )
    assert art_resp.status_code == 200
    art_hits = art_resp.json()
    assert len(art_hits) == 1
    assert art_hits[0]["kind"] == "artifact"
    assert art_hits[0]["title"] == "smarter"
    assert art_hits[0]["field_key"] == "measurable"
    assert art_hits[0]["snippet"] is not None
    assert len(art_hits[0]["snippet"]) <= 110
    assert "85 процентов" in art_hits[0]["snippet"]

    ikr_resp = await client.get(
        "/api/v1/search",
        headers=owner_h,
        params={"q": "без трекера", "project_id": project_id},
    )
    assert ikr_resp.status_code == 200
    assert ikr_resp.json()[0]["field_key"] == "level_2_no_system"

    sp_resp = await client.get(
        "/api/v1/search",
        headers=owner_h,
        params={"q": "телеметрию", "project_id": project_id},
    )
    assert sp_resp.status_code == 200
    sp_hits = sp_resp.json()
    assert [hit["kind"] for hit in sp_hits] == ["sprint"]
    assert sp_hits[0]["id"] == sprint_id
    assert "телеметрию" in (sp_hits[0]["snippet"] or "")

    rev_resp = await client.get(
        "/api/v1/search",
        headers=owner_h,
        params={"q": "телемост", "project_id": project_id},
    )
    assert rev_resp.status_code == 200
    rev_hits = rev_resp.json()
    assert [hit["kind"] for hit in rev_hits] == ["review"]
    assert rev_hits[0]["id"] == review_id
    assert rev_hits[0]["title"].startswith("Ретро · 2026-12-14")
    assert "телемост" in (rev_hits[0]["snippet"] or "")
