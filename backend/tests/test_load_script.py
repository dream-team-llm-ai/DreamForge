"""Тесты нагрузочного скрипта: DTO-валидация, режимы, парный HITL-конфликт и гейт 9.12."""

import asyncio
import json
from collections.abc import Callable
from datetime import UTC, datetime
from typing import Any
from uuid import uuid4

import httpx
import pytest

import scripts.load_test_3_accounts as load_mod
from app.config import Settings
from app.llm.mock import MockLLMProvider
from tests.conftest import ClientOpener


def _valid_send_message_payload(
    *, with_draft: bool = True, base_version: int = 0
) -> dict[str, Any]:
    """Формирует валидный JSON-ответ SendMessageResponse для unit-тестов транспорта."""
    now = datetime.now(UTC).isoformat()
    user_msg_id = str(uuid4())
    assistant_msg_id = str(uuid4())
    draft_payload: dict[str, Any] | None = None
    if with_draft:
        draft_payload = {
            "id": str(uuid4()),
            "status": "pending",
            "artifact_type": "ikr",
            "scope": "field",
            "target_field": "level_1_self_service",
            "target_label": "Уровень 1 — система сама решает задачу",
            "summary": "Предложение для ИКР",
            "patch": {"level_1_self_service": "Сервис сам находит забытые подписки"},
            "base_revisions": {"artifact": base_version},
            "cited_source_ids": ["M01"],
        }
    return {
        "user_message": {
            "id": user_msg_id,
            "client_message_id": str(uuid4()),
            "author_user_id": str(uuid4()),
            "author_name": "Test User",
            "content": "Сформулируй 1-й уровень ИКР (самообслуживание) по материалу M01",
            "mode": "ikr",
            "active_field": "level_1_self_service",
            "target_id": None,
            "material_ids": [],
            "created_at": now,
        },
        "assistant_message": {
            "id": assistant_msg_id,
            "turn_id": str(uuid4()),
            "reply_to_id": user_msg_id,
            "reply": "Готов черновик для 1-го уровня ИКР по M01.",
            "questions": [],
            "quick_replies": [],
            "cited_source_ids": ["M01"],
            "evidence_quotes": [{"source_id": "M01", "quote": "Студент вручную проверяет"}],
            "agent_steps": [],
            "draft": draft_payload,
            "created_at": now,
        },
    }


def _make_burst_result(
    idx: int,
    *,
    status: int | None = 200,
    error_code: str | None = None,
    latency_ms: float = 1000.0,
    retry_after: str | None = None,
    replay_ok: bool | None = True,
    draft_id: str | None = None,
    apply_ok: bool | str | None = None,
) -> load_mod.BurstResult:
    """Создаёт BurstResult для модульных тестов сводки и гейта 9.12."""
    typed_apply_ok: Any = apply_ok
    return load_mod.BurstResult(
        account_index=idx,
        email=f"u{idx}@example.com",
        project_id=f"proj-{idx}",
        dialog_id=f"dlg-{idx}",
        status=status,
        error_code=error_code,
        latency_ms=latency_ms,
        client_message_id=f"cid-{idx}",
        request_payload={"client_message_id": f"cid-{idx}", "content": "x", "mode": "ikr"},
        assistant_message_id=f"msg-{idx}" if status == 200 and error_code is None else None,
        draft_id=draft_id,
        retry_after=retry_after,
        replay_ok=replay_ok,
        turns_count=1 if status == 200 and error_code is None else None,
        apply_ok=typed_apply_ok,
    )


