#!/usr/bin/env bash
# Локальный PostgreSQL 16 для разработки и интеграционных тестов.
# Свой каталог данных (./.pgdata) и свой порт (5433): чужие кластеры, базы и порты не трогаются.
#
#   scripts/dev-db.sh start    поднять кластер (или docker compose), создать базы и роль, напечатать DATABASE_URL
#   scripts/dev-db.sh stop     остановить локальный кластер
#   scripts/dev-db.sh status   показать состояние
#   scripts/dev-db.sh url      напечатать строки подключения
#
# Если в корне нет .env и .env.development.local, start создаёт их с настройками
# локального стенда (без секретов).
#
# Порядок попыток: уже запущенный кластер на порту → бинарники PostgreSQL на машине →
# apt-get install postgresql-16 (только с DEV_DB_ALLOW_APT=1, чтобы ничего не ставить
# без явного согласия) → docker compose (docker-compose.yml, сервис db).
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PORT="${DEV_DB_PORT:-5433}"
DATA_DIR="${DEV_DB_DIR:-$ROOT_DIR/.pgdata}"
SOCKET_DIR="${DEV_DB_SOCKET_DIR:-/tmp}"
DB_USER="${DEV_DB_USER:-uketro}"
# Пароль локального стенда, не секрет: кластер слушает только 127.0.0.1.
DB_PASSWORD="${DEV_DB_PASSWORD:-uketro_dev}"
DB_NAME="${DEV_DB_NAME:-uk_etro_dev}"
TEST_DB_NAME="${DEV_DB_TEST_NAME:-uk_etro_test}"

database_url() {
  printf 'postgresql://%s:%s@127.0.0.1:%s/%s?schema=public' "$DB_USER" "$DB_PASSWORD" "$PORT" "$1"
}

# Prisma (CLI, клиент и скрипты tsx) читает .env, а клиент подгружает его и во время npm test.
# Поэтому в .env только строки подключения. Адрес приложения и флаги лежат в .env.development.local,
# который читает только `next dev`: в тестах модули остаются выключенными, как в CI.
ensure_env_files() {
  local env_file="$ROOT_DIR/.env"
  local app_env_file="$ROOT_DIR/.env.development.local"
  if [[ ! -e "$env_file" ]]; then
    cat >"$env_file" <<ENV
# Локальный стенд разработки. Создан scripts/dev-db.sh, секретов здесь нет.
# Только строки подключения: этот файл читает Prisma, в том числе во время npm test.
DATABASE_URL="$(database_url "$DB_NAME")"
TEST_DATABASE_URL="$(database_url "$TEST_DB_NAME")"
ENV
    echo "Создан .env со строками подключения."
  elif grep -q '^UKETRO_FEATURE_' "$env_file"; then
    echo "Внимание: в .env есть флаги UKETRO_FEATURE_*. Prisma загружает .env и в npm test," >&2
    echo "поэтому тесты выключенных модулей падают. Перенесите флаги в .env.development.local." >&2
  fi
  if [[ ! -e "$app_env_file" ]]; then
    cat >"$app_env_file" <<'ENV'
# Настройки приложения для npm run dev. Создан scripts/dev-db.sh, секретов здесь нет.
# Совпадает с адресом, который открывает браузер: мутации API проверяют Origin.
APP_BASE_URL="http://127.0.0.1:3000"
UKETRO_TRUST_PROXY="false"

# Возможности Этапа 1 включены, как в production.
UKETRO_FEATURE_DOCUMENTS=true
UKETRO_FEATURE_HELPDESK=true
UKETRO_FEATURE_ADMIN_PROPERTIES=true
UKETRO_FEATURE_ADMIN_DOCUMENTS=true
UKETRO_FEATURE_REPORTS=true
UKETRO_FEATURE_RATINGS=true
UKETRO_FEATURE_EXCEL_EXPORT=true
UKETRO_FEATURE_LEADS=true

# Модули Этапа 2 включены для разработки (в .env.example и production выключены).
UKETRO_FEATURE_SERVICES=true
UKETRO_FEATURE_INQUIRIES=true
UKETRO_FEATURE_EMPLOYEE_CABINET=true
UKETRO_FEATURE_PAID_WORKS=true
UKETRO_FEATURE_NOTIFICATIONS=true
UKETRO_FEATURE_PREMISE_AVAILABILITY=true
UKETRO_FEATURE_MAIL=true
UKETRO_FEATURE_INGEST=true
UKETRO_FEATURE_MIGRATION=true
UKETRO_FEATURE_DEPARTMENTS=true
UKETRO_FEATURE_AUDIT=true
ENV
    echo "Создан .env.development.local с адресом приложения и флагами."
  fi
}

print_urls() {
  echo "DATABASE_URL=\"$(database_url "$DB_NAME")\""
  echo "TEST_DATABASE_URL=\"$(database_url "$TEST_DB_NAME")\""
}

find_pg_bin() {
  if command -v pg_ctl >/dev/null 2>&1; then
    dirname "$(command -v pg_ctl)"
    return 0
  fi
  local candidate
  candidate="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -n 1 || true)"
  if [[ -n "$candidate" && -x "$candidate/pg_ctl" ]]; then
    echo "$candidate"
    return 0
  fi
  return 1
}

