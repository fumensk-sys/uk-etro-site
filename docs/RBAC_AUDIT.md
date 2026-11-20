# Аудит прав доступа (RBAC/IDOR), Этап 2, п. 3.7

Дата: 20.11.2026. Основание: ТЗ 2.3–2.4 (права проверяются на сервере для просмотра, изменения, поиска, выгрузки и
скачивания), 3.6.5 (переписка — только уполномоченным), сценарий 12 (прямые запросы к чужим карточкам, письмам и
вложениям отклоняются; мастер не получает административных прав; письмо не выполняет активный код; опасные вложения
не публикуются).

## Как устроена проверка

1. **Поверхность (proxy.ts)** — `lib/stage1-surface.ts` + `lib/surface/modules/*.ts`: каждому маршруту и методу —
   роли или «без сессии»; маршрут без правила — 404. Машинный контур (`/api/ingest/*`, `/api/connector/*`) вне
   matcher proxy и закрыт `withMachine` (IP + HMAC + nonce + Bearer).
2. **Обработчик** — роль повторно (`withAuth({ roles })` или явная проверка) и **объект**: выборка в пределах
   области пользователя (`requestWhereForScope`, `meterAccess`, `canViewInquiry`, `tenantId`, …); чужой объект — 404,
   как несуществующий. Файлы — `/api/files/<id>`: PRIVATE только после `decideAccess(kind, ownerId, "download")`;
   незарегистрированный вид владельца — только ADMIN.
3. **Регрессия** — `tests/rbac-inventory.test.ts` строит матрицу по всем `app/api/**/route.ts`
   (`scripts/audit/rbac-inventory.ts`) и падает, если: появился маршрут без правила поверхности; без сессии открыт
   маршрут не из белого списка; финансы/настройки/пользователи/журнал доступны мастеру или арендатору; переписка
   или реестр 1С доступны кому-то кроме ADMIN и договорного отдела; админская запись доступна не только ADMIN.

## Найдено и исправлено

| # | Риск | Было | Исправлено |
|---|---|---|---|
| 1 | Мастер видел все обращения-лиды (ФИО, телефоны, e-mail заявителей) и выгружал CSV; конвертация принимала любой `assignedToId`/`premiseId` | `leadScope` = `{}` при выключенном флаге inquiries | Мастер — только назначенные (при выключенном inquiries — ничего); исполнитель — активный сотрудник, помещение существует (`lib/leads-route.ts`, `lib/leads-production.ts`) |
| 2 | Чужой документ арендатора отвечал 403 — подтверждал существование id | `tenant-documents-route.ts` | 404, как несуществующий; снят `pendingStage2` в `tests/api/access.spec.ts` |
| 3 | Сводка `/api/admin/overview` по всей УК — любому сотруднику, включая мастера | `allow(STAFF)` | ADMIN, DEPT_HEAD, CONTRACT_OFFICER (поверхность и обработчик) |
| 4 | Связывание обращения с заявкой/арендатором мастером раскрывало существование чужих id | `link` для всех видящих обращение | Мастеру — 403 (`lib/inquiries/update-route.ts`) |
| 5 | Карточка заявки отдавала арендную ставку помещения и e-mail авторов комментариев всем участникам | `serializeRequest` | Поля убраны (`lib/request-serializers.ts`) |
| 6 | `/api/uploads/<имя>` (Этап 1) отдавал любой файл UPLOAD_DIR без сессии — защищал только proxy | обработчик без проверки | Маршрут выведен: всегда 404 |
| 7 | `/api/documents/<id>/download` (Этап 1, закрыт proxy) открывал мастеру все договорные документы | `EMPLOYEE` = все | ADMIN и договорной отдел |
| 8 | Нет ограничения частоты скачивания закрытых файлов (перебор id) | — | `file-download`: 300/мин на пользователя и IP, 429 (`lib/files/files-route.ts`) |
| 9 | Переписка: не было API чтения, очереди разбора и проверок прав | только приём | `/api/mail/messages*` — ADMIN и договорной отдел, 404 остальным; HTML очищается повторно при выдаче; вложения — только STORED+CLEAN, nosniff, CSP sandbox, SVG/HTML как octet-stream; связи и скачивания — в журнале (`tests/integration/mail-read.itest.ts`) |
| 10 | Реестр 1С без API карточки | — | `/api/counterparties*` — только чтение, ADMIN и договорной отдел; файлы — через `/api/files` с журналом |

