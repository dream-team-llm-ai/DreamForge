"""Асинхронный нагрузочный CLI-скрипт для проверки N аккаунтов, общей команды (5–7) и HITL-цикла."""

from __future__ import annotations

import argparse
import asyncio
import json
import secrets
import statistics
import time
import uuid
from collections import Counter
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any, Literal

import httpx

_MATERIAL_TITLE = "Интервью M01"
_MATERIAL_CONTENT = (
    "Студент вручную проверяет списания по выписке раз в месяц и тратит около 10 минут. "
    "Мелкие регулярные подписки на 199–399 ₽ часто теряются среди обычных покупок."
)
_TURN_PROMPT = "Уточни гипотезы по материалу M01"
_MAX_SETUP_RETRIES = 8


@dataclass(frozen=True, slots=True)
class AccountContext:
    """Подготовленный аккаунт с проектом и диалогом для нагрузочного запуска."""

    index: int
    email: str
    access_token: str
    project_id: str
    dialog_id: str


@dataclass(slots=True)
class BurstResult:
    """Результат одного одновременного хода и последующей верификации."""

    account_index: int
    email: str
    project_id: str
    dialog_id: str
    status: int | None
    error_code: str | None
    latency_ms: float
    client_message_id: str
    request_payload: dict[str, Any]
    assistant_message_id: str | None
    draft_id: str | None
    replay_ok: bool | None = None
    turns_count: int | None = None
    apply_ok: bool | Literal["stale"] | None = None

    def to_dict(self) -> dict[str, Any]:
        """Преобразует результат аккаунта в JSON-совместимый словарь."""
        return {
            "account_index": self.account_index,
            "email": self.email,
            "project_id": self.project_id,
            "dialog_id": self.dialog_id,
            "status": self.status,
            "error_code": self.error_code,
            "latency_ms": self.latency_ms,
            "assistant_message_id": self.assistant_message_id,
            "draft_id": self.draft_id,
            "replay_ok": self.replay_ok,
            "turns_count": self.turns_count,
            "apply_ok": self.apply_ok,
        }


def _auth_headers(token: str) -> dict[str, str]:
    """Формирует заголовок Bearer-авторизации для запроса."""
    return {"Authorization": f"Bearer {token}"}


def _parse_json_dict(response: httpx.Response) -> dict[str, Any]:
    """Разбирает JSON-ответ и гарантирует структуру объекта."""
    data: Any = response.json()
    if not isinstance(data, dict):
        raise RuntimeError(
            f"Ожидался JSON-объект от {response.request.url}, получено: {type(data)}"
        )
    return data


def _require_str(data: dict[str, Any], key: str) -> str:
    """Извлекает непустое строковое поле из JSON-объекта."""
    value = data.get(key)
    if not isinstance(value, str) or not value:
        raise RuntimeError(f"Отсутствует или пусто строковое поле '{key}'")
    return value


def _extract_error_code(response: httpx.Response) -> str:
    """Извлекает error.code из неуспешного ответа API."""
    try:
        data: Any = response.json()
    except ValueError:
        return f"HTTP_{response.status_code}"
    if isinstance(data, dict):
        error_obj = data.get("error")
        if isinstance(error_obj, dict):
            code = error_obj.get("code")
            if isinstance(code, str) and code:
                return code
    return f"HTTP_{response.status_code}"


def _extract_turn_ids(data: dict[str, Any]) -> tuple[str | None, str | None]:
    """Извлекает идентификаторы assistant_message и опционального draft из ответа хода."""
    assistant_msg = data.get("assistant_message")
    if not isinstance(assistant_msg, dict):
        return None, None
    raw_msg_id = assistant_msg.get("id")
    assistant_message_id = raw_msg_id if isinstance(raw_msg_id, str) else None

    draft_id: str | None = None
    draft_obj = assistant_msg.get("draft")
    if isinstance(draft_obj, dict):
        raw_draft_id = draft_obj.get("id")
        if isinstance(raw_draft_id, str):
            draft_id = raw_draft_id
    return assistant_message_id, draft_id


