"""TDD-тесты команд 5–7 (project_members), квот хранилища, /materials и 320:3 workspace."""

import asyncio
from collections.abc import Callable

from httpx import AsyncClient
from sqlalchemy import select

from app.config import Settings
from app.core.errors import ErrorResponse
from app.seed import run_seed
from app.storage.models import ProjectMember
from tests.conftest import ClientOpener


def _auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


async def _register(client: AsyncClient, name: str, email: str) -> tuple[str, str]:
    resp = await client.post(
        "/api/v1/auth/register",
        json={"name": name, "email": email, "password": "strong-password-123"},
    )
    assert resp.status_code == 201, resp.text
    data = resp.json()
    return str(data["access_token"]), str(data["user"]["id"])


async def test_team_members_crud_race_limit_7_and_workspace_cleanup(
    app_client_factory: ClientOpener,
    test_settings_factory: Callable[..., Settings],
) -> None:
    """Проверяет добавление участников (<= 7 в гонке), права, выход и очистку workspace."""
    settings = test_settings_factory(db_name="members.sqlite", rate_limit_enabled=False)
    async with app_client_factory(settings=settings) as (_app, client):
        owner_tok, owner_id = await _register(client, "Владелец", "owner@example.com")
        users = [
            await _register(client, f"Участник {idx}", f"u{idx}@example.com") for idx in range(2, 9)
        ]

        proj_resp = await client.post(
            "/api/v1/projects",
            headers=_auth(owner_tok),
            json={"title": "Командный проект"},
        )
        assert proj_resp.status_code == 201
        project_id = proj_resp.json()["id"]

        # Владелец сразу в project_members.
        m0 = await client.get(f"/api/v1/projects/{project_id}/members", headers=_auth(owner_tok))
        assert m0.status_code == 200
        assert [(m["user_id"], m["role"]) for m in m0.json()] == [(owner_id, "owner")]

        # Обычный участник не может добавлять других (403 FORBIDDEN), чужой получает 404.
        u2_tok, u2_id = users[0]
        stranger_404 = await client.get(
            f"/api/v1/projects/{project_id}/members",
            headers=_auth(u2_tok),
        )
        assert stranger_404.status_code == 404

        add_u2 = await client.post(
            f"/api/v1/projects/{project_id}/members",
            headers=_auth(owner_tok),
            json={"email": "U2@EXAMPLE.COM"},
        )
        assert add_u2.status_code == 201
        assert add_u2.json()["user_id"] == u2_id
        assert add_u2.json()["role"] == "member"

        # Идемпотентный повторный POST уже добавленного участника -> 200 OK без расхода лимита.
        readd_u2 = await client.post(
            f"/api/v1/projects/{project_id}/members",
            headers=_auth(owner_tok),
            json={"email": "u2@example.com"},
        )
        assert readd_u2.status_code == 200
        assert readd_u2.json()["user_id"] == u2_id

        # Несуществующий email -> 404 NOT_FOUND.
        missing_email = await client.post(
            f"/api/v1/projects/{project_id}/members",
            headers=_auth(owner_tok),
            json={"email": "ghost@example.com"},
        )
        assert missing_email.status_code == 404

        # Участник видит проект, материалы и артефакты, но не может звать или кикать других.
        list_u2 = await client.get("/api/v1/projects", headers=_auth(u2_tok))
        assert [p["id"] for p in list_u2.json()] == [project_id]

        mat_u2 = await client.post(
            f"/api/v1/projects/{project_id}/materials",
            headers=_auth(u2_tok),
            json={"title": "От участника", "kind": "note", "content": "Текст"},
        )
        assert mat_u2.status_code == 201

        art_u2 = await client.put(
            f"/api/v1/projects/{project_id}/artifacts/ikr",
            headers=_auth(u2_tok),
            json={"expected_version": 0, "data": {"level_1_self_service": "Сам"}},
        )
        assert art_u2.status_code == 200

        forbid_invite = await client.post(
            f"/api/v1/projects/{project_id}/members",
            headers=_auth(u2_tok),
            json={"email": "u3@example.com"},
        )
        assert forbid_invite.status_code == 403

        # Сохраняем персональный workspace для u2 перед проверкой лимита и удаления.
        ws_u2 = await client.put(
            f"/api/v1/projects/{project_id}/workspace",
            headers=_auth(u2_tok),
            json={
                "expected_revision": 0,
                "schema_version": 1,
                "state": {
                    "panels": [
                        {
                            "id": "left",
                            "width_ratio": 0.6,
                            "active_tab_id": "t1",
                            "tabs": [{"id": "t1", "kind": "tool", "module_key": "ikr"}],
                        }
                    ],
                    "active_panel_id": "left",
                    "trainer_seen_tools": ["ikr"],
                },
            },
        )
        assert ws_u2.status_code == 200
        assert ws_u2.json()["revision"] == 1

        # Добавляем участников 3..6 (итого 6: owner + u2..u6), затем гонка за 7-е место u7 vs u8.
        for idx in range(3, 7):
            resp = await client.post(
                f"/api/v1/projects/{project_id}/members",
                headers=_auth(owner_tok),
                json={"email": f"u{idx}@example.com"},
            )
            assert resp.status_code == 201

        race_resps = await asyncio.gather(
            client.post(
                f"/api/v1/projects/{project_id}/members",
                headers=_auth(owner_tok),
                json={"email": "u7@example.com"},
            ),
            client.post(
                f"/api/v1/projects/{project_id}/members",
                headers=_auth(owner_tok),
                json={"email": "u8@example.com"},
            ),
        )
        assert sorted(r.status_code for r in race_resps) == [201, 409]
        rejected = [r for r in race_resps if r.status_code == 409][0]
        assert ErrorResponse.model_validate(rejected.json()).error.code == (
            "PROJECT_MEMBER_LIMIT_EXCEEDED"
        )

        # Владелец не может удалить себя -> 409 OWNER_CANNOT_LEAVE.
        owner_self = await client.delete(
            f"/api/v1/projects/{project_id}/members/{owner_id}",
            headers=_auth(owner_tok),
        )
        assert owner_self.status_code == 409
        assert ErrorResponse.model_validate(owner_self.json()).error.code == "OWNER_CANNOT_LEAVE"

        # Обычный участник не может удалить другого участника -> 403.
        u3_id = users[1][1]
        forbid_kick = await client.delete(
            f"/api/v1/projects/{project_id}/members/{u3_id}",
            headers=_auth(u2_tok),
        )
        assert forbid_kick.status_code == 403

        # Владелец удаляет u2 -> 204, его доступ становится 404, а при возвращении workspace чистый.
        del_u2 = await client.delete(
            f"/api/v1/projects/{project_id}/members/{u2_id}",
            headers=_auth(owner_tok),
        )
        assert del_u2.status_code == 204
        assert (
            await client.get(f"/api/v1/projects/{project_id}", headers=_auth(u2_tok))
        ).status_code == 404

        reinvite_u2 = await client.post(
            f"/api/v1/projects/{project_id}/members",
            headers=_auth(owner_tok),
            json={"email": "u2@example.com"},
        )
        assert reinvite_u2.status_code == 201
        ws_after_reinvite = await client.get(
            f"/api/v1/projects/{project_id}/workspace",
            headers=_auth(u2_tok),
        )
        assert ws_after_reinvite.status_code == 200
        assert ws_after_reinvite.json()["revision"] == 0
        assert ws_after_reinvite.json()["state"]["trainer_seen_tools"] == []

        # Участник может добровольно выйти сам -> 204.
        self_leave = await client.delete(
            f"/api/v1/projects/{project_id}/members/{u2_id}",
            headers=_auth(u2_tok),
        )
        assert self_leave.status_code == 204


