"""Единая модель ошибок API, коды OpenAPI и глобальные обработчики исключений."""

import logging
from collections.abc import Sequence
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from sqlalchemy.exc import SQLAlchemyError
from starlette.datastructures import Headers
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.types import ASGIApp, Message, Receive, Scope, Send

logger = logging.getLogger("dreamforge")

_HTTP_STATUS_TO_CODE: dict[int, str] = {
    401: "AUTH_INVALID_CREDENTIALS",
    403: "FORBIDDEN",
    404: "NOT_FOUND",
    405: "METHOD_NOT_ALLOWED",
    413: "PAYLOAD_TOO_LARGE",
    422: "VALIDATION_ERROR",
}

_HTTP_STATUS_DEFAULT_MESSAGES: dict[int, str] = {
    401: "Требуется аутентификация",
    403: "Доступ запрещён",
    404: "Ресурс не найден",
    405: "Метод не разрешён",
    413: "Размер тела запроса превышает допустимый лимит",
    422: "Ошибка валидации запроса",
}


class ErrorDetail(BaseModel):
    """Детали доменной или HTTP-ошибки."""

    code: str
    message: str
    details: dict[str, Any] | None = None


class ErrorResponse(BaseModel):
    """Единая обёртка ответа об ошибке."""

    error: ErrorDetail


