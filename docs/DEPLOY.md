# Развёртывание — УК ЭТРО Stage 3

Запрещено: незакоммиченные schema-writes, dev-migrations, demo seed, печать секретов,
Windows-сборка как Linux runtime, переписывание истории.

## Слоты
- blue:3001 и green:3002 на 127.0.0.1
- текущий production (на момент G1–G3): release 20260826-stage2, blue:3001
- кандидат stage3 собирается в свободном слоте (green, если blue живой)
- откат: прежний слот остаётся тёплым

## Порядок
1. Linux/Node 22, `etro-build`, checksummed source.
2. `prisma migrate deploy` на acceptance и production (additive:
   20260826000200 TenantDocument, 20260826000300 Premise.tenantId).
3. Slot env: HELPDESK, ADMIN_PROPERTIES, DOCUMENTS, REPORTS, RATINGS,
   EXCEL_EXPORT = true. Landlord/1C/SBIS/webhooks/drag/meters/settings = false.
4. Acceptance smoke, затем production DB env, smoke, `nginx -t`, symlink, reload.
5. current → новый слот. Прежний — откат.

## Переменные
См. `.env.example`. HOSTNAME=127.0.0.1, абсолютные UPLOAD_DIR / FEEDBACK_DIR /
CACHE_DIR / CATALOG_ASSET_DIR, RELEASE_ID.

## Этап 2

Ничего из этого раздела команда разработки на сервере не выполняет. Применяет пользователь при релизе.
Резервная копия перед релизом и откат релиза или модуля — `docs/ROLLBACK.md`.

### Миграции
`prisma migrate deploy` применяет миграции Этапа 2 по порядку. Первая —
`platform_user_roles`: в ней только `ALTER TYPE "UserRole" ADD VALUE`, потому что
новое значение enum нельзя использовать в той же транзакции. Все миграции Этапа 2
только добавляют таблицы, столбцы и значения enum; существующие данные не меняются.

Миграции PR-3: `platform_contract_source_key` (номер договора уникален внутри источника,
у текущих договоров `source = manual`), `platform_request_statuses` (только `ADD VALUE`),
`platform_request_events`, `platform_stored_files`. Заявки не переводятся в новые статусы:
экран заявок Этапа 1 работает с ними, как раньше.

### Права сотрудников и флаг подразделений
Пока `UKETRO_FEATURE_DEPARTMENTS=false`, роль `EMPLOYEE` видит и назначает все заявки, как в
Этапе 1. Включение флага меняет работу сотрудников: `EMPLOYEE` видит только назначенные ему заявки
и заявки подразделений, где он замещающий; новые заявки без исполнителя видят `ADMIN` и руководитель
подразделения заявки. Перед включением: завести подразделения, назначить руководителей и
замещающих, перевести координаторов заявок в `DEPT_HEAD`. Роли `DEPT_HEAD` и `CONTRACT_OFFICER`
сужены всегда, независимо от флага.

### Флаги Этапа 2
В production выключены, пока модуль не принят: `UKETRO_FEATURE_SERVICES`,
`INQUIRIES`, `EMPLOYEE_CABINET`, `PAID_WORKS`, `NOTIFICATIONS`,
`PREMISE_AVAILABILITY`, `MAIL`, `INGEST`, `MIGRATION`, `DEPARTMENTS`, `AUDIT`
(полное имя — с префиксом `UKETRO_FEATURE_`). Выключенный флаг даёт 404 на страницах
и API модуля и прячет пункт меню. Включать по одному после приёмки модуля.
`UKETRO_FEATURE_METERS` из Этапа 1 теперь флаг модуля приборов (ТЗ 3.5): запуск его
больше не запрещает, включать так же после приёмки. Остальные заглушки Этапа 1
(`LANDLORD`, `ONE_C`, `SBIS`, `WEBHOOKS`, `DRAG_AND_DROP`, `COMPLEX_EMAIL_TEMPLATES`,
`TENANT_NOTIFICATIONS`, `TENANT_SETTINGS`, `ADMIN_SETTINGS`) со значением `true`
по-прежнему не дают слоту запуститься.

### Поиск пользователей
Поиск в `/admin/users` не различает заглавные и строчные буквы кириллицы, если локаль
базы не `C` или `POSIX`. Проверить: `SELECT datctype FROM pg_database WHERE datname =
current_database();`. Подходят `ru_RU.UTF-8`, `en_US.UTF-8`, `C.UTF-8`; при `C` запрос
«иванов» не найдёт «Иванов», остальное работает.

### Лимит тела запроса в nginx
В шаблоне `deploy/nginx/uketro-site.conf.template` появился `client_max_body_size 32m`
для сайта и `64m` для `/api/ingest/`. Раньше директивы не было, и nginx принимал
тело только до 1 МБ: фото с телефона и PDF больше 1 МБ получали 413.

Проверить текущий сервер: `sudo nginx -T | grep client_max_body_size`. Пустой вывод
означает лимит 1 МБ. После выкладки нового шаблона: `nginx -t`, затем reload.

### Коннектор Exchange
`INGEST_TOKEN_SHA256` — sha256 токена коннектора в hex (не сам токен), `INGEST_MAX_BODY_MB`
(по умолчанию 50). Без `INGEST_TOKEN_SHA256` приём отвечает 503 даже при включённом
флаге `UKETRO_FEATURE_INGEST`.