def _assert_status(response: httpx.Response, expected: set[int], step: str) -> dict[str, Any]:
    """Проверяет ожидаемый HTTP-статус и возвращает разобранный JSON-объект."""
    if response.status_code not in expected:
        raise RuntimeError(
            f"Шаг '{step}' завершился статусом {response.status_code}: {response.text[:300]}"
        )
    return _parse_json_dict(response)


async def _register_with_retry(
    client: httpx.AsyncClient,
    base_url: str,
    *,
    email: str,
    name: str,
    invite_code: str | None,
    reg_semaphore: asyncio.Semaphore,
) -> dict[str, Any]:
    """Регистрирует аккаунт с бережным ретраем при 429 AUTH_BUSY / RATE_LIMITED."""
    payload: dict[str, Any] = {
        "email": email,
        "name": name,
        "password": f"Load-{secrets.token_urlsafe(18)}!",
    }
    if invite_code:
        payload["invite_code"] = invite_code

    last_resp: httpx.Response | None = None
    for attempt in range(_MAX_SETUP_RETRIES):
        async with reg_semaphore:
            resp = await client.post(f"{base_url}/api/v1/auth/register", json=payload)
        last_resp = resp
        if resp.status_code in {200, 201}:
            return _parse_json_dict(resp)
        err_code = _extract_error_code(resp)
        if resp.status_code == 429 and err_code in {"AUTH_BUSY", "RATE_LIMITED"}:
            raw_retry = resp.headers.get("retry-after", "1")
            max_delay = 65.0 if err_code == "RATE_LIMITED" else 5.0
            try:
                delay = max(0.05, min(max_delay, float(raw_retry)))
            except ValueError:
                delay = 0.5
            await asyncio.sleep(delay * (1 + 0.1 * attempt))
            continue
        break

    assert last_resp is not None
    return _assert_status(last_resp, {200, 201}, f"register({email})")


async def _create_project_and_dialog(
    client: httpx.AsyncClient,
    base_url: str,
    *,
    headers: dict[str, str],
    index: int,
    mode: str,
) -> tuple[str, str]:
    """Создаёт проект, материал M01 и целевой диалог для указанного mode."""
    project_resp = await client.post(
        f"{base_url}/api/v1/projects",
        headers=headers,
        json={
            "title": f"Нагрузочный проект {index}",
            "description": "Проверка одновременных ходов",
        },
    )
    project_data = _assert_status(project_resp, {200, 201}, f"create_project[{index}]")
    project_id = _require_str(project_data, "id")

    material_resp = await client.post(
        f"{base_url}/api/v1/projects/{project_id}/materials",
        headers=headers,
        json={
            "title": _MATERIAL_TITLE,
            # Сервер присваивает код M01 только для kind="note" (для "interview" — R01).
            "kind": "note",
            "content": _MATERIAL_CONTENT,
        },
    )
    material_data = _assert_status(material_resp, {200, 201}, f"create_material[{index}]")
    material_code = _require_str(material_data, "code")
    if material_code != "M01":
        raise RuntimeError(f"Ожидался код материала M01, получено: {material_code}")

    if mode == "general":
        dialog_resp = await client.post(
            f"{base_url}/api/v1/projects/{project_id}/dialogs",
            headers=headers,
            json={"module_type": None, "title": "Нагрузочный общий чат"},
        )
        dialog_data = _assert_status(dialog_resp, {200, 201}, f"create_general_dialog[{index}]")
    else:
        dialog_resp = await client.get(
            f"{base_url}/api/v1/projects/{project_id}/modules/{mode}/dialog",
            headers=headers,
        )
        dialog_data = _assert_status(dialog_resp, {200}, f"get_module_dialog[{index}]")
    dialog_id = _require_str(dialog_data, "id")
    return project_id, dialog_id


