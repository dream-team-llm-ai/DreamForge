#!/usr/bin/env bash
# Проверяет, что изменения ветки dev/<роль> не выходят за зону роли (team/scopes.conf).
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
for f in "${FILES[@]}"; do
  [ -z "$f" ] && continue
  ok=0
  for p in "${PREFIXES[@]}"; do
    case "$f" in "$p"*) ok=1; break ;; esac
  done
  if [ "$ok" -eq 0 ]; then VIOLATIONS+=("$f"); fi
done
if [ "${#VIOLATIONS[@]}" -gt 0 ]; then
  echo "scope-guard: роль '$ROLE' изменила файлы вне своей зоны:"
  printf '  - %s\n' "${VIOLATIONS[@]}"
  echo "Разрешённые пути: ${PREFIXES[*]}"
  exit 1
fi
echo "scope-guard: OK — ${#FILES[@]} файл(ов), все в зоне роли '$ROLE'."
