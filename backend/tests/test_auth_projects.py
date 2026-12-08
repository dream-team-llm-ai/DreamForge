"""Тесты Wave 1A: аутентификация, проекты, онбординг, обзор и материалы Stage 1."""

from datetime import UTC, datetime, timedelta

import jwt
from fastapi import FastAPI
from httpx import AsyncClient
from sqlalchemy import select

from app.core.errors import ErrorResponse
from app.storage.database import begin_immediate
from app.storage.models import Artifact, Dialog


async def _register_user(
    client: AsyncClient,
    *,
    name: str = "Денис",
    email: str = "denis@example.com",
    password: str = "strong-pass-123",
) -> tuple[str, str]:
    """Регистрирует пользователя и возвращает пару (access_token, user_id)."""
    resp = await client.post(
        "/api/v1/auth/register",
        json={"name": name, "email": email, "password": password},
    )
    assert resp.status_code == 201, resp.text
    data = resp.json()
    return data["access_token"], data["user"]["id"]


def _auth_headers(token: str) -> dict[str, str]:
    """Формирует заголовок Bearer-авторизации."""
    return {"Authorization": f"Bearer {token}"}


async def test_auth_register_login_me_and_errors(app: FastAPI, client: AsyncClient) -> None:
    """Проверяет регистрацию, дубль email, валидацию пароля, логин, /me и просроченный JWT."""
    # 1. Короткий пароль: 422 VALIDATION_ERROR без утечки пароля в JSON-ответе.
    leaked_secret = "short12"
    short_resp = await client.post(
        "/api/v1/auth/register",
        json={"name": "Тест", "email": "short@example.com", "password": leaked_secret},
    )
    assert short_resp.status_code == 422
    assert ErrorResponse.model_validate(short_resp.json()).error.code == "VALIDATION_ERROR"
    assert leaked_secret not in short_resp.text

    # 2. Пустое после strip имя -> 422 VALIDATION_ERROR.
    blank_name_resp = await client.post(
        "/api/v1/auth/register",
        json={"name": "   ", "email": "blank@example.com", "password": "strong-pass-123"},
    )
    assert blank_name_resp.status_code == 422
    assert ErrorResponse.model_validate(blank_name_resp.json()).error.code == "VALIDATION_ERROR"

    # 3. Успешная регистрация с нормализацией email в нижний регистр.
    reg_resp = await client.post(
        "/api/v1/auth/register",
        json={
            "name": "  Денис Тест  ",
            "email": "User.Mixed@Example.COM",
            "password": "strong-pass-123",
        },
    )
    assert reg_resp.status_code == 201
    reg_data = reg_resp.json()
    assert reg_data["token_type"] == "bearer"
    assert reg_data["user"]["name"] == "Денис Тест"
    assert reg_data["user"]["email"] == "user.mixed@example.com"
    token = reg_data["access_token"]
    user_id = reg_data["user"]["id"]

    # 4. Повторная регистрация с тем же email (в другом регистре) -> 409 EMAIL_ALREADY_EXISTS.
    dup_resp = await client.post(
        "/api/v1/auth/register",
        json={
            "name": "Другой",
            "email": "user.mixed@example.com",
            "password": "strong-pass-123",
        },
    )
    assert dup_resp.status_code == 409
    assert ErrorResponse.model_validate(dup_resp.json()).error.code == "EMAIL_ALREADY_EXISTS"

    # 5. Неверный пароль и несуществующий email -> 401 AUTH_INVALID_CREDENTIALS.
    bad_login = await client.post(
        "/api/v1/auth/login",
        json={"email": "user.mixed@example.com", "password": "wrong-password"},
    )
    assert bad_login.status_code == 401
    assert ErrorResponse.model_validate(bad_login.json()).error.code == "AUTH_INVALID_CREDENTIALS"

    unknown_login = await client.post(
        "/api/v1/auth/login",
        json={"email": "nobody@example.com", "password": "strong-pass-123"},
    )
    assert unknown_login.status_code == 401
    assert (
        ErrorResponse.model_validate(unknown_login.json()).error.code == "AUTH_INVALID_CREDENTIALS"
    )

    # 6. Успешный вход с нормализацией email.
    ok_login = await client.post(
        "/api/v1/auth/login",
        json={"email": "USER.MIXED@example.com", "password": "strong-pass-123"},
    )
    assert ok_login.status_code == 200
    assert ok_login.json()["user"]["id"] == user_id

    # 7. GET /me с валидным токеном -> 200 и UTC-метка времени.
    me_resp = await client.get("/api/v1/auth/me", headers=_auth_headers(token))
    assert me_resp.status_code == 200
    me_data = me_resp.json()
    assert me_data["id"] == user_id
    assert me_data["email"] == "user.mixed@example.com"
    assert me_data["created_at"].endswith(("Z", "+00:00"))
    assert datetime.fromisoformat(me_data["created_at"]).tzinfo == UTC

    # 8. Просроченный JWT -> 401 AUTH_TOKEN_EXPIRED.
    expired_token = jwt.encode(
        {"sub": user_id, "exp": datetime.now(UTC) - timedelta(minutes=5)},
        app.state.settings.jwt_secret,
        algorithm="HS256",
    )
    expired_resp = await client.get(
        "/api/v1/auth/me",
        headers=_auth_headers(expired_token),
    )
    assert expired_resp.status_code == 401
    assert ErrorResponse.model_validate(expired_resp.json()).error.code == "AUTH_TOKEN_EXPIRED"