async def test_workspace_320_3_preferences_and_seed_membership(
    app_client_factory: ClientOpener,
    test_settings_factory: Callable[..., Settings],
) -> None:
    """Проверяет 320:3 workspace (revision 409, <= 10 вкладок, монотонные флаги) и seed."""
    settings = test_settings_factory(db_name="workspace.sqlite")
    seed_res = await run_seed(settings)
    async with app_client_factory(settings=settings) as (test_app, client):
        async with test_app.state.session_factory() as session:
            owner_member = await session.scalar(
                select(ProjectMember).where(
                    ProjectMember.project_id == seed_res.project_id,
                    ProjectMember.user_id == seed_res.user_id,
                )
            )
            assert owner_member is not None and owner_member.role == "owner"

        tok1, _ = await _register(client, "Один", "ws1@example.com")
        tok2, _ = await _register(client, "Два", "ws2@example.com")

        p_a = (
            await client.post("/api/v1/projects", headers=_auth(tok1), json={"title": "A"})
        ).json()["id"]
        p_b = (
            await client.post("/api/v1/projects", headers=_auth(tok1), json={"title": "B"})
        ).json()["id"]
        dlg_b = (await client.get(f"/api/v1/projects/{p_b}/dialogs", headers=_auth(tok1))).json()[
            0
        ]["id"]
        await client.post(
            f"/api/v1/projects/{p_a}/members",
            headers=_auth(tok1),
            json={"email": "ws2@example.com"},
        )

        # active_dialog_id из чужого проекта отклонён (422 VALIDATION_ERROR).
        bad_dlg = await client.put(
            f"/api/v1/projects/{p_a}/workspace",
            headers=_auth(tok1),
            json={
                "expected_revision": 0,
                "schema_version": 1,
                "state": {"active_dialog_id": dlg_b},
            },
        )
        assert bad_dlg.status_code == 422

        # Суммарно > 10 вкладок в 2 панелях отклоняются (422).
        too_many_tabs = [
            {"id": f"tab-{i}", "kind": "trainer", "module_key": None} for i in range(6)
        ]
        too_many_tabs_2 = [
            {"id": f"tab2-{i}", "kind": "trainer", "module_key": None} for i in range(5)
        ]
        bad_tabs = await client.put(
            f"/api/v1/projects/{p_a}/workspace",
            headers=_auth(tok1),
            json={
                "expected_revision": 0,
                "schema_version": 1,
                "state": {
                    "panels": [
                        {"id": "left", "tabs": too_many_tabs},
                        {"id": "right", "tabs": too_many_tabs_2},
                    ]
                },
            },
        )
        assert bad_tabs.status_code == 422

        # Первая запись tok1 + монотонность trainer_seen_tools и конфликт ревизий 409.
        put1 = await client.put(
            f"/api/v1/projects/{p_a}/workspace",
            headers=_auth(tok1),
            json={
                "expected_revision": 0,
                "schema_version": 1,
                "state": {"trainer_seen_tools": ["ikr"]},
            },
        )
        assert put1.status_code == 200
        assert put1.json()["revision"] == 1

        # Старая ревизия -> 409 WORKSPACE_VERSION_CONFLICT.
        conflict = await client.put(
            f"/api/v1/projects/{p_a}/workspace",
            headers=_auth(tok1),
            json={
                "expected_revision": 0,
                "schema_version": 1,
                "state": {"trainer_seen_tools": ["smarter"]},
            },
        )
        assert conflict.status_code == 409
        assert (
            ErrorResponse.model_validate(conflict.json()).error.code == "WORKSPACE_VERSION_CONFLICT"
        )

        # tok2 в том же проекте имеет свой независимый workspace revision=0.
        ws2 = await client.get(f"/api/v1/projects/{p_a}/workspace", headers=_auth(tok2))
        assert ws2.status_code == 200
        assert ws2.json()["revision"] == 0

        # Новый PUT tok1 без "ikr" всё равно сохраняет "ikr" (серверное монотонное объединение).
        put2 = await client.put(
            f"/api/v1/projects/{p_a}/workspace",
            headers=_auth(tok1),
            json={
                "expected_revision": 1,
                "schema_version": 1,
                "state": {"trainer_seen_tools": ["smarter"]},
            },
        )
        assert put2.status_code == 200
        assert put2.json()["revision"] == 2
        assert put2.json()["state"]["trainer_seen_tools"] == ["ikr", "smarter"]

        # /users/me/preferences: монотонное объединение theory_seen_tools.
        pref0 = await client.get("/api/v1/users/me/preferences", headers=_auth(tok1))
        assert pref0.status_code == 200
        assert pref0.json()["theory_seen_tools"] == []

        pref1 = await client.put(
            "/api/v1/users/me/preferences",
            headers=_auth(tok1),
            json={"theory_seen_tools": ["ikr"]},
        )
        assert pref1.status_code == 200
        assert pref1.json()["theory_seen_tools"] == ["ikr"]

        pref2 = await client.put(
            "/api/v1/users/me/preferences",
            headers=_auth(tok1),
            json={"theory_seen_tools": ["smarter"]},
        )
        assert pref2.status_code == 200
        assert pref2.json()["theory_seen_tools"] == ["ikr", "smarter"]

        # Превышение лимита 32 при монотонном объединении не должно ломать GET/PUT (422).
        pref_batch = await client.put(
            "/api/v1/users/me/preferences",
            headers=_auth(tok1),
            json={"theory_seen_tools": [f"tool-{i}" for i in range(30)]},
        )
        assert pref_batch.status_code == 200
        assert len(pref_batch.json()["theory_seen_tools"]) == 32
        pref_overflow = await client.put(
            "/api/v1/users/me/preferences",
            headers=_auth(tok1),
            json={"theory_seen_tools": ["overflow-tool"]},
        )
        assert pref_overflow.status_code == 422
        assert (
            len(
                (await client.get("/api/v1/users/me/preferences", headers=_auth(tok1))).json()[
                    "theory_seen_tools"
                ]
            )
            == 32
        )

        ws_batch = await client.put(
            f"/api/v1/projects/{p_a}/workspace",
            headers=_auth(tok1),
            json={
                "expected_revision": 2,
                "schema_version": 1,
                "state": {"trainer_seen_tools": [f"t-{i}" for i in range(30)]},
            },
        )
        assert ws_batch.status_code == 200
        assert len(ws_batch.json()["state"]["trainer_seen_tools"]) == 32

        ws_overflow = await client.put(
            f"/api/v1/projects/{p_a}/workspace",
            headers=_auth(tok1),
            json={
                "expected_revision": 3,
                "schema_version": 1,
                "state": {"trainer_seen_tools": ["one-too-many"]},
            },
        )
        assert ws_overflow.status_code == 422
        ws_after = await client.get(f"/api/v1/projects/{p_a}/workspace", headers=_auth(tok1))
        assert ws_after.status_code == 200
        assert ws_after.json()["revision"] == 3
        assert len(ws_after.json()["state"]["trainer_seen_tools"]) == 32


