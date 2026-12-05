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
)


class SecretRedactingFilter(logging.Filter):
    """Фильтр логирования, маскирующий токены, ключи и пароли в сообщениях."""

    _PATTERNS: ClassVar[list[tuple[re.Pattern[str], str]]] = [
        (re.compile(r"(?i)(Bearer\s+)[A-Za-z0-9\-._~+/]+=*"), r"\1[REDACTED]"),
        (re.compile(r"(?i)(Basic\s+)[A-Za-z0-9+/=]+"), r"\1[REDACTED]"),
        (
            re.compile(
                r'(?i)(["\']?(?:password|password_hash|jwt_secret|secret|token|api_key|gigachat_auth_key|authorization)["\']?\s*[:=]\s*)(?:"(?:\\.|[^"\\])*"|\'(?:\\.|[^\'\\])*\'|[^"\'\s,}]+)'
            ),
            r"\1[REDACTED]",
        ),
    ]

    def filter(self, record: logging.LogRecord) -> bool:
        """Маскирует чувствительные значения в тексте и аргументах записи лога."""
        message = record.getMessage()
        redacted = self.redact(message)
        if redacted != message:
            record.msg = redacted
            record.args = ()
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


def configure_logging(
    level: int = logging.INFO,
    log_format: Literal["text", "json"] = "text",
) -> logging.Logger:
    """Настраивает и возвращает корневой логгер приложения dreamforge."""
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
    return logger
