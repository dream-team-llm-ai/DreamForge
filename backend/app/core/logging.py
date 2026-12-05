"""Структурированное логирование с автоматическим скрытием секретов и паролей."""

import logging
import re
import time
from typing import ClassVar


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


def configure_logging(level: int = logging.INFO) -> logging.Logger:
    """Настраивает и возвращает корневой логгер приложения dreamforge."""
    logger = logging.getLogger("dreamforge")
    logger.setLevel(level)

    if not logger.handlers:
        handler = logging.StreamHandler()
        handler.setLevel(level)
        formatter = _RedactingFormatter(
            fmt="%(asctime)s | %(levelname)s | %(name)s | %(message)s",
            datefmt="%Y-%m-%dT%H:%M:%SZ",
        )
        handler.setFormatter(formatter)
        handler.addFilter(SecretRedactingFilter())
        logger.addHandler(handler)

    logger.propagate = False
    return logger