async def test_storage_quotas_and_materials_pagination(
    app_client_factory: ClientOpener,
    test_settings_factory: Callable[..., Settings],
) -> None:
    """Проверяет квоты проектов/материалов (409 QUOTA_EXCEEDED) и пагинацию GET /materials."""
    settings = test_settings_factory(
        db_name="quotas.sqlite",
        max_projects_per_user=1,
        max_materials_per_project=3,
    )
    async with app_client_factory(settings=settings) as (_app, client):
        tok, _ = await _register(client, "Квота", "quota@example.com")
        p1 = await client.post("/api/v1/projects", headers=_auth(tok), json={"title": "P1"})
        assert p1.status_code == 201
        pid = p1.json()["id"]

        p2 = await client.post("/api/v1/projects", headers=_auth(tok), json={"title": "P2"})
        assert p2.status_code == 409
        assert ErrorResponse.model_validate(p2.json()).error.code == "QUOTA_EXCEEDED"

        for idx in range(3):
            resp = await client.post(
                f"/api/v1/projects/{pid}/materials",
                headers=_auth(tok),
                json={"title": f"M{idx}", "kind": "note", "content": f"Текст {idx}"},
            )
            assert resp.status_code == 201

        m4 = await client.post(
            f"/api/v1/projects/{pid}/materials",
            headers=_auth(tok),
            json={"title": "Лишний", "kind": "note", "content": "Текст"},
        )
        assert m4.status_code == 409
        assert ErrorResponse.model_validate(m4.json()).error.code == "QUOTA_EXCEEDED"

        page = await client.get(
            f"/api/v1/projects/{pid}/materials?limit=2&offset=1",
            headers=_auth(tok),
        )
        assert page.status_code == 200
        assert [item["code"] for item in page.json()] == ["M02", "M03"]


