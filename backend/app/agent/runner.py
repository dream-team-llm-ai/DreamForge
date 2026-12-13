"""Тонкий state-machine loop ИИ-агента (AgentRunner) с бюджетом до 3 вызовов модели."""

from __future__ import annotations

import asyncio
import json
import re
from typing import Any, Final

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.agent.events import AgentStepCollector
from app.agent.tools import ToolContext, ToolRegistry, create_step12_tool_registry, validate_draft
from app.config import Settings
from app.core.errors import AppError
from app.llm.base import (
    AgentTurnResult,
    ChatCompletionRequest,
    ChatCompletionResponse,
    FunctionCallMode,
    InsufficientRemainingTimeError,
    LLMRequest,
    TurnTelemetry,
)
from app.llm.gateway import LLMGateway
from app.llm.parser import EvidenceQuoteMismatch
from app.llm.prompts import (
    PROMPT_VERSION,
    build_initial_messages,
    enforce_input_budget,
    generate_turn_nonce,
    scan_untrusted_inputs,
    wrap_untrusted_data,
)
from app.schemas.dialog import AIEnvelope

__all__ = ["MAX_MODEL_REQUESTS", "MIN_NEXT_CALL_REMAINING_S", "AgentRunner"]

MAX_MODEL_REQUESTS: Final[int] = 3
MIN_NEXT_CALL_REMAINING_S: Final[float] = 20.0

_STATIC_SECURITY_REPAIR_HINT: Final[str] = (
    "Удали из ответа любые внутренние технические идентификаторы и верни ровно один валидный "
    "JSON-объект по контракту AIEnvelope."
)


_DRAFT_CLAIM = re.compile(
    r"\bчерновик(?:\s+(?!(?:не|будет|если|когда|может)\b)[\w«»–-]+){0,4}"
    r"\s+(?:создан|сформирован|подготовлен|готов)\b"
    r"|\b(?:создал[аи]?|сформировал[аи]?|подготовил[аи]?|вот готовый)\s+черновик\b",
    re.IGNORECASE,
)
_NO_DRAFT_REASON = re.compile(
    r"недостаточно|не хватает|нехватк|без (?:данных|материалов|источников)"
    r"|нет\b[^.!?\n]{0,40}\b(?:данных|материалов|источников)"
    r"|(?:материал|источник)\w*[^.!?\n]{0,25}(?:отсутству|не найден|не загружен|не содерж)"
    r"|не\s+(?:могу|могу помочь|буду|удалось|готов|смогу)|отказываюсь"
    r"|\b(?:cannot|can't|insufficient|no (?:materials|sources|data))\b",
    re.IGNORECASE,
)
_DRAFT_REQUEST = re.compile(r"\b(?:черновик[аи]?|draft)\b", re.IGNORECASE)
_DRAFT_ACTION = re.compile(
    r"\b(?:подготов\w*|состав\w*|сдела\w*|созда\w*|предлож\w*|добав\w*"
    r"|сформиру\w*|дай(?:те)?|верни(?:те)?|нужен|хочу|можно|prepare|create|generate)\b",
    re.IGNORECASE,
)
_FIELD_ACTION = re.compile(r"\b(?:сформулиру\w*|уточни\w*|formulate|refine)\b", re.IGNORECASE)
_RESEARCH_CONCLUSIONS_REQUEST = re.compile(
    r"\b(?:сформируй|сформулируй|подготовь|составь|сделай|проведи)(?:те)?\s+"
    r"(?:(?:основные|краткие|итоговые|полный)\s+)?(?:выводы?|итоги?|анализ)\b",
    re.IGNORECASE,
)
_NO_DRAFT_REQUEST = re.compile(
    r"\bбез черновика\b|\bне\s+(?:нужен|состав\w*|подготов\w*|созда\w*|дела\w*)",
    re.IGNORECASE,
)


