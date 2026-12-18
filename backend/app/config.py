"""Конфигурация приложения через переменные окружения."""

import json
import re
from functools import lru_cache
from pathlib import Path
from typing import Any, Literal, Self

from pydantic import BaseModel, Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

_ENV_FILE = Path(__file__).resolve().parents[1] / ".env"
_FORBIDDEN_SECRET_PREFIXES = ("change-me", "replace-me", "placeholder", "changeme")
_GIGACHAT_MODEL_RE = re.compile(r"^[A-Za-z0-9._:-]{1,64}$")
_LLM_MODEL_RE = re.compile(r"^[A-Za-z0-9._:/-]{1,128}$")
_PROVIDER_ID_RE = re.compile(r"^[a-z0-9_-]{1,32}$")
_BUILTIN_PROVIDERS = frozenset({"mock", "gigachat", "cloudru", "openrouter"})
_BUILD_SHA_RE = re.compile(r"^[A-Za-z0-9._-]{1,64}$")
GIGACHAT_PRO_MODEL = "GigaChat-3-Ultra"
DEFAULT_CLOUDRU_MODEL = "GigaChat/GigaChat-4-708B-A41"
DEFAULT_OPENROUTER_MODEL = "openrouter/free"


class ExtraLLMProviderConfig(BaseModel):
    """Описание дополнительного OpenAI-совместимого провайдера из LLM_EXTRA_PROVIDERS_JSON."""

    id: str = Field(min_length=1, max_length=32)
    base_url: str = Field(min_length=1, max_length=512)
    api_key: SecretStr
    model: str = Field(min_length=1, max_length=128)
    max_concurrency: int = Field(default=4, ge=1, le=32)
    headers: dict[str, str] = Field(default_factory=dict)

    @field_validator("id")
    @classmethod
    def validate_provider_id(cls, value: str) -> str:
        """Проверяет безопасный идентификатор провайдера и запрещает перезапись встроенных."""
        cleaned = value.strip().lower()
        if not _PROVIDER_ID_RE.fullmatch(cleaned):
            raise ValueError("id провайдера должен содержать только a-z, 0-9, '-' или '_'")
        if cleaned in _BUILTIN_PROVIDERS:
            raise ValueError(f"Идентификатор '{cleaned}' зарезервирован встроенным провайдером")
        return cleaned

    @field_validator("base_url")
    @classmethod
    def validate_base_url(cls, value: str) -> str:
        """Нормализует base_url дополнительного провайдера."""
        cleaned = value.strip().rstrip("/")
        if not cleaned.startswith(("https://", "http://")):
            raise ValueError("base_url провайдера должен начинаться с http:// или https://")
        return cleaned

    @field_validator("model")
    @classmethod
    def validate_model(cls, value: str) -> str:
        """Проверяет идентификатор модели дополнительного провайдера."""
        cleaned = value.strip()
        if not _LLM_MODEL_RE.fullmatch(cleaned):
            raise ValueError("model провайдера содержит недопустимые символы")
        return cleaned

    @field_validator("api_key")
    @classmethod
    def validate_api_key(cls, value: SecretStr) -> SecretStr:
        """Запрещает пустой API-ключ для дополнительного провайдера."""
        if not value.get_secret_value().strip():
            raise ValueError("api_key дополнительного провайдера не может быть пустым")
        return value


