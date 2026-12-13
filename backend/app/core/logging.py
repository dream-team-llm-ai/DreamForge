"""Структурированное логирование с автоматическим скрытием секретов и паролей."""

import json
import logging
import re
import time
from typing import Any, ClassVar, Literal
from weakref import WeakSet

_MANAGED_HANDLERS: WeakSet[logging.Handler] = WeakSet()

_ALLOWED_JSON_EXTRA_FIELDS: tuple[str, ...] = (
    "event",
    "route",
    "status_code",
    "error_code",
    "duration_ms",
    "turn_id",
    "outcome",
    "provider",
    "model_id",
    "queue_wait_ms",
    "model_requests_cnt",
    "precached_prompt_tokens",
    "repair_triggered",
    "injection_flagged",
)


class SecretRedactingFilter(logging.Filter):
    """Фильтр логирования, маскирующий токены, ключи и пароли в сообщениях."""

    _PATTERNS: ClassVar[list[tuple[re.Pattern[str], str]]] = [
        (re.compile(r"(?i)(Bearer\s+)[A-Za-z0-9\-._~+/]+=*"), r"\1[REDACTED]"),
        (re.compile(r"(?i)(Basic\s+)[A-Za-z0-9\-._~+/=]+"), r"\1[REDACTED]"),
        (
            re.compile(r"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b"),
            "[REDACTED_JWT]",
        ),
        (re.compile(r"\bre_[A-Za-z0-9_]{20,}\b"), "[REDACTED_API_KEY]"),
        (
            re.compile(
                r'(?i)(["\']?(?:password|password_hash|jwt_secret|secret|access_token|refresh_token|token|api_key|x-api-key|gigachat_auth_key|authorization|invite_code|registration_invite_code|verification_code|reset_code|email_code)["\']?\s*[:=]\s*)(?:"(?:\\.|[^"\\])*"|\'(?:\\.|[^\'\\])*\'|[^"\'\s,}]+)'
            ),
            r"\1[REDACTED]",
        ),
    ]

    def _redact_arg(self, value: Any) -> Any:
        return self.redact(value) if isinstance(value, str) else value

    def filter(self, record: logging.LogRecord) -> bool:
        """Маскирует чувствительные значения, сохраняя кортеж аргументов для uvicorn.access."""
        if record.name == "uvicorn.access":
            if isinstance(record.args, tuple):
                record.args = tuple(self._redact_arg(item) for item in record.args)
            elif isinstance(record.args, dict):
                record.args = {key: self._redact_arg(val) for key, val in record.args.items()}
            if isinstance(record.msg, str):
                record.msg = self.redact(record.msg)
            return True

        message = record.getMessage()
        redacted = self.redact(message)
        if redacted != message:
            record.msg = redacted
            record.args = ()
        if isinstance(record.exc_text, str):
            record.exc_text = self.redact(record.exc_text)
        return True

    @classmethod
    def redact(cls, text: str) -> str:
        """Применяет регулярные выражения для маскирования секретов в строке."""
        result = text
        for pattern, replacement in cls._PATTERNS:
            result = pattern.sub(replacement, result)
        return result


class _RedactingFormatter(logging.Formatter):
    """Форматтер логов (UTC), дополнительно маскирующий секреты в стектрейсах exc_info."""

    converter = staticmethod(time.gmtime)

    def format(self, record: logging.LogRecord) -> str:
        return SecretRedactingFilter.redact(super().format(record))


class _JsonRedactingFormatter(logging.Formatter):
    """Форматтер однострочного JSON-лога со строгим allowlist полей и маскированием секретов."""

    converter = staticmethod(time.gmtime)

    def __init__(self) -> None:
        super().__init__(datefmt="%Y-%m-%dT%H:%M:%SZ")

    def format(self, record: logging.LogRecord) -> str:
        payload: dict[str, Any] = {
            "ts": self.formatTime(record, self.datefmt),
            "level": record.levelname,
            "logger": record.name,
            "message": SecretRedactingFilter.redact(record.getMessage()),
        }
        for key in _ALLOWED_JSON_EXTRA_FIELDS:
            value = record.__dict__.get(key)
            if value is None:
                continue
            if isinstance(value, str):
                payload[key] = SecretRedactingFilter.redact(value)
            elif isinstance(value, (int, float, bool)):
                payload[key] = value
            else:
                payload[key] = SecretRedactingFilter.redact(str(value))

        if record.exc_info:
            payload["exception"] = SecretRedactingFilter.redact(
                self.formatException(record.exc_info)
            )
        elif record.exc_text:
            payload["exception"] = SecretRedactingFilter.redact(record.exc_text)

        return json.dumps(payload, ensure_ascii=False)


def _build_formatter(log_format: Literal["text", "json"]) -> logging.Formatter:
    if log_format == "json":
        return _JsonRedactingFormatter()
    return _RedactingFormatter(
        fmt="%(asctime)s | %(levelname)s | %(name)s | %(message)s",
        datefmt="%Y-%m-%dT%H:%M:%SZ",
    )


def _attach_redaction(
    target_logger: logging.Logger,
    formatter: logging.Formatter,
    *,
    apply_formatter: bool,
) -> None:
    """Подключает SecretRedactingFilter и, при необходимости, форматтер к стороннему логгеру."""
    if not any(isinstance(flt, SecretRedactingFilter) for flt in target_logger.filters):
        target_logger.addFilter(SecretRedactingFilter())
    for handler in target_logger.handlers:
        if not any(isinstance(flt, SecretRedactingFilter) for flt in handler.filters):
            handler.addFilter(SecretRedactingFilter())
        if apply_formatter:
            handler.setFormatter(formatter)


def configure_logging(
    level: int = logging.INFO,
    log_format: Literal["text", "json"] = "text",
) -> logging.Logger:
    """Настраивает и возвращает корневой логгер приложения dreamforge и смежные логгеры."""
    logger = logging.getLogger("dreamforge")
    logger.setLevel(level)
    formatter = _build_formatter(log_format)

    managed_handlers = [h for h in logger.handlers if h in _MANAGED_HANDLERS]
    if not managed_handlers:
        new_handler = logging.StreamHandler()
        new_handler.setLevel(level)
        new_handler.setFormatter(formatter)
        new_handler.addFilter(SecretRedactingFilter())
        logger.addHandler(new_handler)
        _MANAGED_HANDLERS.add(new_handler)
    else:
        for existing_handler in managed_handlers:
            existing_handler.setLevel(level)
            existing_handler.setFormatter(formatter)
            if not any(isinstance(flt, SecretRedactingFilter) for flt in existing_handler.filters):
                existing_handler.addFilter(SecretRedactingFilter())

    logger.propagate = False

    for uvicorn_name in ("uvicorn", "uvicorn.error", "uvicorn.access"):
        _attach_redaction(
            logging.getLogger(uvicorn_name),
            formatter,
            apply_formatter=(log_format == "json" or uvicorn_name == "uvicorn.error"),
        )
    for http_name in (
        "httpx",
        "httpcore",
        "httpcore.http11",
        "httpcore.http2",
        "httpcore.connection",
        "httpcore.proxy",
    ):
        _attach_redaction(
            logging.getLogger(http_name),
            formatter,
            apply_formatter=False,
        )
    for handler in logging.getLogger().handlers:
        if not any(isinstance(flt, SecretRedactingFilter) for flt in handler.filters):
            handler.addFilter(SecretRedactingFilter())

    return logger
