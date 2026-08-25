# Развёртывание — УК ЭТРО

Этот файл — шаблон. Он не публикует production и не выбирает занятый порт.

## Запрещено

- изменять схему Prisma без committed migrate deploy
- локальные dev-миграции
- демонстрационные наполнители данных
- секреты подписи cookie-сессий в примере окружения
- загрузка Windows-сборки как Linux runtime

## Разрешённый контур после Task 10

1. Собрать standalone на Linux/Node 22 из checksummed source bundle.
2. Положить runtime в неактивный слот `/var/www/uketro-app/slots/{blue,green}`.
3. Проверить `scripts/verify-runtime.mjs` и `/api/health/live`.
4. Переключить Nginx include на выбранный loopback-порт.
5. Статический сайт остаётся rollback.

## Переменные

См. `.env.example`. Production требует PostgreSQL, абсолютные
`UPLOAD_DIR` / `FEEDBACK_DIR` / `CACHE_DIR` / `CATALOG_ASSET_DIR`,
`HOSTNAME=127.0.0.1` и `RELEASE_ID`.
