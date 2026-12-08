# Деплой DreamForge на VPS (Docker + Caddy)

> [!NOTE]
> Инструкция по развёртыванию, миграции Alembic и приёмочной проверке DreamForge (`backend` + SPA `frontend` за Caddy с автоматическим HTTPS) на VPS. Docker-конфигурация предназначена строго для VPS.

## 1. Подготовка внешнего `.env` на VPS

Создайте файл окружения **вне Git-репозитория** (например, `/etc/dreamforge/prod.env` или скопируйте шаблон из [backend/.env.example](../backend/.env.example) в `deploy/.env` — оба варианта игнорируются `.gitignore` и `.dockerignore`, **не коммитьте `.env`**).

Предварительно разместите на хосте VPS файл корневого сертификата Минцифры (`Root + Sub CA`, формат PEM, **строго вне Git**) по пути `/etc/ssl/certs/russian_trusted_root_ca.pem` (либо укажите свой путь в `GIGACHAT_CA_HOST_PATH`).

> [!IMPORTANT]
> Если файл сертификата по пути `GIGACHAT_CA_HOST_PATH` отсутствует на хосте, Docker создаст вместо него пустой каталог при bind-mount, и `backend` упадёт на старте (`validate_gigachat_ca_bundle` требует существующий файл даже при `LLM_PROVIDER=mock`). Для резервного `mock`-стенда без сертификата Минцифры задайте `LLM_PROVIDER=mock` и укажите существующий на хосте файл, например `GIGACHAT_CA_HOST_PATH=/etc/ssl/certs/ca-certificates.crt`.

```bash
# Сгенерируйте уникальный JWT_SECRET (>= 32 байт без заглушек change-me-*)
openssl rand -hex 32
```

Минимальный состав внешнего `.env` для VPS с доменом `<vps-ip>.sslip.io`:

```dotenv
LLM_ENV=prod
LLM_PROVIDER=gigachat
JWT_SECRET=<сгенерированный_секрет_минимум_32_байта>
JWT_EXPIRE_HOURS=24

DREAMFORGE_DOMAIN=<vps-ip>.sslip.io
CADDY_BIND_HOST=0.0.0.0
CORS_ORIGINS=https://<vps-ip>.sslip.io

# Живой GigaChat PERS (обязательно для LLM_PROVIDER=gigachat):
GIGACHAT_AUTH_KEY=<ключ_авторизации_GigaChat_PERS>
GIGACHAT_SCOPE=GIGACHAT_API_PERS
GIGACHAT_MODEL=GigaChat-2-Pro
GIGACHAT_CA_HOST_PATH=/etc/ssl/certs/russian_trusted_root_ca.pem
GIGACHAT_CA_BUNDLE=/etc/ssl/certs/russian_trusted_root_ca.pem

# Обязательно включите на публичном VPS до подключения живой LLM (инвайт и/или домены):
REGISTRATION_INVITE_CODE=<секретный_код_команды>
# REGISTRATION_ALLOWED_EMAIL_DOMAINS=urfu.ru,urfu.me

RATE_LIMIT_ENABLED=true
AUTH_REGISTER_RATE_LIMIT_PER_MIN=10
AUTH_LOGIN_RATE_LIMIT_PER_MIN=20
TRAINER_MESSAGE_RATE_LIMIT_PER_MIN=30

LLM_TURN_DEADLINE_S=60
LLM_QUEUE_WAIT_CAP_S=10.0
LLM_MAX_TOKENS=1500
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
> Порт `8000` у `backend` не публикуется наружу (`expose: ["8000"]`). Весь внешний трафик идёт через `caddy` (`80`/`443`). На VPS при `LLM_ENV=prod` маршруты `/docs`, `/redoc` и `/openapi.json` отключены — для отладки используйте локальный стенд или SSH-туннель на изолированном dev-контуре.

## 2. Резервная копия, миграции Alembic и запуск

> [!IMPORTANT]
> В `LLM_ENV=prod` метод `Base.metadata.create_all()` отключён. Перед каждым обновлением на VPS обязательно делайте онлайн-бэкап SQLite и запускайте `alembic upgrade head` отдельным шагом до старта `backend`.

```bash
set -euo pipefail
ENV_FILE=/etc/dreamforge/prod.env
COMPOSE="docker compose --env-file ${ENV_FILE} -f deploy/docker-compose.yml"
TS=$(date -u +%Y%m%dT%H%M%SZ)

# 0. Preflight-проверка CA-файла на хосте (до сборки и старта, чтобы Docker не создал каталог)
CA_HOST_PATH=$(grep -E '^GIGACHAT_CA_HOST_PATH=' "${ENV_FILE}" | tail -n1 | cut -d= -f2- || true)
CA_HOST_PATH="${CA_HOST_PATH:-/etc/ssl/certs/russian_trusted_root_ca.pem}"
test -f "${CA_HOST_PATH}" || { echo "FAIL: не найден файл CA на хосте: ${CA_HOST_PATH}"; exit 1; }

# 1. Зафиксируйте тег текущего рабочего образа backend и метаданные отката до пересборки
BACKEND_TAG=$($COMPOSE config --images | grep -E '(^|[-_/])backend(:|$)' | head -n1)
test -n "${BACKEND_TAG}"

ROLLBACK_IMAGE=""
if docker image inspect "${BACKEND_TAG}" >/dev/null 2>&1; then
  ROLLBACK_IMAGE="dreamforge-backend:rollback-${TS}"
  docker tag "${BACKEND_TAG}" "${ROLLBACK_IMAGE}"
fi