def _has_context(value: object) -> bool:
    if isinstance(value, str):
        return bool(value.strip())
    if isinstance(value, dict):
        return any(_has_context(item) for item in value.values())
    if isinstance(value, list):
        return any(_has_context(item) for item in value)
    return False


def _draft_violation(
    envelope: AIEnvelope, request: LLMRequest, ctx: ToolContext, *, skip_required: bool
) -> str | None:
    draft = envelope.draft
    active_field = request.active_field
    if draft is not None:
        if active_field and draft.scope == "field" and draft.target_field != active_field:
            return "DRAFT_TARGET_FIELD_MISMATCH"
        return None
    if request.mode == "general" or envelope.questions or skip_required:
        return None
    if _NO_DRAFT_REASON.search(envelope.reply):
        return None
    if _DRAFT_CLAIM.search(envelope.reply):
        return "DRAFT_REQUIRED"
    if (
        request.requested_material_ids or request.mode == "research_analysis"
    ) and not ctx.read_source_slices:
        return None
    user_message = request.user_message
    if _NO_DRAFT_REQUEST.search(user_message):
        return None
    explicit = (
        _DRAFT_REQUEST.fullmatch(user_message.strip(" .!?"))
        or (_DRAFT_REQUEST.search(user_message) and _DRAFT_ACTION.search(user_message))
        or (active_field and _FIELD_ACTION.search(user_message))
        or (
            request.mode == "research_analysis"
            and _RESEARCH_CONCLUSIONS_REQUEST.search(user_message)
        )
    )
    if explicit and (
        ctx.read_source_slices
        or _has_context(request.current_artifact_data)
        or _has_context(request.project_description)
        or request.history
        or _has_context(request.onboarding)
    ):
        return "DRAFT_REQUIRED"
    return None


def _build_safe_repair_message(error: AppError, ctx: ToolContext, active_field: str | None) -> str:
    """Формирует безопасную подсказку на шаг repair без утечки сырых текстов и секретов."""
    if isinstance(error, EvidenceQuoteMismatch):
        snippet = ctx.read_source_slices.get(error.source_id, "")[:180]
        if snippet.strip():
            # При повторном синтезе модель может испортить цитату из другого источника.
            snippets = [
                (code, text[:180])
                for code, text in ctx.read_source_slices.items()
                if code != error.source_id and code in error.cited_source_ids and text[:180].strip()
            ][:5]
            snippets.append((error.source_id, snippet))
            examples = "\n".join(
                wrap_untrusted_data(
                    code, json.dumps(text, ensure_ascii=False), nonce=ctx.turn_nonce
                )
                for code, text in snippets
            )
            return (
                "Для evidence_quotes скопируй из текста нужного source_id короткую непрерывную "
                "фразу дословно. Сохрани буквы, регистр, кавычки и тире. Не добавляй многоточие, "
                "пунктуацию или другие слова. Проверь каждую цитату по её источнику. "
                "Верни полный JSON-объект AIEnvelope с непустой строкой reply, "
                "исправленной evidence_quotes и запрошенным draft.\n"
                f"{examples}"
            )
    reason = error.details.get("reason") if error.details else None
    if reason == "draft_post_validation" or (active_field and reason == "invalid_patch_keys"):
        target = (
            f'Используй scope="field", target_field={json.dumps(active_field)} '
            "и краткий target_label. "
            "Укажи ровно один ключ patch, совпадающий с target_field. "
            if active_field
            else ""
        )
        return (
            "Верни полный JSON-объект AIEnvelope: сохрани непустую строку reply (1–2 предложения) "
            "и обязательно добавь применимый объект draft с непустыми summary и patch. "
            f"{target}"
            "Сохрани коды и дословные цитаты уже использованных источников."
        )
    if error.code == "LLM_INVALID_JSON" and isinstance(error.details, dict):
        if error.details.get("reason") == "output_security_violation":
            return _STATIC_SECURITY_REPAIR_HINT
        violations = error.details.get("violations")
        errors = error.details.get("errors")
        summary_parts: list[str] = []
        if isinstance(violations, list) and violations:
            safe_codes = [str(item) for item in violations[:6] if isinstance(item, str)]
            if safe_codes:
                summary_parts.append("Коды нарушений: " + ", ".join(safe_codes))
        if isinstance(errors, list) and errors:
            locs = [
                ".".join(str(seg) for seg in item.get("loc", ()))
                for item in errors[:5]
                if isinstance(item, dict)
            ]
            clean_locs = [loc for loc in locs if loc]
            if clean_locs:
                summary_parts.append("Поля схемы: " + ", ".join(clean_locs))
        details_text = f" ({'; '.join(summary_parts)})" if summary_parts else ""
        reply_hint = ""
        if error.details.get("reason") == "schema_validation_error":
            reply_hint = (
                'Обязательно заполни корневое поле "reply" непустой строкой на русском '
                "(1–2 предложения), даже если возвращаешь draft. "
            )
        return (
            f"Предыдущий ответ нарушил формат JSON-конверта или проверку цитат{details_text}. "
            f"{reply_hint}"
            "Верни строго один валидный JSON-объект AIEnvelope с дословными цитатами "
            "из уже прочитанных фрагментов и без лишнего текста."
        )

    if error.code == "SOURCE_NOT_IN_PROJECT":
        if not ctx.read_source_codes:
            return (
                'Верни полный JSON-объект AIEnvelope с "cited_source_ids": [] '
                'и "evidence_quotes": []. '
                "Опирайся на факты текущего запроса и результаты инструментов текущего хода. "
                "Сохрани запрошенный draft и непустой reply."
            )
        return (
            "Ты сослался на непрочитанный материал. Убери неподтверждённые source_id и цитаты "
            "или используй только коды из уже загруженных фрагментов, вернув валидный JSON."
        )

    return _STATIC_SECURITY_REPAIR_HINT


