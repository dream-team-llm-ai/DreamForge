#!/usr/bin/env bash
# Проверяет зону роли (team/scopes.conf), запрет секретов, лимит размера (10 МБ) и запрет кода в dev/ai и dev/docs.
# Режимы:
#   --staged          только проиндексированные файлы (для .githooks/pre-commit)
#   --committed [BASE] только коммиты ветки относительно BASE (по умолчанию origin/main; так работает в CI)
#   по умолчанию      в CI=true — как --committed; локально — коммиты ветки + staged + unstaged + untracked
set -euo pipefail

MODE="auto"
BASE="origin/main"
while [ "$#" -gt 0 ]; do
  case "$1" in
    --staged) MODE="staged"; shift ;;
    --committed) MODE="committed"; shift ;;
    -h|--help)
      echo "Использование: $0 [--staged | --committed] [BASE_REF]"
      exit 0
      ;;
    *) BASE="$1"; shift ;;
  esac
done

ROOT="$(git rev-parse --show-toplevel)"
cd "$ROOT"

BRANCH="${ROLE_BRANCH:-${GITHUB_HEAD_REF:-$(git branch --show-current)}}"
CONF="$ROOT/team/scopes.conf"

ROLE=""
RULES=()
ALLOW_ALL=0
ALLOW_PREFIXES=()
DENY_PREFIXES=()
case "$BRANCH" in
  dev/*)
    ROLE="${BRANCH#dev/}"
    ;;
  maint/*|dependabot/*)
    echo "scope-guard: служебная ветка '$BRANCH' — проверяем только секреты и лимит размера."
    ;;
  *)
    case "${ACTOR_LOGIN:-}" in
      adoroannegare|shtukaturka228) ROLE="frontend" ;;
      Gupkagrop) ROLE="backend" ;;
      salkaroo) ROLE="ai" ;;
      kwistren|kirillku-02) ROLE="docs" ;;
      *)
        echo "scope-guard: ветка '$BRANCH' не является dev/<роль> — проверяем только секреты и лимит размера."
        ;;
    esac
    ;;
esac

if [ -n "$ROLE" ]; then
  LINE="$(grep -E "^${ROLE}:" "$CONF" | tr -d '\r' || true)"
  if [ -z "$LINE" ]; then echo "scope-guard: роль '$ROLE' не найдена в team/scopes.conf"; exit 1; fi
  set -f
  read -r -a RULES <<< "${LINE#*:}"
  set +f
  for r in "${RULES[@]}"; do
    case "$r" in
      "*") ALLOW_ALL=1 ;;
      !*) DENY_PREFIXES+=("${r#!}") ;;
      *) ALLOW_PREFIXES+=("$r") ;;
    esac
  done
fi

if [ "$MODE" = "auto" ]; then
  if [ "${CI:-false}" = "true" ]; then
    MODE="committed"
  else
    MODE="local"
  fi
fi

TMP_LIST="$(mktemp)"
trap 'rm -f "$TMP_LIST"' EXIT

case "$MODE" in
  staged)
    git diff --cached --name-only >> "$TMP_LIST"
    ;;
  committed)
    git diff --name-only "$BASE"...HEAD >> "$TMP_LIST"
    ;;
  local)
    git diff --name-only "$BASE"...HEAD >> "$TMP_LIST"
    git diff --cached --name-only >> "$TMP_LIST"
    git diff --name-only >> "$TMP_LIST"
    git ls-files --others --exclude-standard >> "$TMP_LIST"
    ;;
esac

mapfile -t FILES < <(grep -v '^$' "$TMP_LIST" | sort -u || true)

VIOLATIONS=()
SECRET_VIOLATIONS=()
CODE_VIOLATIONS=()
SIZE_VIOLATIONS=()
MAX_BYTES=10485760

file_size_bytes() {
  local f="$1"
  case "$MODE" in
    staged)
      git cat-file -e ":0:$f" 2>/dev/null || return 1
      git cat-file -s ":0:$f"
      ;;
    committed)
      git cat-file -e "HEAD:$f" 2>/dev/null || return 1
      git cat-file -s "HEAD:$f"
      ;;
    local)
      if [ -f "$f" ]; then
        wc -c < "$f" | tr -d '[:space:]'
      elif git cat-file -e ":0:$f" 2>/dev/null; then
        git cat-file -s ":0:$f"
      elif git cat-file -e "HEAD:$f" 2>/dev/null; then
        git cat-file -s "HEAD:$f"
      else
        return 1
      fi
      ;;
  esac
}

for f in "${FILES[@]}"; do
  [ -z "$f" ] && continue

  # 1. Проверка зоны (когда ROLE определена из dev/<роль> или ACTOR_LOGIN, включая удаления)
  if [ -n "$ROLE" ]; then
    ok=0
    if [ "$ALLOW_ALL" -eq 1 ]; then
      ok=1
    else
      for p in "${ALLOW_PREFIXES[@]}"; do
        case "$f" in "$p"*) ok=1; break ;; esac
      done
    fi
    for dp in "${DENY_PREFIXES[@]}"; do
      case "$f" in "$dp"*) ok=0; break ;; esac
    done
    if [ "$ok" -eq 0 ]; then VIOLATIONS+=("$f"); fi
  fi

  # Проверки содержимого только если файл не удалён
  if ! sz="$(file_size_bytes "$f")"; then
    continue
  fi

  # 2. Запрет секретных и локальных файлов во всех dev/*
  base="$(basename "$f")"
  case "$base" in
    .env.example) ;;
    .env|.env.*|*.key|*.pem|*.p12|*.pfx|*.crt|*.cer|id_rsa*|secrets.*|credentials*.json|.npmrc|.pypirc|*.sqlite|*.sqlite-wal|*.sqlite-shm|*.db|*.db-wal|*.db-shm)
      SECRET_VIOLATIONS+=("$f")
      ;;
  esac

  # 3. Запрет кода в некодовых ветках (dev/ai, dev/docs) и строго .txt/.json/.md в backend/data/prompts/
  case "$ROLE" in
    ai|docs)
      ext="${base##*.}"
      ext_lower="${ext,,}"
      if [ "$base" = "$ext" ]; then
        CODE_VIOLATIONS+=("$f")
      else
        case "$f" in
          backend/data/prompts/*)
            case "$ext_lower" in
              txt|json|md) ;;
              *) CODE_VIOLATIONS+=("$f") ;;
            esac
            ;;
          *)
            case "$ext_lower" in
              md|txt|csv|json|yaml|yml|png|jpg|jpeg|webp|svg|pdf|fig|drawio|excalidraw|docx|pptx|xlsx) ;;
              *) CODE_VIOLATIONS+=("$f") ;;
            esac
            ;;
        esac
      fi
      ;;
  esac

  # 4. Лимит размера одного файла (10 МБ)
  if [ "$sz" -gt "$MAX_BYTES" ]; then
    SIZE_VIOLATIONS+=("$f ($sz байт)")
  fi
done

FAIL=0
if [ "${#VIOLATIONS[@]}" -gt 0 ]; then
  echo "scope-guard: роль '$ROLE' изменила файлы вне своей зоны:"
  printf '  - %s\n' "${VIOLATIONS[@]}"
  echo "Правила зоны ($ROLE): ${RULES[*]}"
  FAIL=1
fi
if [ "${#SECRET_VIOLATIONS[@]}" -gt 0 ]; then
  echo "scope-guard: запрещено коммитить секретные файлы и ключи (используй .env.example):"
  printf '  - %s\n' "${SECRET_VIOLATIONS[@]}"
  FAIL=1
fi
if [ "${#CODE_VIOLATIONS[@]}" -gt 0 ]; then
  echo "scope-guard: В ветке dev/$ROLE запрещён код — разрешены только документы, промпты (в backend/data/prompts/ — только .txt/.json/.md) и макеты; код пишется только в dev/backend, dev/frontend и dev/fullstack."
  printf '  - %s\n' "${CODE_VIOLATIONS[@]}"
  FAIL=1
fi
if [ "${#SIZE_VIOLATIONS[@]}" -gt 0 ]; then
  echo "scope-guard: превышен лимит размера файла (10 МБ):"
  printf '  - %s\n' "${SIZE_VIOLATIONS[@]}"
  FAIL=1
fi

if [ "$FAIL" -ne 0 ]; then exit 1; fi
TARGET_LABEL="${ROLE:-$BRANCH}"
echo "scope-guard: OK — ${#FILES[@]} файл(ов), все проверки для '$TARGET_LABEL' пройдены."
