#!/usr/bin/env bash
# Изолированный одноразовый PostgreSQL для e2e-тестов (владелец: чат 7 QA).
#
# Поднимает отдельный кластер в своём каталоге и на своём порту, слушает только
# 127.0.0.1. Системный кластер, порт 5432 и чужие базы не трогает.
#
#   bash tests/fixtures/e2e-postgres.sh start   # initdb при первом запуске, старт, база uketro_e2e
#   bash tests/fixtures/e2e-postgres.sh url     # печатает E2E_DATABASE_URL
#   bash tests/fixtures/e2e-postgres.sh status
#   bash tests/fixtures/e2e-postgres.sh stop
#   bash tests/fixtures/e2e-postgres.sh destroy # остановить и удалить каталог кластера
#
# Переменные: E2E_PG_DIR (по умолчанию /var/tmp/uketro-e2e-pg), E2E_PG_PORT (55432).
set -euo pipefail

PG_DIR="${E2E_PG_DIR:-/var/tmp/uketro-e2e-pg}"
PG_PORT="${E2E_PG_PORT:-55432}"
DB_NAME="uketro_e2e"
DB_USER="uketro_e2e"

if [[ "$PG_PORT" == "5432" ]]; then
  echo "E2E_PG_PORT=5432 запрещён: это порт системного PostgreSQL" >&2
  exit 2
fi

find_bindir() {
  if command -v pg_config >/dev/null 2>&1 && [[ -x "$(pg_config --bindir)/initdb" ]]; then
    pg_config --bindir
    return
  fi
  local candidate
  candidate="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -n 1 || true)"
  if [[ -n "$candidate" && -x "$candidate/initdb" ]]; then
    echo "$candidate"
    return
  fi
  echo "Не найдены initdb/pg_ctl. Установите PostgreSQL 16 или задайте E2E_DATABASE_URL на свою тестовую базу." >&2
  exit 1
}

BIN="$(find_bindir)"

# PostgreSQL не запускается от root: под root работаем от системного пользователя postgres.
as_owner() {
  if [[ "$(id -u)" == "0" ]]; then
    runuser -u postgres -- "$@"
  else
    "$@"
  fi
}

ensure_dir() {
  mkdir -p "$PG_DIR"
  if [[ "$(id -u)" == "0" ]]; then
    chown postgres:postgres "$PG_DIR"
  fi
  chmod 700 "$PG_DIR"
}

is_running() {
  [[ -f "$PG_DIR/data/postmaster.pid" ]] && as_owner "$BIN/pg_ctl" -D "$PG_DIR/data" status >/dev/null 2>&1
}

psql_admin() {
  as_owner "$BIN/psql" -h 127.0.0.1 -p "$PG_PORT" -d postgres -v ON_ERROR_STOP=1 -qtA "$@"
}

start() {
  ensure_dir
  if [[ ! -f "$PG_DIR/data/PG_VERSION" ]]; then
    as_owner "$BIN/initdb" -D "$PG_DIR/data" --auth=trust --encoding=UTF8 --locale=C.UTF-8 >/dev/null
  fi
  if ! is_running; then
    as_owner "$BIN/pg_ctl" -D "$PG_DIR/data" -l "$PG_DIR/server.log" -w \
      -o "-p $PG_PORT -c listen_addresses=127.0.0.1 -k $PG_DIR -c fsync=off -c synchronous_commit=off -c full_page_writes=off" \
      start >/dev/null
  fi
  if [[ "$(psql_admin -c "select 1 from pg_roles where rolname='$DB_USER'")" != "1" ]]; then
    psql_admin -c "create role $DB_USER login createdb"
  fi
  if [[ "$(psql_admin -c "select 1 from pg_database where datname='$DB_NAME'")" != "1" ]]; then
    psql_admin -c "create database $DB_NAME owner $DB_USER"
  fi
  url
}

stop() {
  if is_running; then
    as_owner "$BIN/pg_ctl" -D "$PG_DIR/data" -w stop -m fast >/dev/null
  fi
}

url() {
  echo "postgresql://$DB_USER@127.0.0.1:$PG_PORT/$DB_NAME?schema=public"
}

case "${1:-}" in
  start) start ;;
  stop) stop ;;
  status) if is_running; then echo "running on 127.0.0.1:$PG_PORT ($PG_DIR)"; else echo "stopped"; exit 1; fi ;;
  url) url ;;
  destroy) stop; rm -rf "$PG_DIR" ;;
  *) echo "usage: $0 start|stop|status|url|destroy" >&2; exit 2 ;;
esac