def _make_run_summary(
    *,
    total_accounts: int,
    succeeded_count: int,
    busy_count: int = 0,
    timeout_504_count: int = 0,
    p50_ms: float = 4000.0,
    max_ms: float = 8000.0,
    shared_project: bool = False,
    mode: str = "research_plan",
    replay_ok: bool = True,
    retry_after: str | None = "5",
    extra_results: list[load_mod.BurstResult] | None = None,
    extra_apply_outcomes: tuple[bool | str, ...] = (),
) -> dict[str, Any]:
    """Собирает сводку прогона через _build_summary с управляемыми параметрами для гейта 9.12."""
    items: list[load_mod.BurstResult] = []
    idx = 1
    for i in range(succeeded_count):
        draft_id = f"draft-{idx}" if mode != "general" else None
        apply_val: bool | str | None = None
        if draft_id is not None:
            apply_val = (True if i == 0 else "stale") if shared_project else True
        items.append(
            _make_burst_result(
                idx,
                status=200,
                error_code=None,
                latency_ms=p50_ms if i == 0 else max_ms,
                replay_ok=replay_ok,
                draft_id=draft_id,
                apply_ok=apply_val,
            )
        )
        idx += 1
    for _ in range(busy_count):
        items.append(
            _make_burst_result(
                idx,
                status=429,
                error_code="LLM_BUSY",
                latency_ms=12.0,
                retry_after=retry_after,
                replay_ok=None,
            )
        )
        idx += 1
    for _ in range(timeout_504_count):
        items.append(
            _make_burst_result(
                idx,
                status=504,
                error_code="LLM_TIMEOUT",
                latency_ms=60000.0,
                replay_ok=None,
            )
        )
        idx += 1
    if extra_results:
        items.extend(extra_results)

    typed_extra: Any = extra_apply_outcomes
    summary, _ = load_mod._build_summary(
        "https://vps.example",
        total_accounts,
        items,
        require_draft=(mode != "general"),
        shared_project=shared_project,
        mode=mode,
        extra_apply_outcomes=typed_extra,
    )
    summary["p50_ms"] = p50_ms
    summary["max_ms"] = max_ms
    return summary


def test_load_script_cli_validation() -> None:
    """Проверяет флаги --invite-code, --email-domain, --mode и --shared-project (> 7)."""
    args = load_mod._parse_args(
        [
            "--accounts",
            "7",
            "--mode",
            "general",
            "--shared-project",
            "--email-domain",
            "urfu.ru",
        ]
    )
    assert args.accounts == 7
    assert args.mode == "general"
    assert args.shared_project is True
    assert args.email_domain == "urfu.ru"

    ikr_args = load_mod._parse_args(["--accounts", "7", "--mode", "ikr", "--shared-project"])
    assert ikr_args.mode == "ikr"

    smarter_args = load_mod._parse_args(["--mode", "smarter"])
    assert smarter_args.mode == "smarter"

    with pytest.raises(SystemExit):
        load_mod._parse_args(["--accounts", "8", "--shared-project"])

    with pytest.raises(SystemExit):
        load_mod._parse_args(["--mode", "unknown_mode"])


def test_turn_prompt_and_field_by_mode() -> None:
    """Проверяет выбор промпта и active_field для каждого допустимого mode."""
    rp_prompt, rp_field = load_mod._turn_prompt_and_field("research_plan")
    assert rp_prompt == "Уточни гипотезы по материалу M01"
    assert rp_field == "hypotheses"

    ikr_prompt, ikr_field = load_mod._turn_prompt_and_field("ikr")
    assert "ИКР" in ikr_prompt and "M01" in ikr_prompt
    assert ikr_field == "level_1_self_service"

    smarter_prompt, smarter_field = load_mod._turn_prompt_and_field("smarter")
    assert "SMARTER" in smarter_prompt and "M01" in smarter_prompt
    assert smarter_field is not None

    gen_prompt, gen_field = load_mod._turn_prompt_and_field("general")
    assert "M01" in gen_prompt
    assert gen_field is None

    with pytest.raises(ValueError):
        load_mod._turn_prompt_and_field("invalid")