# initdb и postgres не запускаются от root: в этом случае работаем от системного пользователя postgres.
as_pg_owner() {
  if [[ "$(id -u)" == "0" ]]; then
    if ! id postgres >/dev/null 2>&1; then
      echo "Запуск от root требует системного пользователя postgres." >&2
      exit 1
    fi
    runuser -u postgres -- "$@"
  else
    "$@"
  fi
}

port_accepts_connections() {
  local bin="$1"
  "$bin/pg_isready" -q -h 127.0.0.1 -p "$PORT" >/dev/null 2>&1
}

psql_super() {
  local bin="$1"
  shift
  as_pg_owner "$bin/psql" -v ON_ERROR_STOP=1 -q -h "$SOCKET_DIR" -p "$PORT" -U postgres -d postgres "$@"
}

ensure_role_and_databases() {
  local bin="$1"
  psql_super "$bin" <<SQL
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${DB_USER}') THEN
    CREATE ROLE "${DB_USER}" LOGIN CREATEDB PASSWORD '${DB_PASSWORD}';
  ELSE
    ALTER ROLE "${DB_USER}" LOGIN CREATEDB PASSWORD '${DB_PASSWORD}';
  END IF;
END
\$\$;
SQL
  local name
  for name in "$DB_NAME" "$TEST_DB_NAME"; do
    if ! psql_super "$bin" -tAc "SELECT 1 FROM pg_database WHERE datname = '${name}'" | grep -q 1; then
      psql_super "$bin" -c "CREATE DATABASE \"${name}\" OWNER \"${DB_USER}\" ENCODING 'UTF8' TEMPLATE template0"
    fi
  done
}

start_local_cluster() {
  local bin="$1"
  if [[ ! -s "$DATA_DIR/PG_VERSION" ]]; then
    mkdir -p "$DATA_DIR"
    if [[ "$(id -u)" == "0" ]]; then chown postgres "$DATA_DIR"; fi
    chmod 700 "$DATA_DIR"
    as_pg_owner "$bin/initdb" -D "$DATA_DIR" -U postgres --encoding=UTF8 --locale=C.UTF-8 \
      --auth-local=trust --auth-host=scram-sha-256 >/dev/null
  fi
  if ! as_pg_owner "$bin/pg_ctl" -D "$DATA_DIR" status >/dev/null 2>&1; then
    as_pg_owner "$bin/pg_ctl" -D "$DATA_DIR" -w -l "$DATA_DIR/server.log" \
      -o "-p $PORT -k $SOCKET_DIR -c listen_addresses=127.0.0.1" start >/dev/null
  fi
  ensure_role_and_databases "$bin"
}

start_docker() {
  (cd "$ROOT_DIR" && docker compose up -d db >/dev/null)
  local attempt
  for attempt in $(seq 1 60); do
    if (cd "$ROOT_DIR" && docker compose exec -T db pg_isready -q -U "$DB_USER" -d "$DB_NAME") >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
  done
  echo "Контейнер db не ответил за 60 секунд: docker compose logs db" >&2
  exit 1
}

cmd_start() {
  local bin=""
  bin="$(find_pg_bin || true)"

  if [[ -n "$bin" ]] && port_accepts_connections "$bin" && [[ ! -s "$DATA_DIR/PG_VERSION" ]]; then
    echo "Порт $PORT уже занят другим PostgreSQL. Задайте DEV_DB_PORT или используйте его DATABASE_URL." >&2
    exit 1
  fi

  if [[ -z "$bin" && "${DEV_DB_ALLOW_APT:-0}" == "1" ]] && command -v apt-get >/dev/null 2>&1; then
    apt-get install -y postgresql-16 >/dev/null
    bin="$(find_pg_bin || true)"
  fi

  if [[ -n "$bin" ]]; then
    start_local_cluster "$bin"
  elif command -v docker >/dev/null 2>&1; then
    start_docker
  else
    echo "Не найден ни PostgreSQL, ни docker." >&2
    echo "Установите postgresql-16 (sudo apt-get install -y postgresql-16) или запустите с DEV_DB_ALLOW_APT=1." >&2
    exit 1
  fi

  ensure_env_files
  echo "PostgreSQL готов на 127.0.0.1:$PORT."
  print_urls
}

cmd_stop() {
  local bin
  if bin="$(find_pg_bin)" && [[ -s "$DATA_DIR/PG_VERSION" ]]; then
    as_pg_owner "$bin/pg_ctl" -D "$DATA_DIR" -w stop >/dev/null || true
    echo "Локальный кластер остановлен."
  elif command -v docker >/dev/null 2>&1 && [[ -f "$ROOT_DIR/docker-compose.yml" ]]; then
    (cd "$ROOT_DIR" && docker compose stop db >/dev/null)
    echo "Контейнер db остановлен."
  fi
}

cmd_status() {
  local bin
  if bin="$(find_pg_bin)" && port_accepts_connections "$bin"; then
    echo "PostgreSQL принимает подключения на 127.0.0.1:$PORT"
  else
    echo "PostgreSQL на 127.0.0.1:$PORT не отвечает"
    exit 1
  fi
}

case "${1:-start}" in
  start) cmd_start ;;
  stop) cmd_stop ;;
  status) cmd_status ;;
  url) print_urls ;;
  *)
    echo "Использование: scripts/dev-db.sh [start|stop|status|url]" >&2
    exit 2
    ;;
esac
