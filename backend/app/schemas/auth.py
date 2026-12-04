"""Pydantic-схемы запросов и ответов для аутентификации."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator


def _strip_if_str(value: object) -> object:
    """Обрезает пробелы по краям строкового значения до валидации длины."""
    return value.strip() if isinstance(value, str) else value


class RegisterRequest(BaseModel):
    """Запрос на регистрацию нового пользователя."""

    name: str = Field(min_length=1, max_length=200)
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)

    @field_validator("name", "email", mode="before")
    @classmethod
    def strip_text_fields(cls, value: object) -> object:
        """Удаляет крайние пробелы у имени и email перед основной валидацией."""
        return _strip_if_str(value)


class LoginRequest(BaseModel):
    """Запрос на вход по email и паролю."""

    email: EmailStr
    password: str = Field(min_length=1)

    @field_validator("email", mode="before")
    @classmethod
    def strip_email(cls, value: object) -> object:
        """Удаляет крайние пробелы у email перед проверкой формата."""
        return _strip_if_str(value)


class UserOut(BaseModel):
    """Публичный профиль пользователя без чувствительных полей."""

    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    email: str
    created_at: datetime


class AuthTokenResponse(BaseModel):
    """Ответ при регистрации или входе с JWT-токеном доступа."""

    access_token: str
    token_type: Literal["bearer"] = "bearer"
    user: UserOut
