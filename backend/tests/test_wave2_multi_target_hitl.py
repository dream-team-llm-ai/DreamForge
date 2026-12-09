"""TDD-тесты Wave 2 Шаг 2.2: multi-target HITL (apply/rationale), гонки и trainer Phase 1/2."""

from __future__ import annotations

import json
from collections.abc import Callable
from pathlib import Path
from typing import Any

from httpx import ASGITransport, AsyncClient
from sqlalchemy import select

from app.config import Settings
from app.core.errors import ErrorResponse
from app.llm.base import (
    BeforePhysicalSendHook,
    ChatCompletionRequest,
    ChatCompletionResponse,
    ChatTransport,
    OnCompletionsHttpHook,
)
from app.main import create_app
from app.storage.database import begin_immediate
from app.storage.models import (
    AiDraft,
    Artifact,
    ArtifactVersion,
    BacklogItem,
    Message,
    Project,
    Sprint,
)


class _ScriptedTransport(ChatTransport):
    """Тестовый транспорт, вызываемый через trainer/AgentRunner для проверки Phase 1/2."""

    provider_name = "scripted"

    def __init__(
        self,
        handler: Callable[[ChatCompletionRequest, int], ChatCompletionResponse],
    ) -> None:
        self._handler = handler
        self.calls: list[ChatCompletionRequest] = []

    async def complete(
        self,
        request: ChatCompletionRequest,
        *,
        deadline: float,
        before_physical_send: BeforePhysicalSendHook | None = None,
        on_completions_http: OnCompletionsHttpHook | None = None,
    ) -> ChatCompletionResponse:
        _ = deadline, on_completions_http
        if before_send := before_physical_send:
            before_send(request, False)
        self.calls.append(request)
        return self._handler(request, len(self.calls))

    async def aclose(self) -> None:
        return None


def _make_settings(tmp_path: Path, **overrides: Any) -> Settings:
    defaults: dict[str, Any] = {
        "database_url": f"sqlite+aiosqlite:///{tmp_path / 'hitl.sqlite'}",
        "jwt_secret": "test-jwt-secret-key-at-least-32-bytes-long",
        "llm_provider": "mock",
        "rate_limit_enabled": False,
        "max_backlog_items_per_project": 100,
        "max_sprints_per_project": 20,
        "max_team_reviews_per_project": 20,
    }
    defaults.update(overrides)
    return Settings(**defaults)


async def _setup_owner_project_and_dialog(
    client: AsyncClient,
    *,
    email: str = "hitl-owner@example.com",
    module_type: str | None = "ikr",
) -> tuple[str, str, str, str]:
    reg = await client.post(
        "/api/v1/auth/register",
        json={"name": "Владелец Анна", "email": email, "password": "Password123!"},
    )
    assert reg.status_code == 201, reg.text
    token = reg.json()["access_token"]
    user_id = reg.json()["user"]["id"]
    headers = {"Authorization": f"Bearer {token}"}

    proj = await client.post(
        "/api/v1/projects",
        headers=headers,
        json={"title": "Проект HITL 2.2"},
    )
    assert proj.status_code == 201, proj.text
    project_id = proj.json()["id"]

    dlg = await client.post(
        f"/api/v1/projects/{project_id}/dialogs",
        headers=headers,
        json={"module_type": module_type},
    )
    assert dlg.status_code == 201, dlg.text
    return token, user_id, project_id, dlg.json()["id"]


async def _add_member(
    client: AsyncClient, owner_headers: dict[str, str], project_id: str, email: str
) -> str:
    reg = await client.post(
        "/api/v1/auth/register",
        json={"name": "Участник Борис", "email": email, "password": "Password123!"},
    )
    assert reg.status_code == 201, reg.text
    member_id = reg.json()["user"]["id"]
    added = await client.post(
        f"/api/v1/projects/{project_id}/members",
        headers=owner_headers,
        json={"email": email},
    )
    assert added.status_code in (200, 201), added.text
    return member_id


