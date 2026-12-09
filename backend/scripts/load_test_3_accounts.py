"""Асинхронный нагрузочный CLI-скрипт для проверки N аккаунтов, общей команды (5–7) и HITL-цикла."""

from __future__ import annotations

import argparse
import asyncio
import json
import secrets
import statistics
import sys
import time
import uuid
from collections import Counter
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal, get_args

import httpx
from pydantic import ValidationError

_BACKEND_ROOT = str(Path(__file__).resolve().parents[1])
if _BACKEND_ROOT not in sys.path:
    sys.path.insert(0, _BACKEND_ROOT)

from app.schemas.dialog import SendMessageResponse, TrainerMode  # noqa: E402

_MATERIAL_TITLE = "Интервью M01"
_MATERIAL_CONTENT = (
    "Студент вручную проверяет списания по выписке раз в месяц и тратит около 10 минут. "
    "Мелкие регулярные подписки на 199–399 ₽ часто теряются среди обычных покупок."
)
_MAX_SETUP_RETRIES = 8

_MODE_TURN_CONFIG: dict[TrainerMode, tuple[str, str | None]] = {
    "research_plan": ("Уточни гипотезы по материалу M01", "hypotheses"),
    "research_analysis": (
        "Проанализируй материал M01 и сформируй выводы исследования",
        None,
    ),
    "ikr": (
        "Сформулируй 1-й уровень ИКР (самообслуживание) по материалу M01",
        "level_1_self_service",
    ),
    "smarter": ("Сформулируй измеримую цель SMARTER по материалу M01", "measurable"),
    "canvas": ("Добавь пункт в блок problem Lean Canvas по материалу M01", "problem"),
    "story_map": ("Добавь пользовательскую задачу в User Story Map по материалу M01", "roles"),
    "backlog": ("Добавь задачу уведомлений в бэклог по материалу M01", None),
    "sprint": ("Спланируй спринт по задачам бэклога с лимитом 6 часов и резервом 2 часа", None),
    "team_review": ("Зафиксируй итоги демо по активному спринту", None),
    "general": ("Обсуди ключевые наблюдения по материалу M01 без черновика", None),
}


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
    retry_after: str | None = None
    draft_base_revisions: dict[str, Any] | None = None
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
            "retry_after": self.retry_after,
            "latency_ms": self.latency_ms,
            "assistant_message_id": self.assistant_message_id,
            "draft_id": self.draft_id,
            "replay_ok": self.replay_ok,
            "turns_count": self.turns_count,
            "apply_ok": self.apply_ok,
        }


@dataclass(frozen=True, slots=True)
class DbRunningCheckResult:
    """Результат RO-проверки БД на VPS (`agent_runs WHERE status = 'running'`) за <= 5 с."""

    exit_code: int
    running_count: int | None
    elapsed_s: float


@dataclass(frozen=True, slots=True)
class Gate912Result:
    """Итоговое решение Go/No-Go гейта 9.12 с номером правила и причинами."""

    decision: Literal["NO-GO", "PLAN_B", "GO_PLAN_A"]
    rule: Literal[1, 2, 3, 4]
    label: str
    reasons: tuple[str, ...]


def _turn_prompt_and_field(mode: str) -> tuple[str, str | None]:
    """Возвращает промпт и active_field для выбранного режима диалога."""
    for key, config in _MODE_TURN_CONFIG.items():
        if key == mode:
            return config
    raise ValueError(f"Неподдерживаемый режим диалога: {mode}")


def _is_non_empty_header(value: Any) -> bool:
    """Проверяет, что заголовок (например, Retry-After) является непустой строкой."""
    return isinstance(value, str) and bool(value.strip())


def _is_valid_200_item(status: Any, error_code: Any) -> bool:
    """Проверяет, что результат является валидным ответом 200 OK без ошибок DTO/JSON."""
    return status == 200 and error_code is None


def _is_valid_429_busy_item(status: Any, error_code: Any, retry_after: Any) -> bool:
    """Проверяет допустимый отлуп 429 LLM_BUSY с непустым заголовком Retry-After."""
    return status == 429 and error_code == "LLM_BUSY" and _is_non_empty_header(retry_after)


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


