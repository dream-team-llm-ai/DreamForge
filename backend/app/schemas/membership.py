"""Pydantic-схемы управления участниками проекта (команды 5–7 человек)."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator

from app.schemas.auth import EmailField


class ProjectMemberAddRequest(BaseModel):
    """Запрос на добавление зарегистрированного пользователя в проект по точному email."""

    email: EmailField

    @field_validator("email", mode="before")
    @classmethod
    def strip_email(cls, value: object) -> object:
        """Обрезает крайние пробелы у email перед проверкой формата."""
        return value.strip() if isinstance(value, str) else value


class ProjectMemberOut(BaseModel):
    """Публичная запись участника проекта."""

    user_id: str = Field(min_length=1)
    name: str
    email: str
    role: Literal["owner", "member"]
    joined_at: datetime