async def _insert_pending_draft(
    session_factory: Any,
    *,
    draft_id: str,
    project_id: str,
    dialog_id: str,
    mode: str,
    artifact_type: str,
    target_kind: str,
    target_id: str | None,
    base_revisions: dict[str, Any],
    patch: dict[str, Any],
    summary: str = "Черновик ИИ",
) -> None:
    msg_id = f"msg-{draft_id}"
    async with begin_immediate(session_factory) as session:
        session.add(
            Message(
                id=msg_id,
                dialog_id=dialog_id,
                author_user_id=None,
                role="assistant",
                mode=mode,
                content="Предлагаю изменения",
                meta_json={},
            )
        )
        await session.flush()
        session.add(
            AiDraft(
                id=draft_id,
                project_id=project_id,
                dialog_id=dialog_id,
                message_id=msg_id,
                mode=mode,
                artifact_type=artifact_type,
                target_kind=target_kind,
                target_id=target_id,
                draft_scope="full",
                target_field=None,
                target_label=None,
                summary=summary,
                base_revisions_json=base_revisions,
                patch_json=patch,
                cited_source_ids_json=[],
                status="pending",
            )
        )


async def test_apply_draft_backward_compat_bodies_rationale_and_idempotency(
    tmp_path: Path,
) -> None:
    """Проверяет пустое тело без Content-Type, {}, {rationale} и однократную запись rationale."""
    app = create_app(settings=_make_settings(tmp_path))
    async with app.router.lifespan_context(app):
        asgi = ASGITransport(app=app)
        async with AsyncClient(transport=asgi, base_url="http://test") as client:
            token, _uid, pid, did = await _setup_owner_project_and_dialog(client)
            hdrs = {"Authorization": f"Bearer {token}"}

            await _insert_pending_draft(
                app.state.session_factory,
                draft_id="d-empty-body",
                project_id=pid,
                dialog_id=did,
                mode="ikr",
                artifact_type="ikr",
                target_kind="artifact",
                target_id=None,
                base_revisions={"artifact": 0},
                patch={"level_1_self_service": "Уровень 1 без тела"},
            )
            # 1. Вызов без тела и без Content-Type обязан возвращать 200.
            resp_no_body = await client.post(
                f"/api/v1/projects/{pid}/drafts/d-empty-body/apply",
                headers=hdrs,
            )
            assert resp_no_body.status_code == 200, resp_no_body.text
            assert resp_no_body.json()["rationale"] is None

            # 2. Вызов с пустым {} и версией 1 -> 200.
            await _insert_pending_draft(
                app.state.session_factory,
                draft_id="d-empty-json",
                project_id=pid,
                dialog_id=did,
                mode="ikr",
                artifact_type="ikr",
                target_kind="artifact",
                target_id=None,
                base_revisions={"artifact": 1},
                patch={"level_2_no_system": "Уровень 2 с {}"},
            )
            resp_empty_json = await client.post(
                f"/api/v1/projects/{pid}/drafts/d-empty-json/apply",
                headers=hdrs,
                json={},
            )
            assert resp_empty_json.status_code == 200, resp_empty_json.text
            assert resp_empty_json.json()["rationale"] is None

            # 3. rationale + идемпотентный повтор с другим rationale не перезаписывает старый.
            await _insert_pending_draft(
                app.state.session_factory,
                draft_id="d-with-rationale",
                project_id=pid,
                dialog_id=did,
                mode="ikr",
                artifact_type="ikr",
                target_kind="artifact",
                target_id=None,
                base_revisions={"artifact": 2},
                patch={"level_3_no_need": "Уровень 3 с обоснованием"},
            )
            bad_extra = await client.post(
                f"/api/v1/projects/{pid}/drafts/d-with-rationale/apply",
                headers=hdrs,
                json={"rationale": "Ок", "extra": 1},
            )
            assert bad_extra.status_code == 422

            resp_rat = await client.post(
                f"/api/v1/projects/{pid}/drafts/d-with-rationale/apply",
                headers=hdrs,
                json={"rationale": "  Согласовано на демо  "},
            )
            assert resp_rat.status_code == 200, resp_rat.text
            rat_body = resp_rat.json()
            assert rat_body["rationale"] == "Согласовано на демо"
            assert rat_body["artifact_version"] == 3

            retry_rat = await client.post(
                f"/api/v1/projects/{pid}/drafts/d-with-rationale/apply",
                headers=hdrs,
                json={"rationale": "Попытка перезаписать"},
            )
            assert retry_rat.status_code == 200, retry_rat.text
            assert retry_rat.json()["rationale"] == "Согласовано на демо"

        async with app.state.session_factory() as session:
            art = await session.scalar(
                select(Artifact).where(Artifact.project_id == pid, Artifact.module_type == "ikr")
            )
            assert art is not None
            ver3 = await session.scalar(
                select(ArtifactVersion).where(
                    ArtifactVersion.artifact_id == art.id,
                    ArtifactVersion.version_number == 3,
                )
            )
            assert ver3 is not None
            assert ver3.rationale == "Согласовано на демо"


