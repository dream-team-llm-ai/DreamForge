#!/usr/bin/env bash
# Проверяет зону роли (team/scopes.conf), запрет секретов, лимит размера (10 МБ) и запрет кода в некодовых ветках.
set -euo pipefail
BASE="${1:-origin/main}"
BRANCH="${ROLE_BRANCH:-${GITHUB_HEAD_REF:-$(git branch --show-current)}}"
ROOT="$(git rev-parse --show-toplevel)"
CONF="$ROOT/team/scopes.conf"

case "$BRANCH" in
  dev/*) ROLE="${BRANCH#dev/}" ;;
  *) echo "scope-guard: ветка '$BRANCH' не является веткой роли (dev/<роль>) — проверка пропущена."; exit 0 ;;
esac

LINE="$(grep -E "^${ROLE}:" "$CONF" || true)"
if [ -z "$LINE" ]; then echo "scope-guard: роль '$ROLE' не найдена в team/scopes.conf"; exit 1; fi
read -r -a PREFIXES <<< "${LINE#*:}"

mapfile -t FILES < <(git diff --name-only "$BASE"...HEAD)
VIOLATIONS=()
SECRET_VIOLATIONS=()
CODE_VIOLATIONS=()
SIZE_VIOLATIONS=()
MAX_BYTES=10485760

for f in "${FILES[@]}"; do
  [ -z "$f" ] && continue

  # 1. Проверка зоны
  ok=0
  for p in "${PREFIXES[@]}"; do
    case "$f" in "$p"*) ok=1; break ;; esac
  done
  if [ "$ok" -eq 0 ]; then VIOLATIONS+=("$f"); fi

  # Проверки содержимого только для файлов, присутствующих в HEAD (удаление не блокируем)
  if ! git cat-file -e "HEAD:$f" 2>/dev/null; then continue; fi

  # 2. Запрет секретных и локальных файлов во всех dev/*
  base="$(basename "$f")"
  case "$base" in
    .env.example) ;;
    .env|.env.*|*.key|*.pem|*.p12|*.pfx|id_rsa*|secrets.*|credentials*.json|.npmrc|.pypirc|*.sqlite|*.db)
      SECRET_VIOLATIONS+=("$f")
      ;;
  esac

  # 3. Запрет кода в некодовой ветке (dev/docs)
  case "$ROLE" in
    docs)
      ext="${base##*.}"
      ext_lower="${ext,,}"
      if [ "$base" = "$ext" ]; then
        CODE_VIOLATIONS+=("$f")
      else
        case "$ext_lower" in
          md|txt|csv|json|yaml|yml|png|jpg|jpeg|webp|svg|pdf|fig|drawio|excalidraw) ;;
          *) CODE_VIOLATIONS+=("$f") ;;
        esac
      fi
      ;;
  esac

  # 4. Лимит размера одного файла (10 МБ)
  sz="$(git cat-file -s "HEAD:$f")"
  if [ "$sz" -gt "$MAX_BYTES" ]; then
    SIZE_VIOLATIONS+=("$f ($sz байт)")
  fi
done

FAIL=0
if [ "${#VIOLATIONS[@]}" -gt 0 ]; then
  echo "scope-guard: роль '$ROLE' изменила файлы вне своей зоны:"
  printf '  - %s\n' "${VIOLATIONS[@]}"
  echo "Разрешённые пути: ${PREFIXES[*]}"
  FAIL=1
fi
if [ "${#SECRET_VIOLATIONS[@]}" -gt 0 ]; then
  echo "scope-guard: запрещено коммитить секретные файлы и ключи (используй .env.example):"
  printf '  - %s\n' "${SECRET_VIOLATIONS[@]}"
  FAIL=1
fi
if [ "${#CODE_VIOLATIONS[@]}" -gt 0 ]; then
  echo "scope-guard: В ветке dev/docs запрещён код — разрешены только документы, промпты и макеты; код пишется только в dev/backend и dev/frontend."
  printf '  - %s\n' "${CODE_VIOLATIONS[@]}"
  FAIL=1
fi
if [ "${#SIZE_VIOLATIONS[@]}" -gt 0 ]; then
  echo "scope-guard: превышен лимит размера файла (10 МБ):"
  printf '  - %s\n' "${SIZE_VIOLATIONS[@]}"
  FAIL=1
fi

if [ "$FAIL" -ne 0 ]; then exit 1; fi
echo "scope-guard: OK — ${#FILES[@]} файл(ов), все проверки для роли '$ROLE' пройдены."
