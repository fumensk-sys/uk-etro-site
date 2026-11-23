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

| Метод | Путь | Proxy | Роли | Проверка в обработчике |
|---|---|---|---|---|
| GET | `/api/admin/connector/status` | сессия | ADMIN | machine (IP + HMAC + nonce + Bearer) |
| PATCH | `/api/admin/contracts/:id` | сессия | ADMIN | обработчик модуля |
| GET | `/api/admin/contracts` | сессия | ADMIN | обработчик модуля |
| POST | `/api/admin/contracts` | сессия | ADMIN | обработчик модуля |
| POST | `/api/admin/documents/:id/replace` | сессия | ADMIN | — |
| POST | `/api/admin/email-outbox/:id/retry` | сессия | ADMIN | — |
| GET | `/api/admin/email-outbox` | сессия | ADMIN | — |
| PUT | `/api/admin/notification-rules/:eventType` | сессия | ADMIN | обработчик модуля |
| DELETE | `/api/admin/notification-rules/:eventType` | сессия | ADMIN | обработчик модуля |
| GET | `/api/admin/notification-rules` | сессия | ADMIN | обработчик модуля |
| GET | `/api/admin/overview` | сессия | ADMIN, DEPT_HEAD, CONTRACT_OFFICER | — |
| GET | `/api/admin/properties/:id/photos/:photoId` | сессия | ADMIN | обработчик модуля |
| DELETE | `/api/admin/properties/:id/photos/:photoId` | сессия | ADMIN | обработчик модуля |
| GET | `/api/admin/properties/:id/photos` | сессия | ADMIN | обработчик модуля |
| POST | `/api/admin/properties/:id/photos` | сессия | ADMIN | обработчик модуля |
| PATCH | `/api/admin/properties/:id` | сессия | ADMIN | обработчик модуля |
| GET | `/api/admin/properties` | сессия | ADMIN | обработчик модуля |
| POST | `/api/admin/properties` | сессия | ADMIN | обработчик модуля |
| GET | `/api/admin/reports` | сессия | ADMIN | — |
| GET | `/api/admin/settings/:key` | сессия | ADMIN | — |
| PATCH | `/api/admin/settings/:key` | сессия | ADMIN | — |
| GET | `/api/admin/settings` | сессия | ADMIN | — |
| GET | `/api/audit` | сессия | ADMIN | — |
| POST | `/api/auth/login` | без сессии | — | — |
| GET | `/api/auth/logout` | без сессии | — | — |
| POST | `/api/auth/logout` | без сессии | — | — |
| POST | `/api/auth/password-reset/confirm` | без сессии | — | — |
| POST | `/api/auth/password-reset/request` | без сессии | — | — |
| POST | `/api/auth/register` | закрыт (404) | — | — |
| GET | `/api/buildings/:id` | закрыт (404) | — | — |
| PUT | `/api/buildings/:id` | закрыт (404) | — | — |
| DELETE | `/api/buildings/:id` | закрыт (404) | — | — |
| GET | `/api/buildings` | закрыт (404) | — | — |
| POST | `/api/buildings` | закрыт (404) | — | — |
| GET | `/api/charges/:id/export` | сессия | ADMIN, DEPT_HEAD, CONTRACT_OFFICER | — |
| GET | `/api/charges/:id` | сессия | ADMIN, DEPT_HEAD, CONTRACT_OFFICER | — |
| PATCH | `/api/charges/:id` | сессия | ADMIN | — |
| GET | `/api/charges` | сессия | ADMIN, DEPT_HEAD, CONTRACT_OFFICER | — |
| POST | `/api/charges` | сессия | ADMIN | — |
| POST | `/api/connector/v1/email-outbox/claim` | закрыт (404) | — | machine (IP + HMAC + nonce + Bearer) |
| POST | `/api/connector/v1/email-outbox/result` | закрыт (404) | — | machine (IP + HMAC + nonce + Bearer) |
| GET | `/api/contracts/:id/documents` | закрыт (404) | — | — |
| PUT | `/api/contracts/:id` | закрыт (404) | — | — |
| DELETE | `/api/contracts/:id` | закрыт (404) | — | — |
| GET | `/api/contracts` | закрыт (404) | — | — |
| POST | `/api/contracts` | закрыт (404) | — | — |
| GET | `/api/counterparties/:id` | сессия | ADMIN, CONTRACT_OFFICER | — |
| GET | `/api/counterparties` | сессия | ADMIN, CONTRACT_OFFICER | — |
| PATCH | `/api/departments/:id` | сессия | ADMIN | — |
| GET | `/api/departments` | сессия | ADMIN | — |
| POST | `/api/departments` | сессия | ADMIN | — |
| GET | `/api/documents/:id/download` | закрыт (404) | — | — |
| POST | `/api/documents/:id/send` | закрыт (404) | — | — |
| POST | `/api/documents/upload` | закрыт (404) | — | — |
| POST | `/api/employee/tasks/:id/actions` | сессия | EMPLOYEE, DEPT_HEAD | — |
| DELETE | `/api/employee/tasks/:id/photos/:photoId` | сессия | EMPLOYEE, DEPT_HEAD | — |
| POST | `/api/employee/tasks/:id/photos` | сессия | EMPLOYEE, DEPT_HEAD | — |
| POST | `/api/employee/team/tasks/:id/assign` | сессия | EMPLOYEE, DEPT_HEAD | — |
| POST | `/api/employee/team/tasks/:id/return` | сессия | EMPLOYEE, DEPT_HEAD | — |
| POST | `/api/feedback` | без сессии | — | — |
| GET | `/api/files/:id` | без сессии | — | — |
| GET | `/api/health/live` | без сессии | — | обработчик модуля |
| GET | `/api/health/ready` | без сессии | — | обработчик модуля |
| GET | `/api/helpdesk/premises` | сессия | TENANT, ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | сессия в обработчике |
| PUT | `/api/ingest/v1/blobs/:sha256` | закрыт (404) | — | machine (IP + HMAC + nonce + Bearer) |
| POST | `/api/ingest/v1/errors` | закрыт (404) | — | machine (IP + HMAC + nonce + Bearer) |
| POST | `/api/ingest/v1/heartbeat` | закрыт (404) | — | machine (IP + HMAC + nonce + Bearer) |
| GET | `/api/ingest/v1/messages/lookup` | закрыт (404) | — | machine (IP + HMAC + nonce + Bearer) |
| POST | `/api/ingest/v1/messages` | закрыт (404) | — | machine (IP + HMAC + nonce + Bearer) |
| POST | `/api/inquiries/:id/request` | сессия | ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | — |
| GET | `/api/inquiries/:id` | сессия | ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | обработчик модуля |
| PATCH | `/api/inquiries/:id` | сессия | ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | обработчик модуля |
| GET | `/api/inquiries/form-token` | без сессии | — | обработчик модуля |
| GET | `/api/inquiries` | сессия | ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | обработчик модуля |
| POST | `/api/inquiries` | без сессии | — | обработчик модуля |
| PATCH | `/api/inquiries/routing-rules/:id` | сессия | ADMIN | обработчик модуля |
| DELETE | `/api/inquiries/routing-rules/:id` | сессия | ADMIN | обработчик модуля |
| GET | `/api/inquiries/routing-rules` | сессия | ADMIN | обработчик модуля |
| POST | `/api/inquiries/routing-rules` | сессия | ADMIN | обработчик модуля |
| PATCH | `/api/leads/:id/approve` | закрыт (404) | — | — |
| POST | `/api/leads/:id/convert` | сессия | ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | обработчик модуля |
| PATCH | `/api/leads/:id` | сессия | ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | обработчик модуля |
| GET | `/api/leads` | сессия | ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | — |
| POST | `/api/leads` | без сессии | — | — |
| GET | `/api/mail/messages/:id/attachments/:attachmentId` | сессия | ADMIN, CONTRACT_OFFICER | — |
| DELETE | `/api/mail/messages/:id/links/:linkId` | сессия | ADMIN, CONTRACT_OFFICER | — |
| POST | `/api/mail/messages/:id/links` | сессия | ADMIN, CONTRACT_OFFICER | — |
| DELETE | `/api/mail/messages/:id/publish/:pubId` | сессия | ADMIN, CONTRACT_OFFICER | — |
| GET | `/api/mail/messages/:id/publish` | сессия | ADMIN, CONTRACT_OFFICER | — |
| POST | `/api/mail/messages/:id/publish` | сессия | ADMIN, CONTRACT_OFFICER | — |
| GET | `/api/mail/messages/:id` | сессия | ADMIN, CONTRACT_OFFICER | — |
| PATCH | `/api/mail/messages/:id` | сессия | ADMIN, CONTRACT_OFFICER | — |
| GET | `/api/mail/messages` | сессия | ADMIN, CONTRACT_OFFICER | — |
| GET | `/api/meters/:id/consumption` | сессия | ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE, TENANT | — |
| PATCH | `/api/meters/:id/events/:eventId` | сессия | ADMIN | — |
| GET | `/api/meters/:id/events` | сессия | ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE, TENANT | — |
| POST | `/api/meters/:id/events` | сессия | ADMIN | — |
| PATCH | `/api/meters/:id/readings/:readingId` | сессия | ADMIN, DEPT_HEAD, EMPLOYEE, TENANT | — |
| GET | `/api/meters/:id/readings` | сессия | ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE, TENANT | — |
| POST | `/api/meters/:id/readings` | сессия | ADMIN, DEPT_HEAD, EMPLOYEE, TENANT | — |
| GET | `/api/meters/:id` | сессия | ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE, TENANT | — |
| PATCH | `/api/meters/:id` | сессия | ADMIN | — |
| PUT | `/api/meters/:id/shares` | сессия | ADMIN | — |
| GET | `/api/meters/export` | сессия | ADMIN, DEPT_HEAD, CONTRACT_OFFICER | — |
| GET | `/api/meters/options` | сессия | ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | обработчик модуля |
| POST | `/api/meters/photos` | сессия | ADMIN, DEPT_HEAD, EMPLOYEE, TENANT | — |
| GET | `/api/meters/readings` | сессия | ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | — |
| GET | `/api/meters` | сессия | ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE, TENANT | — |
| POST | `/api/meters` | сессия | ADMIN | — |
| POST | `/api/notifications/read` | сессия | TENANT, ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | обработчик модуля |
| GET | `/api/notifications` | сессия | TENANT, ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | обработчик модуля |
| GET | `/api/notifications/unread-count` | сессия | TENANT, ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | обработчик модуля |
| POST | `/api/paid-works/:requestId/documents` | сессия | ADMIN, CONTRACT_OFFICER | обработчик модуля |
| GET | `/api/paid-works/:requestId` | сессия | ADMIN, CONTRACT_OFFICER | обработчик модуля |
| PATCH | `/api/paid-works/:requestId` | сессия | ADMIN, CONTRACT_OFFICER | обработчик модуля |
| GET | `/api/paid-works` | сессия | ADMIN, CONTRACT_OFFICER | обработчик модуля |
| PATCH | `/api/premises/:id/availability` | сессия | ADMIN | — |
| GET | `/api/premises/:id/meters` | сессия | ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE, TENANT | — |
| DELETE | `/api/premises/:id/photos/:photoId` | закрыт (404) | — | — |
| GET | `/api/premises/:id/photos` | закрыт (404) | — | — |
| POST | `/api/premises/:id/photos` | закрыт (404) | — | — |
| PATCH | `/api/premises/:id/photos` | закрыт (404) | — | — |
| POST | `/api/premises/:id/readiness` | сессия | ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | — |
| PUT | `/api/premises/:id` | закрыт (404) | — | — |
| DELETE | `/api/premises/:id` | закрыт (404) | — | — |
| GET | `/api/premises/availability` | сессия | ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | — |
| GET | `/api/premises/display-rule` | сессия | ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | — |
| PUT | `/api/premises/display-rule` | сессия | ADMIN | — |
| POST | `/api/premises` | закрыт (404) | — | — |
| GET | `/api/public/catalog-photos/:hash` | без сессии | — | — |
| GET | `/api/push/config` | сессия | TENANT, ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | обработчик модуля |
| POST | `/api/push/subscribe` | сессия | TENANT, ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | обработчик модуля |
| POST | `/api/push/unsubscribe` | сессия | TENANT, ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | обработчик модуля |
| PUT | `/api/request-templates/:id` | сессия | ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | — |
| DELETE | `/api/request-templates/:id` | сессия | ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | — |
| GET | `/api/request-templates` | сессия | TENANT, ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | — |
| POST | `/api/request-templates` | сессия | ADMIN | — |
| GET | `/api/requests/:id/attachments/:attachmentId` | сессия | TENANT, ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | обработчик модуля |
| POST | `/api/requests/:id/attachments` | сессия | TENANT, ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | — |
| POST | `/api/requests/:id/cancel` | сессия | TENANT, ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | обработчик модуля |
| POST | `/api/requests/:id/comments` | сессия | TENANT, ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | — |
| POST | `/api/requests/:id/rating` | без сессии | — | — |
| GET | `/api/requests/:id` | сессия | TENANT, ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | — |
| PATCH | `/api/requests/:id` | сессия | TENANT, ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | — |
| PATCH | `/api/requests/:id/status` | сессия | TENANT, ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | — |
| GET | `/api/requests` | сессия | TENANT, ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | — |
| POST | `/api/requests` | сессия | TENANT, ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | — |
| PATCH | `/api/services/:id` | сессия | ADMIN | обработчик модуля |
| GET | `/api/services` | сессия | ADMIN | обработчик модуля |
| POST | `/api/services` | сессия | ADMIN | обработчик модуля |
| PATCH | `/api/tariffs/:id` | сессия | ADMIN | — |
| GET | `/api/tariffs` | сессия | ADMIN, DEPT_HEAD, CONTRACT_OFFICER | — |
| POST | `/api/tariffs` | сессия | ADMIN | — |
| GET | `/api/tenant-contracts` | сессия | TENANT | сессия в обработчике |
| GET | `/api/tenant-documents/:id/download` | сессия | ADMIN, TENANT | обработчик модуля |
| DELETE | `/api/tenant-documents/:id` | сессия | ADMIN | обработчик модуля |
| GET | `/api/tenant-documents` | сессия | ADMIN, TENANT | обработчик модуля |
| POST | `/api/tenant-documents` | сессия | ADMIN, TENANT | обработчик модуля |
| GET | `/api/tenant/published-mail/:pubId/attachments/:attachmentId` | сессия | TENANT | — |
| GET | `/api/tenant/published-mail` | сессия | TENANT | — |
| GET | `/api/uploads/:filename` | закрыт (404) | — | — |
| PUT | `/api/users/:id` | сессия | ADMIN | — |
| GET | `/api/users/me` | сессия | TENANT, ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | — |
| PUT | `/api/users/me` | закрыт (404) | — | — |
| GET | `/api/users` | сессия | ADMIN | — |
| POST | `/api/users` | сессия | ADMIN | — |
| GET | `/api/webhooks/sbis` | закрыт (404) | — | — |
| POST | `/api/webhooks/sbis` | закрыт (404) | — | — |
| PATCH | `/api/work-types/:id` | сессия | ADMIN | — |
| GET | `/api/work-types` | сессия | ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE | — |
| POST | `/api/work-types` | сессия | ADMIN | — |