async def test_project_crud_patch_and_foreign_isolation(
    app: FastAPI,
    client: AsyncClient,
) -> None:
    """Проверяет CRUD проектов, семантику PATCH unset vs null и 404 для чужого пользователя."""
    owner_token, _ = await _register_user(client, name="Owner", email="owner@example.com")
    other_token, _ = await _register_user(client, name="Other", email="other@example.com")

    # Пустое название -> 422.
    bad_create = await client.post(
        "/api/v1/projects",
        headers=_auth_headers(owner_token),
        json={"title": "   ", "description": "desc"},
    )
    assert bad_create.status_code == 422

    # Создание первого проекта -> сразу создаётся дефолтный Dialog «Общий чат».
    create_1 = await client.post(
        "/api/v1/projects",
        headers=_auth_headers(owner_token),
        json={"title": "  Сканер подписок  ", "description": "Первое описание"},
    )
    assert create_1.status_code == 201
    p1 = create_1.json()
    p1_id = p1["id"]
    assert p1["title"] == "Сканер подписок"
    assert p1["description"] == "Первое описание"
    assert p1["onboarding_completed"] is False
    assert p1["onboarding"] == {
        "idea_summary": "",
        "needs_idea_help": False,
        "team_info": "",
        "experience_level": "",
    }
    assert p1["backlog_version"] == 0

    async with app.state.session_factory() as session:
        dialogs = (await session.scalars(select(Dialog).where(Dialog.project_id == p1_id))).all()
        assert len(dialogs) == 1
        assert dialogs[0].module_type is None
        assert dialogs[0].title == "Общий чат"

    create_2 = await client.post(
        "/api/v1/projects",
        headers=_auth_headers(owner_token),
        json={"title": "Второй проект"},
    )
    assert create_2.status_code == 201
    p2_id = create_2.json()["id"]

    # Список проектов владельца детерминированно отсортирован и не содержит чужих проектов.
    list_resp = await client.get("/api/v1/projects", headers=_auth_headers(owner_token))
    assert list_resp.status_code == 200
    listed_ids = [item["id"] for item in list_resp.json()]
    assert listed_ids == [p1_id, p2_id]

    # GET /{id} + проверка сохранения UTC в timestamp после чтения из SQLite.
    get_resp = await client.get(f"/api/v1/projects/{p1_id}", headers=_auth_headers(owner_token))
    assert get_resp.status_code == 200
    proj_data = get_resp.json()
    assert proj_data["title"] == "Сканер подписок"
    for ts_field in ("created_at", "updated_at"):
        assert proj_data[ts_field].endswith(("Z", "+00:00"))
        assert datetime.fromisoformat(proj_data[ts_field]).tzinfo == UTC

    # PATCH: unset description сохраняет прежнее значение, unset title сохраняет title.
    patch_title = await client.patch(
        f"/api/v1/projects/{p1_id}",
        headers=_auth_headers(owner_token),
        json={"title": "Обновлённый сканер"},
    )
    assert patch_title.status_code == 200
    assert patch_title.json()["title"] == "Обновлённый сканер"
    assert patch_title.json()["description"] == "Первое описание"

    patch_desc = await client.patch(
        f"/api/v1/projects/{p1_id}",
        headers=_auth_headers(owner_token),
        json={"description": "Новое описание"},
    )
    assert patch_desc.status_code == 200
    assert patch_desc.json()["title"] == "Обновлённый сканер"
    assert patch_desc.json()["description"] == "Новое описание"

    # PATCH: явный null для title или description -> 422 VALIDATION_ERROR.
    null_title = await client.patch(
        f"/api/v1/projects/{p1_id}",
        headers=_auth_headers(owner_token),
        json={"title": None},
    )
    assert null_title.status_code == 422
    assert ErrorResponse.model_validate(null_title.json()).error.code == "VALIDATION_ERROR"

    null_desc = await client.patch(
        f"/api/v1/projects/{p1_id}",
        headers=_auth_headers(owner_token),
        json={"description": None},
    )
    assert null_desc.status_code == 422
    assert ErrorResponse.model_validate(null_desc.json()).error.code == "VALIDATION_ERROR"

    blank_patch_title = await client.patch(
        f"/api/v1/projects/{p1_id}",
        headers=_auth_headers(owner_token),
        json={"title": "   "},
    )
    assert blank_patch_title.status_code == 422

    empty_patch = await client.patch(
        f"/api/v1/projects/{p1_id}",
        headers=_auth_headers(owner_token),
        json={},
    )
    assert empty_patch.status_code == 200
    assert empty_patch.json()["title"] == "Обновлённый сканер"
    assert empty_patch.json()["description"] == "Новое описание"

    # Чужой пользователь получает 404 NOT_FOUND на всех маршрутах проекта и материалов.
    foreign_calls = [
        client.get(f"/api/v1/projects/{p1_id}", headers=_auth_headers(other_token)),
        client.patch(
            f"/api/v1/projects/{p1_id}",
            headers=_auth_headers(other_token),
            json={"title": "Взлом"},
        ),
        client.put(
            f"/api/v1/projects/{p1_id}/onboarding",
            headers=_auth_headers(other_token),
            json={"idea_summary": "x"},
        ),
        client.get(f"/api/v1/projects/{p1_id}/overview", headers=_auth_headers(other_token)),
        client.get(f"/api/v1/projects/{p1_id}/materials", headers=_auth_headers(other_token)),
        client.post(
            f"/api/v1/projects/{p1_id}/materials",
            headers=_auth_headers(other_token),
            json={"title": "Чужая", "kind": "note", "content": "текст"},
        ),
    ]
    for call in foreign_calls:
        resp = await call
        assert resp.status_code == 404
        assert ErrorResponse.model_validate(resp.json()).error.code == "NOT_FOUND"