class AppError(Exception):
    """Доменное исключение приложения с предсказуемым HTTP-ответом."""

    def __init__(
        self,
        code: str,
        message: str,
        status_code: int = 400,
        details: dict[str, Any] | None = None,
        headers: dict[str, str] | None = None,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code
        self.details = details
        self.headers = headers


COMMON_ERROR_RESPONSES: dict[int | str, dict[str, Any]] = {
    400: {"model": ErrorResponse, "description": "Некорректный запрос"},
    401: {"model": ErrorResponse, "description": "Ошибка аутентификации"},
    403: {"model": ErrorResponse, "description": "Доступ запрещён"},
    404: {"model": ErrorResponse, "description": "Ресурс не найден"},
    405: {"model": ErrorResponse, "description": "Метод не разрешён"},
    409: {"model": ErrorResponse, "description": "Конфликт состояния или версии"},
    413: {"model": ErrorResponse, "description": "Превышен размер тела запроса"},
    422: {"model": ErrorResponse, "description": "Ошибка валидации входных данных"},
    429: {
        "model": ErrorResponse,
        "description": "Сервис перегружен, повторите позже",
        "headers": {
            "Retry-After": {
                "description": "Рекомендуемая задержка перед повтором запроса в секундах",
                "schema": {"type": "string"},
            }
        },
    },
    500: {"model": ErrorResponse, "description": "Внутренняя ошибка сервера"},
    502: {"model": ErrorResponse, "description": "Ошибка внешнего провайдера LLM"},
    504: {"model": ErrorResponse, "description": "Превышен таймаут ответа LLM"},
}


def _build_error_payload(
    code: str,
    message: str,
    details: dict[str, Any] | None = None,
) -> dict[str, Any]:
    return ErrorResponse(
        error=ErrorDetail(code=code, message=message, details=details)
    ).model_dump()


def register_exception_handlers(app: FastAPI, cors_origins: Sequence[str]) -> None:
    """Регистрирует 4 глобальных обработчика исключений под единый формат ErrorResponse."""
    allowed_origins = set(cors_origins)

    @app.exception_handler(AppError)
    async def handle_app_error(request: Request, exc: AppError) -> JSONResponse:
        if exc.status_code in {429, 502, 504}:
            route_path = getattr(request.scope.get("route"), "path", request.url.path)
            logger.warning(
                "HTTP %s %s: %s",
                exc.status_code,
                route_path,
                exc.code,
                extra={
                    "event": "http_error",
                    "route": route_path,
                    "status_code": exc.status_code,
                    "error_code": exc.code,
                },
            )
        return JSONResponse(
            status_code=exc.status_code,
            content=_build_error_payload(exc.code, exc.message, exc.details),
            headers=exc.headers,
        )

    @app.exception_handler(RequestValidationError)
    async def handle_validation_error(
        _request: Request,
        exc: RequestValidationError,
    ) -> JSONResponse:
        # Исключаем input и ctx, чтобы не утекали пароли и несериализуемые объекты.
        sanitized_errors: list[dict[str, Any]] = [
            {key: value for key, value in err.items() if key not in {"input", "ctx"}}
            for err in exc.errors()
        ]
        return JSONResponse(
            status_code=422,
            content=_build_error_payload(
                code="VALIDATION_ERROR",
                message="Ошибка валидации входных данных",
                details={"errors": sanitized_errors},
            ),
        )

    @app.exception_handler(StarletteHTTPException)
    async def handle_http_exception(
        _request: Request,
        exc: StarletteHTTPException,
    ) -> JSONResponse:
        code = _HTTP_STATUS_TO_CODE.get(exc.status_code, f"HTTP_{exc.status_code}")
        default_msg = _HTTP_STATUS_DEFAULT_MESSAGES.get(exc.status_code)
        detail_msg = exc.detail if isinstance(exc.detail, str) and exc.detail else None
        message = default_msg if default_msg is not None else (detail_msg or "Ошибка HTTP")
        if exc.status_code == 401 and detail_msg and detail_msg != "Not authenticated":
            message = detail_msg

        preserved_headers: dict[str, str] = {}
        if exc.headers:
            for key, value in exc.headers.items():
                if key.lower() in {"allow", "www-authenticate", "retry-after"}:
                    preserved_headers[key] = value

        return JSONResponse(
            status_code=exc.status_code,
            content=_build_error_payload(code=code, message=message),
            headers=preserved_headers or None,
        )

    @app.exception_handler(Exception)
    async def handle_unexpected_error(request: Request, exc: Exception) -> JSONResponse:
        route_path = getattr(request.scope.get("route"), "path", request.url.path)
        settings = getattr(request.app.state, "settings", None)
        is_prod = getattr(settings, "llm_env", "dev") == "prod"
        if is_prod or isinstance(exc, SQLAlchemyError):
            # Не дампим SQLAlchemy params и стек в prod, чтобы не утекали тексты материалов.
            logger.error(
                "Необработанное исключение %s при обработке %s %s",
                type(exc).__name__,
                request.method,
                route_path,
                extra={
                    "event": "http_error",
                    "route": route_path,
                    "status_code": 500,
                    "error_code": "INTERNAL_ERROR",
                },
            )
        else:
            logger.exception(
                "Необработанное исключение при обработке %s %s",
                request.method,
                route_path,
                exc_info=exc,
                extra={
                    "event": "http_error",
                    "route": route_path,
                    "status_code": 500,
                    "error_code": "INTERNAL_ERROR",
                },
            )
        headers: dict[str, str] = {"X-Content-Type-Options": "nosniff"}
        req_path = request.url.path
        if req_path == "/api" or req_path.startswith("/api/"):
            headers["Cache-Control"] = "no-store"
        origin = request.headers.get("origin")
        if origin and origin in allowed_origins:
            headers["Access-Control-Allow-Origin"] = origin
            headers["Access-Control-Allow-Credentials"] = "true"
            headers["Vary"] = "Origin"

        return JSONResponse(
            status_code=500,
            content=_build_error_payload(
                code="INTERNAL_ERROR",
                message="Внутренняя ошибка сервера",
            ),
            headers=headers,
        )


class _PayloadTooLargeError(StarletteHTTPException):
    """Внутреннее исключение превышения лимита тела запроса."""

    def __init__(self) -> None:
        super().__init__(
            status_code=413,
            detail=_HTTP_STATUS_DEFAULT_MESSAGES[413],
        )


class BodySizeLimitMiddleware:
    """ASGI-middleware ограничения размера тела запроса с единым JSON-ответом 413."""

    def __init__(self, app: ASGIApp, max_body_size: int | None) -> None:
        self.app = app
        self.max_body_size = max_body_size

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or self.max_body_size is None:
            await self.app(scope, receive, send)
            return

        limit = self.max_body_size
        path = str(scope.get("path", ""))
        is_api = path == "/api" or path.startswith("/api/")
        content_length = _parse_content_length(scope)
        if content_length is not None and content_length > limit:
            err_headers = {"X-Content-Type-Options": "nosniff"}
            if is_api:
                err_headers["Cache-Control"] = "no-store"
            response = JSONResponse(
                status_code=413,
                content=_build_error_payload(
                    code="PAYLOAD_TOO_LARGE",
                    message=_HTTP_STATUS_DEFAULT_MESSAGES[413],
                ),
                headers=err_headers,
            )
            await response(scope, receive, send)
            return

        total_size = 0
        response_started = False

        async def limited_receive() -> Message:
            nonlocal total_size
            message = await receive()
            if message["type"] == "http.request":
                total_size += len(message.get("body", b""))
                if total_size > limit:
                    raise _PayloadTooLargeError()
            return message

        async def tracked_send(message: Message) -> None:
            nonlocal response_started
            if message["type"] == "http.response.start":
                response_started = True
                raw_headers = list(message.get("headers", []))
                changed = False
                if not any(name.lower() == b"x-content-type-options" for name, _ in raw_headers):
                    raw_headers.append((b"x-content-type-options", b"nosniff"))
                    changed = True
                if is_api and not any(name.lower() == b"cache-control" for name, _ in raw_headers):
                    raw_headers.append((b"cache-control", b"no-store"))
                    changed = True
                if changed:
                    message = {**message, "headers": raw_headers}
            await send(message)

        try:
            await self.app(scope, limited_receive, tracked_send)
        except _PayloadTooLargeError:
            if response_started:
                raise
            err_headers = {"X-Content-Type-Options": "nosniff"}
            if is_api:
                err_headers["Cache-Control"] = "no-store"
            response = JSONResponse(
                status_code=413,
                content=_build_error_payload(
                    code="PAYLOAD_TOO_LARGE",
                    message=_HTTP_STATUS_DEFAULT_MESSAGES[413],
                ),
                headers=err_headers,
            )
            await response(scope, receive, send)


def _parse_content_length(scope: Scope) -> int | None:
    raw = Headers(scope=scope).get("content-length")
    if raw is None:
        return None
    try:
        return int(raw)
    except ValueError:
        return None
