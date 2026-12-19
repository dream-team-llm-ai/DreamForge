"""Проверки изоляции новых сценариев пилота и конфликтов сохранения."""

import asyncio
from datetime import timedelta
from uuid import uuid4

from fastapi import FastAPI
from httpx import AsyncClient
from sqlalchemy import select

from app.storage.database import begin_immediate
from app.storage.models import AgentRun, Dialog, ProjectInvite, utc_now


async def _account(client: AsyncClient, number: int) -> tuple[dict[str, str], str]:
    result = await client.post(
        "/api/v1/auth/register",
        json={
            "email": f"pilot-{number}@example.com",
            "password": "Pilot1234!",
            "name": f"Team {number}",
        },
    )
    assert result.status_code == 201
    data = result.json()
    return {"Authorization": f"Bearer {data['access_token']}"}, data["user"]["id"]


async def test_demo_history_search_and_personal_autosave(client: AsyncClient) -> None:
    owner, _ = await _account(client, 1)
    outsider, _ = await _account(client, 2)
    demos = await asyncio.gather(
        client.post("/api/v1/projects/demo", headers=owner),
        client.post("/api/v1/projects/demo", headers=owner),
        client.post("/api/v1/projects/demo", headers=outsider),
    )
    assert [item.status_code for item in demos] == [200, 200, 200]
    project_id, same_id, other_id = (item.json()["id"] for item in demos)
    assert project_id == same_id and project_id != other_id
    base = f"/api/v1/projects/{project_id}"
    artifact = f"{base}/artifacts/ikr"
    seed = (await client.get(f"{base}/materials", headers=owner)).json()[0]
    assert seed["code"] == "M01"
    for version, text in enumerate(("Первый ФРАГМЕНТ", "Второй вывод")):
        updated = await client.put(
            artifact,
            headers=owner,
            json={"expected_version": version, "data": {"level_1_self_service": text}},
        )
        assert updated.status_code == 200
    assert (await client.get(f"{artifact}/versions", headers=outsider)).status_code == 404
    older = (await client.get(f"{artifact}/versions/1", headers=owner)).json()
    assert (
        older["author_name"] == "Team 1"
        and older["data"]["level_1_self_service"] == "Первый ФРАГМЕНТ"
    )
    for version, expected_status in [(1, 409), (2, 200)]:
        restored = await client.post(
            f"{artifact}/versions/1/restore", headers=owner, json={"expected_version": version}
        )
        assert restored.status_code == expected_status
    assert restored.json()["version"] == 3
    assert (await client.get(f"{artifact}/versions", headers=owner)).json()[0][
        "source"
    ] == "restore"

    for headers, present in [(owner, True), (outsider, False)]:
        search = await client.get("/api/v1/search", headers=headers, params={"q": "фрагмент"})
        assert search.status_code == 200
        assert (
            any(
                item["project_id"] == project_id and item["kind"] == "artifact"
                for item in search.json()
            )
            is present
        )
    invite = (await client.post(f"{base}/invite", headers=owner)).json()
    assert (
        await client.post(
            "/api/v1/project-invites/join", headers=outsider, json={"token": invite["token"]}
        )
    ).status_code == 200
    notes = await client.patch(
        f"{base}/materials/{seed['id']}",
        headers=outsider,
        json={"title": "Изменённый материал", "expected_updated_at": seed["updated_at"]},
    )
    assert notes.status_code == 200
    conflict = await client.patch(
        f"{base}/materials/{seed['id']}",
        headers=owner,
        json={"title": "Старая версия", "expected_updated_at": seed["updated_at"]},
    )
    assert conflict.status_code == 409
    workspace = f"{base}/workspace"
    draft = {
        "id": seed["id"],
        "title": "Черновик материала",
        "kind": "note",
        "status": "conducted",
        "conducted_at": "",
        "plan_action_ref": "",
        "content": "Личный текст",
        "updated_at": seed["updated_at"],
    }
    local = await client.put(
        workspace,
        headers=owner,
        json={
            "expected_revision": 0,
            "state": {
                "trainer_draft": "Личный черновик",
                "material_draft": {"draft": draft, "initial": draft},
            },
        },
    )
    assert local.status_code == 200
    assert (await client.get(workspace, headers=owner)).json()["state"][
        "trainer_draft"
    ] == "Личный черновик"
    assert (await client.get(workspace, headers=outsider)).json()["state"]["trainer_draft"] is None
    state = (await client.get(workspace, headers=owner)).json()["state"]
    assert state["material_draft"]["draft"]["updated_at"] == seed["updated_at"]
    assert (await client.get(workspace, headers=outsider)).json()["state"]["material_draft"] is None
    stale = await client.put(workspace, headers=owner, json={"expected_revision": 0, "state": {}})
    assert stale.status_code == 409
    assert (
        stale.json()["error"]["details"]["current_state"]["material_draft"]["draft"]["content"]
        == "Личный текст"
    )


