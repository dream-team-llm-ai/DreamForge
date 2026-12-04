"""Pydantic-схемы проектных материалов (заметки и интервью)."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

MaterialKind = Literal["note", "interview"]


class MaterialCreate(BaseModel):
    """Запрос на добавление заметки или транскрипта интервью в проект."""

    title: str = Field(min_length=1, max_length=255)
    kind: MaterialKind = "note"
    content: str = Field(min_length=1)

    @field_validator("title", mode="before")
    @classmethod
    def strip_title(cls, value: object) -> object:
        """Удаляет крайние пробелы у заголовка материала до проверки длины."""
        return value.strip() if isinstance(value, str) else value


class MaterialOut(BaseModel):
    """Сохранённый материал проекта с серверным кодом Mxx/Rxx."""

    model_config = ConfigDict(from_attributes=True)

    id: str
    project_id: str
    code: str
    title: str
    kind: MaterialKind
    content: str
    created_at: datetime