def _extract_retry_after(response: httpx.Response) -> str | None:
    """Извлекает заголовок Retry-After в очищенном виде."""
    raw_retry = response.headers.get("retry-after")
    if raw_retry is None:
        return None
    return str(raw_retry).strip()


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
    """Отправляет один ход в диалог ИИ-тренера и валидирует SendMessageResponse."""
    client_message_id = str(uuid.uuid4())
    prompt, active_field = _turn_prompt_and_field(mode)
    payload: dict[str, Any] = {
        "client_message_id": client_message_id,
        "content": prompt,
        "mode": mode,
    }
    if active_field is not None:
        payload["active_field"] = active_field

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
            retry_after=_extract_retry_after(response),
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

    try:
        validated = SendMessageResponse.model_validate(data)
    except ValidationError:
        return BurstResult(
            account_index=account.index,
            email=account.email,
            project_id=account.project_id,
            dialog_id=account.dialog_id,
            status=200,
            error_code="INVALID_DTO",
            latency_ms=elapsed_ms,
            client_message_id=client_message_id,
            request_payload=payload,
            assistant_message_id=None,
            draft_id=None,
        )

    draft_obj = validated.assistant_message.draft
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
        assistant_message_id=validated.assistant_message.id,
        draft_id=draft_obj.id if draft_obj is not None else None,
        draft_base_revisions=dict(draft_obj.base_revisions) if draft_obj is not None else None,
    )


async def _verify_replay(
    client: httpx.AsyncClient,
    base_url: str,
    account: AccountContext,
    result: BurstResult,
    *,
    shared_project: bool = False,
) -> None:
    """Проверяет идемпотентный повтор хода и отсутствие дублей в истории диалога."""
    if not _is_valid_200_item(result.status, result.error_code):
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
            validated_replay = SendMessageResponse.model_validate(replay_data)
            replay_msg_id = validated_replay.assistant_message.id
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
    except (httpx.HTTPError, RuntimeError, ValueError, ValidationError):
        replay_ok = False
    result.replay_ok = replay_ok


async def _post_apply_draft(
    client: httpx.AsyncClient,
    base_url: str,
    *,
    project_id: str,
    draft_id: str,
    access_token: str,
    shared_project: bool,
) -> bool | Literal["stale"]:
    """Отправляет POST /drafts/{id}/apply и возвращает исход: True, 'stale' или False."""
    apply_url = f"{base_url}/api/v1/projects/{project_id}/drafts/{draft_id}/apply"
    try:
        apply_resp = await client.post(apply_url, headers=_auth_headers(access_token))
        if apply_resp.status_code == 200:
            apply_data = _parse_json_dict(apply_resp)
            return apply_data.get("draft_status") == "applied"
        if (
            shared_project
            and apply_resp.status_code == 409
            and _extract_error_code(apply_resp) == "DRAFT_STALE"
        ):
            return "stale"
    except (httpx.HTTPError, RuntimeError, ValueError):
        return False
    return False