async def test_applied_rationale_available_in_shared_dialog(client: AsyncClient) -> None:
    owner, _ = await _account(client, 1)
    member, _ = await _account(client, 2)
    project = (await client.post("/api/v1/projects/demo", headers=owner)).json()
    root = f"/api/v1/projects/{project['id']}"
    dialog_id = str(uuid4())
    response = await client.post(
        f"{root}/dialogs/first-message",
        headers=owner,
        json={
            "dialog_id": dialog_id,
            "client_message_id": str(uuid4()),
            "module_type": "ikr",
            "mode": "ikr",
            "content": "Помоги сформулировать ИКР",
        },
    )
    assert response.status_code == 200
    draft = response.json()["assistant_message"]["draft"]
    path = f"{root}/dialogs/{dialog_id}"
    assert (await client.get(path, headers=member)).status_code == 404
    applied = await client.post(
        f"{root}/drafts/{draft['id']}/apply", headers=owner, json={"rationale": "Обсудили"}
    )
    assert applied.status_code == 200
    assert applied.json()["rationale"] == "Обсудили"
    invite = (await client.post(f"{root}/invite", headers=owner)).json()
    joined = await client.post(
        "/api/v1/project-invites/join", headers=member, json={"token": invite["token"]}
    )
    assert joined.status_code == 200
    for headers in (owner, member):
        response = await client.get(path, headers=headers)
        assert response.status_code == 200
        read_draft = response.json()["turns"][0]["assistant_message"]["draft"]
        assert read_draft["id"] == draft["id"]
        assert read_draft["applied_rationale"] == "Обсудили"


async def test_invite_expiry_revoke_and_limits(app: FastAPI, client: AsyncClient) -> None:
    members = [await _account(client, index) for index in range(9)]
    owner = members[0][0]
    project = (await client.post("/api/v1/projects/demo", headers=owner)).json()
    url = f"/api/v1/projects/{project['id']}/invite"
    join = "/api/v1/project-invites/join"
    assert (await client.get(url, headers=owner)).json() == {"expires_at": None}
    invite = (await client.post(url, headers=owner)).json()
    assert (await client.get(url, headers=owner)).json() == {"expires_at": invite["expires_at"]}
    assert (await client.post(join, json={"token": invite["token"]})).status_code == 401
    assert (await client.delete(url, headers=owner)).status_code == 204
    assert (await client.get(url, headers=owner)).json() == {"expires_at": None}
    assert (
        await client.post(join, headers=members[1][0], json={"token": invite["token"]})
    ).status_code == 404
    invite = (await client.post(url, headers=owner)).json()
    async with begin_immediate(app.state.session_factory) as session:
        record = await session.get(ProjectInvite, project["id"])
        assert record is not None
        record.expires_at = utc_now() - timedelta(seconds=1)
    assert (await client.get(url, headers=owner)).json() == {"expires_at": None}
    assert (
        await client.post(join, headers=members[1][0], json={"token": invite["token"]})
    ).status_code == 404
    invite = (await client.post(url, headers=owner)).json()
    results = await asyncio.gather(
        *[
            client.post(join, headers=headers, json={"token": invite["token"]})
            for headers, _ in members[1:]
        ]
    )
    assert sorted(result.status_code for result in results) == [200] * 6 + [409] * 2
    joined_headers = next(
        headers
        for (headers, _), result in zip(members[1:], results, strict=True)
        if result.status_code == 200
    )
    assert (await client.delete(url, headers=joined_headers)).status_code == 403
    assert (await client.get(url, headers=joined_headers)).status_code == 403
    assert (
        await client.post(join, headers=joined_headers, json={"token": invite["token"]})
    ).status_code == 200