async def _setup_account(
    client: httpx.AsyncClient,
    base_url: str,
    run_id: str,
    index: int,
    mode: str,
    *,
    invite_code: str | None,
    email_domain: str = "example.com",
    reg_semaphore: asyncio.Semaphore,
) -> AccountContext:
    """Регистрирует аккаунт, создаёт проект, материал M01 и диалог."""
    email = f"loadtest-{run_id}-{index}@{email_domain}"
    register_data = await _register_with_retry(
        client,
        base_url,
        email=email,
        name=f"Load User {index}",
        invite_code=invite_code,
        reg_semaphore=reg_semaphore,
    )
    access_token = _require_str(register_data, "access_token")
    project_id, dialog_id = await _create_project_and_dialog(
        client,
        base_url,
        headers=_auth_headers(access_token),
        index=index,
        mode=mode,
    )
    return AccountContext(
        index=index,
        email=email,
        access_token=access_token,
        project_id=project_id,
        dialog_id=dialog_id,
    )


async def _setup_shared_project_accounts(
    client: httpx.AsyncClient,
    base_url: str,
    run_id: str,
    accounts: int,
    mode: str,
    *,
    invite_code: str | None,
    email_domain: str = "example.com",
    reg_semaphore: asyncio.Semaphore,
) -> list[AccountContext]:
    """Создаёт общий проект команды (до 7 участников) и один общий диалог."""
    reg_results = list(
        await asyncio.gather(
            *(
                _register_with_retry(
                    client,
                    base_url,
                    email=f"loadtest-{run_id}-{idx}@{email_domain}",
                    name=f"Team User {idx}",
                    invite_code=invite_code,
                    reg_semaphore=reg_semaphore,
                )
                for idx in range(1, accounts + 1)
            )
        )
    )
    owner_token = _require_str(reg_results[0], "access_token")
    owner_headers = _auth_headers(owner_token)
    project_id, dialog_id = await _create_project_and_dialog(
        client,
        base_url,
        headers=owner_headers,
        index=1,
        mode=mode,
    )

    for idx in range(2, accounts + 1):
        member_email = f"loadtest-{run_id}-{idx}@{email_domain}"
        add_resp = await client.post(
            f"{base_url}/api/v1/projects/{project_id}/members",
            headers=owner_headers,
            json={"email": member_email},
        )
        _assert_status(add_resp, {200, 201}, f"add_member[{idx}]")

    return [
        AccountContext(
            index=idx,
            email=f"loadtest-{run_id}-{idx}@{email_domain}",
            access_token=_require_str(reg_data, "access_token"),
            project_id=project_id,
            dialog_id=dialog_id,
        )
        for idx, reg_data in enumerate(reg_results, start=1)
    ]