async def _apply_draft_result(
    client: httpx.AsyncClient,
    base_url: str,
    account: AccountContext,
    result: BurstResult,
    *,
    shared_project: bool = False,
) -> None:
    """Применяет черновик из BurstResult (для одиночных прогонов и обратной совместимости)."""
    if not _is_valid_200_item(result.status, result.error_code) or result.draft_id is None:
        return
    result.apply_ok = await _post_apply_draft(
        client,
        base_url,
        project_id=account.project_id,
        draft_id=result.draft_id,
        access_token=account.access_token,
        shared_project=shared_project,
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
    await _verify_replay(client, base_url, account, result, shared_project=shared_project)
    await _apply_draft_result(client, base_url, account, result, shared_project=shared_project)


async def _create_paired_draft_in_second_dialog(
    client: httpx.AsyncClient,
    base_url: str,
    peer: AccountContext,
    mode: str,
    *,
    expected_base_revisions: dict[str, Any] | None,
) -> str | None:
    """Создаёт второй диалог в том же проекте и генерирует парный черновик до apply первого."""
    headers = _auth_headers(peer.access_token)
    dialog_resp = await client.post(
        f"{base_url}/api/v1/projects/{peer.project_id}/dialogs",
        headers=headers,
        json={"module_type": mode, "title": "HITL конфликтный диалог"},
    )
    dialog_data = _assert_status(dialog_resp, {200, 201}, "create_paired_hitl_dialog")
    second_dialog_id = _require_str(dialog_data, "id")

    prompt, active_field = _turn_prompt_and_field(mode)
    msg_url = f"{base_url}/api/v1/projects/{peer.project_id}/dialogs/{second_dialog_id}/messages"
    for attempt in range(5):
        payload: dict[str, Any] = {
            "client_message_id": str(uuid.uuid4()),
            "content": prompt,
            "mode": mode,
        }
        if active_field is not None:
            payload["active_field"] = active_field
        resp = await client.post(msg_url, headers=headers, json=payload)
        if resp.status_code == 429 and _extract_error_code(resp) == "LLM_BUSY":
            raw_retry = _extract_retry_after(resp) or "1"
            try:
                delay = max(0.05, min(10.0, float(raw_retry)))
            except ValueError:
                delay = 1.0
            await asyncio.sleep(delay * (1 + 0.1 * attempt))
            continue
        if resp.status_code != 200:
            return None
        try:
            validated = SendMessageResponse.model_validate(_parse_json_dict(resp))
        except (ValueError, RuntimeError, ValidationError):
            return None
        draft = validated.assistant_message.draft
        if draft is None:
            return None
        if expected_base_revisions is not None and draft.base_revisions != expected_base_revisions:
            return None
        return draft.id
    return None


async def _run_shared_project_hitl_conflict(
    client: httpx.AsyncClient,
    base_url: str,
    account_contexts: list[AccountContext],
    burst_results: list[BurstResult],
    mode: str,
) -> list[bool | Literal["stale"]]:
    """Гарантирует 2 черновика на одной base_revisions и проверяет 1 applied + >= 1 STALE."""
    draft_pairs = [
        (ctx, res)
        for ctx, res in zip(account_contexts, burst_results, strict=True)
        if _is_valid_200_item(res.status, res.error_code) and res.draft_id is not None
    ]
    if not draft_pairs:
        return []

    first_ctx, first_res = draft_pairs[0]
    extra_apply_outcomes: list[bool | Literal["stale"]] = []
    paired_draft_id: str | None = None
    peer_ctx = account_contexts[1] if len(account_contexts) > 1 else first_ctx

    if len(draft_pairs) == 1:
        try:
            paired_draft_id = await _create_paired_draft_in_second_dialog(
                client,
                base_url,
                peer_ctx,
                mode,
                expected_base_revisions=first_res.draft_base_revisions,
            )
        except (httpx.HTTPError, RuntimeError, ValueError):
            paired_draft_id = None

    # Последовательно применяем 1-й черновик (200 applied), затем остальные (409 DRAFT_STALE).
    for ctx, res in draft_pairs:
        assert res.draft_id is not None
        res.apply_ok = await _post_apply_draft(
            client,
            base_url,
            project_id=ctx.project_id,
            draft_id=res.draft_id,
            access_token=ctx.access_token,
            shared_project=True,
        )

    if len(draft_pairs) == 1:
        if paired_draft_id is None:
            extra_apply_outcomes.append(False)
        else:
            extra_apply_outcomes.append(
                await _post_apply_draft(
                    client,
                    base_url,
                    project_id=peer_ctx.project_id,
                    draft_id=paired_draft_id,
                    access_token=peer_ctx.access_token,
                    shared_project=True,
                )
            )
    return extra_apply_outcomes


def _build_summary(
    base_url: str,
    total_accounts: int,
    results: list[BurstResult],
    *,
    require_draft: bool = True,
    shared_project: bool = False,
    mode: str = "research_plan",
    extra_apply_outcomes: Sequence[bool | Literal["stale"]] = (),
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
        if _is_valid_200_item(item.status, item.error_code):
            latencies.append(item.latency_ms)

    results_complete = len(results) == total_accounts and total_accounts >= 1
    succeeded = [item for item in results if _is_valid_200_item(item.status, item.error_code)]
    all_statuses_allowed = all(
        _is_valid_200_item(item.status, item.error_code)
        or _is_valid_429_busy_item(item.status, item.error_code, item.retry_after)
        for item in results
    )
    has_success = len(succeeded) >= 1
    replay_ok = has_success and all(item.replay_ok is True for item in succeeded)

    draft_results = [item for item in succeeded if item.draft_id is not None]
    all_apply_outcomes: list[bool | Literal["stale"] | None] = [
        item.apply_ok for item in draft_results
    ] + list(extra_apply_outcomes)
    applied_count = sum(1 for outcome in all_apply_outcomes if outcome is True)
    stale_count = sum(1 for outcome in all_apply_outcomes if outcome == "stale")
    has_required_draft = (not require_draft) or len(draft_results) >= 1

    if shared_project and require_draft:
        all_drafts_valid = all(outcome in {True, "stale"} for outcome in all_apply_outcomes)
        apply_ok = (
            has_success
            and has_required_draft
            and all_drafts_valid
            and applied_count == 1
            and stale_count >= 1
        )
    else:
        apply_ok = (
            has_success
            and has_required_draft
            and all(item.apply_ok is True for item in draft_results)
        )

    p50_ms = round(statistics.median(latencies), 2) if latencies else 0.0
    max_ms = round(max(latencies), 2) if latencies else 0.0
    passed = results_complete and all_statuses_allowed and has_success and replay_ok and apply_ok

    summary: dict[str, Any] = {
        "base_url": base_url,
        "mode": mode,
        "shared_project": shared_project,
        "total_accounts": total_accounts,
        "results_complete": results_complete,
        "status_counts": dict(sorted(status_counter.items())),
        "error_codes": dict(sorted(error_counter.items())),
        "p50_ms": p50_ms,
        "max_ms": max_ms,
        "replay_ok": replay_ok,
        "apply_ok": apply_ok,
        "applied_drafts": applied_count,
        "stale_drafts": stale_count,
        "results": [item.to_dict() for item in results],
    }
    return summary, passed


@dataclass(frozen=True, slots=True)
class _ParsedGateRun:
    """Нормализованные метрики одного нагрузочного прогона для evaluate_gate_912."""

    total_accounts: int
    succeeded_count: int
    timeout_504_count: int
    p50_ms: float
    max_ms: float
    replay_ok: bool
    apply_ok: bool
    applied_drafts: int | None
    stale_drafts: int | None
    mode: str
    blockers: tuple[str, ...]


def _parse_gate_run(run_name: str, summary: dict[str, Any]) -> _ParsedGateRun:
    """Проверяет инварианты сводки прогона и извлекает счётчики для гейта 9.12."""
    blockers: list[str] = []
    raw_total = summary.get("total_accounts")
    if isinstance(raw_total, bool) or not isinstance(raw_total, int) or raw_total < 1:
        blockers.append(f"{run_name}: некорректный total_accounts={raw_total!r}")
        total_accounts = 0
    else:
        total_accounts = raw_total

    raw_results = summary.get("results")
    if not isinstance(raw_results, list):
        blockers.append(f"{run_name}: отсутствует список results")
        results_list: list[Any] = []
    else:
        results_list = raw_results

    if total_accounts > 0 and len(results_list) != total_accounts:
        blockers.append(
            f"{run_name}: неполный батч results ({len(results_list)} != {total_accounts})"
        )

    succeeded_count = 0
    timeout_504_count = 0
    valid_200_latencies: list[float] = []

    for idx, item in enumerate(results_list):
        if not isinstance(item, dict):
            blockers.append(f"{run_name}[{idx}]: элемент results не является dict")
            continue
        status = item.get("status")
        error_code = item.get("error_code")
        retry_after = item.get("retry_after")
        if _is_valid_200_item(status, error_code):
            succeeded_count += 1
            raw_lat = item.get("latency_ms")
            if isinstance(raw_lat, (int, float)) and not isinstance(raw_lat, bool):
                valid_200_latencies.append(float(raw_lat))
        elif status == 429 and error_code == "LLM_BUSY":
            if not _is_non_empty_header(retry_after):
                blockers.append(f"{run_name}[{idx}]: 429 LLM_BUSY без непустого Retry-After")
        elif status == 504 and error_code == "LLM_TIMEOUT":
            timeout_504_count += 1
        else:
            blockers.append(
                f"{run_name}[{idx}]: посторонний статус/ошибка "
                f"(status={status!r}, error_code={error_code!r})"
            )

    replay_ok = summary.get("replay_ok") is True
    if not replay_ok:
        blockers.append(f"{run_name}: replay_ok != True")

    raw_p50 = summary.get("p50_ms")
    raw_max = summary.get("max_ms")
    if isinstance(raw_p50, (int, float)) and not isinstance(raw_p50, bool):
        p50_ms = float(raw_p50)
    else:
        p50_ms = statistics.median(valid_200_latencies) if valid_200_latencies else 0.0
    if isinstance(raw_max, (int, float)) and not isinstance(raw_max, bool):
        max_ms = float(raw_max)
    else:
        max_ms = max(valid_200_latencies) if valid_200_latencies else 0.0

    raw_applied = summary.get("applied_drafts")
    raw_stale = summary.get("stale_drafts")
    applied_drafts = (
        raw_applied if isinstance(raw_applied, int) and not isinstance(raw_applied, bool) else None
    )
    stale_drafts = (
        raw_stale if isinstance(raw_stale, int) and not isinstance(raw_stale, bool) else None
    )

    return _ParsedGateRun(
        total_accounts=total_accounts,
        succeeded_count=succeeded_count,
        timeout_504_count=timeout_504_count,
        p50_ms=p50_ms,
        max_ms=max_ms,
        replay_ok=replay_ok,
        apply_ok=summary.get("apply_ok") is True,
        applied_drafts=applied_drafts,
        stale_drafts=stale_drafts,
        mode=str(summary.get("mode", "ikr")),
        blockers=tuple(blockers),
    )


def evaluate_gate_912(
    *,
    eval_passed: bool,
    eval_model: str,
    vps_model: str,
    two_user_acceptance_passed: bool,
    run_3: dict[str, Any],
    run_7: dict[str, Any],
    run_7_shared: dict[str, Any],
    run_stress: dict[str, Any],
    db_check: DbRunningCheckResult,
    vps_provider: str = "gigachat",
    requires_simultaneous_15_21_slot: bool = False,
) -> Gate912Result:
    """Оценивает Go/No-Go гейт 9.12 строго в порядке правил 1 -> 2 -> 3 -> 4."""
    parsed_3 = _parse_gate_run("run_3", run_3)
    parsed_7 = _parse_gate_run("run_7", run_7)
    parsed_7_shared = _parse_gate_run("run_7_shared", run_7_shared)
    parsed_stress = _parse_gate_run("run_stress", run_stress)

    # Правило 1: NO-GO (блокеры).
    rule1_reasons: list[str] = []
    if not eval_passed:
        rule1_reasons.append("Провал live eval E01, E02, E04, E08 для целевой модели")
    if not eval_model.strip() or not vps_model.strip() or eval_model.strip() != vps_model.strip():
        rule1_reasons.append(
            f"Несовпадение GIGACHAT_MODEL eval ({eval_model!r}) и VPS ({vps_model!r})"
        )
    if vps_provider.strip().lower() != "gigachat":
        rule1_reasons.append(f"Провайдер VPS должен быть 'gigachat', получено: {vps_provider!r}")
    if not two_user_acceptance_passed:
        rule1_reasons.append("Провал 2-участниковой API/VPS-приёмки")
    if (
        db_check.exit_code != 0
        or db_check.running_count != 0
        or db_check.elapsed_s < 0.0
        or db_check.elapsed_s > 5.0
    ):
        rule1_reasons.append(
            "RO-проверка БД (agent_runs running == 0 за <= 5 с) не пройдена: "
            f"exit_code={db_check.exit_code}, running={db_check.running_count}, "
            f"elapsed_s={db_check.elapsed_s}"
        )

    for parsed in (parsed_3, parsed_7, parsed_7_shared, parsed_stress):
        rule1_reasons.extend(parsed.blockers)

    if parsed_3.timeout_504_count > 0:
        rule1_reasons.append(f"504 LLM_TIMEOUT на 3 аккаунтах ({parsed_3.timeout_504_count})")
    if parsed_7_shared.timeout_504_count > 0:
        rule1_reasons.append(
            f"504 LLM_TIMEOUT на 7 --shared-project ({parsed_7_shared.timeout_504_count})"
        )

    if parsed_7_shared.mode != "general":
        has_hitl_conflict = (
            parsed_7_shared.apply_ok
            and (parsed_7_shared.applied_drafts is None or parsed_7_shared.applied_drafts == 1)
            and (parsed_7_shared.stale_drafts is None or parsed_7_shared.stale_drafts >= 1)
        )
        if not has_hitl_conflict:
            rule1_reasons.append(
                "run_7_shared: отсутствует подтверждённый HITL-конфликт "
                "(1 applied + >= 1 DRAFT_STALE)"
            )

    if rule1_reasons:
        return Gate912Result(
            decision="NO-GO",
            rule=1,
            label="NO-GO (блокеры)",
            reasons=tuple(rule1_reasons),
        )

    # Правило 2: Рассмотрение Плана B (Cloud.ru).
    rule2_reasons: list[str] = []
    if requires_simultaneous_15_21_slot:
        rule2_reasons.append("Требуется одновременный слот на 15–21 чел. без разнесения")
    if (
        parsed_7.total_accounts > 0
        and parsed_7.succeeded_count * 100 < parsed_7.total_accounts * 80
    ):
        rule2_reasons.append(
            f"run_7: доля 200 OK < 80% ({parsed_7.succeeded_count}/{parsed_7.total_accounts})"
        )
    if parsed_7.p50_ms > 20_000.0:
        rule2_reasons.append(f"run_7: p50 > 20 с ({parsed_7.p50_ms} мс)")
    if parsed_7.max_ms > 50_000.0:
        rule2_reasons.append(f"run_7: max > 50 с ({parsed_7.max_ms} мс)")
    if parsed_7.timeout_504_count > 0:
        rule2_reasons.append(f"run_7: обнаружен 504 LLM_TIMEOUT ({parsed_7.timeout_504_count})")
    if parsed_stress.timeout_504_count > 0:
        rule2_reasons.append(
            f"run_stress: обнаружен 504 LLM_TIMEOUT ({parsed_stress.timeout_504_count})"
        )

    if rule2_reasons:
        return Gate912Result(
            decision="PLAN_B",
            rule=2,
            label="Рассмотрение Плана B (Cloud.ru)",
            reasons=tuple(rule2_reasons),
        )

    # Правило 3: GO План A (PERS, разнесённые слоты).
    run_3_ok = (
        parsed_3.total_accounts > 0
        and parsed_3.succeeded_count * 100 >= parsed_3.total_accounts * 80
        and parsed_3.p50_ms <= 15_000.0
        and parsed_3.max_ms <= 45_000.0
    )
    run_7_ok = (
        parsed_7.total_accounts > 0
        and parsed_7.succeeded_count * 100 >= parsed_7.total_accounts * 80
        and parsed_7.p50_ms <= 15_000.0
        and parsed_7.max_ms <= 45_000.0
    )
    if run_3_ok and run_7_ok:
        return Gate912Result(
            decision="GO_PLAN_A",
            rule=3,
            label="GO План A (PERS, разнесённые слоты)",
            reasons=(
                f"Модель {vps_model} подтверждена: E01/E02/E04/E08 PASS, 0x504, "
                f"run_3 p50={parsed_3.p50_ms} мс, run_7 p50={parsed_7.p50_ms} мс",
            ),
        )

    # Правило 4: NO-GO (пограничная зона else).
    rule4_reasons: list[str] = []
    if parsed_3.succeeded_count * 100 < parsed_3.total_accounts * 80:
        rule4_reasons.append(
            f"run_3: доля 200 OK < 80% ({parsed_3.succeeded_count}/{parsed_3.total_accounts})"
        )
    if parsed_3.p50_ms > 15_000.0:
        rule4_reasons.append(f"run_3: p50 в пограничной зоне > 15 с ({parsed_3.p50_ms} мс)")
    if parsed_3.max_ms > 45_000.0:
        rule4_reasons.append(f"run_3: max в пограничной зоне > 45 с ({parsed_3.max_ms} мс)")
    if parsed_7.p50_ms > 15_000.0:
        rule4_reasons.append(f"run_7: 15 с < p50 <= 20 с ({parsed_7.p50_ms} мс)")
    if parsed_7.max_ms > 45_000.0:
        rule4_reasons.append(f"run_7: 45 с < max <= 50 с ({parsed_7.max_ms} мс)")

    return Gate912Result(
        decision="NO-GO",
        rule=4,
        label="NO-GO (пограничная зона)",
        reasons=tuple(rule4_reasons) or ("Метрики в пограничной зоне: требуется повторный замер",),
    )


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
                "mode": mode,
                "shared_project": shared_project,
                "total_accounts": accounts,
                "results_complete": False,
                "status_counts": {},
                "error_codes": {"SETUP_FAILED": 1},
                "p50_ms": 0.0,
                "max_ms": 0.0,
                "replay_ok": False,
                "apply_ok": False,
                "applied_drafts": 0,
                "stale_drafts": 0,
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
                _verify_replay(
                    client,
                    normalized_url,
                    ctx,
                    res,
                    shared_project=shared_project,
                )
                for ctx, res in zip(account_contexts, burst_results, strict=True)
            )
        )

        extra_apply_outcomes: list[bool | Literal["stale"]] = []
        if shared_project and mode != "general":
            extra_apply_outcomes = await _run_shared_project_hitl_conflict(
                client,
                normalized_url,
                account_contexts,
                burst_results,
                mode,
            )
        else:
            await asyncio.gather(
                *(
                    _apply_draft_result(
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
        mode=mode,
        extra_apply_outcomes=extra_apply_outcomes,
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
        choices=get_args(TrainerMode),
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
