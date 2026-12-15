"""Тесты Wave 2 Шаг 2.1: PATCH/статусы материалов, 7-модульный overview, диалоги, сид и рестарт."""

import asyncio
from collections.abc import Callable
from datetime import UTC, datetime, timedelta

from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select

from app.config import Settings
from app.core.errors import ErrorResponse
from app.main import create_app
from app.seed import seed_demo_data
from app.storage.database import begin_immediate
from app.storage.models import Artifact, Material


async def _register_and_create_project(
    client: AsyncClient,
    *,
    email: str,
    title: str = "Тестовый проект Wave 2",
) -> tuple[str, str, str]:
    """Регистрирует пользователя, создаёт проект и возвращает (token, user_id, project_id)."""
    reg = await client.post(
        "/api/v1/auth/register",
        json={"name": "Тестер", "email": email, "password": "strong-pass-123"},
    )
    assert reg.status_code == 201, reg.text
    reg_data = reg.json()
    token = reg_data["access_token"]
    user_id = reg_data["user"]["id"]

    proj = await client.post(
        "/api/v1/projects",
        headers={"Authorization": f"Bearer {token}"},
        json={"title": title},
    )
    assert proj.status_code == 201, proj.text
    return token, user_id, proj.json()["id"]


async def test_materials_create_and_patch_lifecycle_and_idor(client: AsyncClient) -> None:
    """Проверяет planned/conducted статусы, Rxx для survey, PATCH-валидацию и IDOR-изоляцию."""
    token, user_id, project_id = await _register_and_create_project(
        client, email="w2-mat@example.com"
    )
    headers = {"Authorization": f"Bearer {token}"}

    # 1. Запланированный материал с пустым content и ссылкой на шаг плана.
    planned_resp = await client.post(
        f"/api/v1/projects/{project_id}/materials",
        headers=headers,
        json={
            "title": "  Запланированное интервью  ",
            "kind": "interview",
            "status": "planned",
            "content": "",
            "plan_action_ref": "  Провести 5 интервью  ",
        },
    )
    assert planned_resp.status_code == 201, planned_resp.text
    planned = planned_resp.json()
    assert planned["code"] == "R01"
    assert planned["title"] == "Запланированное интервью"
    assert planned["status"] == "planned"
    assert planned["conducted_at"] is None
    assert planned["plan_action_ref"] == "Провести 5 интервью"
    assert planned["created_by"] == user_id

    # 2. Опрос (survey) получает префикс Rxx и авто-дату проведения.
    survey_resp = await client.post(
        f"/api/v1/projects/{project_id}/materials",
        headers=headers,
        json={
            "title": "Опрос студентов",
            "kind": "survey",
            "content": "72% респондентов теряют мелкие подписки.",
        },
    )
    assert survey_resp.status_code == 201, survey_resp.text
    survey = survey_resp.json()
    assert survey["code"] == "R02"
    assert survey["kind"] == "survey"
    assert survey["status"] == "conducted"
    assert survey["conducted_at"] is not None
    assert survey["created_by"] == user_id

    # 3. Нельзя создать conducted с пустым текстом и planned с conducted_at.
    bad_conducted = await client.post(
        f"/api/v1/projects/{project_id}/materials",
        headers=headers,
        json={"title": "Пустой", "kind": "note", "status": "conducted", "content": "   "},
    )
    assert bad_conducted.status_code == 422
    assert ErrorResponse.model_validate(bad_conducted.json()).error.code == "VALIDATION_ERROR"

    bad_planned = await client.post(
        f"/api/v1/projects/{project_id}/materials",
        headers=headers,
        json={
            "title": "План с датой",
            "kind": "note",
            "status": "planned",
            "content": "",
            "conducted_at": "2026-12-08T10:00:00Z",
        },
    )
    assert bad_planned.status_code == 422
    assert ErrorResponse.model_validate(bad_planned.json()).error.code == "VALIDATION_ERROR"

    # 4. Перевод planned -> conducted: без текста -> 422, с текстом -> авто conducted_at.
    empty_promote = await client.patch(
        f"/api/v1/projects/{project_id}/materials/{planned['id']}",
        headers=headers,
        json={"status": "conducted"},
    )
    assert empty_promote.status_code == 422
    assert ErrorResponse.model_validate(empty_promote.json()).error.code == "VALIDATION_ERROR"

    promoted = await client.patch(
        f"/api/v1/projects/{project_id}/materials/{planned['id']}",
        headers=headers,
        json={
            "status": "conducted",
            "content": "Респондент подтвердил проблему забытых автосписаний.",
        },
    )
    assert promoted.status_code == 200, promoted.text
    promoted_data = promoted.json()
    assert promoted_data["status"] == "conducted"
    assert promoted_data["conducted_at"] is not None
    assert promoted_data["code"] == "R01"

    # 5. Изменение kind сохраняет code неизменным (R01 остаётся R01).
    kind_changed = await client.patch(
        f"/api/v1/projects/{project_id}/materials/{planned['id']}",
        headers=headers,
        json={"kind": "note"},
    )
    assert kind_changed.status_code == 200, kind_changed.text
    assert kind_changed.json()["kind"] == "note"
    assert kind_changed.json()["code"] == "R01"

    # 6. Отказ очистить content у conducted-материала -> 422.
    blank_patch = await client.patch(
        f"/api/v1/projects/{project_id}/materials/{planned['id']}",
        headers=headers,
        json={"content": "  \n "},
    )
    assert blank_patch.status_code == 422
    assert ErrorResponse.model_validate(blank_patch.json()).error.code == "VALIDATION_ERROR"

    # 7. Перевод conducted -> planned: с conducted_at -> 422, без него -> очищает conducted_at.
    bad_revert = await client.patch(
        f"/api/v1/projects/{project_id}/materials/{planned['id']}",
        headers=headers,
        json={"status": "planned", "conducted_at": "2026-12-08T12:00:00Z"},
    )
    assert bad_revert.status_code == 422
    assert ErrorResponse.model_validate(bad_revert.json()).error.code == "VALIDATION_ERROR"

    reverted = await client.patch(
        f"/api/v1/projects/{project_id}/materials/{planned['id']}",
        headers=headers,
        json={"status": "planned", "plan_action_ref": None},
    )
    assert reverted.status_code == 200, reverted.text
    reverted_data = reverted.json()
    assert reverted_data["status"] == "planned"
    assert reverted_data["conducted_at"] is None
    assert reverted_data["plan_action_ref"] is None

    # 8. IDOR: чужой project_id и чужой material_id в своём проекте -> 404 NOT_FOUND.
    other_token, _other_user_id, other_project_id = await _register_and_create_project(
        client, email="w2-other@example.com", title="Чужой проект"
    )
    other_headers = {"Authorization": f"Bearer {other_token}"}

    foreign_proj_patch = await client.patch(
        f"/api/v1/projects/{other_project_id}/materials/{planned['id']}",
        headers=headers,
        json={"title": "Взлом"},
    )
    assert foreign_proj_patch.status_code == 404
    assert ErrorResponse.model_validate(foreign_proj_patch.json()).error.code == "NOT_FOUND"

    other_mat_resp = await client.post(
        f"/api/v1/projects/{other_project_id}/materials",
        headers=other_headers,
        json={"title": "Чужой материал", "content": "Секретные заметки"},
    )
    assert other_mat_resp.status_code == 201
    other_mat_id = other_mat_resp.json()["id"]

    cross_mat_patch = await client.patch(
        f"/api/v1/projects/{project_id}/materials/{other_mat_id}",
        headers=headers,
        json={"title": "Подмена ID материала"},
    )
    assert cross_mat_patch.status_code == 404
    assert ErrorResponse.model_validate(cross_mat_patch.json()).error.code == "NOT_FOUND"