async def test_announcements_and_daily_metrics(app: FastAPI, client: AsyncClient) -> None:
    admin, admin_id = await _account(client, 1)
    member, _ = await _account(client, 2)
    app.state.settings.admin_user_ids = admin_id
    assert (await client.get("/api/v1/admin/metrics", headers=member)).status_code == 403
    news = "/api/v1/admin/announcements"
    announcement = {"title": "Защита", "text": "Подготовьте выводы исследования."}
    assert (await client.post(news, headers=member, json=announcement)).status_code == 403
    published = await client.post(news, headers=admin, json=announcement)
    assert published.status_code == 201
    item = published.json()
    assert not (await client.get("/api/v1/notifications", headers=member)).json()[0]["read"]
    mark = f"/api/v1/notifications/{item['id']}/read"
    for _ in range(2):
        assert (await client.put(mark, headers=member)).status_code == 204
    assert (await client.get("/api/v1/notifications", headers=member)).json()[0]["read"]
    assert not (await client.get("/api/v1/notifications", headers=admin)).json()[0]["read"]
    project = (await client.post("/api/v1/projects/demo", headers=admin)).json()["id"]
    async with begin_immediate(app.state.session_factory) as session:
        dialog = await session.scalar(select(Dialog.id).where(Dialog.project_id == project))
        assert dialog
        for number in (1, 2):
            session.add(
                AgentRun(
                    project_id=project,
                    dialog_id=dialog,
                    owner_id=admin_id,
                    client_message_id="same",
                    attempt_no=number,
                    provider="gigachat",
                    model_id="GigaChat-2-Pro",
                    prompt_version="test",
                    status="failed" if number == 1 else "succeeded",
                    model_requests_cnt=number,
                    prompt_tokens=0 if number == 1 else 30,
                    completion_tokens=5,
                    total_duration_ms=number * 1000,
                    error_code="LLM_INVALID_JSON" if number == 1 else None,
                )
            )
    metrics = (await client.get("/api/v1/admin/metrics?days=2", headers=admin)).json()
    assert metrics["build_sha"] == "dev"
    assert metrics["llm_model"] == "mock"
    assert metrics["retained_projects_created"] == 1
    assert metrics["errors_by_code"] == {"LLM_INVALID_JSON": 1}
    previous, current = metrics["days"]
    assert previous["prompt_tokens"] is None and previous["attempts"] == 0
    assert current["prompt_tokens"] == 30 and current["completion_tokens"] == 10
    assert current["new_requests"] == 1 and current["retries"] == 1
    assert current["model_requests"] == 3 and current["avg_response_ms"] == 1500

    # Не-mock провайдеры (cloudru, openrouter) учитываются, mock — исключён.
    async with begin_immediate(app.state.session_factory) as session:
        session.add_all(
            [
                AgentRun(
                    project_id=project,
                    dialog_id=dialog,
                    owner_id=admin_id,
                    client_message_id="cloudru-msg",
                    attempt_no=1,
                    provider="cloudru",
                    model_id="GigaChat/GigaChat-4-708B-A41",
                    prompt_version="test",
                    status="succeeded",
                    model_requests_cnt=1,
                    prompt_tokens=100,
                    completion_tokens=25,
                    total_duration_ms=500,
                ),
                AgentRun(
                    project_id=project,
                    dialog_id=dialog,
                    owner_id=admin_id,
                    client_message_id="openrouter-msg",
                    attempt_no=1,
                    provider="openrouter",
                    model_id="openrouter/free",
                    prompt_version="test",
                    status="succeeded",
                    model_requests_cnt=1,
                    prompt_tokens=50,
                    completion_tokens=15,
                    total_duration_ms=500,
                ),
                AgentRun(
                    project_id=project,
                    dialog_id=dialog,
                    owner_id=admin_id,
                    client_message_id="mock-msg",
                    attempt_no=1,
                    provider="mock",
                    model_id="mock",
                    prompt_version="test",
                    status="succeeded",
                    model_requests_cnt=1,
                    prompt_tokens=999,
                    completion_tokens=999,
                    total_duration_ms=10,
                ),
            ]
        )
    updated = (await client.get("/api/v1/admin/metrics?days=2", headers=admin)).json()
    updated_day = updated["days"][1]
    assert updated_day["prompt_tokens"] == 180 and updated_day["completion_tokens"] == 50
    assert updated_day["model_requests"] == 5 and updated_day["measured_attempts"] == 4
    accounts = (await client.get("/api/v1/admin/users", headers=admin)).json()
    admin_row = next(row for row in accounts if row["id"] == admin_id)
    assert admin_row["prompt_tokens"] == 180 and admin_row["completion_tokens"] == 50
    assert admin_row["model_requests"] == 5 and admin_row["measured_turns"] == 4


