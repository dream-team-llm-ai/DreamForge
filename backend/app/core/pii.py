"""Маскирование персональных данных (PII) перед отправкой в LLM и записью в логи."""

import re
from urllib.parse import unquote, unquote_plus, urlsplit, urlunsplit

_NON_URL_PII_SOURCE = (
    r"(?P<uuid>(?<![0-9A-Za-z])[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}(?![0-9A-Za-z]))"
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

_NON_URL_PII_PATTERN = re.compile(_NON_URL_PII_SOURCE)
_PII_PATTERN = re.compile(
    r"(?P<url>(?:https?://|www\.)(?:\[[0-9a-fA-F:.]+\][^\s<>'\"\])},]*|[^\s<>'\"\])},]+))"
    rf"|{_NON_URL_PII_SOURCE}"
)

_REPLACEMENTS: dict[str, str] = {
    "email": "[REDACTED_EMAIL]",
    "snils": "[REDACTED_SNILS]",
    "phone": "[REDACTED_PHONE]",
    "passport": "[REDACTED_PASSPORT]",
}


def _replace_non_url_pii_match(match: re.Match[str]) -> str:
    if match.group("uuid") is not None:
        return match.group(0)
    for group_name, placeholder in _REPLACEMENTS.items():
        if match.group(group_name) is not None:
            return placeholder
    return match.group(0)


def _mask_non_url_pii(text: str) -> str:
    return _NON_URL_PII_PATTERN.sub(_replace_non_url_pii_match, text) if text else text


def _mask_url_part(value: str, *, use_plus: bool) -> str:
    if not value:
        return value
    raw_masked = _mask_non_url_pii(value)
    decoded = unquote_plus(raw_masked) if use_plus else unquote(raw_masked)
    decoded_masked = _mask_non_url_pii(decoded)
    return decoded_masked if decoded_masked != decoded else raw_masked


def _redact_url(raw_url: str) -> str:
    has_scheme = not raw_url.lower().startswith("www.")
    candidate = raw_url if has_scheme else f"http://{raw_url}"
    try:
        parsed = urlsplit(candidate)
        _ = parsed.port
    except ValueError:
        return _mask_non_url_pii(raw_url)

    netloc = parsed.netloc
    if "@" in netloc:
        _, _, netloc = netloc.rpartition("@")
        if not netloc:
            return _mask_non_url_pii(raw_url)

    path = _mask_url_part(parsed.path, use_plus=False)
    query = (
        "&".join(_mask_url_part(part, use_plus=True) for part in parsed.query.split("&"))
        if parsed.query
        else ""
    )
    fragment = _mask_url_part(parsed.fragment, use_plus=False)
    rebuilt = urlunsplit((parsed.scheme, netloc, path, query, fragment))
    return rebuilt if has_scheme else rebuilt.removeprefix("http://")


def _replace_pii_match(match: re.Match[str]) -> str:
    raw_url = match.group("url")
    if raw_url is not None:
        return _redact_url(raw_url)
    return _replace_non_url_pii_match(match)


def redact_pii(text: str) -> str:
    """Маскирует email, телефоны, паспорт РФ и СНИЛС, сохраняя даты, часы, URL и коды Mxx/Rxx."""
    if not text:
        return text
    return _PII_PATTERN.sub(_replace_pii_match, text)
