# Деплой DreamForge на VPS (Docker + Caddy)

> [!NOTE]
> Инструкция по выкладке, миграции Alembic, откату и проверке DreamForge (`backend` + SPA `frontend` за Caddy с автоматическим HTTPS) на production VPS.

## 1. Подготовка внешнего `.env` и сертификата на VPS

Создайте `.env` **строго вне Git** (например `/etc/dreamforge/prod.env`, шаблон — [backend/.env.example](../backend/.env.example)) и разместите на хосте PEM-цепочку Минцифры (`GIGACHAT_CA_HOST_PATH`). Если файла по пути нет, Compose прервёт запуск (для `mock`-стенда укажите `GIGACHAT_CA_HOST_PATH=/etc/ssl/certs/ca-certificates.crt`).

```bash
openssl rand -hex 32  # сгенерируйте JWT_SECRET (>= 32 байт, не change-me-*)
```

Минимальный состав `/etc/dreamforge/prod.env`:

```dotenv
LLM_ENV=prod
LLM_PROVIDER=gigachat
JWT_SECRET=<сгенерированный_секрет_минимум_32_байта>
JWT_EXPIRE_HOURS=24
DREAMFORGE_DOMAIN=<vps-ip>.sslip.io
CADDY_BIND_HOST=0.0.0.0
CORS_ORIGINS=https://<vps-ip>.sslip.io

GIGACHAT_AUTH_KEY=<ключ_GigaChat_PERS>
GIGACHAT_SCOPE=GIGACHAT_API_PERS
GIGACHAT_CA_HOST_PATH=/etc/ssl/certs/russian_trusted_root_ca.pem
GIGACHAT_CA_BUNDLE=/etc/ssl/certs/russian_trusted_root_ca.pem

REGISTRATION_INVITE_CODE=<секретный_код_команды>
# REGISTRATION_ALLOWED_EMAIL_DOMAINS=urfu.ru,urfu.me
# ADMIN_USER_IDS=uuid1,uuid2

RATE_LIMIT_ENABLED=true
AUTH_REGISTER_RATE_LIMIT_PER_MIN=10
AUTH_LOGIN_RATE_LIMIT_PER_MIN=20
TRAINER_MESSAGE_RATE_LIMIT_PER_MIN=30
LLM_TURN_DEADLINE_S=60
LLM_QUEUE_WAIT_CAP_S=10.0
LLM_MAX_TOKENS=2200
STALE_RUN_SECONDS=75
MAX_BODY_SIZE_BYTES=1048576
AUTH_ARGON2_MAX_CONCURRENCY=1
AUTH_ARGON2_WAIT_TIMEOUT_S=2.0
DAILY_TURN_LIMIT_PER_USER=100
DAILY_TURN_LIMIT_GLOBAL=500
LOG_FORMAT=json
FORWARDED_ALLOW_IPS=172.28.0.10,127.0.0.1

# Опционально (подставляются при сборке SPA):
# VITE_OPERATOR_NAME="Команда учебного проекта DreamForge (УрФУ, ИРИТ-РТФ)"
# VITE_OPERATOR_CONTACT="через куратора учебного пилота УрФУ (справка по сервису — /faq)"
# VITE_SITE_URL=https://<vps-ip>.sslip.io
```

> [!WARNING]
> Порт `8000` закрыт снаружи (`expose`); `LLM_ENV=prod` отключает `create_all()`, `/docs`, `/redoc`, `/openapi.json` и требует `GIGACHAT_AUTH_KEY`. В [Caddyfile](Caddyfile) включены `(security_headers)` (`COOP`/`CORP`, `cross-origin` для `/og-cover.png`, HSTS, `X-Frame-Options: DENY`, `X-Robots-Tag` на ошибках), `301 /index.html -> /` и `Cache-Control: no-store` на `/api/*`.

## 2. Бэкап, сборка, миграции Alembic и запуск