def _safe_assistant_tool_call_arguments(raw_args: dict[str, Any] | str) -> dict[str, Any]:
    """Гарантирует dict для assistant.function_call.arguments в истории GigaChat."""
    if isinstance(raw_args, dict):
        return raw_args
    try:
        parsed = json.loads(raw_args)
    except json.JSONDecodeError:
        return {}
    return parsed if isinstance(parsed, dict) else {}


def _build_strict_envelope_response_format() -> dict[str, Any]:
    """Формирует JSON-schema формат для опционального response_format на шаге синтеза."""
    return {
        "type": "json_schema",
        "strict": True,
        "schema": AIEnvelope.model_json_schema(),
    }


class AgentRunner:
    """Координирует многошаговый цикл модели и инструментов в рамках бюджета и дедлайна."""

    def __init__(
        self,
        gateway: LLMGateway,
        settings: Settings,
        registry: ToolRegistry | None = None,
    ) -> None:
        self._gateway = gateway
        self._settings = settings
        self._registry = registry or create_step12_tool_registry()

    async def run_turn(
        self,
        llm_request: LLMRequest,
        *,
        session_factory: async_sessionmaker[AsyncSession],
        owner_id: str,
        deadline: float,
        telemetry: TurnTelemetry | None = None,
        accept_meta: dict[str, Any] | None = None,
    ) -> AgentTurnResult:
        """Выполняет один логический ход тренера от сборки контекста до валидного AIEnvelope."""
        loop = asyncio.get_running_loop()
        resolved_telemetry = telemetry if telemetry is not None else TurnTelemetry()
        turn_nonce = generate_turn_nonce()

        messages = build_initial_messages(llm_request, nonce=turn_nonce)
        scan_result = scan_untrusted_inputs(llm_request)
        if scan_result.injection_flagged:
            resolved_telemetry.injection_flagged = True
        untrusted_urls: list[str] = list(scan_result.untrusted_urls)
        seen_urls: set[str] = set(untrusted_urls)

        ctx = ToolContext(
            session_factory=session_factory,
            project_id=llm_request.project_id,
            owner_id=owner_id,
            turn_nonce=turn_nonce,
            max_material_chars_per_source=self._settings.llm_max_material_chars_per_source,
            remaining_material_chars=self._settings.llm_max_total_material_chars,
            mode=llm_request.mode,
        )
        collector = AgentStepCollector()
        functions = self._registry.gigachat_functions()
        session_id = f"{llm_request.project_id}:{llm_request.dialog_id}"
        response_format_none = (
            _build_strict_envelope_response_format()
            if self._settings.gigachat_use_json_schema
            else None
        )

        # Фаза A: проактивная подготовка OAuth до входа в Semaphore(1).
        await self._gateway.prepare_auth(deadline=deadline)

        requests_used = 0
        desired_fc: FunctionCallMode = "auto" if functions else "none"
        functions_state_ids: list[str] = []
        pending_repair_error: AppError | None = None
        empty_material_read = False
        last_model_id = self._settings.gigachat_model

        while True:
            logical_step_index = requests_used
            min_remaining_s = 0.0 if logical_step_index == 0 else MIN_NEXT_CALL_REMAINING_S

            chat_request = ChatCompletionRequest(
                messages=messages,
                session_id=session_id,
                function_call=desired_fc,
                functions=functions,
                max_tokens=self._settings.llm_max_tokens,
                response_format=response_format_none if desired_fc == "none" else None,
                temperature=0.1 if llm_request.mode == "research_analysis" else None,
            )

            def _before_physical_send(
                req: ChatCompletionRequest,
                is_auth_retry: bool,
                *,
                step_idx: int = logical_step_index,
            ) -> None:
                nonlocal messages, requests_used
                remaining = deadline - loop.time()
                # (а) Абсолютный дедлайн исчерпан -> 504
                if remaining <= 0.0:
                    raise TimeoutError("Истёк дедлайн хода перед отправкой запроса модели")
                # (б) 1-й логический шаг при 0 < rem < 20 с: даунгрейд auto -> none
                if (
                    step_idx == 0
                    and 0.0 < remaining < MIN_NEXT_CALL_REMAINING_S
                    and req.function_call == "auto"
                ):
                    req.function_call = "none"
                    if response_format_none is not None:
                        req.response_format = response_format_none
                # (в) 2-й и 3-й логические шаги строго требуют >= 20 с
                if step_idx >= 1 and remaining < MIN_NEXT_CALL_REMAINING_S:
                    raise InsufficientRemainingTimeError()
                # (г) Бюджет входного контекста <= 16 000 симв. до списания S1
                budget_res = enforce_input_budget(
                    req,
                    requested_material_ids=llm_request.requested_material_ids,
                    read_source_codes=ctx.read_source_codes,
                    read_source_slices=ctx.read_source_slices,
                    nonce=turn_nonce,
                )
                ctx.read_source_slices = budget_res.read_source_slices
                messages = req.messages
                # (д) Списание S1 только для первичной физической отправки логического шага
                if not is_auth_retry:
                    requests_used += 1
                    resolved_telemetry.model_requests_cnt += 1

            try:
                response: ChatCompletionResponse = await self._gateway.call_model(
                    chat_request,
                    deadline=deadline,
                    min_remaining_s=min_remaining_s,
                    telemetry=resolved_telemetry,
                    accept_meta=accept_meta,
                    before_physical_send=_before_physical_send,
                )
            except InsufficientRemainingTimeError as exc:
                if pending_repair_error is not None:
                    raise pending_repair_error from exc
                raise TimeoutError("Недостаточно оставшегося времени для продолжения хода") from exc

            if response.model_id:
                last_model_id = response.model_id
            if (
                response.functions_state_id
                and response.functions_state_id not in functions_state_ids
            ):
                functions_state_ids.append(response.functions_state_id)
            if (
                response.tool_call is not None
                and response.tool_call.state_id
                and response.tool_call.state_id not in functions_state_ids
            ):
                functions_state_ids.append(response.tool_call.state_id)

            actually_sent_fc = chat_request.function_call

            if response.finish_reason == "blacklist":
                raise AppError(
                    code="LLM_REFUSED",
                    message="Запрос отклонён модерацией модели",
                    status_code=422,
                    details={},
                )

            if actually_sent_fc == "auto":
                if response.finish_reason == "function_call":
                    tool_call = response.tool_call
                    if tool_call is None:
                        tool_name = ""
                        raw_args: dict[str, Any] | str = {}
                        state_id = response.functions_state_id
                    else:
                        tool_name = tool_call.name
                        raw_args = tool_call.arguments
                        state_id = tool_call.state_id or response.functions_state_id

                    safe_args_for_history = _safe_assistant_tool_call_arguments(raw_args)
                    label_ru = self._registry.label_for(
                        tool_name,
                        safe_args_for_history if safe_args_for_history else None,
                    )
                    collector.record_step_started(tool_name or "unknown", label_ru)

                    async with asyncio.timeout_at(deadline):
                        dispatch_res = await self._registry.dispatch(tool_name, raw_args, ctx)

                    if tool_name == "get_materials":
                        empty_material_read = dispatch_res.status == "empty"
                    if dispatch_res.injection_flagged:
                        resolved_telemetry.injection_flagged = True
                    for url in dispatch_res.untrusted_urls:
                        if url not in seen_urls:
                            seen_urls.add(url)
                            untrusted_urls.append(url)
                    if dispatch_res.status in {"ok", "empty"} and tool_name:
                        resolved_telemetry.tools_called.append(tool_name)

                    collector.record_tool_result(
                        tool_name or "unknown",
                        status=dispatch_res.status,
                        source_codes=dispatch_res.source_codes,
                        duration_ms=dispatch_res.duration_ms,
                    )

                    assistant_msg: dict[str, Any] = {
                        "role": "assistant",
                        "content": "",
                        "function_call": {
                            "name": tool_name,
                            "arguments": safe_args_for_history,
                        },
                    }
                    if state_id:
                        assistant_msg["functions_state_id"] = state_id
                    messages.append(assistant_msg)
                    messages.append(
                        {
                            "role": "function",
                            "name": tool_name,
                            "content": dispatch_res.content_json,
                        }
                    )

                    if requests_used >= MAX_MODEL_REQUESTS:
                        raise AppError(
                            code="LLM_INVALID_JSON",
                            message="Исчерпан бюджет вызовов модели после шага инструмента",
                            status_code=502,
                            details={
                                "reason": "budget_exhausted",
                                "violations": ["BUDGET_EXHAUSTED"],
                            },
                        )

                    pending_repair_error = None
                    if dispatch_res.status in {"ok", "empty"}:
                        desired_fc = "none"
                    else:
                        desired_fc = "auto" if requests_used == 1 else "none"
                    continue

                if response.finish_reason == "error":
                    if requests_used >= MAX_MODEL_REQUESTS:
                        raise AppError(
                            code="LLM_PROVIDER_ERROR",
                            message="Провайдер модели вернул ошибку генерации",
                            status_code=502,
                        )
                    pending_repair_error = None
                    messages.append(
                        {
                            "role": "user",
                            "content": (
                                "Предыдущий шаг завершился временной ошибкой провайдера. "
                                "Дай итоговый ответ строго одним JSON-объектом без инструментов."
                            ),
                        }
                    )
                    desired_fc = "none"
                    continue

                if response.finish_reason == "length" or response.text is None:
                    length_err = AppError(
                        code="LLM_INVALID_JSON",
                        message="Ответ модели не завершён из-за лимита токенов или пуст",
                        status_code=502,
                        details={"reason": "length_limit", "violations": ["MAX_TOKENS_REACHED"]},
                    )
                    if requests_used >= MAX_MODEL_REQUESTS:
                        raise length_err
                    pending_repair_error = length_err
                    resolved_telemetry.repair_triggered = True
                    messages.append(
                        {
                            "role": "user",
                            "content": (
                                "Твой ответ был оборван по длине. Сформируй более краткий "
                                "завершённый JSON-объект по контракту AIEnvelope."
                            ),
                        }
                    )
                    desired_fc = "none"
                    continue

            else:
                # Ветка фактически отправленного function_call == "none"
                if response.finish_reason == "error":
                    raise AppError(
                        code="LLM_PROVIDER_ERROR",
                        message="Провайдер модели вернул ошибку на шаге синтеза",
                        status_code=502,
                    )

                if response.finish_reason in {"function_call", "length"} or response.text is None:
                    none_err = AppError(
                        code="LLM_INVALID_JSON",
                        message="Модель не вернула завершённый текстовый JSON на шаге синтеза",
                        status_code=502,
                        details={
                            "reason": "invalid_synthesis_finish",
                            "violations": [f"FINISH_{response.finish_reason.upper()}"],
                        },
                    )
                    if requests_used >= MAX_MODEL_REQUESTS:
                        raise none_err
                    pending_repair_error = none_err
                    resolved_telemetry.repair_triggered = True
                    messages.append(
                        {
                            "role": "user",
                            "content": (
                                "Вызов инструментов на этом шаге запрещён. "
                                "Верни ровно один краткий валидный JSON-объект AIEnvelope."
                            ),
                        }
                    )
                    desired_fc = "none"
                    continue

            # Финальная детерминированная проверка (для stop в обеих ветках)
            assert response.text is not None
            try:
                if loop.time() >= deadline:
                    raise TimeoutError("Истёк дедлайн перед локальной валидацией черновика")
                envelope = validate_draft(
                    raw_text=response.text,
                    requested_mode=llm_request.mode,
                    read_source_codes=set(ctx.read_source_codes),
                    read_source_slices=dict(ctx.read_source_slices),
                    current_artifact_data=llm_request.current_artifact_data,
                    turn_nonce=turn_nonce,
                    functions_state_ids=functions_state_ids,
                    untrusted_urls=untrusted_urls,
                )
                violation = _draft_violation(
                    envelope,
                    llm_request,
                    ctx,
                    skip_required=resolved_telemetry.injection_flagged or empty_material_read,
                )
                if violation:
                    raise AppError(
                        code="LLM_INVALID_JSON",
                        message="Модель не вернула черновик для запрошенной правки",
                        status_code=502,
                        details={"reason": "draft_post_validation", "violations": [violation]},
                    )
                break
            except AppError as val_err:
                if val_err.code == "LLM_REFUSED" or requests_used >= MAX_MODEL_REQUESTS:
                    raise
                pending_repair_error = val_err
                resolved_telemetry.repair_triggered = True
                is_security_leak = (
                    isinstance(val_err.details, dict)
                    and val_err.details.get("reason") == "output_security_violation"
                )
                previous_content = response.text
                if is_security_leak:
                    previous_content = "[скрыто политикой безопасности]"
                elif isinstance(val_err, EvidenceQuoteMismatch):
                    previous_content = "[цитата не прошла проверку]"
                messages.append({"role": "assistant", "content": previous_content})
                messages.append(
                    {
                        "role": "user",
                        "content": _build_safe_repair_message(
                            val_err, ctx, llm_request.active_field
                        ),
                    }
                )
                desired_fc = "none"

        forbidden = (turn_nonce, *functions_state_ids)
        return AgentTurnResult(
            envelope=envelope,
            model_id=last_model_id,
            prompt_version=PROMPT_VERSION,
            read_source_codes=set(ctx.read_source_codes),
            agent_steps=collector.to_steps(forbidden_tokens=forbidden),
            telemetry=resolved_telemetry,
        )