async def test_run_burst_turn_validates_dto_and_retry_after() -> None:
    """Проверяет валидацию SendMessageResponse, INVALID_JSON/INVALID_DTO и Retry-After."""

    def _handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8"))
        cid = body["client_message_id"]
        if cid == "cid-valid":
            return httpx.Response(200, json=_valid_send_message_payload(with_draft=True))
        if cid == "cid-bad-json":
            return httpx.Response(
                200, content=b"{not-json", headers={"content-type": "application/json"}
            )
        if cid == "cid-bad-dto":
            return httpx.Response(200, json={"assistant_message": {"id": "only-id"}})
        if cid == "cid-429-with-header":
            return httpx.Response(
                429,
                headers={"Retry-After": "5"},
                json={"error": {"code": "LLM_BUSY", "message": "busy"}},
            )
        return httpx.Response(
            429,
            json={"error": {"code": "LLM_BUSY", "message": "busy"}},
        )

    transport = httpx.MockTransport(_handler)
    async with httpx.AsyncClient(transport=transport) as client:
        ctx = load_mod.AccountContext(
            index=1,
            email="u@example.com",
            access_token="tok",
            project_id="proj-1",
            dialog_id="dlg-1",
        )

        # Подменяем uuid4 для детерминированных client_message_id в MockTransport.
        ids = iter(
            [
                "cid-valid",
                "cid-bad-json",
                "cid-bad-dto",
                "cid-429-with-header",
                "cid-429-no-header",
            ]
        )
        orig_uuid4 = load_mod.uuid.uuid4
        load_mod.uuid.uuid4 = lambda: next(ids)  # type: ignore[assignment]
        try:
            r_valid = await load_mod._run_burst_turn(client, "http://test", ctx, "ikr")
            r_bad_json = await load_mod._run_burst_turn(client, "http://test", ctx, "ikr")
            r_bad_dto = await load_mod._run_burst_turn(client, "http://test", ctx, "ikr")
            r_429_ok = await load_mod._run_burst_turn(client, "http://test", ctx, "ikr")
            r_429_miss = await load_mod._run_burst_turn(client, "http://test", ctx, "ikr")
        finally:
            load_mod.uuid.uuid4 = orig_uuid4

    assert r_valid.status == 200
    assert r_valid.error_code is None
    assert r_valid.assistant_message_id is not None
    assert r_valid.draft_id is not None

    assert r_bad_json.status == 200
    assert r_bad_json.error_code == "INVALID_JSON"
    assert r_bad_json.assistant_message_id is None

    assert r_bad_dto.status == 200
    assert r_bad_dto.error_code == "INVALID_DTO"
    assert r_bad_dto.assistant_message_id is None

    assert r_429_ok.status == 429
    assert r_429_ok.error_code == "LLM_BUSY"
    assert r_429_ok.retry_after == "5"

    assert r_429_miss.status == 429
    assert r_429_miss.error_code == "LLM_BUSY"
    assert r_429_miss.retry_after is None


def test_build_summary_p50_max_only_200_and_strict_checks() -> None:
    """Проверяет p50/max строго по 200 OK, Retry-After, INVALID_DTO и полноту батча."""
    # Быстрые 429 (5 мс) и медленный 504 (60000 мс) НЕ должны искажать p50/max валидных 200 OK.
    results = [
        _make_burst_result(1, status=200, latency_ms=2000.0, draft_id="d1", apply_ok=True),
        _make_burst_result(2, status=200, latency_ms=4000.0, draft_id="d2", apply_ok=True),
        _make_burst_result(3, status=200, latency_ms=10000.0, draft_id="d3", apply_ok=True),
        _make_burst_result(4, status=429, error_code="LLM_BUSY", latency_ms=5.0, retry_after="3"),
        _make_burst_result(5, status=429, error_code="LLM_BUSY", latency_ms=6.0, retry_after="5"),
    ]
    summary, passed = load_mod._build_summary("http://test", 5, results)
    assert passed is True
    assert summary["p50_ms"] == 4000.0
    assert summary["max_ms"] == 10000.0

    # Неполный батч -> отказ.
    _, incomplete_passed = load_mod._build_summary("http://test", 6, results)
    assert incomplete_passed is False

    # 429 LLM_BUSY без Retry-After -> отказ.
    bad_retry_results = [
        _make_burst_result(1, status=200, latency_ms=2000.0, draft_id="d1", apply_ok=True),
        _make_burst_result(2, status=429, error_code="LLM_BUSY", latency_ms=5.0, retry_after=None),
    ]
    _, bad_retry_passed = load_mod._build_summary("http://test", 2, bad_retry_results)
    assert bad_retry_passed is False

    # 200 с INVALID_DTO не считается succeeded и не попадает в p50/max.
    bad_dto_results = [
        _make_burst_result(1, status=200, latency_ms=3000.0, draft_id="d1", apply_ok=True),
        _make_burst_result(2, status=200, error_code="INVALID_DTO", latency_ms=99999.0),
    ]
    bad_dto_summary, bad_dto_passed = load_mod._build_summary("http://test", 2, bad_dto_results)
    assert bad_dto_passed is False
    assert bad_dto_summary["p50_ms"] == 3000.0
    assert bad_dto_summary["max_ms"] == 3000.0


