"""Маскирование персональных данных (PII) перед отправкой в LLM и записью в логи."""

import re

_PII_PATTERN = re.compile(
    r"(?P<url>(?:https?://|www\.)(?:\[[0-9a-fA-F:.]+\][^\s<>'\"\])},]*|[^\s<>'\"\])},]+))"
    r"|(?P<email>(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}(?![A-Za-z0-9._%+-]))"
    r"|(?P<snils>(?<![A-Za-z0-9])\d{3}[-\t ]\d{3}[-\t ]\d{3}[-\t ]\d{2}(?![A-Za-z0-9])"
    r"|(?i:(?:\bснилс\b|\bsnils\b)[ \t]*[:№#-]?[ \t]*\d{11}(?![A-Za-z0-9])))"
    r"|(?P<phone>(?:\+|(?<![A-Za-z0-9])[78])(?:[ \t()-]*\d){9,14}(?![A-Za-z0-9])"
    r"|(?<![A-Za-z0-9])\(\d{3,4}\)[ \t.-]?\d{3}[ \t.-]?\d{2}[ \t.-]?\d{2}(?![A-Za-z0-9])"
    r"|(?<![A-Za-z0-9])\d{3}-\d{3}-\d{2}-\d{2}(?![A-Za-z0-9])"
    r"|(?<![A-Za-z0-9])\d{3}-\d{2}-\d{2}(?![A-Za-z0-9]))"
    r"|(?P<passport>(?<![A-Za-z0-9])(?:(?:(?i:сери[яи])[ \t]+)?(?:\d{2}[ \t]+\d{2}|\d{4})"
    r"(?:[ \t-]+|[ \t]*№[ \t]*|[ \t]+(?i:номер)[ \t]+)\d{6})(?![A-Za-z0-9])"
    r"|(?i:(?:\bпаспорт\w*|\bpassport\w*)[ \t]*(?:сери[яи][ \t]*)?[:№#-]?[ \t]*"
    r"\d{10}(?![A-Za-z0-9])))"
)

_REPLACEMENTS: dict[str, str] = {
    "email": "[REDACTED_EMAIL]",
    "snils": "[REDACTED_SNILS]",
    "phone": "[REDACTED_PHONE]",
    "passport": "[REDACTED_PASSPORT]",
}


def _replace_pii_match(match: re.Match[str]) -> str:
    if match.group("url") is not None:
        return match.group(0)
    for group_name, placeholder in _REPLACEMENTS.items():
        if match.group(group_name) is not None:
            return placeholder
    return match.group(0)


def redact_pii(text: str) -> str:
    """Маскирует email, телефоны, паспорт РФ и СНИЛС, сохраняя даты, часы, URL и коды Mxx/Rxx."""
    if not text:
        return text
    return _PII_PATTERN.sub(_replace_pii_match, text)