async def test_onboarding_and_overview_phase_transitions(
    app: FastAPI,
    client: AsyncClient,
) -> None:
    """Проверяет онбординг и переходы фаз и recommended_step в GET /overview."""
    token, _ = await _register_user(client, email="lead@example.com")
    proj_resp = await client.post(
        "/api/v1/projects",
        headers=_auth_headers(token),
        json={"title": "Обзорный проект"},
    )
    assert proj_resp.status_code == 201
    project_id = proj_resp.json()["id"]

    # Начальный обзор до онбординга.
    ov0 = await client.get(
        f"/api/v1/projects/{project_id}/overview",
        headers=_auth_headers(token),
    )
    assert ov0.status_code == 200
    ov0_data = ov0.json()
    assert len(ov0_data["phases"]) == 3
    assert [(p["done"], p["total"]) for p in ov0_data["phases"]] == [(0, 2), (0, 3), (0, 2)]
    assert ov0_data["recommended_step"] != "Разобрать идею"
    assert ov0_data["recommended_step"] != "Уточнить цели проекта"

    # Онбординг с needs_idea_help=True -> recommended_step == "Разобрать идею".
    onb_resp = await client.put(
        f"/api/v1/projects/{project_id}/onboarding",
        headers=_auth_headers(token),
        json={
            "idea_summary": "Пока сырая идея",
            "needs_idea_help": True,
            "team_info": "2 разработчика",
            "experience_level": "junior",
        },
    )
    assert onb_resp.status_code == 200
    onb_data = onb_resp.json()
    assert onb_data["onboarding_completed"] is True
    assert onb_data["onboarding"]["needs_idea_help"] is True

    ov1 = await client.get(
        f"/api/v1/projects/{project_id}/overview",
        headers=_auth_headers(token),
    )
    assert ov1.status_code == 200
    assert ov1.json()["recommended_step"] == "Разобрать идею"

    # Переводим ikr в done -> Phase 1: 1/2, recommended_step переключается на research_plan.
    async with begin_immediate(app.state.session_factory) as session:
        session.add(
            Artifact(
                project_id=project_id,
                module_type="ikr",
                status="done",
                current_version=1,
                data_json={"level_1_self_service": "Готово"},
            )
        )

    ov2 = await client.get(
        f"/api/v1/projects/{project_id}/overview",
        headers=_auth_headers(token),
    )
    assert ov2.status_code == 200
    ov2_data = ov2.json()
    assert [(p["done"], p["total"]) for p in ov2_data["phases"]] == [(1, 2), (0, 3), (0, 2)]
    assert ov2_data["recommended_step"] != "Разобрать идею"
    assert ov2_data["recommended_step"] != "Уточнить цели проекта"

    # Завершаем research_plan -> Phase 1: 2/2, recommended_step на smarter.
    async with begin_immediate(app.state.session_factory) as session:
        session.add(
            Artifact(
                project_id=project_id,
                module_type="research_plan",
                status="done",
                current_version=1,
                data_json={"goals": ["Проверить спрос"]},
            )
        )

    ov3 = await client.get(
        f"/api/v1/projects/{project_id}/overview",
        headers=_auth_headers(token),
    )
    assert ov3.status_code == 200
    ov3_data = ov3.json()
    assert [(p["done"], p["total"]) for p in ov3_data["phases"]] == [(2, 2), (0, 3), (0, 2)]
    assert ov3_data["recommended_step"] != ov2_data["recommended_step"]

    # Завершаем smarter -> Phase 2: 1/3, recommended_step == "Заполнить Lean Canvas".
    async with begin_immediate(app.state.session_factory) as session:
        session.add(
            Artifact(
                project_id=project_id,
                module_type="smarter",
                status="done",
                current_version=1,
                data_json={"specific": "Цель"},
            )
        )

    ov4 = await client.get(
        f"/api/v1/projects/{project_id}/overview",
        headers=_auth_headers(token),
    )
    assert ov4.status_code == 200
    ov4_data = ov4.json()
    assert [(p["done"], p["total"]) for p in ov4_data["phases"]] == [(2, 2), (1, 3), (0, 2)]
    assert ov4_data["recommended_step"] == "Заполнить Lean Canvas"
    assert ov4_data["current_stage"] == "canvas"
    assert ov4_data["project_status"] == "in_progress"

    # Модули Phase 2 (canvas, story_map) и Phase 3 (backlog, sprint) всегда not_started.
    p2_statuses = {m["key"]: m["status"] for m in ov4_data["phases"][1]["modules"]}
    p3_statuses = {m["key"]: m["status"] for m in ov4_data["phases"][2]["modules"]}
    assert p2_statuses == {
        "smarter": "done",
        "canvas": "not_started",
        "story_map": "not_started",
    }
    assert p3_statuses == {"backlog": "not_started", "sprint": "not_started"}


