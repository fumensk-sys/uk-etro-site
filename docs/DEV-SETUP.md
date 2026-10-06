# Локальный стенд разработки

Стенд нужен для разработки и проверки Этапа 2. Он не связан с сервером заказчика: здесь нет боевых данных, секретов и доступа к uketro.ru. Развёртывание в production описано в `docs/DEPLOY.md` и выполняется вручную.

## Что нужно

- Node.js 22 и npm 10.
- PostgreSQL 16 на машине или Docker. Windows — через WSL2 или Docker Desktop.

## Первый запуск

```bash
npm ci
npm run db:dev                 # PostgreSQL 16 на 127.0.0.1:5433, базы uk_etro_dev и uk_etro_test, файлы .env
npx prisma generate            # после появления .env, чтобы клиент Prisma в скриптах tsx видел DATABASE_URL
npx prisma migrate deploy      # применить миграции из репозитория
npm run dev                    # http://127.0.0.1:3000
```

`npm run db:dev` запускает `scripts/dev-db.sh start`. Скрипт пробует по очереди:

1. Бинарники PostgreSQL на машине (`pg_ctl` в PATH или `/usr/lib/postgresql/*/bin`). Кластер создаётся в `./.pgdata` на порту 5433 и слушает только 127.0.0.1. От root скрипт работает через системного пользователя `postgres`.
2. `apt-get install -y postgresql-16`, если бинарников нет и задано `DEV_DB_ALLOW_APT=1`. Без этой переменной скрипт ничего не устанавливает.
3. `docker compose up -d db` (`docker-compose.yml`, образ `postgres:16-alpine`, тот же порт и те же учётные данные).

Чужие кластеры, базы и порты скрипт не трогает. Если порт 5433 занят другим PostgreSQL, задайте `DEV_DB_PORT=5434`. Остальные команды: `scripts/dev-db.sh stop`, `status`, `url`.

Скрипт создаёт два файла, если их ещё нет, и не меняет уже существующие. Оба в git не попадают.

- `.env` — только `DATABASE_URL` и `TEST_DATABASE_URL`. Этот файл читают Prisma CLI, скрипты `tsx` и сам клиент Prisma, в том числе во время `npm test`.
- `.env.development.local` — `APP_BASE_URL=http://127.0.0.1:3000`, `UKETRO_TRUST_PROXY=false` и флаги возможностей Этапа 1. Его читает только `npm run dev`.

Флаги `UKETRO_FEATURE_*` в `.env` не кладите: клиент Prisma подгрузит их в тесты, и тесты выключенных модулей упадут, хотя в CI они зелёные.

Открывайте сайт по адресу `http://127.0.0.1:3000`, а не `localhost`. Все изменяющие запросы к `/api/*` проверяют, что заголовок `Origin` совпадает с `APP_BASE_URL`, иначе ответ 403 `ORIGIN_DENIED`.

## Первый администратор

```bash
BOOTSTRAP_ADMIN_EMAIL=admin@example.test \
BOOTSTRAP_ADMIN_PASSWORD='не-короче-12-символов' \
BOOTSTRAP_ADMIN_FIRST_NAME=Админ BOOTSTRAP_ADMIN_LAST_NAME=Локальный \
BOOTSTRAP_ADMIN_PHONE='+7 000 000-00-00' \
npm run prisma:bootstrap-admin
```

Остальных пользователей заводит администратор в `/admin/users`.

## Демо-данные

```bash
SEED_DEMO_PASSWORD='не-короче-12-символов' npm run db:seed
```

Сид создаёт по пользователю каждой роли (`admin@`, `head@`, `deputy@`, `contracts@`, `master@`,
`electric@`, `tenant1@`, `tenant2@` в домене `demo.uketro.test`, пароль один — из `SEED_DEMO_PASSWORD`),
два подразделения с руководителем и замещающим, здание, три помещения, договоры и заявки во всех
статусах Этапа 1. Повторный запуск ничего не дублирует. Скрипт откажется работать при
`NODE_ENV=production` и с базой, имя которой не оканчивается на `_dev`, `_test`, `_ci` или `_e2e`.
В production сид запрещён (HANDOVER.md), в архив исходников `prisma/seed.ts` не попадает.

## Изменение схемы БД

- Существующие миграции не редактируем: они уже применены в production.
- Новая миграция — только командой `npx prisma migrate dev --name <модуль>_<slug>`, например `requests_paid_work`. `prisma db push` не используем.
- Свои модели добавляем блоком в конце `prisma/schema.prisma` под заголовком `// ===== 3.x <модуль> (владелец: <чат>) =====`.
- Если в `main` появились новые миграции, свою пересоздаём поверх них: удалить свою папку миграции, влить `main`, снова `migrate dev`. Цепочка миграций остаётся линейной.
- Деньги — `Decimal`, даты — `DateTime` в UTC.
- `npm run prisma:check-drift` сверяет `schema.prisma` с базой после миграций. Красный результат значит, что изменение схемы не попало в миграцию.

## Проверки перед пушем

```bash
git fetch origin main && git merge origin/main
npm run lint && npm run typecheck && npm test && npm run build
npm run prisma:check-drift
```

Те же шаги выполняет CI (`.github/workflows/ci.yml`) на каждый PR в `main` на чистом PostgreSQL 16. CI ничего не разворачивает.

Каталог `services/` исключён из корневых `tsconfig.json` и ESLint: там лежат отдельные пакеты со своими зависимостями, например коннектор Exchange (`services/exchange-connector`). Пакет проверяется своими командами `npm ci`, `npm run typecheck`, `npm run lint` (если есть) и `npm test` в своём каталоге, а в CI — отдельным workflow `.github/workflows/connector.yml`, который запускается только при изменениях в пакете.

Unit-тесты пишутся на `node:test` и лежат в `tests/*.test.ts`. Зависимости передаются параметрами, как в `lib/*-route.ts`, поэтому база для них не нужна. Отдельный запуск одного файла: `npx tsx --test tests/role-policy.test.ts`.

## Частые проблемы

| Симптом | Причина и что сделать |
|---|---|
| `ORIGIN_DENIED` при сохранении формы | Сайт открыт не по адресу из `APP_BASE_URL`. Откройте `http://127.0.0.1:3000` или поправьте `.env`. |
| `FEATURE_DISABLED` 404 на странице или API | Маршрут не зарегистрирован или выключен флаг `UKETRO_FEATURE_*` в `.env`. |
| `P1001: Can't reach database server` | Кластер не запущен: `npm run db:dev`. |
| `npm test` локально падает на `FEATURE_DISABLED`, а в CI зелёный | В `.env` попали флаги `UKETRO_FEATURE_*`. Перенесите их в `.env.development.local`. |
| `initdb: cannot be run as root` | Запустите скрипт заново: он сам переключается на пользователя `postgres`. Если такого пользователя нет, используйте Docker. |
| Порт 5433 занят | `DEV_DB_PORT=5434 npm run db:dev`, затем поправьте `DATABASE_URL` в `.env`. |
