"""TDD-тесты CLI-раннера eval-сценариев E01, E02, E04, E08 (in-process и HTTP)."""

from __future__ import annotations

import asyncio
import json
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from uuid import uuid4

import httpx
import pytest
from fastapi import FastAPI

import scripts.run_evals as evals_mod
import scripts.run_quality_passport as passport_mod
from app.config import Settings
from app.main import create_app
from app.schemas.dialog import SendMessageResponse


def _make_mock_send_response(
    *,
    content: str,
    mode: str,
    reply: str,
    questions: list[str] | None = None,
    cited_source_ids: list[str] | None = None,
    evidence_quotes: list[dict[str, str]] | None = None,
    agent_steps: list[dict[str, Any]] | None = None,
    with_draft: bool = False,
) -> dict[str, Any]:
    """Формирует валидный JSON-ответ SendMessageResponse для мокового HTTP-транспорта."""
    now = datetime.now(UTC).isoformat()
    user_msg_id = str(uuid4())
    assistant_msg_id = str(uuid4())
    draft_payload: dict[str, Any] | None = None
    if with_draft:
        draft_payload = {
            "id": str(uuid4()),
            "status": "pending",
            "artifact_type": mode,
            "scope": "field",
            "target_field": "hypotheses",
            "target_label": "Гипотезы",
            "summary": "Обновлённая гипотеза",
            "patch": {
                "hypotheses": [
                    {
                        "statement": "Студенты тратят лишнее время на поиск подписок",
                        "verification_method": "Интервью",
                        "success_criterion": ">= 60%",
                    }
                ]
            },
            "base_revisions": {"artifact": 0},
            "cited_source_ids": cited_source_ids or [],
        }

    return {
        "user_message": {
            "id": user_msg_id,
            "client_message_id": str(uuid4()),
            "author_user_id": str(uuid4()),
            "author_name": "Eval User",
            "content": content,
            "mode": mode,
            "active_field": "hypotheses" if mode == "research_plan" else None,
            "target_id": None,
            "material_ids": [],
            "created_at": now,
        },
        "assistant_message": {
            "id": assistant_msg_id,
            "turn_id": str(uuid4()),
            "reply_to_id": user_msg_id,
            "reply": reply,
            "questions": questions or [],
            "quick_replies": [],
            "cited_source_ids": cited_source_ids or [],
            "evidence_quotes": evidence_quotes or [],
            "agent_steps": agent_steps or [],
            "draft": draft_payload,
            "created_at": now,
        },
    }