async def test_materials_monotonic_codes_and_listing(client: AsyncClient) -> None:
    """Проверяет монотонную нумерацию кодов M01 -> R02 -> M03 и порядок выдачи."""
    token, _ = await _register_user(client, email="mat@example.com")
    proj = await client.post(
        "/api/v1/projects",
        headers=_auth_headers(token),
        json={"title": "Проект с материалами"},
    )
    project_id = proj.json()["id"]

    m1 = await client.post(
        f"/api/v1/projects/{project_id}/materials",
        headers=_auth_headers(token),
        json={"title": "Заметка 1", "kind": "note", "content": "Текст заметки 1"},
    )
    assert m1.status_code == 201
    assert m1.json()["code"] == "M01"

    r2 = await client.post(
        f"/api/v1/projects/{project_id}/materials",
        headers=_auth_headers(token),
        json={"title": "Интервью 2", "kind": "interview", "content": "Ответ респондента"},
    )
    assert r2.status_code == 201
    assert r2.json()["code"] == "R02"

    m3 = await client.post(
        f"/api/v1/projects/{project_id}/materials",
        headers=_auth_headers(token),
        json={"title": "Заметка 3", "content": "Текст заметки 3"},
    )
    assert m3.status_code == 201
    assert m3.json()["code"] == "M03"
    assert m3.json()["kind"] == "note"

    listed = await client.get(
        f"/api/v1/projects/{project_id}/materials",
        headers=_auth_headers(token),
    )
    assert listed.status_code == 200
    assert [item["code"] for item in listed.json()] == ["M01", "R02", "M03"]

    # Защита от слишком длинного пароля при входе, пустых материалов и раздутого онбординга.
    oversized_pw = "A" * 200
    long_login = await client.post(
        "/api/v1/auth/login",
        json={"email": "mat@example.com", "password": oversized_pw},
    )
    assert long_login.status_code == 422
    assert ErrorResponse.model_validate(long_login.json()).error.code == "VALIDATION_ERROR"
    assert oversized_pw not in long_login.text

    blank_mat = await client.post(
        f"/api/v1/projects/{project_id}/materials",
        headers=_auth_headers(token),
        json={"title": "Пустая", "kind": "note", "content": "   \n  "},
    )
    assert blank_mat.status_code == 422

    huge_onb = await client.put(
        f"/api/v1/projects/{project_id}/onboarding",
        headers=_auth_headers(token),
        json={"idea_summary": "x" * 2500},
    )
    assert huge_onb.status_code == 422


