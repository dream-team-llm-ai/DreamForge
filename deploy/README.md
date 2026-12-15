# Деплой DreamForge на VPS (Docker + Caddy)

> [!NOTE]
> Инструкция по развёртыванию, миграции Alembic и приёмочной проверке DreamForge (`backend` + SPA `frontend` за Caddy с автоматическим HTTPS) на VPS. Docker-конфигурация предназначена строго для VPS.

## 1. Подготовка внешнего `.env` на VPS

Создайте файл окружения **вне Git-репозитория** (например, `/etc/dreamforge/prod.env` или скопируйте шаблон из [backend/.env.example](../backend/.env.example) в `deploy/.env` — оба варианта игнорируются `.gitignore` и `.dockerignore`, **не коммитьте `.env`**).

Предварительно разместите на хосте VPS файл корневого сертификата Минцифры (`Root + Sub CA`, формат PEM, **строго вне Git**) по пути `/etc/ssl/certs/russian_trusted_root_ca.pem` (либо укажите свой путь в `GIGACHAT_CA_HOST_PATH`).

> [!IMPORTANT]
> Если путь `GIGACHAT_CA_HOST_PATH` отсутствует, Compose прервёт запуск. Для резервного `mock`-стенда без сертификата Минцифры задайте `LLM_PROVIDER=mock` и укажите существующий на хосте файл, например `GIGACHAT_CA_HOST_PATH=/etc/ssl/certs/ca-certificates.crt`.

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
GIGACHAT_CA_HOST_PATH=/etc/ssl/certs/russian_trusted_root_ca.pem
GIGACHAT_CA_BUNDLE=/etc/ssl/certs/russian_trusted_root_ca.pem

# Задайте инвайт до публичного запуска. Allowlist проверяет домен адреса.
REGISTRATION_INVITE_CODE=<секретный_код_команды>
# REGISTRATION_ALLOWED_EMAIL_DOMAINS=urfu.ru,urfu.me
# После регистрации доверенного аккаунта укажите его UUID из GET /api/v1/auth/me.
# ADMIN_USER_IDS=uuid1,uuid2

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