async def test_apply_backlog_sprint_and_team_review_branches_and_races(tmp_path: Path) -> None:
    """Проверяет multi-target apply (backlog/sprint/team_review), квоты, DRAFT_STALE и 409/422."""
    cfg = _make_settings(
        tmp_path,
        max_backlog_items_per_project=2,
        max_sprints_per_project=2,
        max_team_reviews_per_project=1,
    )
    app = create_app(settings=cfg)
    async with app.router.lifespan_context(app):
        asgi = ASGITransport(app=app)
        async with AsyncClient(transport=asgi, base_url="http://test") as client:
            token, owner_id, pid, did = await _setup_owner_project_and_dialog(
                client, email="hitl-multi@example.com", module_type=None
            )
            hdrs = {"Authorization": f"Bearer {token}"}
            member_id = await _add_member(client, hdrs, pid, "hitl-member@example.com")

            # Создаём задачу с назначенным исполнителем.
            created_item = await client.post(
                f"/api/v1/projects/{pid}/backlog",
                headers=hdrs,
                json={
                    "title": "Интеграция с выпиской",
                    "assignee_user_id": member_id,
                    "estimate_hours": 4.0,
                },
            )
            assert created_item.status_code == 201, created_item.text
            item1 = created_item.json()
            assert item1["assignee_user_id"] == member_id

            # 1. Backlog: обновляет item1 (сохраняет assignee_user_id) + дубль предупреждения.
            await _insert_pending_draft(
                app.state.session_factory,
                draft_id="d-bl-1",
                project_id=pid,
                dialog_id=did,
                mode="backlog",
                artifact_type="backlog",
                target_kind="backlog",
                target_id=None,
                base_revisions={"backlog_version": 1, "items": {item1["id"]: 1}},
                patch={
                    "operation": "upsert_items",
                    "base_item_versions": {item1["id"]: 1},
                    "items": [
                        {
                            "id": item1["id"],
                            "title": "Интеграция с выпиской (уточнённая)",
                            "estimate_hours": 5.0,
                            "assignee_user_id": None,
                        },
                        {
                            "id": None,
                            "title": "  интеграция   с   выпиской ",
                            "executor": "agent",
                            "estimate_hours": 3.0,
                        },
                    ],
                },
            )
            bl_apply = await client.post(
                f"/api/v1/projects/{pid}/drafts/d-bl-1/apply",
                headers=hdrs,
                json={"rationale": "Утвердили задачи"},
            )
            assert bl_apply.status_code == 200, bl_apply.text
            bl_data = bl_apply.json()
            assert bl_data["target"] == {"kind": "backlog", "id": pid}
            assert bl_data["artifact_version"] == 2
            assert bl_data["rationale"] == "Утвердили задачи"
            assert bl_data["updated_data"]["updated_ids"] == [item1["id"]]
            assert len(bl_data["updated_data"]["created_ids"]) == 1
            created_item2_id = bl_data["updated_data"]["created_ids"][0]
            updated_map = {row["id"]: row for row in bl_data["updated_data"]["items"]}
            # Критичный инвариант: existing assignee_user_id не затёрт при None от модели!
            assert updated_map[item1["id"]]["assignee_user_id"] == member_id
            assert updated_map[item1["id"]]["version"] == 2

            # Квота max_backlog_items_per_project=2 не позволяет создать 3-ю задачу через черновик.
            await _insert_pending_draft(
                app.state.session_factory,
                draft_id="d-bl-quota",
                project_id=pid,
                dialog_id=did,
                mode="backlog",
                artifact_type="backlog",
                target_kind="backlog",
                target_id=None,
                base_revisions={"backlog_version": 2, "items": {}},
                patch={"operation": "upsert_items", "items": [{"id": None, "title": "Лишняя"}]},
            )
            bl_quota = await client.post(
                f"/api/v1/projects/{pid}/drafts/d-bl-quota/apply",
                headers=hdrs,
            )
            assert bl_quota.status_code == 409
            assert ErrorResponse.model_validate(bl_quota.json()).error.code == "QUOTA_EXCEEDED"

            # 2. Sprint target_id=None: откат перегруза, гонка -> DRAFT_STALE, успех.
            await _insert_pending_draft(
                app.state.session_factory,
                draft_id="d-sp-over",
                project_id=pid,
                dialog_id=did,
                mode="sprint",
                artifact_type="sprint",
                target_kind="sprint",
                target_id=None,
                base_revisions={"sprint": 0, "backlog_version": 2},
                patch={
                    "sprint_title": "Спринт перегруз",
                    "capacity_unit": "hours",
                    "capacity_limit": 6.0,
                    "backlog_item_ids": [item1["id"], created_item2_id],
                },
            )
            sp_over = await client.post(
                f"/api/v1/projects/{pid}/drafts/d-sp-over/apply", headers=hdrs
            )
            assert sp_over.status_code == 409
            assert (
                ErrorResponse.model_validate(sp_over.json()).error.code
                == "SPRINT_CAPACITY_EXCEEDED"
            )
            # Статус черновика должен откатиться в pending!
            async with app.state.session_factory() as session:
                d_over = await session.scalar(select(AiDraft).where(AiDraft.id == "d-sp-over"))
                assert d_over is not None and d_over.status == "pending"

            await _insert_pending_draft(
                app.state.session_factory,
                draft_id="d-sp-new",
                project_id=pid,
                dialog_id=did,
                mode="sprint",
                artifact_type="sprint",
                target_kind="sprint",
                target_id=None,
                base_revisions={"sprint": 0, "backlog_version": 2},
                patch={
                    "sprint_title": "Спринт 1",
                    "goal": "Уложиться в лимит",
                    "capacity_unit": "hours",
                    "capacity_limit": 8.0,
                    "backlog_item_ids": [item1["id"], created_item2_id],
                },
            )
            sp_new = await client.post(
                f"/api/v1/projects/{pid}/drafts/d-sp-new/apply", headers=hdrs
            )
            assert sp_new.status_code == 200, sp_new.text
            sp1 = sp_new.json()["updated_data"]
            sprint1_id = sp1["id"]
            assert sp1["status"] == "draft"
            assert sp1["version"] == 1

            # Заполняем вручную team_availability.members в sp1 и обновляем через AI с members=[].
            patched_sp1 = await client.patch(
                f"/api/v1/projects/{pid}/sprints/{sprint1_id}",
                headers=hdrs,
                json={
                    "expected_version": 1,
                    "team_availability": {
                        "members": [{"user_id": member_id, "hours": 10.0}],
                        "reserve_hours": 2.0,
                        "notes": "Заметки",
                    },
                },
            )
            assert patched_sp1.status_code == 200, patched_sp1.text

            # Гонка Sprint(target_id=None) при уже существующем draft-спринте -> DRAFT_STALE.
            await _insert_pending_draft(
                app.state.session_factory,
                draft_id="d-sp-race",
                project_id=pid,
                dialog_id=did,
                mode="sprint",
                artifact_type="sprint",
                target_kind="sprint",
                target_id=None,
                base_revisions={"sprint": 0, "backlog_version": 2},
                patch={"sprint_title": "Конкурентный спринт", "capacity_limit": 8.0},
            )
            sp_race = await client.post(
                f"/api/v1/projects/{pid}/drafts/d-sp-race/apply", headers=hdrs
            )
            assert sp_race.status_code == 409
            assert ErrorResponse.model_validate(sp_race.json()).error.code == "DRAFT_STALE"

            # Обновление target_id=<sprint1_id> с members=[] сохраняет прежний members.
            await _insert_pending_draft(
                app.state.session_factory,
                draft_id="d-sp-upd",
                project_id=pid,
                dialog_id=did,
                mode="sprint",
                artifact_type="sprint",
                target_kind="sprint",
                target_id=sprint1_id,
                base_revisions={"sprint": 2, "backlog_version": 2},
                patch={
                    "sprint_title": "Спринт 1 (уточнён ИИ)",
                    "goal": "Уложиться в 8 ч",
                    "team_availability": {"members": [], "reserve_hours": 2.0, "notes": ""},
                    "capacity_unit": "hours",
                    "capacity_limit": 8.0,
                    "backlog_item_ids": [item1["id"]],
                },
            )
            sp_upd = await client.post(
                f"/api/v1/projects/{pid}/drafts/d-sp-upd/apply", headers=hdrs
            )
            assert sp_upd.status_code == 200, sp_upd.text
            sp_upd_data = sp_upd.json()["updated_data"]
            assert sp_upd_data["version"] == 3
            assert sp_upd_data["team_availability"]["members"] == [
                {"user_id": member_id, "hours": 10.0}
            ]

            # 3. TeamReview target_id=None и target_id=<review_id> + квота.
            await _insert_pending_draft(
                app.state.session_factory,
                draft_id="d-rev-new",
                project_id=pid,
                dialog_id=did,
                mode="team_review",
                artifact_type="team_review",
                target_kind="team_review",
                target_id=None,
                base_revisions={"team_review": 0},
                patch={
                    "kind": "demo",
                    "sprint_id": sprint1_id,
                    "summary": "Показали рабочий парсер",
                    "items": {"demonstrated": ["Парсер выписок"]},
                },
            )
            rev_new = await client.post(
                f"/api/v1/projects/{pid}/drafts/d-rev-new/apply",
                headers=hdrs,
                json={"rationale": "Зафиксировали итоги демо"},
            )
            assert rev_new.status_code == 200, rev_new.text
            review_id = rev_new.json()["target"]["id"]
            assert rev_new.json()["updated_data"]["author_user_id"] == owner_id
            assert rev_new.json()["rationale"] == "Зафиксировали итоги демо"

            # Квота max_team_reviews_per_project=1 запрещает создание 2-го review.
            await _insert_pending_draft(
                app.state.session_factory,
                draft_id="d-rev-quota",
                project_id=pid,
                dialog_id=did,
                mode="team_review",
                artifact_type="team_review",
                target_kind="team_review",
                target_id=None,
                base_revisions={"team_review": 0},
                patch={"kind": "retro", "summary": "Вторая встреча"},
            )
            rev_quota = await client.post(
                f"/api/v1/projects/{pid}/drafts/d-rev-quota/apply", headers=hdrs
            )
            assert rev_quota.status_code == 409
            assert ErrorResponse.model_validate(rev_quota.json()).error.code == "QUOTA_EXCEEDED"

            # Обновление существующей встречи по target_id и отказ при устаревшей версии.
            await _insert_pending_draft(
                app.state.session_factory,
                draft_id="d-rev-upd",
                project_id=pid,
                dialog_id=did,
                mode="team_review",
                artifact_type="team_review",
                target_kind="team_review",
                target_id=review_id,
                base_revisions={"team_review": 1},
                patch={"kind": "demo", "sprint_id": sprint1_id, "summary": "Обновлённое демо"},
            )
            rev_upd = await client.post(
                f"/api/v1/projects/{pid}/drafts/d-rev-upd/apply", headers=hdrs
            )
            assert rev_upd.status_code == 200, rev_upd.text
            assert rev_upd.json()["artifact_version"] == 2

            # Поддельный чужой user_id в patch отклоняется защитой 422.
            await _insert_pending_draft(
                app.state.session_factory,
                draft_id="d-forged-uid",
                project_id=pid,
                dialog_id=did,
                mode="backlog",
                artifact_type="backlog",
                target_kind="backlog",
                target_id=None,
                base_revisions={"backlog_version": 2, "items": {}},
                patch={
                    "operation": "upsert_items",
                    "items": [{"id": item1["id"], "title": "X", "assignee_user_id": "outsider-u"}],
                },
            )
            forged_resp = await client.post(
                f"/api/v1/projects/{pid}/drafts/d-forged-uid/apply", headers=hdrs
            )
            assert forged_resp.status_code == 422