> [!WARNING]
> **Не храните бэкапы внутри `/data` (`backend_data` volume).** В `/data` должна находиться только рабочая БД (`dreamforge.sqlite`, `-wal`, `-shm`). Временный снимок `sqlite3 .backup` в `/data` нужно сразу копировать на хост в `/var/backups/dreamforge/` и удалять из `/data`, а на хосте хранить не более 7 последних копий: иначе том переполняется, а при повреждении или удалении Docker volume бэкапы теряются вместе с основной БД.

```bash
set -euo pipefail
ENV_FILE=/etc/dreamforge/prod.env
COMPOSE="docker compose -p dreamforge --env-file ${ENV_FILE} -f deploy/docker-compose.yml"
TS=$(date -u +%Y%m%dT%H%M%SZ)
BACKUP_DIR="/var/backups/dreamforge"
BACKUP_PATH="${BACKUP_DIR}/dreamforge.backup-${TS}.sqlite"
TMP_BACKUP="/data/.dreamforge.backup-${TS}.sqlite"

$COMPOSE config --quiet
CA_HOST_PATH=$(grep -E '^GIGACHAT_CA_HOST_PATH=' "${ENV_FILE}" | tail -n1 | cut -d= -f2- || true)
test -f "${CA_HOST_PATH:-/etc/ssl/certs/russian_trusted_root_ca.pem}"

# 1. Фиксация rollback-образов до пересборки
BACKEND_TAG=$($COMPOSE config --images | grep -E '(^|[-_/])backend(:|$)' | head -n1)
CADDY_TAG=$($COMPOSE config --images | grep -E '(^|[-_/])caddy(:|$)' | head -n1)
BACKEND_C=$($COMPOSE ps -q backend)
CADDY_C=$($COMPOSE ps -q caddy)
ROLLBACK_BACKEND=""; ROLLBACK_CADDY=""
if [ -n "${BACKEND_C}" ] && [ -n "${CADDY_C}" ]; then
  ROLLBACK_BACKEND="dreamforge-backend:rollback-${TS}"
  ROLLBACK_CADDY="dreamforge-caddy:rollback-${TS}"
  docker tag "$(docker inspect --format '{{.Image}}' "${BACKEND_C}")" "${ROLLBACK_BACKEND}"
  docker tag "$(docker inspect --format '{{.Image}}' "${CADDY_C}")" "${ROLLBACK_CADDY}"
fi
(umask 077; printf 'ENV_FILE=%q\nTS=%q\nBACKUP_PATH=%q\nBACKEND_TAG=%q\nCADDY_TAG=%q\nROLLBACK_BACKEND=%q\nROLLBACK_CADDY=%q\n' \
  "${ENV_FILE}" "${TS}" "${BACKUP_PATH}" "${BACKEND_TAG}" "${CADDY_TAG}" "${ROLLBACK_BACKEND}" "${ROLLBACK_CADDY}" > "${HOME}/.dreamforge-rollback.env")

# 2. Сборка с BUILD_SHA и проверка Caddyfile
BUILD_SHA=$(git rev-parse --short=7 HEAD) $COMPOSE build --build-arg BUILD_SHA="$(git rev-parse --short=7 HEAD)"
CADDY_DOMAIN=$($COMPOSE config --format json caddy | python3 -c 'import json,sys; print(json.load(sys.stdin)["services"]["caddy"]["environment"]["DREAMFORGE_DOMAIN"])')
docker run --rm --network none -e "DREAMFORGE_DOMAIN=${CADDY_DOMAIN}" "${CADDY_TAG}" caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile

# 3. Остановка backend, онлайн-бэкап SQLite (вынос из /data на хост + ротация 7 копий), миграции и старт
$COMPOSE stop backend
install -d -m 700 "${BACKUP_DIR}"
BACKUP_CID="dreamforge-backup-${TS}"
trap 'docker rm -f "${BACKUP_CID}" >/dev/null 2>&1 || true' EXIT
BACKUP_STATUS=$($COMPOSE run -T --name "${BACKUP_CID}" --no-deps -e TMP_BACKUP="${TMP_BACKUP}" backend python -c "
import os, sqlite3, stat
db, tmp = '/data/dreamforge.sqlite', os.environ['TMP_BACKUP']
try:
    st = os.stat(db)
except FileNotFoundError:
    print('NO_DB')
else:
    if not stat.S_ISREG(st.st_mode):
        raise RuntimeError(f'Unexpected path type: {db}')
    try:
        with sqlite3.connect(db) as src, sqlite3.connect(tmp) as dst:
            src.backup(dst)
    except Exception:
        if os.path.exists(tmp):
            os.remove(tmp)
        raise
    print('OK')
")
case "${BACKUP_STATUS}" in
  OK)
    docker cp "${BACKUP_CID}:${TMP_BACKUP}" "${BACKUP_PATH}"
    chmod 600 "${BACKUP_PATH}"
    docker rm -f "${BACKUP_CID}" >/dev/null
    trap - EXIT
    $COMPOSE run --rm --no-deps -e TMP_BACKUP="${TMP_BACKUP}" backend rm -f "${TMP_BACKUP}"
    ;;
  NO_DB)
    echo "NO_DB: /data/dreamforge.sqlite не найден (свежая установка), бэкап пропущен."
    docker rm -f "${BACKUP_CID}" >/dev/null
    trap - EXIT
    ;;
  *)
    echo "Неожиданный статус бэкапа: ${BACKUP_STATUS}" >&2
    exit 1
    ;;
esac
for pattern in 'dreamforge.backup-*.sqlite' 'dreamforge.before-restore-*.sqlite'; do
  mapfile -t OLD_BACKUPS < <(find "${BACKUP_DIR}" -maxdepth 1 -type f -name "${pattern}" | sort -r | tail -n +8)
  if [ "${#OLD_BACKUPS[@]}" -gt 0 ]; then
    rm -f "${OLD_BACKUPS[@]}"
  fi
done
$COMPOSE run --rm --no-deps backend alembic upgrade head
$COMPOSE run --rm --no-deps backend alembic check
$COMPOSE up --wait --wait-timeout 120
$COMPOSE ps
```