async def _run_burst_turn(
    client: httpx.AsyncClient,
    base_url: str,
    account: AccountContext,
    mode: str,
) -> BurstResult:
    """Отправляет один ход в диалог ИИ-тренера и замеряет статус и задержку."""
    client_message_id = str(uuid.uuid4())
    payload: dict[str, Any] = {
        "client_message_id": client_message_id,
        "content": _TURN_PROMPT,
        "mode": mode,
    }
    if mode == "research_plan":
        payload["active_field"] = "hypotheses"

    url = f"{base_url}/api/v1/projects/{account.project_id}/dialogs/{account.dialog_id}/messages"
    started_at = time.perf_counter()
    try:
        response = await client.post(url, headers=_auth_headers(account.access_token), json=payload)
    except httpx.HTTPError as exc:
        elapsed_ms = round((time.perf_counter() - started_at) * 1000.0, 2)
        return BurstResult(
            account_index=account.index,
            email=account.email,
            project_id=account.project_id,
            dialog_id=account.dialog_id,
            status=None,
            error_code=type(exc).__name__,
            latency_ms=elapsed_ms,
            client_message_id=client_message_id,
            request_payload=payload,
            assistant_message_id=None,
            draft_id=None,
        )

    elapsed_ms = round((time.perf_counter() - started_at) * 1000.0, 2)
    if response.status_code != 200:
        return BurstResult(
            account_index=account.index,
            email=account.email,
            project_id=account.project_id,
            dialog_id=account.dialog_id,
            status=response.status_code,
            error_code=_extract_error_code(response),
            latency_ms=elapsed_ms,
            client_message_id=client_message_id,
            request_payload=payload,
            assistant_message_id=None,
            draft_id=None,
        )

    try:
        data = _parse_json_dict(response)
    except (ValueError, RuntimeError):
        return BurstResult(
            account_index=account.index,
            email=account.email,
            project_id=account.project_id,
            dialog_id=account.dialog_id,
            status=200,
            error_code="INVALID_JSON",
            latency_ms=elapsed_ms,
            client_message_id=client_message_id,
            request_payload=payload,
            assistant_message_id=None,
            draft_id=None,
        )
    assistant_message_id, draft_id = _extract_turn_ids(data)
    return BurstResult(
        account_index=account.index,
        email=account.email,
        project_id=account.project_id,
        dialog_id=account.dialog_id,
        status=200,
        error_code=None,
        latency_ms=elapsed_ms,
        client_message_id=client_message_id,
        request_payload=payload,
        assistant_message_id=assistant_message_id,
        draft_id=draft_id,
    )


async def _verify_replay_and_apply(
    client: httpx.AsyncClient,
    base_url: str,
    account: AccountContext,
    result: BurstResult,
    *,
    shared_project: bool = False,
) -> None:
    """Проверяет идемпотентный повтор, отсутствие дублей ходов и применение черновика."""
    if result.status != 200:
        return

    headers = _auth_headers(account.access_token)
    msg_url = (
        f"{base_url}/api/v1/projects/{account.project_id}/dialogs/{account.dialog_id}/messages"
    )
    detail_url = f"{base_url}/api/v1/projects/{account.project_id}/dialogs/{account.dialog_id}"

    replay_ok = False
    try:
        before_resp = await client.get(detail_url, headers=headers)
        before_turns_count = (
            len(before_resp.json().get("turns", []))
            if before_resp.status_code == 200 and isinstance(before_resp.json(), dict)
            else None
        )
        replay_resp = await client.post(msg_url, headers=headers, json=result.request_payload)
        if replay_resp.status_code == 200:
            replay_data = _parse_json_dict(replay_resp)
            replay_msg_id, _ = _extract_turn_ids(replay_data)
            detail_resp = await client.get(detail_url, headers=headers)
            if detail_resp.status_code == 200:
                detail_data = _parse_json_dict(detail_resp)
                turns = detail_data.get("turns")
                if isinstance(turns, list):
                    result.turns_count = len(turns)
                    expected_len_ok = (
                        len(turns) == before_turns_count
                        if before_turns_count is not None
                        else len(turns) >= 1
                    )
                    if not shared_project:
                        expected_len_ok = expected_len_ok and len(turns) == 1
                    replay_ok = (
                        result.assistant_message_id is not None
                        and replay_msg_id == result.assistant_message_id
                        and expected_len_ok
                    )
    except (httpx.HTTPError, RuntimeError, ValueError):
        replay_ok = False
    result.replay_ok = replay_ok

    if result.draft_id is None:
        return

    apply_ok: bool | Literal["stale"] = False
    apply_url = f"{base_url}/api/v1/projects/{account.project_id}/drafts/{result.draft_id}/apply"
    try:
        apply_resp = await client.post(apply_url, headers=headers)
        if apply_resp.status_code == 200:
            apply_data = _parse_json_dict(apply_resp)
            apply_ok = apply_data.get("draft_status") == "applied"
        elif (
            shared_project
            and apply_resp.status_code == 409
            and _extract_error_code(apply_resp) == "DRAFT_STALE"
        ):
            # В общем проекте 1 участник применяет черновик первым, остальные получают DRAFT_STALE.
            apply_ok = "stale"
    except (httpx.HTTPError, RuntimeError, ValueError):
        apply_ok = False
    result.apply_ok = apply_ok


