"""Конфигурация приложения через переменные окружения."""

from functools import lru_cache
from typing import Literal

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Настройки DreamForge backend, загружаемые из окружения и файла .env."""

    model_config = SettingsConfigDict(
        env_file="backend/.env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    llm_env: Literal["dev", "prod"] = "dev"
    llm_provider: Literal["mock", "gigachat"] = "mock"
    llm_turn_deadline_s: int = 60

    database_url: str = "sqlite+aiosqlite:///./dreamforge.sqlite"
    jwt_secret: str = "change-me-at-least-32-bytes-secret-key"
    jwt_expire_hours: int = 24

    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"
    stale_run_seconds: int = 75
    max_body_size_bytes: int = 1048576

    @field_validator("jwt_secret")
    @classmethod
    def validate_jwt_secret_length(cls, value: str) -> str:
        """Проверяет минимальную длину секрета JWT (не менее 32 байт в UTF-8)."""
        if len(value.encode("utf-8")) < 32:
            raise ValueError("JWT_SECRET должен содержать не менее 32 байт в UTF-8")
        return value

    @property
    def cors_origin_list(self) -> list[str]:
        """Возвращает очищенный список разрешённых origin для CORS."""
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Возвращает кэшированный экземпляр настроек приложения."""
    return Settings()