async def test_workspace_trainer_style_roundtrip_and_default(
    app_client_factory: ClientOpener,
    test_settings_factory: Callable[..., Settings],
) -> None:
    """Проверяет сохранение WorkspaceState.trainer_style и дефолт 'coach' для старых записей."""
    from app.schemas.workspace import WorkspaceState

    assert WorkspaceState().trainer_style == "coach"
    assert WorkspaceState.model_validate({"panels": []}).trainer_style == "coach"

    settings = test_settings_factory(db_name="ws_style.sqlite")
    async with app_client_factory(settings=settings) as (_app, client):
        tok, _ = await _register(client, "Стиль", "style@example.com")
        proj = await client.post("/api/v1/projects", headers=_auth(tok), json={"title": "StyleP"})
        assert proj.status_code == 201
        pid = proj.json()["id"]

        initial = await client.get(f"/api/v1/projects/{pid}/workspace", headers=_auth(tok))
        assert initial.status_code == 200
        assert initial.json()["state"]["trainer_style"] == "coach"

        for rev, style in ((0, "autonomous"), (1, "consultant"), (2, "coach")):
            put_resp = await client.put(
                f"/api/v1/projects/{pid}/workspace",
                headers=_auth(tok),
                json={
                    "expected_revision": rev,
                    "schema_version": 1,
                    "state": {"trainer_style": style},
                },
            )
            assert put_resp.status_code == 200
            assert put_resp.json()["state"]["trainer_style"] == style

        get_resp = await client.get(f"/api/v1/projects/{pid}/workspace", headers=_auth(tok))
        assert get_resp.status_code == 200
        assert get_resp.json()["state"]["trainer_style"] == "coach"