### Откат при сбое

> [!WARNING]
> При откате БД до раннего снимка возвращается старый `auth_version`, а также восстанавливаются учётные записи, удалённые или заблокированные после создания снимка. Поэтому перед запуском контейнеров обязательна ротация `JWT_SECRET` в `/etc/dreamforge/prod.env` (чтобы отозванные JWT-сессии не ожили), а сразу после отката проведите ручной аудит и повторно заблокируйте/удалите такие учётные записи.

```bash
set -euo pipefail
source "${HOME}/.dreamforge-rollback.env"
test -f "${BACKUP_PATH}"
docker image inspect "${ROLLBACK_BACKEND}" "${ROLLBACK_CADDY}" >/dev/null
COMPOSE="docker compose -p dreamforge --env-file ${ENV_FILE} -f deploy/docker-compose.yml"
$COMPOSE stop backend
BACKUP_DIR="/var/backups/dreamforge"
RESTORE_TS=$(date -u +%Y%m%dT%H%M%SZ)
BEFORE_HOST="${BACKUP_DIR}/dreamforge.before-restore-${RESTORE_TS}.sqlite"
TMP_RESTORE="/data/.dreamforge.restore-${RESTORE_TS}.sqlite"
TMP_BEFORE="/data/.dreamforge.before-restore-${RESTORE_TS}.sqlite"
RESTORE_CID="dreamforge-restore-${RESTORE_TS}"
trap 'docker rm -f "${RESTORE_CID}" >/dev/null 2>&1 || true' EXIT
$COMPOSE run -T --name "${RESTORE_CID}" --no-deps -e TMP_RESTORE="${TMP_RESTORE}" -e TMP_BEFORE="${TMP_BEFORE}" backend python -c "
import os, shutil, sqlite3, sys
r, b = os.environ['TMP_RESTORE'], os.environ['TMP_BEFORE']
try:
    with open(r, 'wb') as f:
        shutil.copyfileobj(sys.stdin.buffer, f)
    with sqlite3.connect(f'file:{r}?mode=ro', uri=True) as src:
        assert src.execute('PRAGMA quick_check').fetchall() == [('ok',)]
        assert not src.execute('PRAGMA foreign_key_check').fetchall()
        with sqlite3.connect('/data/dreamforge.sqlite') as dst:
            with sqlite3.connect(b) as bf: dst.backup(bf)
            src.backup(dst)
finally:
    if os.path.exists(r):
        os.remove(r)
" < "${BACKUP_PATH}"
docker cp "${RESTORE_CID}:${TMP_BEFORE}" "${BEFORE_HOST}"
chmod 600 "${BEFORE_HOST}"
docker rm -f "${RESTORE_CID}" >/dev/null
trap - EXIT
$COMPOSE run --rm --no-deps -e TMP_BEFORE="${TMP_BEFORE}" backend rm -f "${TMP_BEFORE}"
for pattern in 'dreamforge.backup-*.sqlite' 'dreamforge.before-restore-*.sqlite'; do
  mapfile -t OLD_BACKUPS < <(find "${BACKUP_DIR}" -maxdepth 1 -type f -name "${pattern}" | sort -r | tail -n +8)
  if [ "${#OLD_BACKUPS[@]}" -gt 0 ]; then
    for f in "${OLD_BACKUPS[@]}"; do
      if [ "${f}" != "${BACKUP_PATH}" ] && [ "${f}" != "${BEFORE_HOST}" ]; then
        rm -f "${f}"
      fi
    done
  fi
done
# Обязательная ротация JWT_SECRET до поднятия контейнеров, чтобы отозванные после бэкапа JWT-сессии не ожили
python3 - "${ENV_FILE}" <<'PY'
import pathlib, re, secrets, sys
p = pathlib.Path(sys.argv[1])
updated, n = re.subn(r'(?m)^JWT_SECRET=.*$', f'JWT_SECRET={secrets.token_hex(32)}', p.read_text(encoding='utf-8'))
if n != 1:
    raise SystemExit(f'JWT_SECRET rotation failed in {p}: matched {n} lines')
p.write_text(updated, encoding='utf-8')
PY
docker tag "${ROLLBACK_BACKEND}" "${BACKEND_TAG}"
docker tag "${ROLLBACK_CADDY}" "${CADDY_TAG}"
$COMPOSE up --no-build --force-recreate --wait --wait-timeout 120 backend caddy
```

