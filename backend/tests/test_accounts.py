"""Проверки настроек аккаунта, отзыва сессий и серверных прав модератора."""

from datetime import timedelta
from uuid import uuid4

from httpx import AsyncClient
from sqlalchemy import select

from app.storage.database import begin_immediate
from app.storage.models import AgentRun, ModerationEvent, User, utc_now
from tests.conftest import ClientOpener

_PASSWORD = "Account-test-password-23!"
_AVATAR = (
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lE"
    "QVR42mP8/x8AAwMCAO+jf5kAAAAASUVORK5CYII="
)


def _headers(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


async def _register(client: AsyncClient, email: str) -> tuple[str, dict[str, str]]:
    result = await client.post(
        "/api/v1/auth/register",
        json={
            "name": "Тест",
            "email": email,
            "password": _PASSWORD,
            "terms_version": "pilot-2026-12",
            "privacy_version": "pilot-2026-12",
        },
    )
    assert result.status_code == 201
    return result.json()["user"]["id"], _headers(result.json()["access_token"])


async def test_profile_changes_credentials_avatar_and_revokes_sessions(
    app_client_factory: ClientOpener,
) -> None:
    async with app_client_factory() as (app, client):
        user_id, headers = await _register(client, "first@example.com")
        profile = "/api/v1/auth/me"
        updated_fields = {
            "name": "Обновлено",
            "email": "new@example.com",
            "username": "test.alias",
            "avatar_url": _AVATAR,
        }
        assert (
            await client.patch(profile, headers=headers, json=updated_fields)
        ).status_code == 403
        updated = await client.patch(
            profile, headers=headers, json={**updated_fields, "current_password": _PASSWORD}
        )
        assert updated.status_code == 200
        assert updated.json()["user"]["avatar_url"] == _AVATAR
        assert updated.json()["user"]["username"] == "test.alias"
        assert (await client.get(profile, headers=headers)).status_code == 401
        login = await client.post(
            "/api/v1/auth/login", json={"username": "test.alias", "password": _PASSWORD}
        )
        assert login.status_code == 200
        live_headers = _headers(login.json()["access_token"])
        clear = await client.patch(
            profile, headers=live_headers, json={"name": "Обновлено", "avatar_url": None}
        )
        assert clear.json()["user"]["avatar_url"] is None
        assert (
            await client.patch(
                profile,
                headers=live_headers,
                json={"name": "Тест", "avatar_url": "https://example.com/a.png"},
            )
        ).status_code == 422
        changed = await client.post(
            profile + "/password",
            headers=live_headers,
            json={"current_password": _PASSWORD, "new_password": "Updated-password-2026!"},
        )
        assert changed.status_code == 200
        assert (await client.get(profile, headers=live_headers)).status_code == 401
        async with app.state.session_factory() as session:
            user = await session.get(User, user_id)
            assert user is not None and user.legal_accepted_at is not None
            assert user.terms_version == user.privacy_version == "pilot-2026-12"


async def test_moderation_measured_tokens_and_shared_project_survive_deletion(
    app_client_factory: ClientOpener,
) -> None:
    async with app_client_factory() as (app, client):
        admin_id, admin = await _register(client, "admin@example.com")
        user_id, member = await _register(client, "owner@example.com")
        app.state.settings.admin_user_ids = admin_id
        assert (await client.get("/api/v1/admin/users", headers=member)).status_code == 403
        created = await client.post(
            "/api/v1/projects", headers=member, json={"title": "Командный проект"}
        )
        assert created.status_code == 201
        project = f"/api/v1/projects/{created.json()['id']}"
        joined = await client.post(
            project + "/members", headers=member, json={"email": "admin@example.com"}
        )
        assert joined.status_code == 201
        turn = await client.post(
            project + "/dialogs/first-message",
            headers=member,
            json={
                "dialog_id": str(uuid4()),
                "client_message_id": "usage",
                "content": "С чего начать?",
                "mode": "general",
            },
        )
        assert turn.status_code == 200
        async with begin_immediate(app.state.session_factory) as session:
            run = await session.scalar(select(AgentRun).where(AgentRun.owner_id == user_id))
            assert run is not None
            run.provider = "gigachat"
            run.prompt_tokens, run.completion_tokens = 20, 7
        users = await client.get("/api/v1/admin/users", headers=admin)
        usage = next(row for row in users.json() if row["id"] == user_id)
        assert (usage["prompt_tokens"], usage["completion_tokens"], usage["measured_turns"]) == (
            20,
            7,
            1,
        )
        target = f"/api/v1/admin/users/{user_id}"
        banned = await client.put(
            target + "/ban",
            headers=admin,
            json={
                "until": (utc_now() + timedelta(days=1)).isoformat(),
                "reason": "Нарушение правил пилота",
            },
        )
        assert banned.status_code == 204
        blocked = await client.get("/api/v1/auth/me", headers=member)
        assert blocked.status_code == 403
        assert blocked.json()["error"]["details"]["reason"] == "Нарушение правил пилота"
        assert (await client.delete(target + "/ban", headers=admin)).status_code == 204
        assert (await client.get("/api/v1/auth/me", headers=member)).status_code == 401
        erased = await client.request(
            "DELETE", target, headers=admin, json={"reason": "Запрос пользователя"}
        )
        assert erased.status_code == 204
        surviving = await client.get(project, headers=admin)
        assert surviving.status_code == 200
        members = await client.get(project + "/members", headers=admin)
        assert [(row["user_id"], row["role"]) for row in members.json()] == [(admin_id, "owner")]
        dialog_id = turn.json()["user_message"]["id"]
        async with app.state.session_factory() as session:
            from app.storage.models import Message

            message = await session.get(Message, dialog_id)
            assert message is not None and message.author_erased and message.author_user_id is None
        async with app.state.session_factory() as session:
            assert await session.get(User, user_id) is None
            events = await session.scalars(
                select(ModerationEvent.action).where(ModerationEvent.target_id == user_id)
            )
            assert set(events) == {"ban", "unban", "delete"}


async def test_non_admin_gets_403_on_all_admin_endpoints_and_ban_unban_relogin(
    app_client_factory: ClientOpener,
) -> None:
    async with app_client_factory() as (app, client):
        admin_id, admin = await _register(client, "admin-guard@example.com")
        user_id, member = await _register(client, "member-guard@example.com")
        app.state.settings.admin_user_ids = admin_id

        target = f"/api/v1/admin/users/{user_id}"
        forbidden_calls = [
            client.get("/api/v1/admin/users", headers=member),
            client.get("/api/v1/admin/metrics", headers=member),
            client.put(
                f"{target}/ban",
                headers=member,
                json={
                    "until": (utc_now() + timedelta(days=1)).isoformat(),
                    "reason": "Проверка доступа",
                },
            ),
            client.delete(f"{target}/ban", headers=member),
            client.request(
                "DELETE",
                target,
                headers=member,
                json={"reason": "Проверка доступа"},
            ),
            client.post(
                "/api/v1/admin/announcements",
                headers=member,
                json={"title": "Объявление", "text": "Без прав администратора"},
            ),
        ]
        for call in forbidden_calls:
            response = await call
            assert response.status_code == 403
            assert response.json()["error"]["code"] == "FORBIDDEN"

        ban_reason = "Нарушение регламента пилота"
        banned = await client.put(
            f"{target}/ban",
            headers=admin,
            json={"until": (utc_now() + timedelta(days=1)).isoformat(), "reason": ban_reason},
        )
        assert banned.status_code == 204

        me_while_banned = await client.get("/api/v1/auth/me", headers=member)
        assert me_while_banned.status_code == 403
        assert me_while_banned.json()["error"]["details"]["reason"] == ban_reason

        login_while_banned = await client.post(
            "/api/v1/auth/login",
            json={"email": "member-guard@example.com", "password": _PASSWORD},
        )
        assert login_while_banned.status_code == 403
        assert login_while_banned.json()["error"]["details"]["reason"] == ban_reason

        assert (await client.delete(f"{target}/ban", headers=admin)).status_code == 204
        assert (await client.get("/api/v1/auth/me", headers=member)).status_code == 401

        relogin = await client.post(
            "/api/v1/auth/login",
            json={"email": "member-guard@example.com", "password": _PASSWORD},
        )
        assert relogin.status_code == 200
        fresh_headers = _headers(relogin.json()["access_token"])
        me_after_relogin = await client.get("/api/v1/auth/me", headers=fresh_headers)
        assert me_after_relogin.status_code == 200
        assert me_after_relogin.json()["id"] == user_id