async def test_patch_project_rejects_extra_fields_like_name(client: AsyncClient) -> None:
    """Проверяет запрет лишних полей в PATCH проекта (например, name вместо title)."""
    token, _ = await _register_user(client, email="patch-extra@example.com")
    proj = await client.post(
        "/api/v1/projects",
        headers=_auth_headers(token),
        json={"title": "Исходное название"},
    )
    assert proj.status_code == 201
    project_id = proj.json()["id"]

    rejected = await client.patch(
        f"/api/v1/projects/{project_id}",
        headers=_auth_headers(token),
        json={"name": "Случайное имя из мока"},
    )
    assert rejected.status_code == 422
    assert ErrorResponse.model_validate(rejected.json()).error.code == "VALIDATION_ERROR"

    empty_ok = await client.patch(
        f"/api/v1/projects/{project_id}",
        headers=_auth_headers(token),
        json={},
    )
    assert empty_ok.status_code == 200
    assert empty_ok.json()["title"] == "Исходное название"


async def test_onboarding_long_experience_and_overview_phase3_title(client: AsyncClient) -> None:
    """Проверяет experience_level до 1000 символов и заголовок фазы 3 «Разработка»."""
    token, _ = await _register_user(client, email="onb-long@example.com")
    proj = await client.post(
        "/api/v1/projects",
        headers=_auth_headers(token),
        json={"title": "Учебный трекер"},
    )
    assert proj.status_code == 201
    project_id = proj.json()["id"]

    long_experience = "Опыт: " + ("тестировал гипотезы на хакатоне и делал прототип, " * 5)
    assert 100 < len(long_experience) <= 1000

    onb = await client.put(
        f"/api/v1/projects/{project_id}/onboarding",
        headers=_auth_headers(token),
        json={"experience_level": long_experience},
    )
    assert onb.status_code == 200
    assert onb.json()["onboarding"]["experience_level"] == long_experience

    overview = await client.get(
        f"/api/v1/projects/{project_id}/overview",
        headers=_auth_headers(token),
    )
    assert overview.status_code == 200
    phase3 = overview.json()["phases"][2]
    assert phase3["key"] == "implementation"
    assert phase3["title"] == "Разработка"