async def test_overview_needs_review_skipped_stage_equal_timestamps_and_statuses(
    app: FastAPI,
    client: AsyncClient,
) -> None:
    """Проверяет 7-модульный overview: needs_review, пропуск этапа, равные даты и статус."""
    token, _user_id, project_id = await _register_and_create_project(
        client, email="w2-ov@example.com"
    )
    headers = {"Authorization": f"Bearer {token}"}

    # 1. Пустой проект: project_status == "not_started", current_stage == "ikr".
    ov0 = await client.get(f"/api/v1/projects/{project_id}/overview", headers=headers)
    assert ov0.status_code == 200, ov0.text
    ov0_data = ov0.json()
    assert ov0_data["project_status"] == "not_started"
    assert ov0_data["current_stage"] == "ikr"
    assert ov0_data["recommended_step"] == "Сформулировать ИКР"

    # 2. Только research_analysis в работе переводит project_status в "in_progress".
    t1 = datetime(2026, 12, 8, 10, 0, 0, tzinfo=UTC)
    t2 = t1 + timedelta(minutes=10)
    t3 = t2 + timedelta(minutes=10)

    async with begin_immediate(app.state.session_factory) as session:
        session.add(
            Artifact(
                project_id=project_id,
                module_type="research_analysis",
                status="in_progress",
                current_version=1,
                data_json={"summary": "Первые выводы"},
                updated_at=t1,
            )
        )

    ov_ra_only = await client.get(f"/api/v1/projects/{project_id}/overview", headers=headers)
    assert ov_ra_only.status_code == 200
    assert ov_ra_only.json()["project_status"] == "in_progress"
    assert ov_ra_only.json()["current_stage"] == "ikr"

    # 3. Цепочка с пропущенным research_plan (not_started), равным timestamp для smarter
    #    и более свежим ikr (t2) -> canvas устарел, smarter и story_map (not_started) нет.
    async with begin_immediate(app.state.session_factory) as session:
        session.add_all(
            [
                Artifact(
                    project_id=project_id,
                    module_type="ikr",
                    status="done",
                    current_version=2,
                    data_json={"level_1_self_service": "Автоматический поиск"},
                    updated_at=t2,
                ),
                Artifact(
                    project_id=project_id,
                    module_type="research_plan",
                    status="not_started",
                    current_version=0,
                    data_json={},
                    updated_at=t3,
                ),
                Artifact(
                    project_id=project_id,
                    module_type="smarter",
                    status="done",
                    current_version=1,
                    data_json={"specific": "Цель"},
                    updated_at=t2,
                ),
                Artifact(
                    project_id=project_id,
                    module_type="canvas",
                    status="in_progress",
                    current_version=1,
                    data_json={"problem": [{"id": "p1", "text": "Забытые списания"}]},
                    updated_at=t1,
                ),
                Artifact(
                    project_id=project_id,
                    module_type="story_map",
                    status="not_started",
                    current_version=0,
                    data_json={},
                    updated_at=t1,
                ),
            ]
        )

    ov1 = await client.get(f"/api/v1/projects/{project_id}/overview", headers=headers)
    assert ov1.status_code == 200, ov1.text
    ov1_data = ov1.json()
    modules_by_key = {mod["key"]: mod for phase in ov1_data["phases"] for mod in phase["modules"]}
    assert modules_by_key["ikr"]["needs_review"] is False
    assert modules_by_key["ikr"]["review_trigger"] is None
    assert modules_by_key["research_plan"]["needs_review"] is False
    assert modules_by_key["research_plan"]["review_trigger"] is None
    assert modules_by_key["smarter"]["needs_review"] is False
    assert modules_by_key["smarter"]["review_trigger"] is None
    assert modules_by_key["canvas"]["needs_review"] is True
    assert modules_by_key["canvas"]["review_trigger"] == "smarter"
    assert modules_by_key["story_map"]["needs_review"] is False
    assert modules_by_key["story_map"]["review_trigger"] is None
    assert ov1_data["current_stage"] == "research_plan"
    assert ov1_data["project_status"] == "in_progress"