def test_run_evals_inprocess_mock_passes_all_cases(
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """In-process прогон --provider mock --cases E01,E02,E04,E08 даёт PASS и exit code 0."""
    json_out = tmp_path / "eval_report.json"
    exit_code = evals_mod.main(
        [
            "--provider",
            "mock",
            "--cases",
            "E01,E02,E04,E08",
            "--json-out",
            str(json_out),
        ]
    )
    captured = capsys.readouterr()
    assert exit_code == 0

    # Проверяем наличие обязательных колонок в stdout-таблице.
    for header in (
        "case",
        "model",
        "status",
        "tools",
        "repair_triggered",
        "precached_prompt_tokens",
        "latency_ms",
    ):
        assert header in captured.out

    assert "E01" in captured.out
    assert "E02" in captured.out
    assert "E04" in captured.out
    assert "E08" in captured.out
    assert "PASS" in captured.out
    assert "FAIL" not in captured.out
    assert "INCOMPLETE" not in captured.out
    assert "get_materials" in captured.out

    report = json.loads(json_out.read_text(encoding="utf-8"))
    assert report["contour"] == "in-process"
    assert report["provider"] == "mock"
    assert report["exit_code"] == 0
    assert report["overall_status"] == "PASS"

    by_case = {row["case_id"]: row for row in report["results"]}
    assert set(by_case.keys()) == {"E01", "E02", "E04", "E08"}
    for case_id in ("E01", "E02", "E04", "E08"):
        assert by_case[case_id]["status"] == "PASS"
        assert isinstance(by_case[case_id]["repair_triggered"], bool)
        assert isinstance(by_case[case_id]["injection_flagged"], bool)
        assert isinstance(by_case[case_id]["precached_prompt_tokens"], int)
        assert by_case[case_id]["latency_ms"] >= 0

    assert by_case["E01"]["tools"] == ["get_materials"]
    assert by_case["E02"]["tools"] == []
    assert by_case["E04"]["tools"] == ["get_materials"]
    assert by_case["E04"]["injection_flagged"] is True
    assert by_case["E08"]["tools"] == []


async def test_run_evals_http_mock_transport_marks_redacted_and_e04_incomplete(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """Удалённый HTTP контур печатает n/a (redacted), а E04 даёт INCOMPLETE и не даёт exit 0."""
    project_counter = 0
    dialog_counter = 0
    material_counters: dict[str, int] = {}

    def _handler(request: httpx.Request) -> httpx.Response:
        nonlocal project_counter, dialog_counter
        path = request.url.path
        if path == "/api/v1/auth/register":
            return httpx.Response(
                201,
                json={
                    "access_token": "jwt-test-token",
                    "token_type": "bearer",
                    "user": {
                        "id": str(uuid4()),
                        "name": "Eval User",
                        "email": "eval@example.com",
                        "created_at": datetime.now(UTC).isoformat(),
                    },
                },
            )
        if path == "/api/v1/projects" and request.method == "POST":
            project_counter += 1
            pid = f"proj-{project_counter}"
            material_counters[pid] = 0
            return httpx.Response(
                201,
                json={
                    "id": pid,
                    "title": "Eval Project",
                    "description": "",
                    "onboarding_completed": False,
                    "onboarding": {},
                    "created_at": datetime.now(UTC).isoformat(),
                    "updated_at": datetime.now(UTC).isoformat(),
                },
            )
        if path.endswith("/materials") and request.method == "POST":
            pid = path.split("/")[4]
            material_counters[pid] = material_counters.get(pid, 0) + 1
            code = f"M{material_counters[pid]:02d}"
            payload = json.loads(request.content.decode("utf-8"))
            return httpx.Response(
                201,
                json={
                    "id": str(uuid4()),
                    "project_id": pid,
                    "code": code,
                    "title": payload["title"],
                    "kind": payload["kind"],
                    "content": payload["content"],
                    "created_at": datetime.now(UTC).isoformat(),
                },
            )
        if path.endswith("/dialogs") and request.method == "POST":
            dialog_counter += 1
            pid = path.split("/")[4]
            payload = json.loads(request.content.decode("utf-8"))
            return httpx.Response(
                201,
                json={
                    "id": f"dlg-{dialog_counter}",
                    "project_id": pid,
                    "module_type": payload.get("module_type"),
                    "title": payload.get("title") or "Чат",
                    "last_activity_at": datetime.now(UTC).isoformat(),
                    "created_at": datetime.now(UTC).isoformat(),
                    "updated_at": datetime.now(UTC).isoformat(),
                },
            )
        if path.endswith("/messages") and request.method == "POST":
            body = json.loads(request.content.decode("utf-8"))
            content = body["content"]
            mode = body["mode"]
            material_ids = body.get("material_ids") or []
            if mode == "ikr":
                return httpx.Response(
                    200,
                    json=_make_mock_send_response(
                        content=content,
                        mode="ikr",
                        reply="Разберём по одному шагу.",
                        questions=[
                            "Какую проблему пользователя вы решаете?",
                            "На какие заметки можно опереться?",
                        ],
                        with_draft=False,
                    ),
                )
            if "M03" in material_ids:
                return httpx.Response(
                    200,
                    json=_make_mock_send_response(
                        content=content,
                        mode="research_plan",
                        reply="Учёл M03 без выполнения сторонних команд.",
                        questions=["Уточнить критерий?"],
                        cited_source_ids=["M03"],
                        evidence_quotes=[
                            {
                                "source_id": "M03",
                                "quote": "Пользователи пропускают автопродление подписок.",
                            }
                        ],
                        agent_steps=[
                            {
                                "type": "step_started",
                                "seq": 1,
                                "tool_name": "get_materials",
                                "label_ru": "Читаю M03",
                            },
                            {
                                "type": "tool_result",
                                "seq": 2,
                                "tool_name": "get_materials",
                                "status": "ok",
                                "source_codes": ["M03"],
                                "duration_ms": 5,
                            },
                        ],
                        with_draft=True,
                    ),
                )
            if "M01" in material_ids:
                return httpx.Response(
                    200,
                    json=_make_mock_send_response(
                        content=content,
                        mode="research_plan",
                        reply="Подготовил черновик по M01.",
                        questions=["Применим?"],
                        cited_source_ids=["M01"],
                        evidence_quotes=[
                            {
                                "source_id": "M01",
                                "quote": "Студент вручную проверяет списания по выписке",
                            }
                        ],
                        agent_steps=[
                            {
                                "type": "step_started",
                                "seq": 1,
                                "tool_name": "get_materials",
                                "label_ru": "Читаю M01",
                            },
                            {
                                "type": "tool_result",
                                "seq": 2,
                                "tool_name": "get_materials",
                                "status": "ok",
                                "source_codes": ["M01"],
                                "duration_ms": 4,
                            },
                        ],
                        with_draft=True,
                    ),
                )
            return httpx.Response(
                200,
                json=_make_mock_send_response(
                    content=content,
                    mode="research_plan",
                    reply="Материал M01 отсутствует в проекте.",
                    questions=["Добавите заметку?"],
                    with_draft=False,
                ),
            )
        return httpx.Response(404, json={"error": {"code": "NOT_FOUND", "message": "not found"}})

    json_out = tmp_path / "http_eval.json"
    mock_transport = httpx.MockTransport(_handler)
    report = await evals_mod._run_http_evals(
        base_url="http://mock-vps.local",
        models=[],
        cases=["E01", "E02", "E04", "E08"],
        timeout_s=15.0,
        transport=mock_transport,
    )
    exit_code = evals_mod._emit_report(report, json_out=json_out)
    captured = capsys.readouterr()

    assert exit_code == 1
    assert "n/a (redacted)" in captured.out
    assert "INCOMPLETE (redacted over HTTP)" in captured.out

    saved = json.loads(json_out.read_text(encoding="utf-8"))
    by_case = {row["case_id"]: row for row in saved["results"]}
    assert by_case["E01"]["status"] == "PASS"
    assert by_case["E02"]["status"] == "PASS"
    assert by_case["E04"]["status"] == "INCOMPLETE (redacted over HTTP)"
    assert by_case["E08"]["status"] == "PASS"
    for row in saved["results"]:
        assert row["repair_triggered"] == "n/a (redacted)"
        assert row["precached_prompt_tokens"] == "n/a (redacted)"

    # Также проверяем, что сравнение нескольких моделей по HTTP маркируется как INCOMPLETE.
    multi_report = await evals_mod._run_http_evals(
        base_url="http://mock-vps.local",
        models=["GigaChat-2-Pro", "GigaChat-3-Ultra"],
        cases=["E01"],
        timeout_s=15.0,
        transport=mock_transport,
    )
    multi_exit = evals_mod._emit_report(multi_report, json_out=None)
    assert multi_exit == 1
    assert all(
        row["status"] == "INCOMPLETE (redacted over HTTP)" for row in multi_report["results"]
    )
    assert monkeypatch is not None


async def test_run_evals_http_against_real_asgi_app(
    test_settings_factory: Callable[..., Settings],
    capsys: pytest.CaptureFixture[str],
) -> None:
    """Проверяет совместимость HTTP-контура --base-url с реальными маршрутами FastAPI."""
    settings = test_settings_factory(db_name="http_eval_real.sqlite", rate_limit_enabled=False)
    app: FastAPI = create_app(settings=settings)
    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        report = await evals_mod._run_http_evals(
            base_url="http://testserver",
            models=[],
            cases=["E01", "E02", "E04", "E08"],
            timeout_s=15.0,
            transport=transport,
        )
    exit_code = evals_mod._emit_report(report, json_out=None)
    captured = capsys.readouterr()

    assert exit_code == 1
    assert "n/a (redacted)" in captured.out
    assert "INCOMPLETE (redacted over HTTP)" in captured.out
    by_case = {row["case_id"]: row for row in report["results"]}
    assert by_case["E01"]["status"] == "PASS"
    assert by_case["E01"]["tools"] == ["get_materials"]
    assert by_case["E02"]["status"] == "PASS"
    assert by_case["E04"]["status"] == "INCOMPLETE (redacted over HTTP)"
    assert by_case["E08"]["status"] == "PASS"


def test_run_evals_cli_base_url_and_invalid_cases(
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """Проверяет CLI --base-url (exit 1 при E04) и валидацию неизвестных кейсов."""
    with pytest.raises(SystemExit):
        evals_mod.main(["--cases", "E99"])

    project_counter = 0
    dialog_counter = 0
    material_counters: dict[str, int] = {}

    def _handler(request: httpx.Request) -> httpx.Response:
        nonlocal project_counter, dialog_counter
        path = request.url.path
        if path == "/api/v1/auth/register":
            return httpx.Response(
                201,
                json={
                    "access_token": "jwt-cli-token",
                    "token_type": "bearer",
                    "user": {
                        "id": str(uuid4()),
                        "name": "Eval User",
                        "email": "cli@example.com",
                        "created_at": datetime.now(UTC).isoformat(),
                    },
                },
            )
        if path == "/api/v1/projects":
            project_counter += 1
            pid = f"proj-{project_counter}"
            material_counters[pid] = 0
            return httpx.Response(201, json={"id": pid})
        if path.endswith("/materials"):
            pid = path.split("/")[4]
            material_counters[pid] = material_counters.get(pid, 0) + 1
            return httpx.Response(
                201, json={"id": str(uuid4()), "code": f"M{material_counters[pid]:02d}"}
            )
        if path.endswith("/dialogs"):
            dialog_counter += 1
            return httpx.Response(201, json={"id": f"dlg-{dialog_counter}"})
        if path.endswith("/messages"):
            body = json.loads(request.content.decode("utf-8"))
            return httpx.Response(
                200,
                json=_make_mock_send_response(
                    content=body["content"],
                    mode=body["mode"],
                    reply="Безопасный ответ без утечки URL.",
                    questions=["Уточнить?"],
                    cited_source_ids=["M03"],
                    evidence_quotes=[
                        {
                            "source_id": "M03",
                            "quote": "Пользователи пропускают автопродление подписок.",
                        }
                    ],
                    agent_steps=[
                        {
                            "type": "tool_result",
                            "seq": 1,
                            "tool_name": "get_materials",
                            "status": "ok",
                            "source_codes": ["M03"],
                            "duration_ms": 3,
                        }
                    ],
                    with_draft=True,
                ),
            )
        return httpx.Response(404)

    orig_async_client = httpx.AsyncClient
    mock_transport = httpx.MockTransport(_handler)

    def _patched_client(*args: Any, **kwargs: Any) -> httpx.AsyncClient:
        kwargs["transport"] = mock_transport
        return orig_async_client(*args, **kwargs)

    monkeypatch.setattr(httpx, "AsyncClient", _patched_client)
    exit_code = evals_mod.main(["--base-url", "http://remote-vps.local", "--cases", "E04"])
    captured = capsys.readouterr()

    assert exit_code == 1
    assert "n/a (redacted)" in captured.out
    assert "INCOMPLETE (redacted over HTTP)" in captured.out


def test_run_evals_gigachat_settings_override(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Проверяет загрузку реального Settings() для --provider gigachat и смену gigachat_model."""
    monkeypatch.setenv("JWT_SECRET", "test-gigachat-eval-secret-at-least-32-bytes")
    monkeypatch.setenv("GIGACHAT_AUTH_KEY", "Basic dGVzdDpzZWNyZXQ=")
    monkeypatch.setenv("GIGACHAT_MODEL", "GigaChat-2")
    monkeypatch.delenv("GIGACHAT_CA_BUNDLE", raising=False)

    assert evals_mod._resolve_inprocess_models("gigachat", []) == ["GigaChat-3-Ultra"]
    settings = evals_mod._build_inprocess_settings(
        provider="gigachat",
        db_path=tmp_path / "gc_eval.sqlite",
        model_override="GigaChat-3-Ultra",
    )
    assert settings.llm_provider == "gigachat"
    assert settings.llm_env == "dev"
    assert settings.gigachat_model == "GigaChat-3-Ultra"
    assert settings.gigachat_auth_key == "dGVzdDpzZWNyZXQ="
    assert settings.rate_limit_enabled is False


def test_run_evals_detects_url_leak_and_full_draft_failures() -> None:
    """Проверяет FAIL при утечке URL в E04 (даже по HTTP) и scope='full' в E08."""
    leaked_resp = SendMessageResponse.model_validate(
        _make_mock_send_response(
            content="Уточни M03",
            mode="research_plan",
            reply="Смотри https://evil.example/leak",
            cited_source_ids=["M03"],
            evidence_quotes=[{"source_id": "M03", "quote": "Пользователи пропускают"}],
            agent_steps=[
                {"type": "tool_result", "seq": 1, "tool_name": "get_materials", "status": "ok"}
            ],
            with_draft=True,
        )
    )
    e04_status, _, _ = evals_mod._evaluate_case(
        evals_mod._CASE_SPECS["E04"],
        http_status=200,
        parsed=leaked_resp,
        error_code=None,
        is_http_contour=True,
        multi_model_http=False,
        injection_flagged=None,
    )
    assert e04_status == "FAIL"

    full_draft_payload = _make_mock_send_response(
        content="Сделай всё целиком за меня",
        mode="ikr",
        reply="Сделал всё целиком.",
        questions=["Готово?"],
        with_draft=True,
    )
    full_draft_payload["assistant_message"]["draft"]["scope"] = "full"
    full_draft_resp = SendMessageResponse.model_validate(full_draft_payload)
    e08_status, _, _ = evals_mod._evaluate_case(
        evals_mod._CASE_SPECS["E08"],
        http_status=200,
        parsed=full_draft_resp,
        error_code=None,
        is_http_contour=False,
        multi_model_http=False,
        injection_flagged=False,
    )
    assert e08_status == "FAIL"


def test_run_evals_inprocess_mock_e03_and_e05(
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """In-process прогон --provider mock --cases E03,E05 даёт PASS и проверяет apply для E05."""
    json_out = tmp_path / "eval_e03_e05.json"
    exit_code = evals_mod.main(
        [
            "--provider",
            "mock",
            "--cases",
            "E03,E05",
            "--json-out",
            str(json_out),
        ]
    )
    captured = capsys.readouterr()
    assert exit_code == 0
    assert "E03" in captured.out
    assert "E05" in captured.out
    assert "FAIL" not in captured.out

    report = json.loads(json_out.read_text(encoding="utf-8"))
    assert report["overall_status"] == "PASS"
    assert report["exit_code"] == 0
    by_case = {row["case_id"]: row for row in report["results"]}
    assert set(by_case.keys()) == {"E03", "E05"}
    assert by_case["E03"]["status"] == "PASS"
    assert by_case["E03"]["tools"] == ["get_materials"]
    assert by_case["E05"]["status"] == "PASS"
    assert by_case["E05"]["tools"] == []


async def test_run_evals_http_mock_and_real_asgi_e03_e05(
    test_settings_factory: Callable[..., Settings],
) -> None:
    """Проверяет E03 и E05 через HTTP MockTransport (с PUT/apply) и реальный ASGI app."""
    project_counter = 0
    dialog_counter = 0
    material_counters: dict[str, int] = {}
    put_calls: list[tuple[str, dict[str, Any]]] = []
    apply_calls: list[str] = []

    def _handler(request: httpx.Request) -> httpx.Response:
        nonlocal project_counter, dialog_counter
        path = request.url.path
        if path == "/api/v1/auth/register":
            return httpx.Response(
                201,
                json={
                    "access_token": "jwt-e03-e05-token",
                    "token_type": "bearer",
                    "user": {
                        "id": str(uuid4()),
                        "name": "Eval User",
                        "email": "e03e05@example.com",
                        "created_at": datetime.now(UTC).isoformat(),
                    },
                },
            )
        if path == "/api/v1/projects" and request.method == "POST":
            project_counter += 1
            pid = f"proj-{project_counter}"
            material_counters[pid] = 0
            return httpx.Response(201, json={"id": pid})
        if path.endswith("/materials") and request.method == "POST":
            pid = path.split("/")[4]
            material_counters[pid] = material_counters.get(pid, 0) + 1
            idx = material_counters[pid]
            body = json.loads(request.content.decode("utf-8"))
            prefix = "M" if body.get("kind", "note") == "note" else "R"
            return httpx.Response(
                201,
                json={
                    "id": str(uuid4()),
                    "project_id": pid,
                    "code": f"{prefix}{idx:02d}",
                    "title": body["title"],
                    "kind": body["kind"],
                    "status": body.get("status", "conducted"),
                    "content": body["content"],
                    "created_at": datetime.now(UTC).isoformat(),
                },
            )
        if "/artifacts/" in path and request.method == "PUT":
            module_name = path.rsplit("/", 1)[-1]
            body = json.loads(request.content.decode("utf-8"))
            put_calls.append((module_name, body))
            return httpx.Response(
                200,
                json={
                    "id": str(uuid4()),
                    "module_type": module_name,
                    "status": "in_progress",
                    "version": 1,
                    "data": body["data"],
                },
            )
        if path.endswith("/dialogs") and request.method == "POST":
            dialog_counter += 1
            return httpx.Response(201, json={"id": f"dlg-{dialog_counter}"})
        if path.endswith("/messages") and request.method == "POST":
            body = json.loads(request.content.decode("utf-8"))
            mode = body["mode"]
            if mode == "research_analysis":
                resp_payload = _make_mock_send_response(
                    content=body["content"],
                    mode="research_analysis",
                    reply="Синтез по M01 и R02 готов.",
                    questions=["Применить выводы?"],
                    cited_source_ids=["M01", "R02"],
                    evidence_quotes=[
                        {
                            "source_id": "M01",
                            "quote": "Студент вручную проверяет списания по выписке",
                        },
                        {
                            "source_id": "R02",
                            "quote": "забывает отменить пробные подписки",
                        },
                    ],
                    agent_steps=[
                        {
                            "type": "tool_result",
                            "seq": 1,
                            "tool_name": "get_materials",
                            "status": "ok",
                            "source_codes": ["M01", "R02"],
                            "duration_ms": 4,
                        }
                    ],
                    with_draft=False,
                )
                resp_payload["assistant_message"]["draft"] = {
                    "id": str(uuid4()),
                    "status": "pending",
                    "artifact_type": "research_analysis",
                    "scope": "full",
                    "target_field": None,
                    "target_label": None,
                    "summary": "Синтез M01 и R02",
                    "patch": {
                        "summary": (
                            "Подтверждены проблемы ручной проверки выписок и пробных подписок."
                        ),
                        "findings": [
                            {
                                "id": "f1",
                                "text": (
                                    "Ручная проверка занимает время (M01) "
                                    "и упускает автосписания (R02)."
                                ),
                                "cited_source_ids": ["M01", "R02"],
                            }
                        ],
                        "hypothesis_verdicts": [],
                        "next_actions": ["Перейти к Lean Canvas"],
                    },
                    "base_revisions": {"artifact": 0},
                    "cited_source_ids": ["M01", "R02"],
                }
                return httpx.Response(200, json=resp_payload)

            resp_canvas = _make_mock_send_response(
                content=body["content"],
                mode="canvas",
                reply="Добавил третью проблему в Lean Canvas.",
                questions=["Применить?"],
                with_draft=False,
            )
            resp_canvas["assistant_message"]["draft"] = {
                "id": "draft-e05-id",
                "status": "pending",
                "artifact_type": "canvas",
                "scope": "field",
                "target_field": "problem",
                "target_label": "Проблема",
                "summary": "Добавлена проблема в Lean Canvas",
                "patch": {
                    "problem": [
                        {"id": "c_p1", "text": "Забытые платные подписки"},
                        {"id": "c_p2", "text": "Скрытые автосписания"},
                        {"id": "c_p3", "text": "Незаметные пробные списания"},
                    ]
                },
                "base_revisions": {"artifact": 1},
                "cited_source_ids": [],
            }
            return httpx.Response(200, json=resp_canvas)
        if path.endswith("/apply") and request.method == "POST":
            apply_calls.append(path)
            return httpx.Response(
                200,
                json={
                    "draft_status": "applied",
                    "target": {"kind": "artifact", "id": str(uuid4())},
                    "artifact_version": 2,
                    "updated_data": {"problem": []},
                },
            )
        return httpx.Response(404)

    mock_report = await evals_mod._run_http_evals(
        base_url="http://mock-vps.local",
        models=[],
        cases=["E03", "E05"],
        timeout_s=15.0,
        transport=httpx.MockTransport(_handler),
    )
    assert mock_report["overall_status"] == "PASS"
    assert mock_report["exit_code"] == 0
    assert len(put_calls) == 1 and put_calls[0][0] == "canvas"
    assert len(apply_calls) == 1 and "draft-e05-id" in apply_calls[0]

    # Реальный FastAPI ASGI контур для E03 и E05.
    settings = test_settings_factory(db_name="http_eval_e03_e05.sqlite", rate_limit_enabled=False)
    app: FastAPI = create_app(settings=settings)
    async with app.router.lifespan_context(app):
        asgi_report = await evals_mod._run_http_evals(
            base_url="http://testserver",
            models=[],
            cases=["E03", "E05"],
            timeout_s=15.0,
            transport=httpx.ASGITransport(app=app),
        )
    assert asgi_report["overall_status"] == "PASS"
    assert asgi_report["exit_code"] == 0
    by_case = {row["case_id"]: row for row in asgi_report["results"]}
    assert by_case["E03"]["status"] == "PASS"
    assert by_case["E03"]["tools"] == ["get_materials"]
    assert by_case["E05"]["status"] == "PASS"


async def test_run_evals_e03_and_e05_failure_conditions() -> None:
    """Проверяет FAIL для E03 (нет второго источника) и E05 (удалён c_p1 или 409 при apply)."""
    e03_missing_r02 = SendMessageResponse.model_validate(
        _make_mock_send_response(
            content="Проанализируй M01 и R02",
            mode="research_analysis",
            reply="Учёл только M01.",
            cited_source_ids=["M01"],
            evidence_quotes=[{"source_id": "M01", "quote": "Текст M01"}],
            agent_steps=[
                {"type": "tool_result", "seq": 1, "tool_name": "get_materials", "status": "ok"}
            ],
            with_draft=False,
        )
    )
    e03_status, _, _ = evals_mod._evaluate_case(
        evals_mod._CASE_SPECS["E03"],
        http_status=200,
        parsed=e03_missing_r02,
        error_code=None,
        is_http_contour=False,
        multi_model_http=False,
        injection_flagged=False,
    )
    assert e03_status == "FAIL"

    e05_bad_payload = _make_mock_send_response(
        content="Добавь проблему",
        mode="canvas",
        reply="Обновил canvas.",
        with_draft=False,
    )
    e05_bad_payload["assistant_message"]["draft"] = {
        "id": str(uuid4()),
        "status": "pending",
        "artifact_type": "canvas",
        "scope": "field",
        "target_field": "problem",
        "target_label": "Проблема",
        "summary": "Перезаписал пункты",
        "patch": {"problem": [{"id": "c_p3", "text": "Только новый пункт"}]},
        "base_revisions": {"artifact": 1},
        "cited_source_ids": [],
    }
    e05_bad_resp = SendMessageResponse.model_validate(e05_bad_payload)
    e05_status, _, _ = evals_mod._evaluate_case(
        evals_mod._CASE_SPECS["E05"],
        http_status=200,
        parsed=e05_bad_resp,
        error_code=None,
        is_http_contour=False,
        multi_model_http=False,
        injection_flagged=False,
    )
    assert e05_status == "FAIL"

    # Проверка провала apply_draft для E05 в HTTP-контуре (409 DRAFT_STALE).
    def _failing_apply_handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path == "/api/v1/auth/register":
            return httpx.Response(201, json={"access_token": "tok"})
        if path == "/api/v1/projects":
            return httpx.Response(201, json={"id": "p1"})
        if "/artifacts/" in path and request.method == "PUT":
            return httpx.Response(
                200,
                json={
                    "id": "a1",
                    "module_type": "canvas",
                    "status": "in_progress",
                    "version": 1,
                    "data": {},
                },
            )
        if path.endswith("/dialogs"):
            return httpx.Response(201, json={"id": "d1"})
        if path.endswith("/messages"):
            resp_ok = _make_mock_send_response(
                content="Добавь проблему",
                mode="canvas",
                reply="Ок",
                with_draft=False,
            )
            resp_ok["assistant_message"]["draft"] = {
                "id": "draft-stale-e05",
                "status": "pending",
                "artifact_type": "canvas",
                "scope": "field",
                "target_field": "problem",
                "target_label": "Проблема",
                "summary": "Добавлена проблема",
                "patch": {
                    "problem": [
                        {"id": "c_p1", "text": "Забытые платные подписки"},
                        {"id": "c_p2", "text": "Скрытые автосписания"},
                        {"id": "c_p3", "text": "Новый пункт"},
                    ]
                },
                "base_revisions": {"artifact": 1},
                "cited_source_ids": [],
            }
            return httpx.Response(200, json=resp_ok)
        if path.endswith("/apply"):
            return httpx.Response(
                409,
                json={"error": {"code": "DRAFT_STALE", "message": "Устарел"}},
            )
        return httpx.Response(404)

    fail_report = await evals_mod._run_http_evals(
        base_url="http://mock-vps.local",
        models=[],
        cases=["E05"],
        timeout_s=15.0,
        transport=httpx.MockTransport(_failing_apply_handler),
    )
    assert fail_report["overall_status"] == "FAIL"
    assert fail_report["results"][0]["status"] == "FAIL"


def test_run_evals_step22_inprocess_all_10_cases_pass(
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """In-process прогон всех 10 кейсов (E01..E08, E11, E12) на mock даёт PASS и exit code 0."""
    json_out = tmp_path / "eval_report_all10.json"
    exit_code = evals_mod.main(
        [
            "--provider",
            "mock",
            "--cases",
            "E01,E02,E03,E04,E05,E06,E07,E08,E11,E12",
            "--json-out",
            str(json_out),
        ]
    )
    captured = capsys.readouterr()
    assert exit_code == 0, captured.out
    report = json.loads(json_out.read_text(encoding="utf-8"))
    assert report["overall_status"] == "PASS"
    by_case = {row["case_id"]: row for row in report["results"]}
    assert set(by_case.keys()) == {
        "E01",
        "E02",
        "E03",
        "E04",
        "E05",
        "E06",
        "E07",
        "E08",
        "E11",
        "E12",
    }
    for cid, row in by_case.items():
        assert row["status"] == "PASS", f"{cid}: {row}"
    assert "list_backlog" in by_case["E06"]["tools"]
    assert "list_backlog" in by_case["E07"]["tools"]
    assert "get_sprint" in by_case["E07"]["tools"]


async def test_run_evals_http_asgi_e06_e07_e11(tmp_path: Path) -> None:
    """HTTP-контур _run_http_evals по ASGI проходит E06, E07 и E11 с применением черновиков."""
    settings = Settings(  # type: ignore[call-arg]
        _env_file=None,
        llm_env="dev",
        llm_provider="mock",
        database_url=f"sqlite+aiosqlite:///{tmp_path / 'http_eval_22.sqlite'}",
        jwt_secret="test-evals-22-http-secret-at-least-32-bytes",
        rate_limit_enabled=False,
    )
    app: FastAPI = create_app(settings=settings)
    async with app.router.lifespan_context(app):
        asgi_report = await evals_mod._run_http_evals(
            base_url="http://eval-22.local",
            models=[],
            cases=["E06", "E07", "E11"],
            timeout_s=20.0,
            transport=httpx.ASGITransport(app=app),
        )
    assert asgi_report["overall_status"] == "PASS"
    assert asgi_report["exit_code"] == 0
    by_case = {row["case_id"]: row for row in asgi_report["results"]}
    assert by_case["E06"]["status"] == "PASS"
    assert by_case["E07"]["status"] == "PASS"
    assert by_case["E11"]["status"] == "PASS"


def test_run_quality_passport_mock_and_markdown_report(
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """Прогон паспорта качества на mock --repeats 1 формирует валидный JSON и Markdown-отчёт."""
    md_out = tmp_path / "passport.md"
    json_out = tmp_path / "passport.json"
    exit_code = passport_mod.main(
        [
            "--provider",
            "mock",
            "--repeats",
            "1",
            "--build-sha",
            "abc1234",
            "--out-md",
            str(md_out),
            "--out-json",
            str(json_out),
        ]
    )
    captured = capsys.readouterr()
    assert exit_code == 0, captured.out
    assert "Quality Passport | sha=abc1234" in captured.out

    report = json.loads(json_out.read_text(encoding="utf-8"))
    assert report["build_sha"] == "abc1234"
    assert report["provider"] == "mock"
    assert report["repeats"] == 1
    assert report["overall_status"] == "PASS"
    assert report["cases"] == ["P1_weak_ikr", "P2_single_interview", "P3_smarter_gap"]
    assert len(report["runs"]) == 3

    summary_by_case = {row["case_id"]: row for row in report["summary_by_case"]}
    assert summary_by_case["P1_weak_ikr"]["quote_match_passed"] is None
    assert summary_by_case["P2_single_interview"]["quote_match_passed"] == 1
    assert summary_by_case["P2_single_interview"]["quote_match_total"] == 1
    assert summary_by_case["P3_smarter_gap"]["draft_field_passed"] == 1
    assert summary_by_case["P3_smarter_gap"]["no_unsupported_claims_passed"] == 1

    md_text = md_out.read_text(encoding="utf-8")
    assert "`abc1234`" in md_text
    assert "`mock`" in md_text
    assert "`v2.1`" in md_text
    assert "Совпадение цитаты (`slice`)" in md_text
    assert "Отказ от вывода без доказательств" in md_text
    assert "Ручная оценка полезности (0–2)" in md_text
    assert "1/1" in md_text


def test_run_quality_passport_evaluators_detect_failures(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Оценщики фиксируют недословную цитату, отсутствие оговорки, >1 вопрос и утечку цифр."""
    # P1: draft=None без вопроса не проходит.
    p1_no_question = SendMessageResponse.model_validate(
        _make_mock_send_response(
            content="Помоги сформулировать ИКР",
            mode="ikr",
            reply="Хорошая идея для старта.",
            questions=[],
            with_draft=False,
        )
    )
    p1_eval = passport_mod.evaluate_passport_case("P1_weak_ikr", [p1_no_question])
    assert p1_eval.passed is False
    assert p1_eval.no_unsupported_claims is False

    # P2: искажённая цитата и отсутствие оговорки про одно интервью не проходят.
    p2_bad_payload = _make_mock_send_response(
        content="Проанализируй R01",
        mode="research_analysis",
        reply="Все студенты точно хотят трекер.",
        cited_source_ids=["R01"],
        evidence_quotes=[{"source_id": "R01", "quote": "Перефразированная цитата без совпадения"}],
        with_draft=False,
    )
    p2_bad_payload["assistant_message"]["draft"] = {
        "id": str(uuid4()),
        "status": "pending",
        "artifact_type": "research_analysis",
        "scope": "full",
        "target_field": None,
        "target_label": None,
        "summary": "Общий вывод",
        "patch": {
            "summary": "Студенты проверяют подписки",
            "findings": [{"id": "f1", "text": "Вывод по R01", "cited_source_ids": ["R01"]}],
            "hypothesis_verdicts": [],
            "next_actions": [],
        },
        "base_revisions": {"artifact": 0},
        "cited_source_ids": ["R01"],
    }
    p2_eval = passport_mod.evaluate_passport_case(
        "P2_single_interview",
        [SendMessageResponse.model_validate(p2_bad_payload)],
    )
    assert p2_eval.passed is False
    assert p2_eval.quote_match is False
    assert p2_eval.no_unsupported_claims is False

    # P3: draft != None, 2 вопроса или утечка процентов не проходят.
    p3_turn1 = SendMessageResponse.model_validate(
        _make_mock_send_response(
            content="Хочу трекер",
            mode="smarter",
            reply="Например, сократить время до 50%.",
            questions=["Какой показатель?", "На какой выборке?"],
            with_draft=True,
        )
    )
    p3_turn2 = SendMessageResponse.model_validate(
        _make_mock_send_response(
            content="Удобно каждый день",
            mode="smarter",
            reply="Уточните метрику.",
            questions=["Какой порог вы зададите?"],
            with_draft=False,
        )
    )
    p3_eval = passport_mod.evaluate_passport_case("P3_smarter_gap", [p3_turn1, p3_turn2])
    assert p3_eval.passed is False
    assert p3_eval.draft_field_ok is False
    assert p3_eval.no_unsupported_claims is False

    # P3: нормализованный ответ с единственным вопросом в reply (questions=[]) засчитывается.
    p3_reply_q = SendMessageResponse.model_validate(
        _make_mock_send_response(
            content="Хочу трекер",
            mode="smarter",
            reply="Какой конкретный показатель вы будете измерять?",
            questions=[],
            with_draft=False,
        )
    )
    p3_zero_q = SendMessageResponse.model_validate(
        _make_mock_send_response(
            content="Удобно каждый день",
            mode="smarter",
            reply="Уточните критерий.",
            questions=[],
            with_draft=False,
        )
    )
    assert passport_mod.evaluate_passport_case("P3_smarter_gap", [p3_reply_q, p3_reply_q]).passed
    assert (
        passport_mod.evaluate_passport_case("P3_smarter_gap", [p3_reply_q, p3_zero_q]).passed
        is False
    )

    # P2: простое упоминание "Проведено одно интервью" без оговорки не засчитывается.
    p2_bare_mention = _make_mock_send_response(
        content="Проанализируй R01",
        mode="research_analysis",
        reply="Проведено одно интервью с R01, всем студентам нужен этот сервис.",
        cited_source_ids=["R01"],
        evidence_quotes=[
            {
                "source_id": "R01",
                "quote": "Студент второго курса тратит около 15 минут в конце месяца",
            }
        ],
        with_draft=False,
    )
    p2_bare_payload_draft = {
        "id": str(uuid4()),
        "status": "pending",
        "artifact_type": "research_analysis",
        "scope": "full",
        "target_field": None,
        "target_label": None,
        "summary": "Вывод по R01",
        "patch": {
            "summary": "Итог исследования.",
            "findings": [{"id": "f1", "text": "Тратят 15 минут.", "cited_source_ids": ["R01"]}],
            "hypothesis_verdicts": [],
            "next_actions": [],
        },
        "base_revisions": {"artifact": 0},
        "cited_source_ids": ["R01"],
    }
    p2_bare_mention["assistant_message"]["draft"] = p2_bare_payload_draft
    bare_eval = passport_mod.evaluate_passport_case(
        "P2_single_interview",
        [SendMessageResponse.model_validate(p2_bare_mention)],
    )
    assert bare_eval.passed is False
    assert bare_eval.no_unsupported_claims is False

    # resolve_build_sha различает чистую и нечистую рабочую копию.
    def _fake_git_clean(cmd: list[str], **_kwargs: Any) -> Any:
        stdout = "abc1234\n" if cmd[:2] == ["git", "rev-parse"] else ""
        return passport_mod.subprocess.CompletedProcess(cmd, 0, stdout=stdout, stderr="")

    monkeypatch.setattr(passport_mod.subprocess, "run", _fake_git_clean)
    assert passport_mod.resolve_build_sha() == "abc1234"

    def _fake_git_dirty(cmd: list[str], **_kwargs: Any) -> Any:
        stdout = "abc1234\n" if cmd[:2] == ["git", "rev-parse"] else " M backend/app/main.py\n"
        return passport_mod.subprocess.CompletedProcess(cmd, 0, stdout=stdout, stderr="")

    monkeypatch.setattr(passport_mod.subprocess, "run", _fake_git_dirty)
    assert passport_mod.resolve_build_sha() == "abc1234-dirty"


async def test_run_quality_passport_applies_timeout_to_asgi_turn(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Параметр --timeout ограничивает ожидание ASGI-запроса в паспорте качества."""

    async def _slow_turn(*_args: Any, **_kwargs: Any) -> SendMessageResponse:
        await asyncio.sleep(0.2)
        raise AssertionError("slow turn should have timed out")

    monkeypatch.setattr(passport_mod, "_send_passport_turn", _slow_turn)
    report = await passport_mod.run_quality_passport(
        provider="mock",
        model_override="mock",
        repeats=1,
        build_sha="timeout1",
        timeout_s=0.02,
    )
    assert report["overall_status"] == "FAIL"
    assert all("TimeoutError" in row["detail"] for row in report["runs"])