# Опционально: отображаемый организатор и контакт учебного пилота на страницах /terms, /privacy, /consent
# VITE_OPERATOR_NAME="Команда учебного проекта DreamForge (УрФУ, ИРИТ-РТФ)"
# VITE_OPERATOR_CONTACT="через куратора учебного пилота УрФУ (справка по сервису — /faq)"
# Опционально: публичный HTTPS-URL для og:image, Sitemap и sitemap.xml (по умолчанию берётся из DREAMFORGE_DOMAIN)
# VITE_SITE_URL=https://<vps-ip>.sslip.io
```

> [!WARNING]
> Порт `8000` у `backend` не публикуется наружу (`expose: ["8000"]`). Весь внешний трафик идёт через `caddy` (`80`/`443`). Приложение и Compose фиксируют `GigaChat-2-Pro`. При `LLM_ENV=prod` и `LLM_PROVIDER=gigachat` без ключа `GIGACHAT_AUTH_KEY` backend не запустится. Маршруты `/docs`, `/redoc` и `/openapi.json` отключены в production. В `deploy/Caddyfile` сниппет `(security_headers)` (`object-src 'none'`, `Permissions-Policy`, `X-Frame-Options: DENY`) применяется как к обычным ответам, так и к страницам/JSON ошибок `413`/`5xx`, а ответы `/api/*` всегда отдаются с `Cache-Control: no-store`.

## 2. Резервная копия, миграции Alembic и запуск

> [!IMPORTANT]
> В `LLM_ENV=prod` метод `Base.metadata.create_all()` отключён. Перед каждым обновлением на VPS обязательно делайте онлайн-бэкап SQLite и запускайте `alembic upgrade head` отдельным шагом до старта `backend`.

```bash
set -euo pipefail
ENV_FILE=/etc/dreamforge/prod.env
COMPOSE="docker compose --env-file ${ENV_FILE} -f deploy/docker-compose.yml"
TS=$(date -u +%Y%m%dT%H%M%SZ)

# 0. Проверка Compose и CA-файла перед сборкой и остановкой рабочего backend
$COMPOSE config --quiet
CA_HOST_PATH=$(grep -E '^GIGACHAT_CA_HOST_PATH=' "${ENV_FILE}" | tail -n1 | cut -d= -f2- || true)
CA_HOST_PATH="${CA_HOST_PATH:-/etc/ssl/certs/russian_trusted_root_ca.pem}"
test -f "${CA_HOST_PATH}" || { echo "FAIL: не найден файл CA на хосте: ${CA_HOST_PATH}"; exit 1; }

# 1. Зафиксируйте образы текущих контейнеров и метаданные отката до пересборки
BACKEND_TAG=$($COMPOSE config --images | grep -E '(^|[-_/])backend(:|$)' | head -n1)
CADDY_TAG=$($COMPOSE config --images | grep -E '(^|[-_/])caddy(:|$)' | head -n1)
test -n "${BACKEND_TAG}" && test -n "${CADDY_TAG}"
BACKEND_CONTAINER=$($COMPOSE ps -q backend)
CADDY_CONTAINER=$($COMPOSE ps -q caddy)
ROLLBACK_BACKEND=""
ROLLBACK_CADDY=""
if [ -n "${BACKEND_CONTAINER}" ] || [ -n "${CADDY_CONTAINER}" ]; then
  # Частично работающий стенд сначала приведите к известной совместимой версии.
  test -n "${BACKEND_CONTAINER}" && test -n "${CADDY_CONTAINER}"
  ROLLBACK_BACKEND="dreamforge-backend:rollback-${TS}"
  ROLLBACK_CADDY="dreamforge-caddy:rollback-${TS}"
  docker tag "$(docker inspect --format '{{.Image}}' "${BACKEND_CONTAINER}")" "${ROLLBACK_BACKEND}"
  docker tag "$(docker inspect --format '{{.Image}}' "${CADDY_CONTAINER}")" "${ROLLBACK_CADDY}"
fi

ROLLBACK_META="${HOME}/.dreamforge-rollback.env"
BACKUP_PATH="/data/dreamforge.backup-${TS}.sqlite"
(
  umask 077
  printf 'ENV_FILE=%q\nTS=%q\nBACKUP_PATH=%q\nBACKEND_TAG=%q\nCADDY_TAG=%q\nROLLBACK_BACKEND=%q\nROLLBACK_CADDY=%q\n' \
    "${ENV_FILE}" "${TS}" "${BACKUP_PATH}" "${BACKEND_TAG}" "${CADDY_TAG}" \
    "${ROLLBACK_BACKEND}" "${ROLLBACK_CADDY}" > "${ROLLBACK_META}"
)

# Caddyfile и статика SPA входят в один образ caddy.
BUILD_SHA=$(git rev-parse --short HEAD) $COMPOSE build
CADDY_DOMAIN=$($COMPOSE config --format json caddy | python3 -c \
  'import json, sys; print(json.load(sys.stdin)["services"]["caddy"]["environment"]["DREAMFORGE_DOMAIN"])')
docker run --rm --network none -e "DREAMFORGE_DOMAIN=${CADDY_DOMAIN}" "${CADDY_TAG}" \
  caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile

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
$COMPOSE up --wait --wait-timeout 120
$COMPOSE ps
```

### Откат при сбое миграции или релиза

Если миграция или приёмка релиза завершилась ошибкой, используйте метаданные `~/.dreamforge-rollback.env`. Для полного отката нужны резервная копия и оба прежних образа. Сначала остановите запись и сохраните отдельную копию текущей БД. Если после снимка уже поступили изменения, согласуйте их сохранение до восстановления. Сверяйте и переносите изменения через совместимый API после проверки на копии. Запросы на удаление аккаунтов повторно примените до открытия доступа. Если изменения нельзя перенести безопасно, сохраните текущую БД и подготовьте исправление поверх неё.

```bash
set -euo pipefail
ROLLBACK_META="${HOME}/.dreamforge-rollback.env"
test -f "${ROLLBACK_META}"
# shellcheck disable=SC1090
source "${ROLLBACK_META}"

: "${ENV_FILE:?Отсутствует ENV_FILE в ${ROLLBACK_META}}"
: "${BACKUP_PATH:?Отсутствует BACKUP_PATH в ${ROLLBACK_META}}"
: "${BACKEND_TAG:?Отсутствует BACKEND_TAG в ${ROLLBACK_META}}"
: "${CADDY_TAG:?Отсутствует CADDY_TAG в ${ROLLBACK_META}}"
: "${ROLLBACK_BACKEND:?Нет прежнего образа backend}"
: "${ROLLBACK_CADDY:?Нет прежнего образа Caddy и интерфейса}"

docker image inspect "${ROLLBACK_BACKEND}" "${ROLLBACK_CADDY}" >/dev/null
COMPOSE="docker compose --env-file ${ENV_FILE} -f deploy/docker-compose.yml"

$COMPOSE stop backend
BEFORE_RESTORE="/data/dreamforge.before-restore-$(date -u +%Y%m%dT%H%M%SZ).sqlite"
$COMPOSE run --rm --no-deps -e BACKUP_PATH="${BACKUP_PATH}" -e BEFORE_RESTORE="${BEFORE_RESTORE}" backend python -c "
import os, sqlite3
b, d = os.environ['BACKUP_PATH'], '/data/dreamforge.sqlite'
assert os.path.isfile(b) and os.path.getsize(b) > 0, f'Бэкап не найден или пуст: {b}'
assert not os.path.exists(os.environ['BEFORE_RESTORE']), 'Копия перед откатом уже существует'
with sqlite3.connect(f'file:{b}?mode=ro', uri=True) as src:
    assert src.execute('PRAGMA quick_check').fetchall() == [('ok',)], f'Бэкап повреждён: {b}'
    assert not src.execute('PRAGMA foreign_key_check').fetchall(), 'Нарушены внешние ключи'
    with sqlite3.connect(d) as dst:
        with sqlite3.connect(os.environ['BEFORE_RESTORE']) as before:
            dst.backup(before)
        src.backup(dst)
"
printf 'Копия данных перед откатом: %s\n' "${BEFORE_RESTORE}"
docker tag "${ROLLBACK_BACKEND}" "${BACKEND_TAG}"
docker tag "${ROLLBACK_CADDY}" "${CADDY_TAG}"
$COMPOSE up --no-build --force-recreate --wait --wait-timeout 120 backend caddy
$COMPOSE ps
```

Для приёмки войдите в контрольный аккаунт через Caddy, откройте существующий проект и проверьте, что загружена версия интерфейса из восстановленного образа. Репетируйте на отдельных контейнерах и томах Compose с тестовыми данными.

### Опционально: демо-данные только на тестовом стенде

На уже запущенном изолированном стенде с отдельным Compose-проектом (`LLM_ENV=dev`, `LLM_PROVIDER=mock`) можно наполнить БД демо-проектом «Сканер подписок» и материалом `M01`:

```bash
docker compose --env-file /etc/dreamforge/test.env -f deploy/docker-compose.yml -p dreamforge-test exec -T backend python -m app.seed
```

### Подтверждение почты и восстановление доступа

Подтвердите домен отправителя в Resend, добавив записи из раздела Domains в DNS. Внешний файл конфигурации Compose должен содержать `RESEND_FROM_EMAIL` с адресом в подтверждённом домене и `RESEND_API_KEY` с ключом для отправки. После `alembic upgrade head` и пересоздания backend проверьте получение кода на тестовые адреса Яндекс Почты, Mail.ru и Gmail.

Действующие аккаунты подтверждают адрес на вкладке «Почта» в настройках. Восстановление доступно только по подтверждённому адресу. Код действует 10 минут, выдерживает пять попыток проверки и расходуется при успехе. Новый запрос доступен через 90 секунд. После восстановления прежние токены входа прекращают действовать, срок и причина блокировки сохраняются.

## 3. Верификация после деплоя

Для допуска в `/admin` задайте `ADMIN_USER_IDS` и пересоздайте backend. Проверьте отказ `403` для обычного пользователя. В панели показываются текущие `build_sha` и `llm_model`, фактически полученные счётчики GigaChat и доля ходов, для которых известны токены. Расходы до миграции `0005_account_moderation` не восстанавливаются.

После удаления аккаунтов миграция может блокировать откат на старую схему из-за обезличенных сообщений и версий артефактов. В таком случае используйте процедуру восстановления из резервной копии. Перед открытием восстановленной БД повторно примените запросы на удаление, появившиеся после снимка.

Для live-проверки перед выкладкой укажите целевую модель явно. Из `backend/` запустите `python scripts/run_evals.py --provider gigachat --models GigaChat-2-Pro` в виртуальном окружении с настроенной авторизацией. Проверьте E03 и повторите в UI анализ проведённого материала с дословной цитатой и применением черновика.

Подставьте свой домен и выполните проверку в оболочке, где задана переменная `COMPOSE` из шага 2.

```bash
DOMAIN='203.0.113.10.sslip.io'

# 1. HTTPS и healthcheck API (ожидается status=ok, db=ok, llm_provider=gigachat, llm_model=GigaChat-2-Pro, build_sha=<git_sha>)
curl -fsS "https://${DOMAIN}/api/v1/health"

# 2. SPA deep link должен отдавать index.html с Cache-Control: no-cache и CSP/HSTS
curl -sSI "https://${DOMAIN}/projects/demo-check" | grep -iE "HTTP/|cache-control|content-security-policy|strict-transport-security|x-frame-options|x-robots-tag"

# 2b. SEO-статика и запрет индексации приватных/API маршрутов (ожидается 200 OK на статику и X-Robots-Tag: noindex, nofollow на /api и /projects/*)
for p in /robots.txt /sitemap.xml /favicon.svg /manifest.webmanifest /og-cover.png; do
  curl -fsS -o /dev/null -w "%{http_code} ${p}\n" "https://${DOMAIN}${p}"
done
curl -sSI "https://${DOMAIN}/api/v1/health" | grep -iE "cache-control|x-robots-tag"

# 3. Отсутствующий ассет под /assets/* должен возвращать 404 (без immutable на 404!)
curl -sS -o /dev/null -w "%{http_code}\n" "https://${DOMAIN}/assets/missing-check.js"

# 4. Отсутствующий API-маршрут должен возвращать JSON 404 от FastAPI
curl -i -sS "https://${DOMAIN}/api/v1/missing"

# 5. /docs, /redoc и /openapi.json возвращают 404 при LLM_ENV=prod
for p in /docs /redoc /openapi.json; do
  $COMPOSE exec -T backend python -c "import urllib.request, urllib.error;
try:
  urllib.request.urlopen('http://127.0.0.1:8000${p}'); raise SystemExit(f'FAIL {p} exposed')
except urllib.error.HTTPError as e:
  assert e.code == 404, e.code; print('OK 404:', '${p}')"
done

# 6. Персистентность контрольных данных после --force-recreate (login + проверка проектов, а не только /health!)
$COMPOSE up --no-build --force-recreate --wait --wait-timeout 120 backend
curl -fsS "https://${DOMAIN}/api/v1/health"
TOKEN=$(curl -fsS -X POST "https://${DOMAIN}/api/v1/auth/login" -H "Content-Type: application/json" -d '{"email":"<control_email>","password":"<control_password>"}' | python3 -c "import sys, json; print(json.load(sys.stdin)['access_token'])")
curl -fsS -H "Authorization: Bearer ${TOKEN}" "https://${DOMAIN}/api/v1/projects"

# 7. Нагрузочные прогоны. Если регистрация защищена инвайтом, введите его в приглашении.
read -rsp 'Инвайт стенда (Enter, если не задан): ' REGISTRATION_INVITE_CODE
printf '\n'
python3 backend/scripts/load_test_3_accounts.py --base-url "https://${DOMAIN}" --accounts 3 --invite-code "${REGISTRATION_INVITE_CODE:-}" --email-domain "urfu.ru"
python3 backend/scripts/load_test_3_accounts.py --base-url "https://${DOMAIN}" --accounts 7 --mode general --shared-project --invite-code "${REGISTRATION_INVITE_CODE:-}" --email-domain "urfu.ru"
unset REGISTRATION_INVITE_CODE
```