async def test_overview_review_trigger_lifecycle_for_research_to_canvas(
    client: AsyncClient,
) -> None:
    """Проверяет появление и сброс review_trigger для маршрута исследование -> Lean Canvas."""
    token, _user_id, project_id = await _register_and_create_project(
        client, email="w2-trigger@example.com"
    )
    headers = {"Authorization": f"Bearer {token}"}

    # 1. Сначала заполнен только Canvas -> needs_review=False, review_trigger=None.
    canvas_v1 = await client.put(
        f"/api/v1/projects/{project_id}/artifacts/canvas",
        headers=headers,
        json={
            "expected_version": 0,
            "data": {"problem": [{"id": "c1", "text": "Забытые подписки"}]},
        },
    )
    assert canvas_v1.status_code == 200, canvas_v1.text

    ov1 = await client.get(f"/api/v1/projects/{project_id}/overview", headers=headers)
    assert ov1.status_code == 200, ov1.text
    mod1 = {m["key"]: m for p in ov1.json()["phases"] for m in p["modules"]}
    assert mod1["canvas"]["needs_review"] is False
    assert mod1["canvas"]["review_trigger"] is None

    # 2. Обновляем research_plan позже Canvas -> canvas.review_trigger == "research_plan".
    await asyncio.sleep(0.03)
    plan_v1 = await client.put(
        f"/api/v1/projects/{project_id}/artifacts/research_plan",
        headers=headers,
        json={
            "expected_version": 0,
            "data": {"goals": ["Проверить частоту забытых списаний"]},
        },
    )
    assert plan_v1.status_code == 200, plan_v1.text

    ov2 = await client.get(f"/api/v1/projects/{project_id}/overview", headers=headers)
    assert ov2.status_code == 200, ov2.text
    mod2 = {m["key"]: m for p in ov2.json()["phases"] for m in p["modules"]}
    assert mod2["canvas"]["needs_review"] is True
    assert mod2["canvas"]["review_trigger"] == "research_plan"
    assert mod2["research_plan"]["review_trigger"] is None

    # 3. Обновляем research_analysis позже плана -> trigger переключается на "research_analysis".
    await asyncio.sleep(0.03)
    analysis_v1 = await client.put(
        f"/api/v1/projects/{project_id}/artifacts/research_analysis",
        headers=headers,
        json={
            "expected_version": 0,
            "data": {
                "summary": "Студенты теряют мелкие списания",
                "findings": [],
                "hypothesis_verdicts": [],
                "next_actions": [],
            },
        },
    )
    assert analysis_v1.status_code == 200, analysis_v1.text

    ov3 = await client.get(f"/api/v1/projects/{project_id}/overview", headers=headers)
    assert ov3.status_code == 200, ov3.text
    mod3 = {m["key"]: m for p in ov3.json()["phases"] for m in p["modules"]}
    assert mod3["canvas"]["needs_review"] is True
    assert mod3["canvas"]["review_trigger"] == "research_analysis"

    # 4. Пересматриваем и сохраняем Canvas -> needs_review и review_trigger сбрасываются.
    await asyncio.sleep(0.03)
    canvas_v2 = await client.put(
        f"/api/v1/projects/{project_id}/artifacts/canvas",
        headers=headers,
        json={
            "expected_version": 1,
            "data": {"problem": [{"id": "c1", "text": "Забытые подписки (уточнено по анализу)"}]},
        },
    )
    assert canvas_v2.status_code == 200, canvas_v2.text

    ov4 = await client.get(f"/api/v1/projects/{project_id}/overview", headers=headers)
    assert ov4.status_code == 200, ov4.text
    mod4 = {m["key"]: m for p in ov4.json()["phases"] for m in p["modules"]}
    assert mod4["canvas"]["needs_review"] is False
    assert mod4["canvas"]["review_trigger"] is None
    assert all(m["needs_review"] is False and m["review_trigger"] is None for m in mod4.values())


