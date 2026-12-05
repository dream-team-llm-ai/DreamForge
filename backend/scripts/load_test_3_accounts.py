"""Асинхронный нагрузочный CLI-скрипт для проверки N одновременных аккаунтов и HITL-цикла."""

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
from typing import Any

import httpx

_MATERIAL_TITLE = "Интервью M01"
_MATERIAL_CONTENT = (
    "Студент вручную проверяет списания по выписке раз в месяц и тратит около 10 минут. "
    "Мелкие регулярные подписки на 199–399 ₽ часто теряются среди обычных покупок."
)
_TURN_PROMPT = "Уточни гипотезы по материалу M01"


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
    apply_ok: bool | None = None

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


async def _setup_account(
    client: httpx.AsyncClient,
    base_url: str,
    run_id: str,
    index: int,
    mode: str,
) -> AccountContext:
    """Регистрирует аккаунт, создаёт проект, материал M01 и получает диалог модуля."""
    email = f"loadtest-{run_id}-{index}@example.com"
    register_resp = await client.post(
        f"{base_url}/api/v1/auth/register",
        json={
            "email": email,
            "name": f"Load User {index}",
            "password": f"Load-{secrets.token_urlsafe(18)}!",
        },
    )
    register_data = _assert_status(register_resp, {200, 201}, f"register[{index}]")
    access_token = _require_str(register_data, "access_token")
    headers = _auth_headers(access_token)

    project_resp = await client.post(
        f"{base_url}/api/v1/projects",
        headers=headers,
        json={
            "title": f"Нагрузочный проект {index}",
            "description": "Проверка 3 одновременных ходов",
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

    dialog_resp = await client.get(
        f"{base_url}/api/v1/projects/{project_id}/modules/{mode}/dialog",
        headers=headers,
    )
    dialog_data = _assert_status(dialog_resp, {200}, f"get_module_dialog[{index}]")
    dialog_id = _require_str(dialog_data, "id")

    return AccountContext(
        index=index,
        email=email,
        access_token=access_token,
        project_id=project_id,
        dialog_id=dialog_id,
    )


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
                    replay_ok = (
                        result.assistant_message_id is not None
                        and replay_msg_id == result.assistant_message_id
                        and len(turns) == 1
                    )
    except (httpx.HTTPError, RuntimeError, ValueError):
        replay_ok = False
    result.replay_ok = replay_ok

    if result.draft_id is None:
        return

    apply_ok = False
    apply_url = f"{base_url}/api/v1/projects/{account.project_id}/drafts/{result.draft_id}/apply"
    try:
        # Вызов apply без тела запроса в соответствии со схемой HITL API.
        apply_resp = await client.post(apply_url, headers=headers)
        if apply_resp.status_code == 200:
            apply_data = _parse_json_dict(apply_resp)
            apply_ok = apply_data.get("draft_status") == "applied"
    except (httpx.HTTPError, RuntimeError, ValueError):
        apply_ok = False
    result.apply_ok = apply_ok


def _build_summary(
    base_url: str,
    total_accounts: int,
    results: list[BurstResult],
    *,
    require_draft: bool = True,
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
    has_required_draft = (not require_draft) or len(draft_results) >= 1
    apply_ok = (
        has_success and has_required_draft and all(item.apply_ok is True for item in draft_results)
    )

    p50_ms = round(statistics.median(latencies), 2) if latencies else 0.0
    max_ms = round(max(latencies), 2) if latencies else 0.0
    passed = all_statuses_allowed and has_success and replay_ok and apply_ok

    summary: dict[str, Any] = {
        "base_url": base_url,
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
) -> int:
    """Выполняет полный цикл подготовки, одновременной нагрузки и HITL-проверок."""
    normalized_url = base_url.rstrip("/")
    run_id = uuid.uuid4().hex[:8]
    pool_size = max(20, accounts * 2)
    limits = httpx.Limits(max_connections=pool_size, max_keepalive_connections=pool_size)

    async with httpx.AsyncClient(
        timeout=httpx.Timeout(request_timeout_s),
        limits=limits,
    ) as client:
        try:
            account_contexts = list(
                await asyncio.gather(
                    *(
                        _setup_account(client, normalized_url, run_id, idx, mode)
                        for idx in range(1, accounts + 1)
                    )
                )
            )
        except (httpx.HTTPError, RuntimeError, ValueError) as exc:
            error_summary: dict[str, Any] = {
                "base_url": normalized_url,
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
                _verify_replay_and_apply(client, normalized_url, ctx, res)
                for ctx, res in zip(account_contexts, burst_results, strict=True)
            )
        )

    summary, passed = _build_summary(
        normalized_url,
        accounts,
        burst_results,
        require_draft=(mode != "general"),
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
    args = parser.parse_args(argv)
    if args.accounts < 1:
        parser.error("--accounts должен быть >= 1")
    if args.timeout <= 0:
        parser.error("--timeout должен быть > 0")
    return args


def main(argv: Sequence[str] | None = None) -> int:
    """Точка входа CLI-скрипта."""
    args = _parse_args(argv)
    return asyncio.run(
        _run_load_test(
            base_url=str(args.base_url),
            accounts=int(args.accounts),
            request_timeout_s=float(args.timeout),
            mode=str(args.mode),
        )
    )


if __name__ == "__main__":
    raise SystemExit(main())