async def test_trainer_phase1_phase2_backlog_60_items_0_pii_and_server_target_id(
    tmp_path: Path,
) -> None:
    """Проверяет trainer.py: полный снимок >=60 задач, 0 PII и server target_id."""

    def _scripted_handler(request: ChatCompletionRequest, _call_no: int) -> ChatCompletionResponse:
        user_ctx = request.messages[-1]["content"]
        if "mode: backlog" in user_ctx:
            # В промпт попадает срез до 50, а полные 60 валидируются в validate_draft без ошибки!
            assert '"b-055"' not in user_ctx
            return ChatCompletionResponse(
                finish_reason="stop",
                model_id="scripted-1",
                text=json.dumps(
                    {
                        "mode": "backlog",
                        "reply": "Обновил 55-ю задачу.",
                        "questions": [],
                        "quick_replies": [],
                        "cited_source_ids": [],
                        "evidence_quotes": [],
                        "draft": {
                            "artifact_type": "backlog",
                            "scope": "full",
                            "summary": "Обновлена 55-я задача",
                            "patch": {
                                "operation": "upsert_items",
                                "items": [{"id": "b-055", "title": "Задача #55 (обновлена)"}],
                            },
                        },
                    },
                    ensure_ascii=False,
                ),
            )
        assert "mode: sprint" in user_ctx
        # В header попадает реальный resolved target_id спринта.
        assert "target_id: sp-target-1" in user_ctx
        return ChatCompletionResponse(
            finish_reason="stop",
            model_id="scripted-1",
            text=json.dumps(
                {
                    "mode": "sprint",
                    "reply": "Подготовил план спринта.",
                    "questions": [],
                    "quick_replies": [],
                    "cited_source_ids": [],
                    "evidence_quotes": [],
                    "draft": {
                        "artifact_type": "sprint",
                        "target_kind": "sprint",
                        "target_id": "forged-model-sprint-id",
                        "scope": "full",
                        "summary": "План спринта 1",
                        "patch": {
                            "sprint_title": "Спринт 1",
                            "capacity_unit": "hours",
                            "backlog_item_ids": ["b-055"],
                        },
                    },
                },
                ensure_ascii=False,
            ),
        )

    transport = _ScriptedTransport(_scripted_handler)
    app = create_app(settings=_make_settings(tmp_path), llm_provider=transport)
    async with app.router.lifespan_context(app):
        asgi = ASGITransport(app=app)
        async with AsyncClient(transport=asgi, base_url="http://test") as client:
            token, owner_id, pid, did = await _setup_owner_project_and_dialog(
                client, email="trainer-secret@example.com", module_type=None
            )
            hdrs = {"Authorization": f"Bearer {token}"}

            # Создаём 60 задач бэклога с assignee_user_id=owner_id + 1 draft спринт sp-target-1.
            async with begin_immediate(app.state.session_factory) as session:
                proj = await session.scalar(select(Project).where(Project.id == pid))
                assert proj is not None
                proj.backlog_version = 7
                for idx in range(1, 61):
                    session.add(
                        BacklogItem(
                            id=f"b-{idx:03d}",
                            project_id=pid,
                            title=f"Задача бэклога #{idx:02d}",
                            assignee_user_id=owner_id,
                            estimate_hours=4.0,
                            position=idx - 1,
                            version=1,
                        )
                    )
                session.add(
                    Sprint(
                        id="sp-target-1",
                        project_id=pid,
                        number=1,
                        title="Спринт 1",
                        status="draft",
                        team_availability_json={
                            "members": [{"user_id": owner_id, "hours": 10.0}],
                            "reserve_hours": 2.0,
                            "notes": "",
                        },
                        capacity_unit="hours",
                        capacity_limit=8.0,
                        version=3,
                    )
                )

            # 1. Чужой target_id в запросе возвращает 404 ещё до создания хода/сообщения.
            bad_target = await client.post(
                f"/api/v1/projects/{pid}/dialogs/{did}/messages",
                headers=hdrs,
                json={
                    "client_message_id": "cm-bad-target",
                    "content": "Оцени спринт",
                    "mode": "sprint",
                    "target_id": "foreign-sprint-id",
                },
            )
            assert bad_target.status_code == 404

            # 2. Ход в режиме backlog с 60 задачами и проверкой 0 PII.
            bl_turn = await client.post(
                f"/api/v1/projects/{pid}/dialogs/{did}/messages",
                headers=hdrs,
                json={
                    "client_message_id": "cm-bl-60",
                    "content": "Обнови 55-ю задачу",
                    "mode": "backlog",
                },
            )
            assert bl_turn.status_code == 200, bl_turn.text
            bl_draft = bl_turn.json()["assistant_message"]["draft"]
            assert bl_draft["target_kind"] == "backlog"
            assert bl_draft["target_id"] is None
            assert bl_draft["base_revisions"]["backlog_version"] == 7
            assert bl_draft["base_revisions"]["items"]["b-055"] == 1

            # 3. sprint: auto-resolve sp-target-1 и перезапись поддельного target_id модели.
            sp_turn = await client.post(
                f"/api/v1/projects/{pid}/dialogs/{did}/messages",
                headers=hdrs,
                json={
                    "client_message_id": "cm-sp-auto",
                    "content": "Спланируй спринт",
                    "mode": "sprint",
                },
            )
            assert sp_turn.status_code == 200, sp_turn.text
            sp_draft = sp_turn.json()["assistant_message"]["draft"]
            assert sp_draft["target_kind"] == "sprint"
            assert sp_draft["target_id"] == "sp-target-1"
            assert sp_draft["base_revisions"] == {"sprint": 3, "backlog_version": 7}

            # 0 PII во всех отправленных модели промптах (без id/email/имени).
            for req in transport.calls:
                wire_text = json.dumps(req.messages, ensure_ascii=False)
                assert owner_id not in wire_text
                assert "trainer-secret@example.com" not in wire_text
                assert "Владелец Анна" not in wire_text