## Открытые вопросы (решение Заказчика, протокол настройки)

- **Мастер при выключенном флаге `departments`** видит и ведёт все заявки (решение Этапа 1, `lib/access/requests.ts`).
  Для Этапа 2 **`UKETRO_FEATURE_DEPARTMENTS=true` обязателен** — тогда мастер видит только назначенные и заявки
  подразделений, где замещает. Внесено в чек-лист релиза (`docs/STAGE2_BACKEND_HANDOFF.md`).
- **Руководитель подразделения и финансы**: DEPT_HEAD читает тарифы, расчёты начислений и их выгрузку
  (`BILLING_VIEW_ROLES`). Если «финансовые документы» — только ADMIN и договорной отдел, убрать DEPT_HEAD в
  `lib/billing/access.ts` и `lib/surface/modules/meters.ts`.
- **Кто читает переписку**: сейчас ADMIN и договорной отдел (`MAIL_ROLES`, `lib/mail/read/service.ts`).
  Руководителям подразделений — по согласованию (перечень ящиков и доступов — ТЗ 3.6.1, 3.6.9).

## Покрытие тестами

- Матрица и белые списки: `tests/rbac-inventory.test.ts`.
- Прямые запросы (Playwright API, сценарий 12): `tests/api/access.spec.ts` — аноним, межсайтовые запросы, чужие
  заявки/фото/комментарии/документы арендатора, разделы администратора, мастер на чужой задаче, финансы, переписка,
  реестр 1С, настройки, сводка, лиды.
- Объектный уровень на PostgreSQL: `tests/integration/request-access.itest.ts`, `request-list.itest.ts`,
  `tenant-requests.itest.ts`, `stored-files.itest.ts`, `paid-works.itest.ts`, `mail-read.itest.ts`,
  `settings-push.itest.ts`, `import-1c.itest.ts`.
- Файлы и сканы 1С: `tests/files.test.ts`, `tests/lease-access.test.ts`, `tests/file-thumbnails.test.ts`.

## Матрица маршрутов

Генерируется: `node node_modules/tsx/dist/cli.mjs scripts/audit/rbac-inventory.ts`. «Proxy»: сессия — нужна сессия и
одна из ролей; без сессии — права проверяет обработчик (белый список); закрыт — 404 до обработчика.

