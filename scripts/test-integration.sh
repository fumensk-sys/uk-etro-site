#!/usr/bin/env bash
# Интеграционные тесты на PostgreSQL: tests/integration/**/*.itest.ts.
# Работают только с отдельной тестовой базой TEST_DATABASE_URL (имя на _test, _ci или _e2e):
# перед запуском к ней применяются миграции, тесты создают и удаляют свои записи.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

if [[ -z "${TEST_DATABASE_URL:-}" && -f .env ]]; then
  TEST_DATABASE_URL="$(grep -E '^TEST_DATABASE_URL=' .env | head -1 | cut -d= -f2- | tr -d '"')"
fi
if [[ -z "${TEST_DATABASE_URL:-}" ]]; then
  echo "TEST_DATABASE_URL не задан (npm run db:dev пишет его в .env)." >&2
  exit 1
fi
db_name="$(node -e 'console.log(decodeURIComponent(new URL(process.argv[1]).pathname.slice(1)))' "$TEST_DATABASE_URL")"
case "$db_name" in
  *_test|*_ci|*_e2e) ;;
  *) echo "Интеграционные тесты запускаются только на базе *_test, *_ci или *_e2e, получена «$db_name»." >&2; exit 1 ;;
esac

export DATABASE_URL="$TEST_DATABASE_URL"
npx prisma migrate deploy >/dev/null
shopt -s globstar nullglob
files=(tests/integration/**/*.itest.ts)
if (( ${#files[@]} == 0 )); then
  echo "Интеграционных тестов нет."
  exit 0
fi
npx tsx --test --test-concurrency=1 "${files[@]}"