async def test_sprint_trainer_to_apply_preserves_capacity_limit_and_reserve_hours(
    tmp_path: Path,
) -> None:
    """E2E trainer -> apply сохраняет capacity_limit и members/reserve_hours спринта."""

    def _scripted_handler(request: ChatCompletionRequest, call_idx: int) -> ChatCompletionResponse:
        user_ctx = request.messages[-1]["content"]
        if call_idx == 1:
            assert "target_id: sp-ai-1" in user_ctx
            item_key = "b-ai-item"
            title = "AI-спринт (уточнённый)"
        else:
            assert "target_id: sp-rest-1" in user_ctx
            item_key = "b-rest-item"
            title = "REST-спринт (уточнённый)"
        return ChatCompletionResponse(
            finish_reason="stop",
            model_id="scripted-1",
            text=json.dumps(
                {
                    "mode": "sprint",
                    "reply": "Обновил состав спринта в пределах ёмкости.",
                    "questions": [],
                    "quick_replies": [],
                    "cited_source_ids": [],
                    "evidence_quotes": [],
                    "draft": {
                        "artifact_type": "sprint",
                        "target_kind": "sprint",
                        "scope": "full",
                        "summary": f"Патч: {title}",
                        "patch": {
                            "sprint_title": title,
                            "capacity_unit": "hours",
                            "capacity_limit": None,
                            "backlog_item_ids": [item_key],
                        },
                    },
                },
                ensure_ascii=False,
            ),
        )

    transport = _ScriptedTransport(_scripted_handler)
    app = create_app(settings=_make_settings(tmp_path), llm_provider=transport)
    async with app.router.lifespan_context(app):
        asgi = ASGITransport(app=app)
        async with AsyncClient(transport=asgi, base_url="http://test") as client:
            # Кейс A: AI-созданный спринт (members=[], capacity_unit='hours', capacity_limit=8.0).
            token, _owner_id, pid_a, did_a = await _setup_owner_project_and_dialog(
                client, email="sp-parity@example.com", module_type=None
            )
            hdrs = {"Authorization": f"Bearer {token}"}
            async with begin_immediate(app.state.session_factory) as session:
                session.add(
                    BacklogItem(
                        id="b-ai-item",
                        project_id=pid_a,
                        title="Задача на 5 часов",
                        estimate_hours=5.0,
                        position=0,
                        version=1,
                    )
                )
                session.add(
                    Sprint(
                        id="sp-ai-1",
                        project_id=pid_a,
                        number=1,
                        title="AI-спринт",
                        status="draft",
                        team_availability_json={"members": [], "reserve_hours": 0.0, "notes": ""},
                        capacity_unit="hours",
                        capacity_limit=8.0,
                        version=1,
                    )
                )

            turn_a = await client.post(
                f"/api/v1/projects/{pid_a}/dialogs/{did_a}/messages",
                headers=hdrs,
                json={
                    "client_message_id": "cm-sp-ai",
                    "content": "Включи задачу в AI-спринт",
                    "mode": "sprint",
                    "target_id": "sp-ai-1",
                },
            )
            assert turn_a.status_code == 200, turn_a.text
            draft_a_id = turn_a.json()["assistant_message"]["draft"]["id"]
            apply_a = await client.post(
                f"/api/v1/projects/{pid_a}/drafts/{draft_a_id}/apply",
                headers=hdrs,
            )
            assert apply_a.status_code == 200, apply_a.text
            data_a = apply_a.json()["updated_data"]
            assert data_a["capacity_limit"] == 8.0
            assert data_a["capacity_summary"]["capacity_limit"] == 8.0
            assert data_a["capacity_summary"]["available_hours"] == 0.0
            assert data_a["capacity_summary"]["planned_total"] == 5.0
            assert data_a["capacity_summary"]["remaining_capacity"] == 3.0
            assert data_a["capacity_summary"]["over_capacity"] is False
            assert [item["id"] for item in data_a["items"]] == ["b-ai-item"]

            # Кейс B: REST-спринт с members + reserve_hours=2.0 + notes="отпуск".
            proj_b = await client.post(
                "/api/v1/projects",
                headers=hdrs,
                json={"title": "Проект REST спринта"},
            )
            assert proj_b.status_code == 201, proj_b.text
            pid_b = proj_b.json()["id"]
            member_id = await _add_member(client, hdrs, pid_b, "sp-parity-member@example.com")
            dlg_b = await client.post(
                f"/api/v1/projects/{pid_b}/dialogs",
                headers=hdrs,
                json={"module_type": "sprint"},
            )
            assert dlg_b.status_code == 201, dlg_b.text
            did_b = dlg_b.json()["id"]

            async with begin_immediate(app.state.session_factory) as session:
                session.add(
                    BacklogItem(
                        id="b-rest-item",
                        project_id=pid_b,
                        title="Задача REST на 5 часов",
                        estimate_hours=5.0,
                        position=0,
                        version=1,
                    )
                )
                session.add(
                    Sprint(
                        id="sp-rest-1",
                        project_id=pid_b,
                        number=1,
                        title="REST-спринт",
                        status="draft",
                        team_availability_json={
                            "members": [{"user_id": member_id, "hours": 10.0}],
                            "reserve_hours": 2.0,
                            "notes": "отпуск",
                        },
                        capacity_unit="hours",
                        capacity_limit=8.0,
                        version=1,
                    )
                )

            turn_b = await client.post(
                f"/api/v1/projects/{pid_b}/dialogs/{did_b}/messages",
                headers=hdrs,
                json={
                    "client_message_id": "cm-sp-rest",
                    "content": "Включи задачу в REST-спринт",
                    "mode": "sprint",
                    "target_id": "sp-rest-1",
                },
            )
            assert turn_b.status_code == 200, turn_b.text
            draft_b_id = turn_b.json()["assistant_message"]["draft"]["id"]
            apply_b = await client.post(
                f"/api/v1/projects/{pid_b}/drafts/{draft_b_id}/apply",
                headers=hdrs,
            )
            assert apply_b.status_code == 200, apply_b.text
            data_b = apply_b.json()["updated_data"]
            assert data_b["team_availability"]["members"] == [{"user_id": member_id, "hours": 10.0}]
            assert data_b["team_availability"]["reserve_hours"] == 2.0
            assert data_b["team_availability"]["notes"] == "отпуск"
            assert data_b["capacity_limit"] == 8.0
            assert [item["id"] for item in data_b["items"]] == ["b-rest-item"]


