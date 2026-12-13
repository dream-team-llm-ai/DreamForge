"""Pydantic-схемы запросов и ответов для аутентификации."""

import base64
import binascii
from datetime import datetime
from typing import Annotated, Literal

from email_validator import EmailNotValidError, validate_email
from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    Field,
    WithJsonSchema,
    field_validator,
    model_validator,
)


def _strip_if_str(value: object) -> object:
    """Обрезает пробелы по краям строкового значения до валидации длины."""
    return value.strip() if isinstance(value, str) else value


def _validate_email_allowing_local(value: str) -> str:
    """Проверяет формат email (допуская .local для демо-стенда) без ограничения доменов."""
    stripped = value.strip()
    local_part, sep, domain = stripped.partition("@")
    is_local_tld = bool(sep) and domain.lower().endswith(".local") and len(domain) > 6
    probe = f"{local_part}@{domain[:-6]}.org" if is_local_tld else stripped
    try:
        info = validate_email(probe, check_deliverability=False)
    except EmailNotValidError as exc:
        raise ValueError("Некорректный адрес электронной почты") from exc
    if is_local_tld:
        normalized_domain = info.domain[:-4] + ".local"
        return f"{info.local_part}@{normalized_domain}".lower()
    return info.normalized.lower()


EmailField = Annotated[
    str,
    AfterValidator(_validate_email_allowing_local),
    WithJsonSchema({"type": "string", "format": "email"}),
]
UsernameField = Annotated[str, Field(pattern=r"^[a-z0-9][a-z0-9_.-]{2,31}$")]
LegalVersion = Literal["pilot-2026-12"]


class RegisterRequest(BaseModel):
    """Запрос на регистрацию нового пользователя."""

    name: str = Field(min_length=1, max_length=200)
    email: EmailField
    password: str = Field(min_length=8, max_length=128)
    invite_code: str | None = Field(default=None, max_length=128)
    terms_version: LegalVersion | None = None
    privacy_version: LegalVersion | None = None

    @field_validator("name", "email", mode="before")
    @classmethod
    def strip_text_fields(cls, value: object) -> object:
        """Удаляет крайние пробелы у имени и email перед основной валидацией."""
        return _strip_if_str(value)

    @field_validator("invite_code", mode="before")
    @classmethod
    def normalize_invite_code(cls, value: object) -> object:
        """Обрезает пробелы в инвайт-коде и приводит пустую строку к None."""
        if isinstance(value, str):
            stripped = value.strip()
            return stripped or None
        return value


class LoginRequest(BaseModel):
    """Запрос на вход по email или логину и паролю."""

    email: EmailField | None = None
    username: UsernameField | None = None
    # Ограничиваем длину пароля при входе для защиты от CPU-DoS в Argon2.
    password: str = Field(min_length=1, max_length=128)

    @field_validator("email", mode="before")
    @classmethod
    def strip_email(cls, value: object) -> object:
        """Удаляет крайние пробелы у email перед проверкой формата."""
        return _strip_if_str(value)

    @model_validator(mode="after")
    def require_one_identifier(self) -> "LoginRequest":
        if (self.email is None) == (self.username is None):
            raise ValueError("Укажите email или логин")
        return self


class UserOut(BaseModel):
    """Публичный профиль пользователя без чувствительных полей."""

    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    email: str
    created_at: datetime
    username: str | None = None
    avatar_url: str | None = None
    is_admin: bool = False
    email_verified: bool = False
    email_codes_enabled: bool = False


class PasswordResetRequest(BaseModel):
    email: EmailField


class VerificationCodeRequest(BaseModel):
    code: str = Field(pattern=r"^[0-9]{6}$")


class PasswordResetConfirm(PasswordResetRequest, VerificationCodeRequest):
    new_password: str = Field(min_length=8, max_length=128)


class EmailChangeRequest(BaseModel):
    email: EmailField
    current_password: str = Field(min_length=1, max_length=128)


class AuthTokenResponse(BaseModel):
    """Ответ при регистрации или входе с JWT-токеном доступа."""

    access_token: str
    token_type: Literal["bearer"] = "bearer"
    user: UserOut


class ProfileUpdate(BaseModel):
    """Поля собственного профиля. Null возвращает инициалы вместо аватара."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=False)
    name: str = Field(min_length=1, max_length=200)
    username: UsernameField | None = None
    email: EmailField | None = None
    avatar_url: str | None = Field(default=None, max_length=49152)
    current_password: str | None = Field(default=None, min_length=1, max_length=128)

    @field_validator("name", mode="before")
    @classmethod
    def strip_name(cls, value: object) -> object:
        return _strip_if_str(value)

    @field_validator("avatar_url")
    @classmethod
    def validate_avatar(cls, value: str | None) -> str | None:
        if value is None:
            return None
        header, _, payload = value.partition(",")
        try:
            image = base64.b64decode(payload, validate=True)
        except (binascii.Error, ValueError) as exc:
            raise ValueError("Некорректное изображение") from exc
        if not (
            (header == "data:image/png;base64" and image.startswith(b"\x89PNG\r\n\x1a\n"))
            or (header == "data:image/jpeg;base64" and image.startswith(b"\xff\xd8\xff"))
            or (
                header == "data:image/webp;base64"
                and image[:4] == b"RIFF"
                and image[8:12] == b"WEBP"
            )
        ):
            raise ValueError("Аватар должен быть изображением PNG, JPEG или WebP")
        return value


class PasswordConfirmation(BaseModel):
    current_password: str = Field(min_length=1, max_length=128)


class PasswordChange(PasswordConfirmation):
    new_password: str = Field(min_length=8, max_length=128)