def _build_summary(
    base_url: str,
    total_accounts: int,
    results: list[BurstResult],
    *,
    require_draft: bool = True,
    shared_project: bool = False,
) -> tuple[dict[str, Any], bool]:
    """Собирает итоговую JSON-сводку прогона и вычисляет флаг успешного прохождения."""
    status_counter: Counter[str] = Counter()
    error_counter: Counter[str] = Counter()
    latencies: list[float] = []

    for item in results:
        status_key = str(item.status) if item.status is not None else "network_error"
        status_counter[status_key] += 1
        if item.error_code is not None:
            error_counter[item.error_code] += 1
        latencies.append(item.latency_ms)

    succeeded = [item for item in results if item.status == 200]
    all_statuses_allowed = all(
        item.status == 200 or (item.status == 429 and item.error_code == "LLM_BUSY")
        for item in results
    )
    has_success = len(succeeded) >= 1
    replay_ok = has_success and all(item.replay_ok is True for item in succeeded)
    draft_results = [item for item in succeeded if item.draft_id is not None]
    applied_drafts = [item for item in draft_results if item.apply_ok is True]
    has_required_draft = (not require_draft) or len(draft_results) >= 1
    if shared_project:
        all_drafts_valid = (not draft_results) or (
            len(applied_drafts) >= 1
            and all(item.apply_ok in {True, "stale"} for item in draft_results)
        )
        apply_ok = has_success and has_required_draft and all_drafts_valid
    else:
        apply_ok = (
            has_success
            and has_required_draft
            and all(item.apply_ok is True for item in draft_results)
        )

    p50_ms = round(statistics.median(latencies), 2) if latencies else 0.0
    max_ms = round(max(latencies), 2) if latencies else 0.0
    passed = all_statuses_allowed and has_success and replay_ok and apply_ok

    summary: dict[str, Any] = {
        "base_url": base_url,
        "shared_project": shared_project,
        "total_accounts": total_accounts,
        "status_counts": dict(sorted(status_counter.items())),
        "error_codes": dict(sorted(error_counter.items())),
        "p50_ms": p50_ms,
        "max_ms": max_ms,
        "replay_ok": replay_ok,
        "apply_ok": apply_ok,
        "results": [item.to_dict() for item in results],
    }
    return summary, passed


async def _run_load_test(
    base_url: str,
    accounts: int,
    request_timeout_s: float,
    mode: str,
    *,
    invite_code: str | None = None,
    email_domain: str = "example.com",
    shared_project: bool = False,
) -> int:
    """Выполняет полный цикл подготовки, одновременной нагрузки и HITL-проверок."""
    normalized_url = base_url.rstrip("/")
    run_id = uuid.uuid4().hex[:8]
    pool_size = max(20, accounts * 2)
    limits = httpx.Limits(max_connections=pool_size, max_keepalive_connections=pool_size)
    reg_semaphore = asyncio.Semaphore(2)

    async with httpx.AsyncClient(
        timeout=httpx.Timeout(request_timeout_s),
        limits=limits,
    ) as client:
        try:
            if shared_project:
                account_contexts = await _setup_shared_project_accounts(
                    client,
                    normalized_url,
                    run_id,
                    accounts,
                    mode,
                    invite_code=invite_code,
                    email_domain=email_domain,
                    reg_semaphore=reg_semaphore,
                )
            else:
                account_contexts = list(
                    await asyncio.gather(
                        *(
                            _setup_account(
                                client,
                                normalized_url,
                                run_id,
                                idx,
                                mode,
                                invite_code=invite_code,
                                email_domain=email_domain,
                                reg_semaphore=reg_semaphore,
                            )
                            for idx in range(1, accounts + 1)
                        )
                    )
                )
        except (httpx.HTTPError, RuntimeError, ValueError) as exc:
            error_summary: dict[str, Any] = {
                "base_url": normalized_url,
                "shared_project": shared_project,
                "total_accounts": accounts,
                "status_counts": {},
                "error_codes": {"SETUP_FAILED": 1},
                "p50_ms": 0.0,
                "max_ms": 0.0,
                "replay_ok": False,
                "apply_ok": False,
                "setup_error": str(exc),
                "results": [],
            }
            print(json.dumps(error_summary, ensure_ascii=False, indent=2))
            return 1

        burst_results = list(
            await asyncio.gather(
                *(_run_burst_turn(client, normalized_url, ctx, mode) for ctx in account_contexts)
            )
        )

        await asyncio.gather(
            *(
                _verify_replay_and_apply(
                    client,
                    normalized_url,
                    ctx,
                    res,
                    shared_project=shared_project,
                )
                for ctx, res in zip(account_contexts, burst_results, strict=True)
            )
        )

    summary, passed = _build_summary(
        normalized_url,
        accounts,
        burst_results,
        require_draft=(mode != "general"),
        shared_project=shared_project,
    )
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    return 0 if passed else 1