def test_partial_update_openapi_schemas_exclude_null_for_non_null_fields(tmp_path: Path) -> None:
    """Non-null поля Update-схем не должны содержать anyOf/null в OpenAPI JSON Schema."""
    app = create_app(settings=_make_settings(tmp_path))
    schemas = app.openapi()["components"]["schemas"]

    non_null_expectations = {
        "BacklogItemUpdate": (
            "title",
            "item_type",
            "priority",
            "status",
            "epic",
            "executor",
            "executor_reason",
            "acceptance_criteria",
        ),
        "SprintUpdate": (
            "title",
            "goal",
            "team_availability",
            "capacity_unit",
            "implementation_plan",
            "definition_of_done",
        ),
        "TeamReviewUpdate": ("kind", "review_date", "summary", "items"),
    }
    nullable_expectations = {
        "BacklogItemUpdate": ("assignee_user_id", "estimate_hours", "story_points"),
        "SprintUpdate": ("start_date", "end_date", "capacity_limit"),
        "TeamReviewUpdate": ("sprint_id",),
    }

    for schema_name, non_null_fields in non_null_expectations.items():
        props = schemas[schema_name]["properties"]
        for field_name in non_null_fields:
            field_schema = props[field_name]
            assert "anyOf" not in field_schema, f"{schema_name}.{field_name}: {field_schema}"
            assert field_schema.get("type") != "null", f"{schema_name}.{field_name}: {field_schema}"
        for field_name in nullable_expectations[schema_name]:
            field_schema = props[field_name]
            any_of_types = [entry.get("type") for entry in field_schema.get("anyOf", [])]
            assert "null" in any_of_types, f"{schema_name}.{field_name}: {field_schema}"

    assert "TeamAvailability" in schemas
    assert "ImplementationPlanItem" in schemas
    assert "TeamReviewItemsData" in schemas
    assert schemas["SprintUpdate"]["properties"]["team_availability"] == {
        "$ref": "#/components/schemas/TeamAvailability"
    }
    assert schemas["TeamReviewUpdate"]["properties"]["items"] == {
        "$ref": "#/components/schemas/TeamReviewItemsData"
    }