class Settings(BaseSettings):
    """Настройки DreamForge backend, загружаемые из окружения и файла backend/.env."""

    model_config = SettingsConfigDict(
        env_file=_ENV_FILE,
        env_file_encoding="utf-8",
        extra="ignore",
        hide_input_in_errors=True,
    )

    llm_env: Literal["dev", "prod"] = "dev"
    llm_provider: str = Field(default="mock", min_length=1, max_length=32)
    llm_provider_chain: str | None = Field(default=None, max_length=512)
    app_build_sha: str = Field(default="dev", min_length=1, max_length=64)
    llm_turn_deadline_s: int = Field(default=60, ge=5, le=300)
    llm_queue_wait_cap_s: float = Field(default=10.0, gt=0.0, le=60.0)
    llm_max_tokens: int = Field(default=2200, ge=128, le=8192)

    cloudru_api_key: SecretStr | None = None
    cloudru_base_url: str = Field(
        default="https://foundation-models.api.cloud.ru/v1",
        min_length=1,
        max_length=512,
    )
    cloudru_model: str = Field(default=DEFAULT_CLOUDRU_MODEL, min_length=1, max_length=128)
    cloudru_max_concurrency: int = Field(default=4, ge=1, le=32)

    openrouter_api_key: SecretStr | None = None
    openrouter_base_url: str = Field(
        default="https://openrouter.ai/api/v1",
        min_length=1,
        max_length=512,
    )
    openrouter_model: str = Field(default=DEFAULT_OPENROUTER_MODEL, min_length=1, max_length=128)
    openrouter_site_url: str | None = Field(default=None, max_length=512)
    openrouter_app_title: str = Field(default="DreamForge", min_length=1, max_length=128)
    openrouter_max_concurrency: int = Field(default=4, ge=1, le=32)

    llm_extra_providers_json: SecretStr | None = None

    gigachat_auth_key: str | None = Field(default=None, max_length=2048)
    gigachat_scope: str = Field(default="GIGACHAT_API_PERS", min_length=1, max_length=128)
    gigachat_model: str = Field(default=GIGACHAT_PRO_MODEL, min_length=1, max_length=64)
    gigachat_oauth_url: str = Field(
        default="https://ngw.devices.sberbank.ru:9443/api/v2/oauth",
        min_length=1,
        max_length=512,
    )
    gigachat_base_url: str = Field(
        default="https://api.giga.chat/v1",
        min_length=1,
        max_length=512,
    )
    gigachat_ca_bundle: str | None = Field(default=None, max_length=1024)
    gigachat_verify_ssl: bool = True
    gigachat_cancel_cooldown_sec: float = Field(default=2.0, ge=0.0, le=30.0)
    gigachat_use_json_schema: bool = False

    database_url: str = "sqlite+aiosqlite:///./dreamforge.sqlite"
    jwt_secret: str
    jwt_expire_hours: int = Field(default=24, ge=1, le=720)
    resend_api_key: SecretStr | None = None
    resend_from_email: str | None = Field(default=None, max_length=320)

    @property
    def email_codes_enabled(self) -> bool:
        return bool(self.resend_api_key and self.resend_from_email)

    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"
    stale_run_seconds: int = Field(default=75, ge=10, le=3600)
    max_body_size_bytes: int = Field(default=1048576, ge=64, le=10485760)

    auth_argon2_max_concurrency: int = Field(default=1, ge=1, le=16)
    auth_argon2_wait_timeout_s: float = Field(default=2.0, gt=0.0, le=30.0)
    registration_invite_code: str | None = Field(default=None, max_length=128)
    registration_allowed_email_domains: str = ""
    admin_user_ids: str = ""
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
    max_backlog_items_per_project: int = Field(default=200, ge=1, le=5000)
    max_sprints_per_project: int = Field(default=50, ge=1, le=1000)
    max_team_reviews_per_project: int = Field(default=100, ge=1, le=2000)
    log_format: Literal["text", "json"] = "text"

    @field_validator("app_build_sha", mode="before")
    @classmethod
    def normalize_app_build_sha(cls, value: Any) -> Any:
        """Нормализует пустой APP_BUILD_SHA в 'dev' и проверяет безопасный формат SHA."""
        if value is None:
            return "dev"
        if isinstance(value, str):
            stripped = value.strip()
            if not stripped:
                return "dev"
            if not _BUILD_SHA_RE.fullmatch(stripped):
                raise ValueError("APP_BUILD_SHA содержит недопустимые символы")
            return stripped
        return value

    @field_validator(
        "llm_provider_chain",
        "cloudru_api_key",
        "openrouter_api_key",
        "openrouter_site_url",
        "llm_extra_providers_json",
        "daily_turn_limit_per_user",
        "daily_turn_limit_global",
        "registration_invite_code",
        "gigachat_auth_key",
        "gigachat_ca_bundle",
        "resend_api_key",
        "resend_from_email",
        mode="before",
    )
    @classmethod
    def empty_str_to_none(cls, value: Any) -> Any:
        """Преобразует пустую или пробельную строку из env в None для отключения настройки."""
        if isinstance(value, str):
            stripped = value.strip()
            return stripped if stripped else None
        return value

    @field_validator("llm_provider")
    @classmethod
    def normalize_llm_provider(cls, value: str) -> str:
        """Нормализует идентификатор основного провайдера к нижнему регистру."""
        cleaned = value.strip().lower()
        if not _PROVIDER_ID_RE.fullmatch(cleaned):
            raise ValueError("LLM_PROVIDER содержит недопустимые символы")
        return cleaned

    @field_validator("gigachat_auth_key", mode="before")
    @classmethod
    def normalize_gigachat_auth_key(cls, value: Any) -> Any:
        """Счищает опциональный префикс 'Basic ' у ключа авторизации GigaChat."""
        if not isinstance(value, str):
            return value
        stripped = value.strip()
        if not stripped:
            return None
        lowered = stripped.lower()
        if lowered == "basic":
            return None
        if lowered.startswith(("basic ", "basic\t")):
            cleaned = stripped[5:].strip()
            return cleaned if cleaned else None
        return stripped

    @field_validator("gigachat_ca_bundle")
    @classmethod
    def validate_gigachat_ca_bundle(cls, value: str | None) -> str | None:
        """Проверяет существование и доступность файла корневого сертификата GigaChat."""
        if value is None:
            return None
        path = Path(value)
        if not path.is_file():
            raise ValueError("GIGACHAT_CA_BUNDLE должен указывать на существующий файл")
        try:
            with path.open("rb"):
                pass
        except OSError as exc:
            raise ValueError("GIGACHAT_CA_BUNDLE недоступен для чтения") from exc
        return value

    @field_validator(
        "gigachat_oauth_url",
        "gigachat_base_url",
        "cloudru_base_url",
        "openrouter_base_url",
    )
    @classmethod
    def validate_provider_urls(cls, value: str) -> str:
        """Нормализует URL провайдеров и проверяет допустимую схему http/https."""
        cleaned = value.strip().rstrip("/")
        if not cleaned.startswith(("https://", "http://")):
            raise ValueError("URL провайдера LLM должен начинаться с http:// или https://")
        return cleaned

    @field_validator("gigachat_model")
    @classmethod
    def validate_gigachat_model(cls, value: str) -> str:
        """Проверяет формат идентификатора модели GigaChat."""
        cleaned = value.strip()
        if not _GIGACHAT_MODEL_RE.fullmatch(cleaned):
            raise ValueError("GIGACHAT_MODEL содержит недопустимые символы")
        return cleaned

    @field_validator("cloudru_model", "openrouter_model")
    @classmethod
    def validate_external_llm_model(cls, value: str) -> str:
        """Проверяет формат идентификатора модели Cloud.ru / OpenRouter."""
        cleaned = value.strip()
        if not _LLM_MODEL_RE.fullmatch(cleaned):
            raise ValueError("Идентификатор модели LLM содержит недопустимые символы")
        return cleaned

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

    @model_validator(mode="after")
    def validate_resend_config(self) -> Self:
        if bool(self.resend_api_key) != bool(self.resend_from_email):
            raise ValueError("Для отправки почты задайте RESEND_API_KEY и RESEND_FROM_EMAIL")
        return self

    @model_validator(mode="after")
    def validate_provider_chain_and_prod_security(self) -> Self:
        """Проверяет корректность цепочки провайдеров, JSON-расширений и TLS/ключей в prod."""
        extra_map = self.extra_llm_providers
        chain = self.resolved_provider_chain
        if not chain:
            raise ValueError("Цепочка ИИ-провайдеров не может быть пустой")
        known = _BUILTIN_PROVIDERS | set(extra_map)
        unknown = [item for item in chain if item not in known]
        if unknown:
            raise ValueError(f"Неизвестные ИИ-провайдеры в конфигурации: {', '.join(unknown)}")

        if self.llm_env == "prod":
            if not self.gigachat_verify_ssl:
                raise ValueError("GIGACHAT_VERIFY_SSL=false запрещён при LLM_ENV=prod")
            if not (
                self.gigachat_oauth_url.startswith("https://")
                and self.gigachat_base_url.startswith("https://")
            ):
                raise ValueError("URL GigaChat обязаны использовать https:// при LLM_ENV=prod")
            for provider_id in chain:
                if provider_id == "gigachat":
                    if self.gigachat_auth_key is None:
                        raise ValueError("Для GigaChat в production требуется GIGACHAT_AUTH_KEY")
                elif provider_id == "cloudru":
                    if (
                        self.cloudru_api_key is None
                        or not self.cloudru_api_key.get_secret_value().strip()
                    ):
                        raise ValueError("Для Cloud.ru в production требуется CLOUDRU_API_KEY")
                    if not self.cloudru_base_url.startswith("https://"):
                        raise ValueError(
                            "CLOUDRU_BASE_URL обязан использовать https:// при LLM_ENV=prod"
                        )
                elif provider_id == "openrouter":
                    if (
                        self.openrouter_api_key is None
                        or not self.openrouter_api_key.get_secret_value().strip()
                    ):
                        raise ValueError("Для OpenRouter в production требуется OPENROUTER_API_KEY")
                    if not self.openrouter_base_url.startswith("https://"):
                        raise ValueError(
                            "OPENROUTER_BASE_URL обязан использовать https:// при LLM_ENV=prod"
                        )
                elif provider_id in extra_map:
                    extra_cfg = extra_map[provider_id]
                    if not extra_cfg.base_url.startswith("https://"):
                        raise ValueError(
                            f"base_url провайдера '{provider_id}' обязан использовать https://"
                        )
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

    @property
    def extra_llm_providers(self) -> dict[str, ExtraLLMProviderConfig]:
        """Разбирает и валидирует дополнительных OpenAI-совместимых провайдеров из JSON."""
        if self.llm_extra_providers_json is None:
            return {}
        raw = self.llm_extra_providers_json.get_secret_value().strip()
        if not raw:
            return {}
        try:
            loaded = json.loads(raw)
        except json.JSONDecodeError as exc:
            raise ValueError("LLM_EXTRA_PROVIDERS_JSON должен содержать валидный JSON") from exc
        if not isinstance(loaded, list):
            raise ValueError("LLM_EXTRA_PROVIDERS_JSON должен быть JSON-массивом объектов")
        result: dict[str, ExtraLLMProviderConfig] = {}
        for item in loaded:
            cfg = ExtraLLMProviderConfig.model_validate(item)
            if cfg.id in result:
                raise ValueError(f"Дублируется id дополнительного провайдера: '{cfg.id}'")
            result[cfg.id] = cfg
        return result

    @property
    def resolved_provider_chain(self) -> tuple[str, ...]:
        """Возвращает упорядоченную без дублей цепочку провайдеров (fallback -> llm_provider)."""
        if self.llm_provider_chain:
            items: list[str] = []
            for raw_item in self.llm_provider_chain.split(","):
                cleaned = raw_item.strip().lower()
                if not cleaned:
                    continue
                if not _PROVIDER_ID_RE.fullmatch(cleaned):
                    raise ValueError(f"Некорректный идентификатор провайдера: '{cleaned}'")
                if cleaned not in items:
                    items.append(cleaned)
            if not items:
                raise ValueError("LLM_PROVIDER_CHAIN не содержит ни одного провайдера")
            return tuple(items)
        return (self.llm_provider,)

    @property
    def primary_llm_provider(self) -> str:
        """Возвращает имя первого (основного) провайдера в активной иерархии."""
        return self.resolved_provider_chain[0]

    @property
    def active_llm_model(self) -> str:
        """Возвращает активный идентификатор модели основного ИИ-провайдера без утечки секретов."""
        primary = self.primary_llm_provider
        if primary == "mock":
            return "mock"
        if primary == "gigachat":
            return self.gigachat_model
        if primary == "cloudru":
            return self.cloudru_model
        if primary == "openrouter":
            return self.openrouter_model
        extra_cfg = self.extra_llm_providers.get(primary)
        if extra_cfg is not None:
            return extra_cfg.model
        return self.gigachat_model

    @property
    def admin_user_id_set(self) -> frozenset[str]:
        return frozenset(value.strip() for value in self.admin_user_ids.split(",") if value.strip())


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Возвращает кэшированный экземпляр настроек приложения."""
    return Settings(gigachat_model=GIGACHAT_PRO_MODEL)  # type: ignore[call-arg]