def _parse_args(argv: Sequence[str] | None = None) -> argparse.Namespace:
    """Разбирает аргументы командной строки нагрузочного скрипта."""
    parser = argparse.ArgumentParser(
        description="Нагрузочная проверка одновременных ходов ИИ-тренера с разных аккаунтов."
    )
    parser.add_argument(
        "--base-url",
        default="http://127.0.0.1:8000",
        help="Базовый URL backend API (по умолчанию http://127.0.0.1:8000).",
    )
    parser.add_argument(
        "--accounts",
        type=int,
        default=3,
        help="Количество одновременно запускаемых аккаунтов (по умолчанию 3).",
    )
    parser.add_argument(
        "--timeout",
        type=float,
        default=75.0,
        help="HTTP-таймаут запроса в секундах (по умолчанию 75.0).",
    )
    parser.add_argument(
        "--mode",
        default="research_plan",
        help="Режим диалога для нагрузочного запуска (по умолчанию research_plan).",
    )
    parser.add_argument(
        "--invite-code",
        default=None,
        help="Опциональный инвайт-код для регистрации при включённом REGISTRATION_INVITE_CODE.",
    )
    parser.add_argument(
        "--email-domain",
        default="example.com",
        help="Домен email создаваемых тестовых аккаунтов (для стендов с allowlist доменов).",
    )
    parser.add_argument(
        "--shared-project",
        action="store_true",
        help="Запускать все аккаунты (<= 7) внутри одного общего проекта и общего диалога.",
    )
    args = parser.parse_args(argv)
    if args.accounts < 1:
        parser.error("--accounts должен быть >= 1")
    if args.shared_project and args.accounts > 7:
        parser.error("При --shared-project допускается не более 7 участников")
    if args.timeout <= 0:
        parser.error("--timeout должен быть > 0")
    normalized_domain = str(args.email_domain).strip().lower().lstrip("@")
    if not normalized_domain or " " in normalized_domain:
        parser.error("--email-domain должен быть непустым доменом без пробелов")
    args.email_domain = normalized_domain
    return args


def main(argv: Sequence[str] | None = None) -> int:
    """Точка входа CLI-скрипта."""
    args = _parse_args(argv)
    raw_invite = str(args.invite_code).strip() if args.invite_code else None
    return asyncio.run(
        _run_load_test(
            base_url=str(args.base_url),
            accounts=int(args.accounts),
            request_timeout_s=float(args.timeout),
            mode=str(args.mode),
            invite_code=raw_invite or None,
            email_domain=str(args.email_domain),
            shared_project=bool(args.shared_project),
        )
    )


if __name__ == "__main__":
    raise SystemExit(main())
