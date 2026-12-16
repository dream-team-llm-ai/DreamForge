"""TDD-тесты персонального recap «Что изменилось для меня» (/api/v1/projects/{id}/recap)."""

from datetime import timedelta

from fastapi import FastAPI
from httpx import AsyncClient

from app.storage.database import begin_immediate
from app.storage.models import AiDraft, Artifact, ArtifactVersion, Dialog, Message, utc_now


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
    return data["access_token"], str(data["user"]["id"])


def _auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


async def test_project_recap_three_members_isolation_and_no_draft_leaks(
    app: FastAPI,
    client: AsyncClient,
) -> None:
    """Проверяет сценарий А/Б/В + чужой (404), изоляцию черновиков и сортировку задач."""
    token_a, id_a = await _register_user(client, name="Участник А", email="recap-a@example.com")
    token_b, id_b = await _register_user(client, name="Участник Б", email="recap-b@example.com")
    token_c, id_c = await _register_user(client, name="Участник В", email="recap-c@example.com")
    token_d, _id_d = await _register_user(client, name="Посторонний Д", email="recap-d@example.com")

    create_proj = await client.post(
        "/api/v1/projects",
        headers=_auth(token_a),
        json={"title": "Recap Проект", "description": "Проверка Идеи 6.2"},
    )
    assert create_proj.status_code == 201, create_proj.text
    project_id = str(create_proj.json()["id"])

    for email in ("recap-b@example.com", "recap-c@example.com"):
        add_resp = await client.post(
            f"/api/v1/projects/{project_id}/members",
            headers=_auth(token_a),
            json={"email": email},
        )
        assert add_resp.status_code == 201, add_resp.text

    # Б имеет 2 активные задачи (medium + high) и 1 выполненную (done).
    b_done = await client.post(
        f"/api/v1/projects/{project_id}/backlog",
        headers=_auth(token_a),
        json={
            "title": "Закрытая задача Б",
            "priority": "critical",
            "status": "done",
            "assignee_user_id": id_b,
        },
    )
    assert b_done.status_code == 201, b_done.text

    b_med = await client.post(
        f"/api/v1/projects/{project_id}/backlog",
        headers=_auth(token_a),
        json={
            "title": "Средняя задача Б",
            "priority": "medium",
            "status": "todo",
            "assignee_user_id": id_b,
        },
    )
    assert b_med.status_code == 201, b_med.text

    b_high = await client.post(
        f"/api/v1/projects/{project_id}/backlog",
        headers=_auth(token_a),
        json={
            "title": "Приоритетная задача Б",
            "priority": "high",
            "status": "in_progress",
            "assignee_user_id": id_b,
        },
    )
    assert b_high.status_code == 201, b_high.text
    b_high_id = str(b_high.json()["id"])

    # В имеет только закрытую задачу и закрытое обещание ретро.
    c_done = await client.post(
        f"/api/v1/projects/{project_id}/backlog",
        headers=_auth(token_a),
        json={
            "title": "Закрытая задача В",
            "priority": "high",
            "status": "done",
            "assignee_user_id": id_c,
        },
    )
    assert c_done.status_code == 201, c_done.text

    retro_done_resp = await client.post(
        f"/api/v1/projects/{project_id}/team-reviews",
        headers=_auth(token_a),
        json={
            "kind": "retro",
            "review_date": "2026-12-10",
            "summary": "Ретро 1",
            "items": {
                "improvements": [
                    {
                        "action": "Уже выполненное обещание В",
                        "owner_user_id": id_c,
                        "status": "done",
                        "outcome_note": "Готово",
                        "verified_at": "2026-12-11",
                    }
                ]
            },
        },
    )
    assert retro_done_resp.status_code == 201, retro_done_resp.text

    # А подтверждает 2 артефакта: ручной ikr и applied AI draft на research_analysis,
    # а также имеет pending и dismissed черновики, которые НЕ должны утечь в /recap.
    base_time = utc_now() - timedelta(minutes=10)
    async with begin_immediate(app.state.session_factory) as session:
        dialog = Dialog(
            project_id=project_id,
            module_type="research_analysis",
            title="Анализ",
            last_activity_at=base_time,
        )
        session.add(dialog)
        await session.flush()

        msg_applied = Message(
            dialog_id=dialog.id,
            author_user_id=id_a,
            role="assistant",
            mode="research_analysis",
            content="Вывод по M01",
            meta_json={"cited_source_ids": ["M01"]},
        )
        msg_pending = Message(
            dialog_id=dialog.id,
            author_user_id=id_a,
            role="assistant",
            mode="canvas",
            content="Непринятый черновик",
            meta_json={},
        )
        session.add_all([msg_applied, msg_pending])
        await session.flush()

        applied_draft = AiDraft(
            project_id=project_id,
            dialog_id=dialog.id,
            message_id=msg_applied.id,
            mode="research_analysis",
            artifact_type="research_analysis",
            target_kind="artifact",
            draft_scope="full",
            summary="Выделили главный барьер пользователей в M01",
            base_revisions_json={},
            patch_json={},
            cited_source_ids_json=["M01"],
            status="applied",
        )
        pending_draft = AiDraft(
            project_id=project_id,
            dialog_id=dialog.id,
            message_id=msg_pending.id,
            mode="canvas",
            artifact_type="canvas",
            target_kind="artifact",
            draft_scope="full",
            summary="СЕКРЕТНЫЙ PENDING ЧЕРНОВИК",
            base_revisions_json={},
            patch_json={},
            cited_source_ids_json=["M02"],
            status="pending",
        )
        dismissed_draft = AiDraft(
            project_id=project_id,
            dialog_id=dialog.id,
            message_id=msg_pending.id,
            mode="smarter",
            artifact_type="smarter",
            target_kind="artifact",
            draft_scope="full",
            summary="ОТКЛОНЁННЫЙ ЧЕРНОВИК",
            base_revisions_json={},
            patch_json={},
            cited_source_ids_json=[],
            status="dismissed",
        )
        session.add_all([applied_draft, pending_draft, dismissed_draft])
        await session.flush()

        art_ikr = Artifact(
            project_id=project_id,
            module_type="ikr",
            status="in_progress",
            current_version=1,
            data_json={"problem": "Забытые подписки"},
            updated_at=base_time + timedelta(minutes=1),
        )
        art_analysis = Artifact(
            project_id=project_id,
            module_type="research_analysis",
            status="done",
            current_version=1,
            data_json={"summary": "Инсайт по M01"},
            updated_at=base_time + timedelta(minutes=2),
        )
        session.add_all([art_ikr, art_analysis])
        await session.flush()

        ver_ikr = ArtifactVersion(
            artifact_id=art_ikr.id,
            version_number=1,
            data_json={"problem": "Забытые подписки"},
            source="manual",
            rationale="Уточнили проблему вручную",
            created_by=id_a,
            created_at=base_time + timedelta(minutes=1),
        )
        ver_analysis = ArtifactVersion(
            artifact_id=art_analysis.id,
            version_number=1,
            data_json={"summary": "Инсайт по M01"},
            source="ai_draft",
            rationale="Подтверждено интервью M01",
            draft_id=applied_draft.id,
            created_by=id_a,
            created_at=base_time + timedelta(minutes=2),
        )
        session.add_all([ver_ikr, ver_analysis])

    # Б видит подтверждённые решения А, свою приоритетную задачу и первый шаг.
    recap_b_resp = await client.get(
        f"/api/v1/projects/{project_id}/recap",
        headers=_auth(token_b),
    )
    assert recap_b_resp.status_code == 200, recap_b_resp.text
    recap_b = recap_b_resp.json()
    assert recap_b["project_id"] == project_id
    assert recap_b["has_personal_updates"] is True
    assert [d["module"] for d in recap_b["recent_team_decisions"]] == ["research_analysis", "ikr"]
    first_dec = recap_b["recent_team_decisions"][0]
    assert first_dec["version"] == 1
    assert first_dec["author_user_id"] == id_a
    assert first_dec["author_name"] == "Участник А"
    assert first_dec["source"] == "ai_draft"
    assert first_dec["summary"] == "Выделили главный барьер пользователей в M01"
    assert first_dec["rationale"] == "Подтверждено интервью M01"
    assert first_dec["cited_source_ids"] == ["M01"]
    assert "СЕКРЕТНЫЙ" not in recap_b_resp.text
    assert "ОТКЛОНЁННЫЙ" not in recap_b_resp.text

    assert [item["title"] for item in recap_b["my_action_items"]] == [
        "Приоритетная задача Б",
        "Средняя задача Б",
    ]
    assert recap_b["first_step"] == {
        "target_tool": "backlog",
        "item_kind": "backlog",
        "item_id": b_high_id,
        "item_title": "Приоритетная задача Б",
        "label": "Открыть задачу в бэклоге",
    }

    # DF-07: В без открытых задач видит свежие решения коллег (has_personal_updates=True).
    recap_c_resp = await client.get(
        f"/api/v1/projects/{project_id}/recap",
        headers=_auth(token_c),
    )
    assert recap_c_resp.status_code == 200, recap_c_resp.text
    recap_c = recap_c_resp.json()
    assert recap_c["has_personal_updates"] is True
    assert len(recap_c["recent_team_decisions"]) == 2
    assert recap_c["my_action_items"] == []
    assert recap_c["first_step"] is None

    # А не видит свои собственные решения в recent_team_decisions; без личных задач recap скрыт.
    recap_a_resp = await client.get(
        f"/api/v1/projects/{project_id}/recap",
        headers=_auth(token_a),
    )
    assert recap_a_resp.status_code == 200, recap_a_resp.text
    recap_a = recap_a_resp.json()
    assert recap_a["has_personal_updates"] is False
    assert recap_a["recent_team_decisions"] == []
    assert recap_a["first_step"] is None

    # Если у А есть активная задача при 0 решений коллег — recap включён и даёт first_step.
    a_task = await client.post(
        f"/api/v1/projects/{project_id}/backlog",
        headers=_auth(token_a),
        json={
            "title": "Личная задача А",
            "priority": "high",
            "status": "todo",
            "assignee_user_id": id_a,
        },
    )
    assert a_task.status_code == 201, a_task.text
    a_task_id = str(a_task.json()["id"])
    recap_a_with_task = (
        await client.get(f"/api/v1/projects/{project_id}/recap", headers=_auth(token_a))
    ).json()
    assert recap_a_with_task["has_personal_updates"] is True
    assert recap_a_with_task["recent_team_decisions"] == []
    assert recap_a_with_task["first_step"] == {
        "target_tool": "backlog",
        "item_kind": "backlog",
        "item_id": a_task_id,
        "item_title": "Личная задача А",
        "label": "Открыть задачу в бэклоге",
    }

    # Посторонний Д получает 404 NOT_FOUND.
    recap_d_resp = await client.get(
        f"/api/v1/projects/{project_id}/recap",
        headers=_auth(token_d),
    )
    assert recap_d_resp.status_code == 404, recap_d_resp.text

    # Назначаем В открытое улучшение ретро + добавляем ещё 2 версии А (проверка лимита 3).
    retro_open_resp = await client.post(
        f"/api/v1/projects/{project_id}/team-reviews",
        headers=_auth(token_a),
        json={
            "kind": "retro",
            "review_date": "2026-12-14",
            "summary": "Ретро 2",
            "items": {
                "improvements": [
                    {
                        "action": "Проверить критерии приёмки в задачах",
                        "owner_user_id": id_c,
                        "due_date": "2026-12-18",
                        "status": "open",
                    }
                ]
            },
        },
    )
    assert retro_open_resp.status_code == 201, retro_open_resp.text
    retro_open_id = str(retro_open_resp.json()["id"])

    async with begin_immediate(app.state.session_factory) as session:
        art_canvas = Artifact(
            project_id=project_id,
            module_type="canvas",
            status="in_progress",
            current_version=1,
            data_json={},
            updated_at=base_time + timedelta(minutes=3),
        )
        art_smarter = Artifact(
            project_id=project_id,
            module_type="smarter",
            status="in_progress",
            current_version=1,
            data_json={},
            updated_at=base_time + timedelta(minutes=4),
        )
        session.add_all([art_canvas, art_smarter])
        await session.flush()
        session.add_all(
            [
                ArtifactVersion(
                    artifact_id=art_canvas.id,
                    version_number=1,
                    data_json={},
                    source="manual",
                    created_by=id_a,
                    created_at=base_time + timedelta(minutes=3),
                ),
                ArtifactVersion(
                    artifact_id=art_smarter.id,
                    version_number=1,
                    data_json={},
                    source="manual",
                    created_by=id_a,
                    created_at=base_time + timedelta(minutes=4),
                ),
            ]
        )

    recap_c_after = await client.get(
        f"/api/v1/projects/{project_id}/recap",
        headers=_auth(token_c),
    )
    assert recap_c_after.status_code == 200, recap_c_after.text
    c_data = recap_c_after.json()
    assert c_data["has_personal_updates"] is True
    assert len(c_data["recent_team_decisions"]) == 3
    assert [d["module"] for d in c_data["recent_team_decisions"]] == [
        "smarter",
        "canvas",
        "research_analysis",
    ]
    assert c_data["my_action_items"] == [
        {
            "kind": "retro_improvement",
            "id": f"{retro_open_id}:0",
            "title": "Проверить критерии приёмки в задачах",
            "target_tool": "team_reviews",
            "status": "open",
            "priority": None,
            "due_date": "2026-12-18",
            "review_id": retro_open_id,
        }
    ]
    assert c_data["first_step"] == {
        "target_tool": "team_reviews",
        "item_kind": "retro_improvement",
        "item_id": f"{retro_open_id}:0",
        "item_title": "Проверить критерии приёмки в задачах",
        "label": "Открыть обещание во встречах",
    }