async def test_load_script_register_retry_and_shared_project(
    app_client_factory: ClientOpener,
    test_settings_factory: Callable[..., Settings],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Проверяет ретрай AUTH_BUSY, --invite-code и --shared-project с парным HITL-конфликтом."""
    settings = test_settings_factory(
        db_name="load_script.sqlite",
        registration_invite_code="TEAM-INVITE",
        rate_limit_enabled=False,
        llm_queue_wait_cap_s=0.1,
    )
    async with app_client_factory(settings=settings) as (_test_app, client):
        # Имитируем 429 AUTH_BUSY на 1-й попытке POST /auth/register поверх ASGI client.
        orig_post = client.post
        reg_attempts = 0

        async def _flaky_post(url: str, *args: Any, **kwargs: Any) -> httpx.Response:
            nonlocal reg_attempts
            if url.endswith("/api/v1/auth/register"):
                reg_attempts += 1
                if reg_attempts == 1:
                    return httpx.Response(
                        429,
                        headers={"Retry-After": "0.01"},
                        json={"error": {"code": "AUTH_BUSY", "message": "busy"}},
                        request=httpx.Request("POST", url),
                    )
            return await orig_post(url, *args, **kwargs)

        monkeypatch.setattr(client, "post", _flaky_post)

        # 1. Тест _register_with_retry переживает 429 AUTH_BUSY и передаёт invite_code.
        reg_data = await load_mod._register_with_retry(
            client,
            "http://test",
            email="retry@example.com",
            name="Retry User",
            invite_code="TEAM-INVITE",
            reg_semaphore=asyncio.Semaphore(2),
        )
        assert reg_attempts == 2
        assert reg_data["access_token"]

        # 2. Тест _setup_shared_project_accounts + --email-domain + --mode research_plan + HITL.
        contexts = await load_mod._setup_shared_project_accounts(
            client,
            "http://test",
            run_id="r1",
            accounts=3,
            mode="research_plan",
            invite_code="TEAM-INVITE",
            email_domain="urfu.ru",
            reg_semaphore=asyncio.Semaphore(2),
        )
        assert len(contexts) == 3
        assert all(c.email.endswith("@urfu.ru") for c in contexts)
        assert len({c.project_id for c in contexts}) == 1
        assert len({c.dialog_id for c in contexts}) == 1

        burst = list(
            await asyncio.gather(
                *(
                    load_mod._run_burst_turn(client, "http://test", ctx, "research_plan")
                    for ctx in contexts
                )
            )
        )
        await asyncio.gather(
            *(
                load_mod._verify_replay(
                    client,
                    "http://test",
                    ctx,
                    res,
                    shared_project=True,
                )
                for ctx, res in zip(contexts, burst, strict=True)
            )
        )
        extra_apply_outcomes = await load_mod._run_shared_project_hitl_conflict(
            client,
            "http://test",
            contexts,
            burst,
            "research_plan",
        )
        summary, passed = load_mod._build_summary(
            "http://test",
            3,
            burst,
            require_draft=True,
            shared_project=True,
            mode="research_plan",
            extra_apply_outcomes=extra_apply_outcomes,
        )
        assert passed is True
        assert summary["replay_ok"] is True
        assert summary["apply_ok"] is True
        assert summary["applied_drafts"] == 1
        assert summary["stale_drafts"] >= 1
        assert summary["shared_project"] is True


async def test_load_script_shared_project_ikr_paired_draft_hitl(
    app_client_factory: ClientOpener,
    test_settings_factory: Callable[..., Settings],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Проверяет --shared-project --mode ikr с парным черновиком (1 applied + >= 1 DRAFT_STALE)."""
    orig_complete = MockLLMProvider.complete

    async def _slow_complete(
        self: MockLLMProvider,
        request: Any,
        *,
        deadline: float,
        before_physical_send: Any = None,
        on_completions_http: Any = None,
    ) -> Any:
        await asyncio.sleep(0.05)
        return await orig_complete(
            self,
            request,
            deadline=deadline,
            before_physical_send=before_physical_send,
            on_completions_http=on_completions_http,
        )

    monkeypatch.setattr(MockLLMProvider, "complete", _slow_complete)
    settings = test_settings_factory(
        db_name="load_script_ikr.sqlite",
        rate_limit_enabled=False,
        llm_queue_wait_cap_s=0.1,
    )
    async with app_client_factory(settings=settings) as (_test_app, client):
        contexts = await load_mod._setup_shared_project_accounts(
            client,
            "http://test",
            run_id="ikr1",
            accounts=3,
            mode="ikr",
            invite_code=None,
            reg_semaphore=asyncio.Semaphore(2),
        )
        burst = list(
            await asyncio.gather(
                *(load_mod._run_burst_turn(client, "http://test", ctx, "ikr") for ctx in contexts)
            )
        )
        await asyncio.gather(
            *(
                load_mod._verify_replay(
                    client,
                    "http://test",
                    ctx,
                    res,
                    shared_project=True,
                )
                for ctx, res in zip(contexts, burst, strict=True)
            )
        )
        extra_apply = await load_mod._run_shared_project_hitl_conflict(
            client,
            "http://test",
            contexts,
            burst,
            "ikr",
        )
        summary, passed = load_mod._build_summary(
            "http://test",
            3,
            burst,
            require_draft=True,
            shared_project=True,
            mode="ikr",
            extra_apply_outcomes=extra_apply,
        )

    assert passed is True
    assert summary["mode"] == "ikr"
    assert summary["status_counts"].get("200", 0) >= 1
    assert summary["status_counts"].get("429", 0) >= 1
    assert all(r["retry_after"] for r in summary["results"] if r["status"] == 429)
    assert summary["replay_ok"] is True
    assert summary["apply_ok"] is True
    assert summary["applied_drafts"] == 1
    assert summary["stale_drafts"] >= 1


def test_evaluate_gate_912_all_branches() -> None:
    """Проверяет жёсткий порядок правил 1 -> 2 -> 3 -> 4 функции evaluate_gate_912."""
    ok_db = load_mod.DbRunningCheckResult(exit_code=0, running_count=0, elapsed_s=0.9)
    base_run_3 = _make_run_summary(
        total_accounts=3, succeeded_count=3, p50_ms=4000.0, max_ms=8000.0
    )
    base_run_7 = _make_run_summary(
        total_accounts=7, succeeded_count=6, busy_count=1, p50_ms=7000.0, max_ms=15000.0
    )
    base_run_7_shared = _make_run_summary(
        total_accounts=7,
        succeeded_count=1,
        busy_count=6,
        p50_ms=5000.0,
        max_ms=5000.0,
        shared_project=True,
        mode="ikr",
        extra_apply_outcomes=("stale",),
    )
    base_run_stress = _make_run_summary(
        total_accounts=15,
        succeeded_count=3,
        busy_count=12,
        p50_ms=8000.0,
        max_ms=18000.0,
    )

    # Правило 3: GO План A.
    go_res = load_mod.evaluate_gate_912(
        eval_passed=True,
        eval_model="GigaChat-2-Pro",
        vps_model="GigaChat-2-Pro",
        two_user_acceptance_passed=True,
        run_3=base_run_3,
        run_7=base_run_7,
        run_7_shared=base_run_7_shared,
        run_stress=base_run_stress,
        db_check=ok_db,
    )
    assert go_res.decision == "GO_PLAN_A"
    assert go_res.rule == 3

    # Правило 1: NO-GO при 504 на 3 аккаунтах (даже если на 15-21 тоже есть 504 -> порядок 1 -> 2).
    run_3_504 = _make_run_summary(total_accounts=3, succeeded_count=2, timeout_504_count=1)
    run_stress_504 = _make_run_summary(
        total_accounts=15, succeeded_count=3, busy_count=11, timeout_504_count=1
    )
    nogo_3_504 = load_mod.evaluate_gate_912(
        eval_passed=True,
        eval_model="GigaChat-2-Pro",
        vps_model="GigaChat-2-Pro",
        two_user_acceptance_passed=True,
        run_3=run_3_504,
        run_7=base_run_7,
        run_7_shared=base_run_7_shared,
        run_stress=run_stress_504,
        db_check=ok_db,
    )
    assert nogo_3_504.decision == "NO-GO"
    assert nogo_3_504.rule == 1

    # Правило 1: NO-GO при 504 на 7 --shared-project.
    run_7_shared_504 = _make_run_summary(
        total_accounts=7,
        succeeded_count=1,
        busy_count=5,
        timeout_504_count=1,
        shared_project=True,
        mode="ikr",
        extra_apply_outcomes=("stale",),
    )
    nogo_shared_504 = load_mod.evaluate_gate_912(
        eval_passed=True,
        eval_model="GigaChat-2-Pro",
        vps_model="GigaChat-2-Pro",
        two_user_acceptance_passed=True,
        run_3=base_run_3,
        run_7=base_run_7,
        run_7_shared=run_7_shared_504,
        run_stress=base_run_stress,
        db_check=ok_db,
    )
    assert nogo_shared_504.decision == "NO-GO"
    assert nogo_shared_504.rule == 1

    # Правило 1: NO-GO при таймауте или ненулевом остатке 5-секундной проверки БД.
    bad_db_timeout = load_mod.DbRunningCheckResult(
        exit_code=124, running_count=None, elapsed_s=5.01
    )
    nogo_db_timeout = load_mod.evaluate_gate_912(
        eval_passed=True,
        eval_model="GigaChat-2-Pro",
        vps_model="GigaChat-2-Pro",
        two_user_acceptance_passed=True,
        run_3=base_run_3,
        run_7=base_run_7,
        run_7_shared=base_run_7_shared,
        run_stress=run_stress_504,
        db_check=bad_db_timeout,
    )
    assert nogo_db_timeout.decision == "NO-GO"
    assert nogo_db_timeout.rule == 1

    bad_db_nonzero = load_mod.DbRunningCheckResult(exit_code=0, running_count=1, elapsed_s=1.2)
    nogo_db_nonzero = load_mod.evaluate_gate_912(
        eval_passed=True,
        eval_model="GigaChat-2-Pro",
        vps_model="GigaChat-2-Pro",
        two_user_acceptance_passed=True,
        run_3=base_run_3,
        run_7=base_run_7,
        run_7_shared=base_run_7_shared,
        run_stress=base_run_stress,
        db_check=bad_db_nonzero,
    )
    assert nogo_db_nonzero.decision == "NO-GO"
    assert nogo_db_nonzero.rule == 1

    # П. 1: несовпадение модели, посторонний статус (429 RATE_LIMITED), отсутствие DRAFT_STALE.
    nogo_model = load_mod.evaluate_gate_912(
        eval_passed=True,
        eval_model="GigaChat-2-Pro",
        vps_model="GigaChat-3-Ultra",
        two_user_acceptance_passed=True,
        run_3=base_run_3,
        run_7=base_run_7,
        run_7_shared=base_run_7_shared,
        run_stress=base_run_stress,
        db_check=ok_db,
    )
    assert nogo_model.decision == "NO-GO"
    assert nogo_model.rule == 1

    run_stress_ratelimited = _make_run_summary(
        total_accounts=15,
        succeeded_count=3,
        busy_count=11,
        extra_results=[
            _make_burst_result(15, status=429, error_code="RATE_LIMITED", retry_after="60")
        ],
    )
    nogo_ratelimited = load_mod.evaluate_gate_912(
        eval_passed=True,
        eval_model="GigaChat-2-Pro",
        vps_model="GigaChat-2-Pro",
        two_user_acceptance_passed=True,
        run_3=base_run_3,
        run_7=base_run_7,
        run_7_shared=base_run_7_shared,
        run_stress=run_stress_ratelimited,
        db_check=ok_db,
    )
    assert nogo_ratelimited.decision == "NO-GO"
    assert nogo_ratelimited.rule == 1

    run_7_shared_no_stale = _make_run_summary(
        total_accounts=7,
        succeeded_count=1,
        busy_count=6,
        shared_project=True,
        mode="ikr",
        extra_apply_outcomes=(),
    )
    nogo_no_stale = load_mod.evaluate_gate_912(
        eval_passed=True,
        eval_model="GigaChat-2-Pro",
        vps_model="GigaChat-2-Pro",
        two_user_acceptance_passed=True,
        run_3=base_run_3,
        run_7=base_run_7,
        run_7_shared=run_7_shared_no_stale,
        run_stress=base_run_stress,
        db_check=ok_db,
    )
    assert nogo_no_stale.decision == "NO-GO"
    assert nogo_no_stale.rule == 1

    # Правило 2: PLAN_B при 504 > 0 на стрессе 15-21 (без блокеров п. 1).
    plan_b_stress_504 = load_mod.evaluate_gate_912(
        eval_passed=True,
        eval_model="GigaChat-2-Pro",
        vps_model="GigaChat-2-Pro",
        two_user_acceptance_passed=True,
        run_3=base_run_3,
        run_7=base_run_7,
        run_7_shared=base_run_7_shared,
        run_stress=run_stress_504,
        db_check=ok_db,
    )
    assert plan_b_stress_504.decision == "PLAN_B"
    assert plan_b_stress_504.rule == 2

    # Правило 2: PLAN_B при < 80% 200 OK на 7 или p50 > 20 с или max > 50 с.
    run_7_low_rate = _make_run_summary(total_accounts=7, succeeded_count=5, busy_count=2)
    plan_b_low_rate = load_mod.evaluate_gate_912(
        eval_passed=True,
        eval_model="GigaChat-2-Pro",
        vps_model="GigaChat-2-Pro",
        two_user_acceptance_passed=True,
        run_3=base_run_3,
        run_7=run_7_low_rate,
        run_7_shared=base_run_7_shared,
        run_stress=base_run_stress,
        db_check=ok_db,
    )
    assert plan_b_low_rate.decision == "PLAN_B"
    assert plan_b_low_rate.rule == 2

    # Правило 4: пограничный NO-GO (15 с < p50 <= 20 с при >= 80% 200 OK и 0 504).
    run_7_borderline = _make_run_summary(
        total_accounts=7,
        succeeded_count=6,
        busy_count=1,
        p50_ms=17500.0,
        max_ms=42000.0,
    )
    nogo_borderline = load_mod.evaluate_gate_912(
        eval_passed=True,
        eval_model="GigaChat-2-Pro",
        vps_model="GigaChat-2-Pro",
        two_user_acceptance_passed=True,
        run_3=base_run_3,
        run_7=run_7_borderline,
        run_7_shared=base_run_7_shared,
        run_stress=base_run_stress,
        db_check=ok_db,
    )
    assert nogo_borderline.decision == "NO-GO"
    assert nogo_borderline.rule == 4