ROLLBACK_META="${HOME}/.dreamforge-rollback.env"
BACKUP_PATH="/data/dreamforge.backup-${TS}.sqlite"
(
  umask 077
  printf 'ENV_FILE=%q\nTS=%q\nBACKUP_PATH=%q\nBACKEND_TAG=%q\nROLLBACK_IMAGE=%q\n' \
    "${ENV_FILE}" "${TS}" "${BACKUP_PATH}" "${BACKEND_TAG}" "${ROLLBACK_IMAGE}" > "${ROLLBACK_META}"
)

$COMPOSE build

# 2. Остановите запись старого backend, сделайте уникальный UTC-бэкап SQLite и примените миграции (при сбое скрипт прервётся до up)
$COMPOSE stop backend
$COMPOSE run --rm --no-deps -e BACKUP_PATH="${BACKUP_PATH}" backend python -c "
import os, sqlite3
src_p, dst_p = '/data/dreamforge.sqlite', os.environ['BACKUP_PATH']
if os.path.isfile(src_p):
    src, dst = sqlite3.connect(src_p), sqlite3.connect(dst_p)
    src.backup(dst)
    dst.close()
    src.close()
else:
    print('Первый деплой: SQLite ещё не создана, бэкап пропущен')
"

# ТОЛЬКО при разовом переходе существующей БД Stage 1 на Alembic:
# $COMPOSE run --rm --no-deps backend alembic stamp 0001_stage1_baseline

$COMPOSE run --rm --no-deps backend alembic upgrade head
$COMPOSE run --rm --no-deps backend alembic check

# 3. Поднимите сервисы и проверьте статус (выполняется только после успешных upgrade и check)
$COMPOSE up -d
$COMPOSE ps
```

### Откат при сбое миграции

Если `alembic upgrade head` или `alembic check` завершились ошибкой, выполняйте откат в отдельной команде (метаданные берутся из `~/.dreamforge-rollback.env`, поэтому шаг не зависит от переменных прошлой оболочки и останавливается до запуска, если бэкап или прежний образ отсутствуют):

```bash
set -euo pipefail
ROLLBACK_META="${HOME}/.dreamforge-rollback.env"
test -f "${ROLLBACK_META}"
# shellcheck disable=SC1090
source "${ROLLBACK_META}"

: "${ENV_FILE:?Отсутствует ENV_FILE в ${ROLLBACK_META}}"
: "${BACKUP_PATH:?Отсутствует BACKUP_PATH в ${ROLLBACK_META}}"
: "${BACKEND_TAG:?Отсутствует BACKEND_TAG в ${ROLLBACK_META}}"
: "${ROLLBACK_IMAGE:?Нет прежнего образа backend для отката — остановка до запуска нового образа}"

docker image inspect "${ROLLBACK_IMAGE}" >/dev/null 2>&1
COMPOSE="docker compose --env-file ${ENV_FILE} -f deploy/docker-compose.yml"

$COMPOSE stop backend
docker tag "${ROLLBACK_IMAGE}" "${BACKEND_TAG}"
$COMPOSE run --rm --no-deps -e BACKUP_PATH="${BACKUP_PATH}" backend python -c "
import os, sqlite3
b, d = os.environ['BACKUP_PATH'], '/data/dreamforge.sqlite'
assert os.path.isfile(b) and os.path.getsize(b) > 0, f'Бэкап не найден или пуст: {b}'
src, dst = sqlite3.connect(b), sqlite3.connect(d)
src.backup(dst)
dst.close()
src.close()
"
$COMPOSE up -d --no-build backend
$COMPOSE ps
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

# 2. SPA deep link должен отдавать index.html с Cache-Control: no-cache и CSP/HSTS
curl -sSI "https://${DOMAIN}/projects/demo-check" | grep -iE "HTTP/|cache-control|content-security-policy|strict-transport-security|x-frame-options"

# 3. Отсутствующий ассет под /assets/* должен возвращать 404 (без immutable на 404!)
curl -sS -o /dev/null -w "%{http_code}\n" "https://${DOMAIN}/assets/missing-check.js"

# 4. Отсутствующий API-маршрут должен возвращать JSON 404 от FastAPI
curl -i -sS "https://${DOMAIN}/api/v1/missing"

# 5. /docs, /redoc и /openapi.json отключены при LLM_ENV=prod (внутри контейнера backend -> 404; Caddy отдаёт SPA HTML, а не OpenAPI JSON)
for p in /docs /redoc /openapi.json; do
  $COMPOSE exec -T backend python -c "import urllib.request, urllib.error;
try:
  urllib.request.urlopen('http://127.0.0.1:8000${p}'); raise SystemExit(f'FAIL {p} exposed')
except urllib.error.HTTPError as e:
  assert e.code == 404, e.code; print('OK 404:', '${p}')"
done

# 6. Персистентность контрольных данных после --force-recreate (login + проверка проектов, а не только /health!)
$COMPOSE up -d --force-recreate backend
curl -fsS "https://${DOMAIN}/api/v1/health"
TOKEN=$(curl -fsS -X POST "https://${DOMAIN}/api/v1/auth/login" -H "Content-Type: application/json" -d '{"email":"<control_email>","password":"<control_password>"}' | python3 -c "import sys, json; print(json.load(sys.stdin)['access_token'])")
curl -fsS -H "Authorization: Bearer ${TOKEN}" "https://${DOMAIN}/api/v1/projects"

# 7. Нагрузочные прогоны (с --invite-code и при необходимости --email-domain для allowlist):
python3 backend/scripts/load_test_3_accounts.py --base-url "https://${DOMAIN}" --accounts 3 --invite-code "${REGISTRATION_INVITE_CODE:-}" --email-domain "urfu.ru"
python3 backend/scripts/load_test_3_accounts.py --base-url "https://${DOMAIN}" --accounts 7 --mode general --shared-project --invite-code "${REGISTRATION_INVITE_CODE:-}" --email-domain "urfu.ru"
```