async def test_invite_create_join_revoke_blocks_second_user_keeps_first(
    client: AsyncClient,
) -> None:
    owner, owner_id = await _account(client, 1)
    first_user, first_id = await _account(client, 2)
    second_user, _ = await _account(client, 3)

    project = (await client.post("/api/v1/projects/demo", headers=owner)).json()
    project_id = project["id"]
    invite_url = f"/api/v1/projects/{project_id}/invite"
    project_url = f"/api/v1/projects/{project_id}"
    join_url = "/api/v1/project-invites/join"

    created = await client.post(invite_url, headers=owner)
    assert created.status_code == 201
    token = created.json()["token"]

    joined = await client.post(join_url, headers=first_user, json={"token": token})
    assert joined.status_code == 200
    assert joined.json()["id"] == project_id

    members = await client.get(f"{project_url}/members", headers=owner)
    assert members.status_code == 200
    assert {row["user_id"] for row in members.json()} == {owner_id, first_id}
    assert (await client.get(project_url, headers=first_user)).status_code == 200

    assert (await client.delete(invite_url, headers=owner)).status_code == 204
    assert (await client.get(invite_url, headers=owner)).json() == {"expires_at": None}
    assert (await client.get(project_url, headers=first_user)).status_code == 200

    blocked = await client.post(join_url, headers=second_user, json={"token": token})
    assert blocked.status_code == 404
    assert "Приглашение недействительно или истекло" in blocked.json()["error"]["message"]
    assert (await client.get(project_url, headers=second_user)).status_code == 404


async def test_notifications_populated_order_read_isolation_and_404(
    app: FastAPI, client: AsyncClient
) -> None:
    admin, admin_id = await _account(client, 1)
    first_user, _ = await _account(client, 2)
    second_user, _ = await _account(client, 3)
    app.state.settings.admin_user_ids = admin_id

    first_res = await client.post(
        "/api/v1/admin/announcements",
        headers=admin,
        json={"title": "Первое объявление", "text": "Раннее сообщение"},
    )
    assert first_res.status_code == 201
    await asyncio.sleep(0.005)
    second_res = await client.post(
        "/api/v1/admin/announcements",
        headers=admin,
        json={"title": "Второе объявление", "text": "Новое сообщение"},
    )
    assert second_res.status_code == 201
    first_item, second_item = first_res.json(), second_res.json()

    user1_initial = await client.get("/api/v1/notifications", headers=first_user)
    assert user1_initial.status_code == 200
    assert [(item["id"], item["read"]) for item in user1_initial.json()] == [
        (second_item["id"], False),
        (first_item["id"], False),
    ]

    mark_newer = await client.put(
        f"/api/v1/notifications/{second_item['id']}/read", headers=first_user
    )
    assert mark_newer.status_code == 204

    user1_after = await client.get("/api/v1/notifications", headers=first_user)
    assert user1_after.status_code == 200
    assert [(item["id"], item["read"]) for item in user1_after.json()] == [
        (second_item["id"], True),
        (first_item["id"], False),
    ]

    user2_after = await client.get("/api/v1/notifications", headers=second_user)
    assert user2_after.status_code == 200
    assert [(item["id"], item["read"]) for item in user2_after.json()] == [
        (second_item["id"], False),
        (first_item["id"], False),
    ]

    missing = await client.put(f"/api/v1/notifications/{uuid4()}/read", headers=first_user)
    assert missing.status_code == 404