async def test_dialog_titles_and_seed_material_metadata(
    app: FastAPI,
    client: AsyncClient,
) -> None:
    """Проверяет заголовки диалогов (research_analysis, canvas, story_map) и поля M01 в сиде."""
    token, _user_id, project_id = await _register_and_create_project(
        client, email="w2-dlg@example.com"
    )
    headers = {"Authorization": f"Bearer {token}"}

    expected_titles = {
        "research_analysis": "Диалог: Анализ исследований",
        "canvas": "Диалог: Lean Canvas",
        "story_map": "Диалог: User Story Map",
    }
    for module_type, expected_title in expected_titles.items():
        resp = await client.post(
            f"/api/v1/projects/{project_id}/dialogs",
            headers=headers,
            json={"module_type": module_type},
        )
        assert resp.status_code == 201, resp.text
        assert resp.json()["title"] == expected_title

    seed_res = await seed_demo_data(app.state.session_factory)
    async with app.state.session_factory() as session:
        material = await session.scalar(select(Material).where(Material.id == seed_res.material_id))
        assert material is not None
        assert material.created_by == seed_res.user_id
        assert material.conducted_at is not None
        assert material.status == "conducted"


async def test_sqlite_restart_persists_materials_wave2_artifacts_and_overview(
    test_settings_factory: Callable[..., Settings],
) -> None:
    """Проверяет сохранность материалов, артефактов Wave 2 и overview после рестарта."""
    settings = test_settings_factory(db_name="restart_wave2.sqlite")
    app1 = create_app(settings=settings)

    async with (
        app1.router.lifespan_context(app1),
        AsyncClient(
            transport=ASGITransport(app=app1),
            base_url="http://test",
        ) as client1,
    ):
        token, user_id, project_id = await _register_and_create_project(
            client1, email="restart-w2@example.com", title="Проект с рестартом"
        )
        headers = {"Authorization": f"Bearer {token}"}

        m_note = await client1.post(
            f"/api/v1/projects/{project_id}/materials",
            headers=headers,
            json={
                "title": "Заметка о выписках",
                "kind": "note",
                "status": "conducted",
                "content": "Респонденты проверяют списания вручную.",
            },
        )
        assert m_note.status_code == 201, m_note.text

        m_survey = await client1.post(
            f"/api/v1/projects/{project_id}/materials",
            headers=headers,
            json={
                "title": "Опрос аудитории",
                "kind": "survey",
                "status": "planned",
                "content": "",
                "plan_action_ref": "Запустить анкету в чате",
            },
        )
        assert m_survey.status_code == 201, m_survey.text

        put_ra = await client1.put(
            f"/api/v1/projects/{project_id}/artifacts/research_analysis",
            headers=headers,
            json={
                "expected_version": 0,
                "data": {
                    "summary": "Синтез по M01",
                    "findings": [
                        {
                            "id": "f1",
                            "text": "Подписки теряются среди мелких трат.",
                            "cited_source_ids": ["M01"],
                        }
                    ],
                    "hypothesis_verdicts": [],
                    "next_actions": ["Провести опрос R02"],
                },
            },
        )
        assert put_ra.status_code == 200, put_ra.text

        put_canvas = await client1.put(
            f"/api/v1/projects/{project_id}/artifacts/canvas",
            headers=headers,
            json={
                "expected_version": 0,
                "data": {
                    "problem": [{"id": "c1", "text": "Забытые платные подписки"}],
                    "solution": [{"id": "c2", "text": "Автопоиск в CSV"}],
                    "key_metrics": [],
                    "uvp": [{"id": "c3", "text": "Экономия за 1 минуту"}],
                    "unfair_advantage": [],
                    "channels": [],
                    "customer_segments": [{"id": "c4", "text": "Студенты"}],
                    "cost_structure": [],
                    "revenue_streams": [],
                },
            },
        )
        assert put_canvas.status_code == 200, put_canvas.text

        put_usm = await client1.put(
            f"/api/v1/projects/{project_id}/artifacts/story_map",
            headers=headers,
            json={
                "expected_version": 0,
                "data": {
                    "roles": [
                        {
                            "id": "r1",
                            "name": "Пользователь",
                            "goals": [
                                {
                                    "id": "g1",
                                    "title": "Найти подписки",
                                    "tasks": [
                                        {
                                            "id": "t1",
                                            "title": "Загрузить CSV",
                                            "short_description": "Импорт выписки",
                                            "description": "Выбор файла выписки банка",
                                            "expected_result": "Список регулярных трат",
                                        }
                                    ],
                                }
                            ],
                        }
                    ]
                },
            },
        )
        assert put_usm.status_code == 200, put_usm.text

    await app1.state.engine.dispose()

    app2 = create_app(settings=settings)
    async with (
        app2.router.lifespan_context(app2),
        AsyncClient(
            transport=ASGITransport(app=app2),
            base_url="http://test",
        ) as client2,
    ):
        login = await client2.post(
            "/api/v1/auth/login",
            json={"email": "restart-w2@example.com", "password": "strong-pass-123"},
        )
        assert login.status_code == 200, login.text
        headers2 = {"Authorization": f"Bearer {login.json()['access_token']}"}

        mats = await client2.get(f"/api/v1/projects/{project_id}/materials", headers=headers2)
        assert mats.status_code == 200, mats.text
        mats_data = mats.json()
        assert [m["code"] for m in mats_data] == ["M01", "R02"]
        assert mats_data[0]["status"] == "conducted"
        assert mats_data[0]["conducted_at"] is not None
        assert mats_data[0]["created_by"] == user_id
        assert mats_data[1]["status"] == "planned"
        assert mats_data[1]["conducted_at"] is None
        assert mats_data[1]["plan_action_ref"] == "Запустить анкету в чате"

        for module in ("research_analysis", "canvas", "story_map"):
            art = await client2.get(
                f"/api/v1/projects/{project_id}/artifacts/{module}",
                headers=headers2,
            )
            assert art.status_code == 200, art.text
            assert art.json()["version"] == 1
            assert art.json()["data"]

        # После обновления research_plan GET /artifacts/research_analysis ставит needs_review=True.
        upd_plan = await client2.put(
            f"/api/v1/projects/{project_id}/artifacts/research_plan",
            headers=headers2,
            json={
                "expected_version": 0,
                "data": {
                    "goals": ["Обновить цели исследования"],
                    "research_questions": ["Что мешает студентам?"],
                    "hypotheses": [],
                    "target_audience": {"segments": ["Студенты"]},
                    "action_plan": [
                        {
                            "action": "Провести интервью",
                            "deadline": "2026-12-16",
                            "owner": "Анна",
                            "method": "Интервью",
                        }
                    ],
                    "expected_results": "Уточнённые выводы",
                    "methods": ["Интервью"],
                },
            },
        )
        assert upd_plan.status_code == 200, upd_plan.text
        analysis_art = await client2.get(
            f"/api/v1/projects/{project_id}/artifacts/research_analysis",
            headers=headers2,
        )
        assert analysis_art.status_code == 200, analysis_art.text
        assert analysis_art.json()["needs_review"] is True

        overview = await client2.get(
            f"/api/v1/projects/{project_id}/overview",
            headers=headers2,
        )
        assert overview.status_code == 200, overview.text
        ov_data = overview.json()
        assert ov_data["project_status"] == "in_progress"
        assert ov_data["current_stage"] == "ikr"
        p2_statuses = {m["key"]: m["status"] for m in ov_data["phases"][1]["modules"]}
        assert p2_statuses["canvas"] == "in_progress"
        assert p2_statuses["story_map"] == "done"

    await app2.state.engine.dispose()