## 3. Верификация после деплоя

- **Почта (Resend) и `/admin`:** задайте `RESEND_FROM_EMAIL`/`RESEND_API_KEY` и UUID в `ADMIN_USER_IDS`; проверьте `200` для админа и `403` для обычного пользователя.
- **Проверочные запросы (подставьте свой `DOMAIN` и `COMPOSE`):**

```bash
DOMAIN='dreamforge.denislopuhov.ru'
curl -fsS "https://${DOMAIN}/api/v1/health"                                  # status=ok, db=ok, GigaChat-2-Pro, build_sha
curl -sSI "https://${DOMAIN}/projects/demo-check" | grep -iE "HTTP/|cache-control|content-security-policy|strict-transport-security|x-frame-options|x-robots-tag"
for p in /robots.txt /sitemap.xml /favicon.svg /manifest.webmanifest /og-cover.png; do
  curl -fsS -o /dev/null -w "%{http_code} ${p}\n" "https://${DOMAIN}${p}"
done
curl -sS -o /dev/null -w "%{http_code}\n" "https://${DOMAIN}/assets/missing-check.js"  # 404
for p in /docs /redoc /openapi.json; do
  $COMPOSE exec -T backend python -c "import urllib.request, urllib.error
try: urllib.request.urlopen('http://127.0.0.1:8000${p}'); raise SystemExit(1)
except urllib.error.HTTPError as e: assert e.code == 404; print('OK 404:', '${p}')"
done
```
