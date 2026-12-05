"""Конфигурация приложения через переменные окружения."""

from functools import lru_cache
from pathlib import Path
from typing import Any, Literal, Self

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

_ENV_FILE = Path(__file__).resolve().parents[1] / ".env"
_FORBIDDEN_SECRET_PREFIXES = ("change-me", "replace-me", "placeholder", "changeme")


class Settings(BaseSettings):
    """Настройки DreamForge backend, загружаемые из окружения и файла backend/.env."""

    model_config = SettingsConfigDict(
        env_file=_ENV_FILE,
        env_file_encoding="utf-8",
        extra="ignore",
        hide_input_in_errors=True,
    )

    llm_env: Literal["dev", "prod"] = "dev"
    llm_provider: Literal["mock", "gigachat"] = "mock"
    llm_turn_deadline_s: int = Field(default=60, ge=5, le=300)
    llm_queue_wait_cap_s: float = Field(default=10.0, gt=0.0, le=60.0)

    database_url: str = "sqlite+aiosqlite:///./dreamforge.sqlite"
    jwt_secret: str
    jwt_expire_hours: int = Field(default=24, ge=1, le=720)

    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"
    stale_run_seconds: int = Field(default=75, ge=10, le=3600)
    max_body_size_bytes: int = Field(default=1048576, ge=64, le=10485760)

    auth_argon2_max_concurrency: int = Field(default=1, ge=1, le=16)
    auth_argon2_wait_timeout_s: float = Field(default=2.0, gt=0.0, le=30.0)
    registration_invite_code: str | None = Field(default=None, max_length=128)
    registration_allowed_email_domains: str = ""
    rate_limit_enabled: bool = True
    auth_register_rate_limit_per_min: int = Field(default=30, ge=1, le=10000)
    auth_login_rate_limit_per_min: int = Field(default=60, ge=1, le=10000)
    trainer_message_rate_limit_per_min: int = Field(default=60, ge=1, le=10000)
    auth_login_backoff_threshold: int = Field(default=5, ge=1, le=100)

    daily_turn_limit_per_user: int | None = Field(default=100, ge=1, le=100000)
    daily_turn_limit_global: int | None = Field(default=500, ge=1, le=1000000)
    llm_max_material_chars_per_source: int = Field(default=8000, ge=500, le=100000)
    llm_max_total_material_chars: int = Field(default=32000, ge=1000, le=200000)
    max_projects_per_user: int = Field(default=20, ge=1, le=1000)
    max_materials_per_project: int = Field(default=100, ge=1, le=10000)
    max_dialogs_per_project: int = Field(default=100, ge=1, le=10000)
    log_format: Literal["text", "json"] = "text"

    @field_validator(
        "daily_turn_limit_per_user",
        "daily_turn_limit_global",
        "registration_invite_code",
        mode="before",
    )
    @classmethod
    def empty_str_to_none(cls, value: Any) -> Any:
        """Преобразует пустую или пробельную строку из env в None для отключения настройки."""
        if isinstance(value, str):
            stripped = value.strip()
            return stripped if stripped else None
        return value

    @field_validator("cors_origins")
    @classmethod
    def validate_cors_origins(cls, value: str) -> str:
        """Запрещает wildcard '*' при allow_credentials=True для защиты от отражения Origin."""
        origins = [origin.strip() for origin in value.split(",") if origin.strip()]
        if "*" in origins:
            raise ValueError("CORS_ORIGINS не должен содержать '*' при allow_credentials=True")
        return value

    @model_validator(mode="after")
    def validate_stale_run_exceeds_deadline(self) -> Self:
        """Гарантирует, что reaper не затронет активную генерацию в пределах дедлайна."""
        if self.stale_run_seconds <= self.llm_turn_deadline_s:
            raise ValueError("STALE_RUN_SECONDS должен быть строго больше LLM_TURN_DEADLINE_S")
        return self

    @field_validator("jwt_secret")
    @classmethod
    def validate_jwt_secret_length(cls, value: str) -> str:
        """Проверяет минимальную длину секрета JWT (>= 32 байт) и запрещает заглушки."""
        stripped = value.strip()
        lowered = stripped.lower()
        if any(lowered.startswith(prefix) for prefix in _FORBIDDEN_SECRET_PREFIXES):
            raise ValueError("JWT_SECRET не должен использовать небезопасную заглушку")
        if len(stripped.encode("utf-8")) < 32:
            raise ValueError("JWT_SECRET должен содержать не менее 32 байт в UTF-8")
        return stripped

    @property
    def cors_origin_list(self) -> list[str]:
        """Возвращает очищенный список разрешённых origin для CORS."""
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    @property
    def allowed_email_domain_set(self) -> frozenset[str]:
        """Возвращает множество разрешённых доменов email для регистрации (в нижнем регистре)."""
        domains: set[str] = set()
        for raw_domain in self.registration_allowed_email_domains.split(","):
            cleaned = raw_domain.strip().lower().lstrip("@")
            if cleaned:
                domains.add(cleaned)
        return frozenset(domains)


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Возвращает кэшированный экземпляр настроек приложения."""
    return Settings()  # type: ignore[call-arg]
