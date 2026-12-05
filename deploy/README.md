# Деплой DreamForge на VPS (Docker + Caddy)

> [!NOTE]
> Инструкция по развёртыванию и приёмочной проверке DreamForge (`backend` + SPA `frontend` за Caddy с автоматическим HTTPS) на VPS. Docker-конфигурация предназначена строго для VPS.

## 1. Подготовка внешнего `.env` на VPS

Создайте файл окружения **вне Git-репозитория** (например, `/etc/dreamforge/prod.env` или скопируйте шаблон из [backend/.env.example](../backend/.env.example) в `deploy/.env` — оба варианта игнорируются `.gitignore` и `.dockerignore`, **не коммитьте `.env`**):

```bash
# Сгенерируйте уникальный JWT_SECRET (>= 32 байт без заглушек change-me-*)
openssl rand -hex 32
```

Минимальный состав внешнего `.env` для VPS с доменом `<vps-ip>.sslip.io`:

```dotenv
LLM_ENV=prod
LLM_PROVIDER=mock
JWT_SECRET=<сгенерированный_секрет_минимум_32_байта>
JWT_EXPIRE_HOURS=24

DREAMFORGE_DOMAIN=<vps-ip>.sslip.io
CADDY_BIND_HOST=0.0.0.0
CORS_ORIGINS=https://<vps-ip>.sslip.io

LLM_TURN_DEADLINE_S=60
STALE_RUN_SECONDS=75
MAX_BODY_SIZE_BYTES=1048576
AUTH_ARGON2_MAX_CONCURRENCY=1
AUTH_ARGON2_WAIT_TIMEOUT_S=2.0
DAILY_TURN_LIMIT_PER_USER=100
DAILY_TURN_LIMIT_GLOBAL=500
LOG_FORMAT=json
FORWARDED_ALLOW_IPS=172.28.0.10,127.0.0.1
```

> [!WARNING]
> Порт `8000` у `backend` не публикуется наружу (`expose: ["8000"]`). Весь внешний трафик идёт через `caddy` (`80`/`443`). На VPS должны быть открыты TCP-порты `80` (ACME HTTP-01 + редирект) и `443` (HTTPS).

## 2. Сборка и запуск

> [!IMPORTANT]
> После подключения **Alembic** в Волне 1 (`6–7.12`) production-деплой на VPS обязан делать резервную копию SQLite и запускать миграцию (`alembic upgrade head`) **отдельным шагом до старта `backend`** — `create_all()` не управляет схемой БД на проде.

Из корня репозитория на VPS, передав внешний `.env` через `--env-file`:

```bash
docker compose --env-file /etc/dreamforge/prod.env -f deploy/docker-compose.yml up -d --build
docker compose --env-file /etc/dreamforge/prod.env -f deploy/docker-compose.yml ps
```

### Опционально: демо-данные только на тестовом стенде

Модуль `app.seed` блокирует выполнение при `LLM_ENV=prod`. На изолированном тестовом стенде (`LLM_ENV=dev`) можно наполнить БД демо-проектом «Сканер подписок» и материалом `M01`:

```bash
docker compose --env-file /etc/dreamforge/prod.env -f deploy/docker-compose.yml exec -e LLM_ENV=dev backend python -m app.seed
```

## 3. Верификация после деплоя

Подставьте свой домен `DOMAIN=<vps-ip>.sslip.io`:

```bash
DOMAIN=<vps-ip>.sslip.io

# 1. HTTPS и healthcheck API (ожидается 200 OK и JSON {"status":"ok",...})
curl -fsS "https://${DOMAIN}/api/v1/health"

# 2. SPA deep link должен отдавать index.html с Cache-Control: no-cache
curl -sSI "https://${DOMAIN}/projects/demo-check" | grep -iE "HTTP/|cache-control|x-frame-options|x-content-type-options"

# 3. Отсутствующий ассет под /assets/* должен возвращать 404 (не index.html)
curl -sS -o /dev/null -w "%{http_code}\n" "https://${DOMAIN}/assets/missing-check.js"

# 4. Отсутствующий API-маршрут должен возвращать JSON 404 от FastAPI
curl -i -sS "https://${DOMAIN}/api/v1/missing"

# 5. Персистентность SQLite WAL при пересоздании контейнера backend
docker compose --env-file /etc/dreamforge/prod.env -f deploy/docker-compose.yml up -d --force-recreate backend
curl -fsS "https://${DOMAIN}/api/v1/health"

# 6. Нагрузочные прогоны: smoke 3 аккаунтов, 1 команда (7 аккаунтов) и стресс-тест 15–21 аккаунтов (до 9.12)
python3 backend/scripts/load_test_3_accounts.py --base-url "https://${DOMAIN}" --accounts 3
python3 backend/scripts/load_test_3_accounts.py --base-url "https://${DOMAIN}" --accounts 7
```