| ╨Ь╨╡╤В╨╛╨┤ | ╨Я╤Г╤В╤М | Proxy | ╨а╨╛╨╗╨╕ | ╨Я╤А╨╛╨▓╨╡╤А╨║╨░ ╨▓ ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║╨╡ |
|---|---|---|---|---|
| PATCH | `/api/admin/contracts/:id` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN | ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║ ╨╝╨╛╨┤╤Г╨╗╤П |
| GET | `/api/admin/contracts` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN | ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║ ╨╝╨╛╨┤╤Г╨╗╤П |
| POST | `/api/admin/contracts` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN | ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║ ╨╝╨╛╨┤╤Г╨╗╤П |
| POST | `/api/admin/documents/:id/replace` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN | тАФ |
| PUT | `/api/admin/notification-rules/:eventType` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN | ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║ ╨╝╨╛╨┤╤Г╨╗╤П |
| DELETE | `/api/admin/notification-rules/:eventType` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN | ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║ ╨╝╨╛╨┤╤Г╨╗╤П |
| GET | `/api/admin/notification-rules` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN | ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║ ╨╝╨╛╨┤╤Г╨╗╤П |
| GET | `/api/admin/overview` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN, DEPT_HEAD, CONTRACT_OFFICER | тАФ |
| GET | `/api/admin/properties/:id/photos/:photoId` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN | ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║ ╨╝╨╛╨┤╤Г╨╗╤П |
| DELETE | `/api/admin/properties/:id/photos/:photoId` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN | ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║ ╨╝╨╛╨┤╤Г╨╗╤П |
| GET | `/api/admin/properties/:id/photos` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN | ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║ ╨╝╨╛╨┤╤Г╨╗╤П |
| POST | `/api/admin/properties/:id/photos` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN | ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║ ╨╝╨╛╨┤╤Г╨╗╤П |
| PATCH | `/api/admin/properties/:id` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN | ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║ ╨╝╨╛╨┤╤Г╨╗╤П |
| GET | `/api/admin/properties` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN | ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║ ╨╝╨╛╨┤╤Г╨╗╤П |
| POST | `/api/admin/properties` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN | ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║ ╨╝╨╛╨┤╤Г╨╗╤П |
| GET | `/api/admin/reports` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN | тАФ |
| GET | `/api/admin/settings/:key` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN | тАФ |
| PATCH | `/api/admin/settings/:key` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN | тАФ |
| GET | `/api/admin/settings` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN | тАФ |
| GET | `/api/audit` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN | тАФ |
| POST | `/api/auth/login` | ╨▒╨╡╨╖ ╤Б╨╡╤Б╤Б╨╕╨╕ | тАФ | тАФ |
| GET | `/api/auth/logout` | ╨▒╨╡╨╖ ╤Б╨╡╤Б╤Б╨╕╨╕ | тАФ | тАФ |
| POST | `/api/auth/logout` | ╨▒╨╡╨╖ ╤Б╨╡╤Б╤Б╨╕╨╕ | тАФ | тАФ |
| POST | `/api/auth/password-reset/confirm` | ╨▒╨╡╨╖ ╤Б╨╡╤Б╤Б╨╕╨╕ | тАФ | тАФ |
| POST | `/api/auth/password-reset/request` | ╨▒╨╡╨╖ ╤Б╨╡╤Б╤Б╨╕╨╕ | тАФ | тАФ |
| POST | `/api/auth/register` | ╨╖╨░╨║╤А╤Л╤В (404) | тАФ | тАФ |
| GET | `/api/buildings/:id` | ╨╖╨░╨║╤А╤Л╤В (404) | тАФ | тАФ |
| PUT | `/api/buildings/:id` | ╨╖╨░╨║╤А╤Л╤В (404) | тАФ | тАФ |
| DELETE | `/api/buildings/:id` | ╨╖╨░╨║╤А╤Л╤В (404) | тАФ | тАФ |
| GET | `/api/buildings` | ╨╖╨░╨║╤А╤Л╤В (404) | тАФ | тАФ |
| POST | `/api/buildings` | ╨╖╨░╨║╤А╤Л╤В (404) | тАФ | тАФ |
| GET | `/api/charges/:id/export` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN, DEPT_HEAD, CONTRACT_OFFICER | тАФ |
| GET | `/api/charges/:id` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN, DEPT_HEAD, CONTRACT_OFFICER | тАФ |
| PATCH | `/api/charges/:id` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN | тАФ |
| GET | `/api/charges` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN, DEPT_HEAD, CONTRACT_OFFICER | тАФ |
| POST | `/api/charges` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN | тАФ |
| POST | `/api/connector/v1/email-outbox/claim` | ╨╖╨░╨║╤А╤Л╤В (404) | тАФ | machine (IP + HMAC + nonce + Bearer) |
| POST | `/api/connector/v1/email-outbox/result` | ╨╖╨░╨║╤А╤Л╤В (404) | тАФ | machine (IP + HMAC + nonce + Bearer) |
| GET | `/api/contracts/:id/documents` | ╨╖╨░╨║╤А╤Л╤В (404) | тАФ | тАФ |
| PUT | `/api/contracts/:id` | ╨╖╨░╨║╤А╤Л╤В (404) | тАФ | тАФ |
| DELETE | `/api/contracts/:id` | ╨╖╨░╨║╤А╤Л╤В (404) | тАФ | тАФ |
| GET | `/api/contracts` | ╨╖╨░╨║╤А╤Л╤В (404) | тАФ | тАФ |
| POST | `/api/contracts` | ╨╖╨░╨║╤А╤Л╤В (404) | тАФ | тАФ |
| GET | `/api/counterparties/:id` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN, CONTRACT_OFFICER | тАФ |
| GET | `/api/counterparties` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN, CONTRACT_OFFICER | тАФ |
| PATCH | `/api/departments/:id` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN | тАФ |
| GET | `/api/departments` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN | тАФ |
| POST | `/api/departments` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN | тАФ |
| GET | `/api/documents/:id/download` | ╨╖╨░╨║╤А╤Л╤В (404) | тАФ | тАФ |
| POST | `/api/documents/:id/send` | ╨╖╨░╨║╤А╤Л╤В (404) | тАФ | тАФ |
| POST | `/api/documents/upload` | ╨╖╨░╨║╤А╤Л╤В (404) | тАФ | тАФ |
| POST | `/api/employee/tasks/:id/actions` | ╤Б╨╡╤Б╤Б╨╕╤П | EMPLOYEE, DEPT_HEAD | тАФ |
| DELETE | `/api/employee/tasks/:id/photos/:photoId` | ╤Б╨╡╤Б╤Б╨╕╤П | EMPLOYEE, DEPT_HEAD | тАФ |
| POST | `/api/employee/tasks/:id/photos` | ╤Б╨╡╤Б╤Б╨╕╤П | EMPLOYEE, DEPT_HEAD | тАФ |
| POST | `/api/employee/team/tasks/:id/assign` | ╤Б╨╡╤Б╤Б╨╕╤П | EMPLOYEE, DEPT_HEAD | тАФ |
| POST | `/api/employee/team/tasks/:id/return` | ╤Б╨╡╤Б╤Б╨╕╤П | EMPLOYEE, DEPT_HEAD | тАФ |
| POST | `/api/feedback` | ╨▒╨╡╨╖ ╤Б╨╡╤Б╤Б╨╕╨╕ | тАФ | тАФ |
| GET | `/api/files/:id` | ╨▒╨╡╨╖ ╤Б╨╡╤Б╤Б╨╕╨╕ | тАФ | тАФ |
| GET | `/api/health/live` | ╨▒╨╡╨╖ ╤Б╨╡╤Б╤Б╨╕╨╕ | тАФ | ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║ ╨╝╨╛╨┤╤Г╨╗╤П |
| GET | `/api/health/ready` | ╨▒╨╡╨╖ ╤Б╨╡╤Б╤Б╨╕╨╕ | тАФ | ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║ ╨╝╨╛╨┤╤Г╨╗╤П |
| GET | `/api/helpdesk/premises` | ╤Б╨╡╤Б╤Б╨╕╤П | TENANT, ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | ╤Б╨╡╤Б╤Б╨╕╤П ╨▓ ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║╨╡ |
| PUT | `/api/ingest/v1/blobs/:sha256` | ╨╖╨░╨║╤А╤Л╤В (404) | тАФ | machine (IP + HMAC + nonce + Bearer) |
| POST | `/api/ingest/v1/errors` | ╨╖╨░╨║╤А╤Л╤В (404) | тАФ | machine (IP + HMAC + nonce + Bearer) |
| POST | `/api/ingest/v1/heartbeat` | ╨╖╨░╨║╤А╤Л╤В (404) | тАФ | machine (IP + HMAC + nonce + Bearer) |
| GET | `/api/ingest/v1/messages/lookup` | ╨╖╨░╨║╤А╤Л╤В (404) | тАФ | machine (IP + HMAC + nonce + Bearer) |
| POST | `/api/ingest/v1/messages` | ╨╖╨░╨║╤А╤Л╤В (404) | тАФ | machine (IP + HMAC + nonce + Bearer) |
| POST | `/api/inquiries/:id/request` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | тАФ |
| GET | `/api/inquiries/:id` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║ ╨╝╨╛╨┤╤Г╨╗╤П |
| PATCH | `/api/inquiries/:id` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║ ╨╝╨╛╨┤╤Г╨╗╤П |
| GET | `/api/inquiries/form-token` | ╨▒╨╡╨╖ ╤Б╨╡╤Б╤Б╨╕╨╕ | тАФ | ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║ ╨╝╨╛╨┤╤Г╨╗╤П |
| GET | `/api/inquiries` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║ ╨╝╨╛╨┤╤Г╨╗╤П |
| POST | `/api/inquiries` | ╨▒╨╡╨╖ ╤Б╨╡╤Б╤Б╨╕╨╕ | тАФ | ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║ ╨╝╨╛╨┤╤Г╨╗╤П |
| PATCH | `/api/inquiries/routing-rules/:id` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN | ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║ ╨╝╨╛╨┤╤Г╨╗╤П |
| DELETE | `/api/inquiries/routing-rules/:id` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN | ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║ ╨╝╨╛╨┤╤Г╨╗╤П |
| GET | `/api/inquiries/routing-rules` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN | ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║ ╨╝╨╛╨┤╤Г╨╗╤П |
| POST | `/api/inquiries/routing-rules` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN | ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║ ╨╝╨╛╨┤╤Г╨╗╤П |
| PATCH | `/api/leads/:id/approve` | ╨╖╨░╨║╤А╤Л╤В (404) | тАФ | тАФ |
| POST | `/api/leads/:id/convert` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║ ╨╝╨╛╨┤╤Г╨╗╤П |
| PATCH | `/api/leads/:id` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║ ╨╝╨╛╨┤╤Г╨╗╤П |
| GET | `/api/leads` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | тАФ |
| POST | `/api/leads` | ╨▒╨╡╨╖ ╤Б╨╡╤Б╤Б╨╕╨╕ | тАФ | тАФ |
| GET | `/api/mail/messages/:id/attachments/:attachmentId` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN, CONTRACT_OFFICER | тАФ |
| DELETE | `/api/mail/messages/:id/links/:linkId` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN, CONTRACT_OFFICER | тАФ |
| POST | `/api/mail/messages/:id/links` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN, CONTRACT_OFFICER | тАФ |
| GET | `/api/mail/messages/:id` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN, CONTRACT_OFFICER | тАФ |
| PATCH | `/api/mail/messages/:id` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN, CONTRACT_OFFICER | тАФ |
| GET | `/api/mail/messages` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN, CONTRACT_OFFICER | тАФ |
| GET | `/api/meters/:id/consumption` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE, TENANT | тАФ |
| PATCH | `/api/meters/:id/events/:eventId` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN | тАФ |
| GET | `/api/meters/:id/events` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE, TENANT | тАФ |
| POST | `/api/meters/:id/events` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN | тАФ |
| PATCH | `/api/meters/:id/readings/:readingId` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN, DEPT_HEAD, EMPLOYEE, TENANT | тАФ |
| GET | `/api/meters/:id/readings` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE, TENANT | тАФ |
| POST | `/api/meters/:id/readings` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN, DEPT_HEAD, EMPLOYEE, TENANT | тАФ |
| GET | `/api/meters/:id` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE, TENANT | тАФ |
| PATCH | `/api/meters/:id` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN | тАФ |
| PUT | `/api/meters/:id/shares` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN | тАФ |
| GET | `/api/meters/export` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN, DEPT_HEAD, CONTRACT_OFFICER | тАФ |
| GET | `/api/meters/options` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║ ╨╝╨╛╨┤╤Г╨╗╤П |
| POST | `/api/meters/photos` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN, DEPT_HEAD, EMPLOYEE, TENANT | тАФ |
| GET | `/api/meters/readings` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | тАФ |
| GET | `/api/meters` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE, TENANT | тАФ |
| POST | `/api/meters` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN | тАФ |
| POST | `/api/notifications/read` | ╤Б╨╡╤Б╤Б╨╕╤П | TENANT, ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║ ╨╝╨╛╨┤╤Г╨╗╤П |
| GET | `/api/notifications` | ╤Б╨╡╤Б╤Б╨╕╤П | TENANT, ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║ ╨╝╨╛╨┤╤Г╨╗╤П |
| GET | `/api/notifications/unread-count` | ╤Б╨╡╤Б╤Б╨╕╤П | TENANT, ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║ ╨╝╨╛╨┤╤Г╨╗╤П |
| POST | `/api/paid-works/:requestId/documents` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN, CONTRACT_OFFICER | ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║ ╨╝╨╛╨┤╤Г╨╗╤П |
| GET | `/api/paid-works/:requestId` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN, CONTRACT_OFFICER | ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║ ╨╝╨╛╨┤╤Г╨╗╤П |
| PATCH | `/api/paid-works/:requestId` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN, CONTRACT_OFFICER | ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║ ╨╝╨╛╨┤╤Г╨╗╤П |
| GET | `/api/paid-works` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN, CONTRACT_OFFICER | ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║ ╨╝╨╛╨┤╤Г╨╗╤П |
| PATCH | `/api/premises/:id/availability` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN | тАФ |
| GET | `/api/premises/:id/meters` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE, TENANT | тАФ |
| DELETE | `/api/premises/:id/photos/:photoId` | ╨╖╨░╨║╤А╤Л╤В (404) | тАФ | тАФ |
| GET | `/api/premises/:id/photos` | ╨╖╨░╨║╤А╤Л╤В (404) | тАФ | тАФ |
| POST | `/api/premises/:id/photos` | ╨╖╨░╨║╤А╤Л╤В (404) | тАФ | тАФ |
| PATCH | `/api/premises/:id/photos` | ╨╖╨░╨║╤А╤Л╤В (404) | тАФ | тАФ |
| POST | `/api/premises/:id/readiness` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | тАФ |
| PUT | `/api/premises/:id` | ╨╖╨░╨║╤А╤Л╤В (404) | тАФ | тАФ |
| DELETE | `/api/premises/:id` | ╨╖╨░╨║╤А╤Л╤В (404) | тАФ | тАФ |
| GET | `/api/premises/availability` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | тАФ |
| GET | `/api/premises/display-rule` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | тАФ |
| PUT | `/api/premises/display-rule` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN | тАФ |
| POST | `/api/premises` | ╨╖╨░╨║╤А╤Л╤В (404) | тАФ | тАФ |
| GET | `/api/public/catalog-photos/:hash` | ╨▒╨╡╨╖ ╤Б╨╡╤Б╤Б╨╕╨╕ | тАФ | тАФ |
| GET | `/api/push/config` | ╤Б╨╡╤Б╤Б╨╕╤П | TENANT, ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║ ╨╝╨╛╨┤╤Г╨╗╤П |
| POST | `/api/push/subscribe` | ╤Б╨╡╤Б╤Б╨╕╤П | TENANT, ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║ ╨╝╨╛╨┤╤Г╨╗╤П |
| POST | `/api/push/unsubscribe` | ╤Б╨╡╤Б╤Б╨╕╤П | TENANT, ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║ ╨╝╨╛╨┤╤Г╨╗╤П |
| PUT | `/api/request-templates/:id` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | тАФ |
| DELETE | `/api/request-templates/:id` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | тАФ |
| GET | `/api/request-templates` | ╤Б╨╡╤Б╤Б╨╕╤П | TENANT, ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | тАФ |
| POST | `/api/request-templates` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN | тАФ |
| GET | `/api/requests/:id/attachments/:attachmentId` | ╤Б╨╡╤Б╤Б╨╕╤П | TENANT, ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║ ╨╝╨╛╨┤╤Г╨╗╤П |
| POST | `/api/requests/:id/attachments` | ╤Б╨╡╤Б╤Б╨╕╤П | TENANT, ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | тАФ |
| POST | `/api/requests/:id/cancel` | ╤Б╨╡╤Б╤Б╨╕╤П | TENANT, ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║ ╨╝╨╛╨┤╤Г╨╗╤П |
| POST | `/api/requests/:id/comments` | ╤Б╨╡╤Б╤Б╨╕╤П | TENANT, ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | тАФ |
| POST | `/api/requests/:id/rating` | ╨▒╨╡╨╖ ╤Б╨╡╤Б╤Б╨╕╨╕ | тАФ | тАФ |
| GET | `/api/requests/:id` | ╤Б╨╡╤Б╤Б╨╕╤П | TENANT, ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | тАФ |
| PATCH | `/api/requests/:id` | ╤Б╨╡╤Б╤Б╨╕╤П | TENANT, ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | тАФ |
| PATCH | `/api/requests/:id/status` | ╤Б╨╡╤Б╤Б╨╕╤П | TENANT, ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | тАФ |
| GET | `/api/requests` | ╤Б╨╡╤Б╤Б╨╕╤П | TENANT, ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | тАФ |
| POST | `/api/requests` | ╤Б╨╡╤Б╤Б╨╕╤П | TENANT, ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | тАФ |
| PATCH | `/api/services/:id` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN | ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║ ╨╝╨╛╨┤╤Г╨╗╤П |
| GET | `/api/services` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN | ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║ ╨╝╨╛╨┤╤Г╨╗╤П |
| POST | `/api/services` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN | ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║ ╨╝╨╛╨┤╤Г╨╗╤П |
| PATCH | `/api/tariffs/:id` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN | тАФ |
| GET | `/api/tariffs` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN, DEPT_HEAD, CONTRACT_OFFICER | тАФ |
| POST | `/api/tariffs` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN | тАФ |
| GET | `/api/tenant-contracts` | ╤Б╨╡╤Б╤Б╨╕╤П | TENANT | ╤Б╨╡╤Б╤Б╨╕╤П ╨▓ ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║╨╡ |
| GET | `/api/tenant-documents/:id/download` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN, TENANT | ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║ ╨╝╨╛╨┤╤Г╨╗╤П |
| DELETE | `/api/tenant-documents/:id` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN | ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║ ╨╝╨╛╨┤╤Г╨╗╤П |
| GET | `/api/tenant-documents` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN, TENANT | ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║ ╨╝╨╛╨┤╤Г╨╗╤П |
| POST | `/api/tenant-documents` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN, TENANT | ╨╛╨▒╤А╨░╨▒╨╛╤В╤З╨╕╨║ ╨╝╨╛╨┤╤Г╨╗╤П |
| GET | `/api/uploads/:filename` | ╨╖╨░╨║╤А╤Л╤В (404) | тАФ | тАФ |
| PUT | `/api/users/:id` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN | тАФ |
| GET | `/api/users/me` | ╤Б╨╡╤Б╤Б╨╕╤П | TENANT, ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | тАФ |
| PUT | `/api/users/me` | ╨╖╨░╨║╤А╤Л╤В (404) | тАФ | тАФ |
| GET | `/api/users` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN | тАФ |
| POST | `/api/users` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN | тАФ |
| GET | `/api/webhooks/sbis` | ╨╖╨░╨║╤А╤Л╤В (404) | тАФ | тАФ |
| POST | `/api/webhooks/sbis` | ╨╖╨░╨║╤А╤Л╤В (404) | тАФ | тАФ |
| PATCH | `/api/work-types/:id` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN | тАФ |
| GET | `/api/work-types` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | тАФ |
| POST | `/api/work-types` | ╤Б╨╡╤Б╤Б╨╕╤П | ADMIN | тАФ |
