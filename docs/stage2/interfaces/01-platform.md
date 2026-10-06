# Контракт платформы (чат 1 «Техлид и платформа»)

Версия 1.4 от 06.10.2026. Владелец: чат 1. Код — PR #1 «Dev-стенд и CI» (ветка `claude/stage2-platform-foundation-4wpuda`), PR #3 «Роли, подразделения, поверхность и флаги» (ветка `claude/stage2-01-platform`), затем PR «Права, журнал, машина состояний, файлы» (ветка `claude/stage2-01-platform-pr3`). Пока PR не слит, пишите код под эти сигнатуры со стабом в своей зоне; после слияния уберите стаб и влейте `main`.

Изменения 1.4 (код в PR #10, ветка `claude/stage2-01-platform-pr3`):
- `withAuth`: роль не из списка → 404, как в proxy (раздел 3).
- Видимость заявок `lib/access/requests.ts` (раздел 4):
  - сужение `EMPLOYEE` включается флагом `departments`;
  - `CONTRACT_OFFICER` видит заявки `ON_APPROVAL`;
  - вид `request` регистрирует платформа.
- Файлы (раздел 6): типы ошибок 413, 415 и 400; файл без владельца; лимиты `FILE_POLICIES`.
- Машина состояний (раздел 7):
  - данные заявок миграцией не переводятся;
  - `approve` после смены исполнителя ведёт в `ASSIGNED`;
  - `setDomainEventHandler` для чата 4.
- Ключ договора сделан (раздел 12).
- `npm run test:integration` (раздел 11).

Изменения 1.3 (код в PR #3): `getStage1Surface` с модульными таблицами, зарезервированные пути платформы и `matcher` (раздел 8); `.env.example` — шаблон production, флаги Этапа 2 в нём выключены, тесты и CI идут с выключенными флагами (раздел 10); `lib/api/errors.ts` уже есть (раздел 3); пункты меню модулей под флагом (раздел 1).

Изменения 1.2: модель `AuditLog` и функция `audit()` переезжают в PR-2, экран `/admin/audit` остаётся в PR-3 (раздел 5); `STAFF_ROLES` и `isStaffRole` (раздел 1); ключ договора для импорта из двух баз 1С (раздел 12).

Изменения 1.1: `CLARIFICATION` сохраняется (раздел 7); поля приёмки в `complete` и `request.completed` (разделы 7 и 9); просмотр без дублей (раздел 7); вид доступа `machine` и `withMachine` для `/api/ingest/*` (раздел 8); лимиты тела запроса и `serveStoredFile` (раздел 6); флаг `migration` и файлы окружения стенда (раздел 10); пакеты в `services/` и их CI (раздел 11).

## 0. Что уже есть в `main` (81139d0), а не в старом плане

TEAM.md и план писались по старому коммиту `1f2d730`. Реальный `main` другой:

- PostgreSQL и Prisma Migrate уже работают: 9 миграций применены в проде. Существующие миграции не трогаем никогда. Новая миграция — только `npx prisma migrate dev --name <модуль>_<slug>`.
- Сессии хранятся в БД (`AuthSession`, cookie `uketro_session`, в БД sha256 токена, `User.sessionVersion`). JWT нет, `JWT_SECRET` не нужен.
- Вместо `middleware.ts` — `proxy.ts` (Next 16). Через него идёт каждый запрос, и он пропускает только маршруты из списка разрешённых. Незарегистрированный маршрут отдаёт 404 `FEATURE_DISABLED`. Регистрация маршрутов — раздел 8.
- Все мутации `/api/*` требуют `Origin` = `APP_BASE_URL` и ограничены 60 запросами в минуту на пользователя и IP (проверка в `proxy.ts`). Исключение (1.4): публичные формы `/api/feedback` и `/api/inquiries` proxy не ограничивает. Лимит `feedback-ip` считает их обработчик; для обращений это `withPublic({ rateLimit: RATE_LIMITS.feedbackIp })`, иначе одна отправка расходовала бы лимит дважды.
- Флаги возможностей `UKETRO_FEATURE_*` (`lib/capabilities.ts`). Код модуля может лежать в `main` выключенным, пока модуль не готов.
- Тесты: `npm test` = `tsx --test "tests/**/*.test.ts"` (node:test, 297 зелёных). Vitest не используем. Интеграционные тесты на PostgreSQL: `npm run test:integration` (`tests/integration/**/*.itest.ts`). e2e — Playwright (чат 7).
- Ошибки в UI выводятся из поля `error` ответа, поэтому `error` — это русский текст для человека (раздел 3).

## 1. Роли (`enum UserRole`)

| Роль | Кто по ТЗ п. 2.3 | Видит заявки | Кабинет |
|---|---|---|---|
| `ADMIN` | Администратор УК | все | `/admin` |
| `DEPT_HEAD` | Руководитель подразделения | своего подразделения (руководит или замещает) + назначенные ему | `/admin`, `/employee` |
| `CONTRACT_OFFICER` | Сотрудник договорного / арендного подразделения | своего подразделения + созданные им; обращения и согласования — по правилам чата 2 | `/admin` |
| `EMPLOYEE` | Сотрудник / мастер | только назначенные ему сейчас | `/employee` (до PR чата 3 — `/admin/requests`) |
| `TENANT` | Арендатор | свои, только по помещениям с действующей арендой | `/dashboard` |
| `LANDLORD`, `LEAD` | наследие Этапа 1 | вход запрещён | — |

Посетитель сайта аккаунта не имеет. Права проверяются на сервере при каждом запросе: роль, `isActive` и подразделение читаются из БД, поэтому смена роли, блокировка или перевод в другое подразделение действуют сразу.

Замещающий (`Department.deputyId`) получает права руководителя этого подразделения, даже если его роль `EMPLOYEE`.

Персонал УК — `STAFF_ROLES = ["ADMIN", "DEPT_HEAD", "CONTRACT_OFFICER", "EMPLOYEE"]`, проверка `isStaffRole(role)` из `lib/role-policy.ts` (PR #3). Новый код не пишет `role === "ADMIN" || role === "EMPLOYEE"`, а берёт `isStaffRole` или, когда нужен объект, `assertCanAccess`. До PR-3 у `DEPT_HEAD` и `CONTRACT_OFFICER` в коде Этапа 1 те же права, что у `EMPLOYEE`; сужение по подразделению делает PR-3. Подписи ролей по-русски — `ROLE_LABELS`.

Пункты меню — `getStage1NavItems(role, options)` в `lib/role-policy.ts`. Пункт модуля Этапа 2 показывается только при включённом флаге: флаг добавляется в `NavOptions`, значение передаёт `app/admin/layout.tsx` через `getCapability()`, пункт ставит владелец модуля вместе с ожиданием в тесте (`departments` — образец).

## 2. Подразделение (`Department`)

```prisma
enum DepartmentKind {
  MAINTENANCE // эксплуатация, инженерная служба, мастера
  CONTRACTS   // договорное / арендное подразделение (согласование платных работ)
  CLEANING
  SECURITY
  IT          // Интернет и связь
  MANAGEMENT  // руководство
  OTHER
}

model Department {
  id        String         @id @default(cuid())
  name      String         @unique
  kind      DepartmentKind
  email     String?        // общий адрес подразделения, необязателен
  headId    String?        // руководитель → User (onDelete: SetNull)
  deputyId  String?        // замещающий → User (onDelete: SetNull)
  isActive  Boolean        @default(true)
  createdAt DateTime       @default(now())
  updatedAt DateTime       @updatedAt
}

// User:    departmentId String?  → Department (onDelete: SetNull), одно основное подразделение
// Request: departmentId String?  → Department (onDelete: SetNull), ответственное подразделение
```

`id` — строка `cuid()`, как у всех моделей. Внешний ключ на `Department` в своих моделях делайте `onDelete: SetNull` или `Restrict`; подразделение не удаляется, а деактивируется (`isActive = false`).

Помощники в `lib/access/departments.ts`:

```ts
managedDepartmentIds(actor: Actor): Promise<string[]>   // руководит, замещает, или DEPT_HEAD в своём
departmentHeads(departmentId: string): Promise<{ headId: string | null; deputyId: string | null }>
departmentMembers(departmentId: string, opts?: { roles?: UserRole[] }): Promise<Array<{ id: string; role: UserRole }>>
```

## 3. Обёртка API, ошибки, валидация (`lib/api/*`)

```ts
// lib/api/with-auth.ts
export type Actor = {
  id: string; role: AppRole; email: string; firstName: string; lastName: string
  departmentId: string | null; sessionId: string
}
export function withAuth<P extends Record<string, string> = Record<string, never>>(
  handler: (ctx: { request: Request; actor: Actor; params: P }) => Promise<Response>,
  options?: { roles?: AppRole[]; capability?: Capability },
): (request: Request, context: { params: Promise<P> }) => Promise<Response>

export function withPublic<P …>(handler: (ctx: { request; params; clientIp }) => Promise<Response>,
  options?: { capability?: Capability; rateLimit?: { scope: string; limit: number; windowSeconds: number } })
```

- Нет сессии → 401, роль не из списка → 404 `NOT_FOUND` (как в proxy, не раскрываем маршрут), флаг выключен → 404 `FEATURE_DISABLED`.
- Ответ по умолчанию с `Cache-Control: no-store`.
- Единый формат ошибки: `{ "error": "Текст для человека по-русски", "code": "MACHINE_CODE", "details"?: … }`.
- `lib/api/errors.ts` уже в PR #3: `ApiError`, `errorResponse(status, code, message, { details?, headers? })`, `apiErrorResponse`. В PR-3 добавятся помощники ниже.
- `throw new ApiError(status, code, message, details?)` и помощники `badRequest`, `forbidden`, `notFound`, `conflict`, `tooManyRequests` из `lib/api/errors.ts`. Неожиданная ошибка → 500 `INTERNAL` с id в логе, без персональных данных.
- Валидация zod: `const body = await parseJson(request, schema)`, `parseQuery(request, schema)` → 400 `VALIDATION_ERROR` с `details` (список полей).
- Пагинация (`lib/api/pagination.ts`): `parsePagination(request)` → `{ page, pageSize, skip, take }` (по умолчанию 20, максимум 100); ответ `{ items, total, page, pageSize }`.
- Ограничение частоты (`lib/api/rate-limit.ts`): `await enforceRateLimit({ scope, key, limit, windowSeconds })` → 429 с `Retry-After`. Хранилище в БД, одно на все экземпляры.

## 4. Проверка прав на объект (`lib/access/policy.ts`)

```ts
type AccessAction = "view" | "update" | "delete" | "download" | "export" | "assign" | "transition" | string
assertCanAccess(actor: Actor, target: { kind: ResourceKind; id: string; action: AccessAction }): Promise<void>
canAccess(actor, target): Promise<boolean>
registerResource(kind: string, check: (actor: Actor, id: string, action: AccessAction) => Promise<"allow" | "forbidden" | "not_found">)
```

- Объект, который актор не может видеть → 404 (не раскрываем, что он существует). Видит, но не может выполнить действие → 403.
- Каждый модуль регистрирует свои виды объектов в своём файле `lib/access/resources/<модуль>.ts`; файлы создаются в «Фундаменте» пустыми: `requests.ts` (чаты 2 и 3), `inquiries.ts` (чат 2), `employee.ts` (чат 3), `notifications.ts` (чат 4), `billing.ts` (чат 5), `mail.ts` (чат 6). Общий реестр не правим.
- Списки, поиск и выгрузка используют те же правила через фильтр Prisma, например `requestAccessWhere(actor)` из `lib/access/requests.ts`. Список без фильтра прав не пишем.
- Заявки (PR #10). Одно правило в двух видах: `requestWhereForScope(actor, scope)` для списков и `canSeeRequest(actor, request, scope)` для загруженной заявки, `scope = await loadRequestScope(actor)`. Назначать исполнителя может только тот, для кого `canManageRequest`: ADMIN, руководитель или замещающий подразделения заявки.
  - `CONTRACT_OFFICER` дополнительно видит все заявки `ON_APPROVAL`, иначе он не может их согласовать; чат 2 может сузить это своим правилом.
  - Сужение `EMPLOYEE` («только назначенные и подразделения, где замещает») включается флагом `departments`. Пока флаг выключен, сотрудник видит и назначает всё, как в Этапе 1. `DEPT_HEAD` и `CONTRACT_OFFICER` сужены всегда.
  - Вид `request` регистрирует платформа (`lib/access/resources/platform.ts`): `view`, `download`, `comment`, `transition` — тем, кто видит заявку; `assign` и `update` — по `canManageRequest`. Чаты 2 и 3 добавляют свои виды в `resources/requests.ts`, а не переопределяют `request`.

## 5. Журнал действий (`lib/audit/log.ts`)

```ts
audit(entry: {
  actorId: string | null
  action: string            // "<сущность>.<глагол>": "request.assign", "user.roleChange", "premise.publish"
  entity: string            // "Request", "User", "Premise", …
  entityId: string
  before?: Record<string, unknown> | null
  after?: Record<string, unknown> | null
  reason?: string | null
  meta?: { ip?: string | null; userAgent?: string | null }
}, tx?: Prisma.TransactionClient): Promise<void>
```

- Пишите внутри той же транзакции, что и изменение: `prisma.$transaction(async (tx) => { …; await audit({...}, tx) })`.
- Ключи `password`, `token`, `secret`, `cookie`, `authorization` и подобные вырезаются. Если переданы `before` и `after`, сохраняются только изменившиеся поля.
- Просмотр: `/admin/audit` (только `ADMIN`). Журнал входов `SecurityAuditEvent` остаётся отдельно.
- Сроки (решение 1.2). Модель `AuditLog` и `audit()` входят в PR-2 (#3), а не в PR-3. Причина: в PR-2 появляются смена роли, перевод в подразделение и CRUD подразделений, и ТЗ 2.4 требует журналировать их сразу. Через `SecurityAuditEvent` такие изменения не пишем: у него закрытый список событий без before и after, а перенос записей потом пришлось бы делать миграцией данных. Экран `/admin/audit` и запись из `transition()` — в PR-3. Модули могут вызывать `audit()`, как только #3 будет слит.

## 6. Файлы (`lib/files/*`, `GET /api/files/[id]`)

```prisma
enum FileStatus { PENDING READY QUARANTINED REJECTED }
enum FileVisibility { PRIVATE PUBLIC }
model StoredFile {
  id, ownerKind String, ownerId String?, purpose String?, originalName, mime (по сигнатуре), size Int,
  sha256, storageKey @unique, visibility, status, uploadedById?, idempotencyKey?, createdAt, updatedAt
}
```

```ts
saveFile(input: {
  data: File | Blob | Buffer | ReadableStream<Uint8Array>
  originalName: string
  ownerKind: string; ownerId?: string | null; purpose?: string
  uploadedById: string | null
  policy: FilePolicy        // FILE_POLICIES.images | .documents | .imagesAndDocuments или свой
  visibility?: "PRIVATE" | "PUBLIC"; status?: FileStatus; idempotencyKey?: string
}, tx?): Promise<StoredFileRecord>
fileUrl(id: string): string                 // "/api/files/<id>"
attachFiles(ids: string[], owner: { ownerKind: string; ownerId: string }, tx?): Promise<void>
setFileStatus(id: string, status: FileStatus, tx?): Promise<void>   // карантин (чат 6)
deleteFile(id: string): Promise<void>
```

- Тип определяется по сигнатуре файла, а не по заголовку клиента: JPEG, PNG, WebP, PDF, DOCX, XLSX. Размер ограничивается во время приёма. На диске имя генерируется, имя пользователя хранится только в БД.
- Повтор с тем же `idempotencyKey` от того же пользователя возвращает уже сохранённый файл, дубля нет (ТЗ 3.2.3).
- Скачивание только через `/api/files/<id>`: `PUBLIC` отдаётся всем, `PRIVATE` — после `assertCanAccess(actor, { kind: ownerKind, id: ownerId, action: "download" })`. Отдаются только файлы со статусом `READY`. Заголовки: `private, no-store`, `nosniff`, имя по RFC 5987.
- Поэтому для своего `ownerKind` модуль обязан зарегистрировать проверку (раздел 4) с действием `download`. Без регистрации файл не отдаётся никому, кроме `ADMIN`.
- Если модулю нужен свой адрес файла (например, вложение внутри заявки), он отдаёт файл в своём маршруте через `serveStoredFile(file, { disposition?: "inline" | "attachment" })` с теми же заголовками, а права проверяет сам через `assertCanAccess`.
- `FILE_POLICIES` (PR #10): `images` (JPEG, PNG, WebP, до 15 МБ), `documents` (PDF, DOCX, XLSX, до 30 МБ), `imagesAndDocuments` (до 30 МБ). Ошибки `saveFile`:
  - 413 `FILE_TOO_LARGE`;
  - 415 `FILE_TYPE_NOT_ALLOWED`;
  - 400 `FILE_EMPTY`;
  - `attachFiles` → 400 `FILE_NOT_ATTACHABLE`, если файл уже привязан или другого вида.
  Файл без владельца (`ownerId = null`, загружен до создания объекта) видят только загрузивший и ADMIN. Файлы лежат в `UPLOAD_DIR/stored/<год>/<месяц>/<uuid>.<расширение>`.
- Лимит тела запроса. Next 16 копирует тело для `proxy.ts` с лимитом `experimental.proxyClientMaxBodySize` (по умолчанию 10 МБ) и молча обрезает остальное. В «Фундаменте» лимит станет 32 МБ, а `FILE_POLICIES` не превышают 30 МБ на файл. Загрузки больше — только через `machine`-маршруты (раздел 8). В шаблоне nginx большие тела разрешаются только маршрутам загрузки.

## 7. Машина состояний заявки (`lib/requests/state-machine.ts`, `RequestEvent`)

Статусы `RequestStatus`: `NEW`, `ASSIGNED`, `ACCEPTED`, `IN_PROGRESS`, `ON_APPROVAL`, `PAUSED`, `RETURNED`, `DONE`, `CANCELLED`, `REJECTED` и `CLARIFICATION` из Этапа 1. `CLARIFICATION` сохраняется: заявки в нём миграцией не переводятся, `transition()` в него не ведёт, а из него доступны те же действия, что из `PAUSED`. Старый маршрут `PATCH /api/requests/[id]/status` (экран заявок Этапа 1) продолжает работать, пишет `RequestEvent` с `action: "legacy_status"` и `AuditLog`, но не меняет статус заявки в `ON_APPROVAL` (409 `INVALID_TRANSITION`).

| Действие | Из | В | Кто |
|---|---|---|---|
| `assign` (и переназначение) | NEW, ASSIGNED, ACCEPTED, IN_PROGRESS, PAUSED, CLARIFICATION, RETURNED | ASSIGNED | ADMIN; руководитель/замещающий подразделения заявки |
| `assign` во время согласования | ON_APPROVAL | ON_APPROVAL (согласование не снимается, ТЗ 3.2.3) | то же |
| `accept` | ASSIGNED | ACCEPTED | назначенный исполнитель |
| `start` | ACCEPTED, RETURNED | IN_PROGRESS | исполнитель |
| `submit_for_approval` | ACCEPTED, IN_PROGRESS | ON_APPROVAL | исполнитель |
| `approve` | ON_APPROVAL | ACCEPTED (если исполнитель сменился — ASSIGNED) | ADMIN, CONTRACT_OFFICER |
| `decline_approval` | ON_APPROVAL | ACCEPTED, с причиной | ADMIN, CONTRACT_OFFICER |
| `pause` | ACCEPTED, IN_PROGRESS | PAUSED, с причиной | исполнитель, руководитель, ADMIN |
| `resume` | PAUSED, CLARIFICATION | IN_PROGRESS | исполнитель, руководитель, ADMIN |
| `complete` | IN_PROGRESS | DONE, с данными приёмки (ниже) | исполнитель |
| `return_for_rework` | DONE | RETURNED, с причиной | руководитель, ADMIN |
| `cancel` | NEW, ASSIGNED, ACCEPTED, PAUSED, CLARIFICATION | CANCELLED, с причиной | автор-арендатор пока NEW/ASSIGNED; руководитель, ADMIN |
| `reject` | NEW, ASSIGNED | REJECTED, с причиной | руководитель, CONTRACT_OFFICER, ADMIN |
| `reopen` | CANCELLED, REJECTED | NEW | ADMIN |

```ts
transition(requestId: string, action: RequestAction, actor: Actor, payload?: {
  assigneeId?: string; reason?: string; comment?: string; [key: string]: unknown
}, options?: { idempotencyKey?: string; meta?: { ip?: string | null; userAgent?: string | null } })
  : Promise<{ request: { id; status; assignedToId }; event: { id; action }; replayed: boolean }>

recordRequestEvent(requestId: string, actor: Actor, action: "view" | string, payload?: object): Promise<void>
```

- Одна транзакция: смена статуса с проверкой текущего (гонка → 409 `STATE_CONFLICT`), строка `RequestEvent`, строка `AuditLog`. После фиксации — событие для уведомлений (раздел 9).
- Повтор с тем же `idempotencyKey` по той же заявке возвращает прежний результат с `replayed: true`, второй записи нет.
- Действие не из таблицы или не для этой роли → 403 `TRANSITION_FORBIDDEN`; из неподходящего статуса → 409 `INVALID_TRANSITION`.
- Просмотр карточки исполнителем пишет `recordRequestEvent(id, actor, "view")` — отдельно от `accept` (ТЗ 3.2.2). Дублей нет: не больше одного `view` на исполнителя после каждого назначения (ключ идемпотентности `view:<id события назначения>:<id исполнителя>`), поэтому вызывать можно при каждом открытии карточки.
- Завершение (ТЗ 3.2.5). `complete` требует в `payload`: `acceptance` — `"ACCEPTED"` (работу принял представитель на объекте), `"ABSENT"` (принимающего нет) или `"REFUSED"` (отказался принять); `acceptedByName` — имя и фамилия принимающего, обязательно при `ACCEPTED`; `acceptedAt` — дата и время приёмки, по умолчанию момент завершения; `acceptanceReason` — причина, обязательна при `ABSENT` и `REFUSED`; `comment` — необязателен. Без них 400 `VALIDATION_ERROR`. Данные хранятся в `payload` события `complete`; обязательные фото по виду работ проверяет guard чата 3.
- Модули добавляют проверки (фото обязательны, есть согласование и т. п.) через `registerTransitionGuard(action, guard)` в своём файле, саму таблицу меняют малым PR в зону чата 1.

`RequestEvent`: `id, requestId, actorId?, action, fromStatus?, toStatus?, payload Json?, idempotencyKey?, createdAt`; уникальность `(requestId, idempotencyKey)`.

Уточнения 1.4 (PR #10):
- Миграции заявки в новые статусы не переводят (заявки `NEW` с исполнителем остаются `NEW`), историю задним числом не заполняют. Экран Этапа 1 работает, как раньше. Новые статусы появляются, только когда модуль вызывает `transition()`.
- Действие `assign` из `NEW` ведёт в `ASSIGNED`. Если исполнителя сменили во время согласования, `approve` ведёт в `ASSIGNED`: новый исполнитель принимает заявку заново.
- Отказ проверки модуля внутри `registerTransitionGuard` (throw `ApiError`) откатывает переход целиком. Функция возвращает отмену регистрации.
- `recordRequestEvent(id, actor, "view")` пишет просмотр, только если актор — текущий исполнитель. Для действий из таблицы переходов он бросает ошибку.
- Таблицу `TRANSITIONS` и чистую `planTransition` можно импортировать для подсказок в интерфейсе: какие кнопки показать.
- `CONTRACT_OFFICER` заявку не ведёт (ТЗ 3.4).
  - Из таблицы ему доступны только `approve`, `decline_approval` и `reject`. Оплату он отмечает через `paidWorkStatus` (чат 2).
  - `canManageRequest` для него `false`, даже если он записан руководителем подразделения.
  - Старый маршрут статуса отвечает ему 403 для видимой заявки и 404 для невидимой.
- Платные работы (ТЗ 3.4, PR чата 2):
  - Разрешение. Когда `paidWorkStatus` стал `APPROVED_PAID` или `APPROVED_BEFORE_PAYMENT`, чат 2 вызывает `transition(id, "approve", actor, {}, { idempotencyKey: "paid-work:<id решения>:approve" })`. Заявка возвращается исполнителю (ТЗ 3.4.3): `ACCEPTED`, а если исполнителя сменили — `ASSIGNED`.
  - Отказ. При `DECLINED` вызывается `decline_approval` с причиной: заявка возвращается в `ACCEPTED`, участники получают `request.approvalDeclined`. «Отказ завершает соответствующий маршрут» (ТЗ 3.4.4) читаем как завершение маршрута платных работ, а не заявки. Если заявка состояла только из платной работы, руководитель или автор отменяет её отдельно действием `cancel`.
  - Согласованность. Сначала пишется `paidWorkStatus`, затем `transition`. Чат 2 вешает `registerTransitionGuard("approve" | "decline_approval", …)` с проверкой, что решение по платным работам записано: без него переход не пройдёт.
- `pause` принимает необязательный `pauseReason` (код причины из справочника, до 100 символов) рядом с текстом `reason`. Оба пишутся в событие.

## 8. Регистрация маршрутов (`lib/surface/*`)

Общий файл `lib/stage1-surface.ts` уходит. Каждый модуль описывает свои страницы и API в своём файле `lib/surface/modules/<модуль>.ts`; файлы создаются в «Фундаменте» пустыми, общий реестр не правим.

```ts
export const routes: RouteRule[] = [
  { path: "/services", methods: ["GET"], access: "public" },
  { path: "/api/inquiries", methods: ["POST"], access: "public", capability: "inquiries" },
  { path: "/api/inquiries/:id", methods: ["GET", "PATCH"], access: ["ADMIN", "CONTRACT_OFFICER", "DEPT_HEAD"] },
  { path: "/employee/*", methods: ["GET"], access: ["EMPLOYEE", "DEPT_HEAD"], capability: "employeeCabinet" },
]
```

`:param` — один сегмент, `/*` в конце — сам префикс и всё ниже. Тип `RouteRule` и матчер — `lib/surface/types.ts`, реестр — `lib/surface/registry.ts`.

Как это работает в `proxy.ts` (PR #3): `getStage1Surface(path, method, { env })` сначала смотрит маршруты Этапа 1. Они главнее, модуль не может поменять их роли или открыть на их пути другой метод. Затем смотрит таблицы модулей. Выключенный флаг правила даёт 404 `{ error: "FEATURE_DISABLED", feature: "<флаг>" }`. Пути платформы `/api/auth`, `/api/users`, `/api/health`, `/api/departments`, `/api/ingest`, `/admin/users`, `/admin/departments`, `/admin/audit` описывает только `lib/surface/modules/platform.ts`, контрактный тест это проверяет. Роль не из списка — тоже 404, как в Этапе 1.

`matcher` в `proxy.ts` перечисляет префиксы: `/dashboard`, `/admin`, `/employee`, `/landlord`, `/api` (кроме `/api/ingest/`) и страницы входа. Страница вне этих префиксов (например, публичная `/services`) мимо proxy не проверяется: её закрывает флагом сам модуль через `requireCapability`. Новый закрытый префикс страниц — малым PR в зону чата 1. `access`: `"public"`, `"authenticated"`, список ролей или `"machine"`. Это грубый фильтр в `proxy.ts`; права на объект всё равно проверяет обработчик через `withAuth` и `assertCanAccess`.

`"machine"` — API для серверов без сессии и без проверки `Origin`. Сейчас это только `/api/ingest/*` (чат 6). Префикс `/api/ingest/` исключён из matcher в `proxy.ts`, чтобы большие тела не обрезались (раздел 6), поэтому все проверки делает обёртка в обработчике:

```ts
// lib/api/with-machine.ts
export function withMachine<P extends Record<string, string> = Record<string, never>>(
  handler: (ctx: { request: Request; params: P; clientIp: string | null }) => Promise<Response>,
  options: { capability: Capability; maxBodyBytes?: number },
): (request: Request, context: { params: Promise<P> }) => Promise<Response>
```

- Флаг выключен → 404 `FEATURE_DISABLED`. `INGEST_TOKEN_SHA256` не задан → 503 `MACHINE_DISABLED`.
- `Authorization: Bearer <токен>`: sha256 токена сравнивается с `INGEST_TOKEN_SHA256` через `timingSafeEqual`; иначе 401 `MACHINE_UNAUTHORIZED`.
- Rate limit по хешу токена: 600 запросов в минуту, 429 с `Retry-After`.
- Лимит тела: `Content-Length` больше лимита → 413 сразу; тело без длины читается потоком и обрывается на лимите. По умолчанию 50 МБ (`INGEST_MAX_BODY_MB`). Вложения шлите отдельным запросом с сырым телом, без base64 в JSON.
- Маршруты всё равно регистрируются в `lib/surface/modules/mail.ts` с `access: "machine"`. Контрактный тест сверяет их с файлами `app/api/ingest/**/route.ts` и проверяет, что каждый экспортированный обработчик создан через `withMachine`.
- В шаблоне nginx для `/api/ingest/` — `client_max_body_size 64m`.

## 9. События для уведомлений

`transition()` после фиксации вызывает `publishDomainEvent(event)` из `lib/events/publish.ts` (зона чата 1). До PR чата 4 это заглушка, которая пишет в лог. Чат 4 подключает `notify()` одной строкой: `setDomainEventHandler(notify)`. Ошибка обработчика не откатывает переход. Тип `DomainEvent` для заявок: `request.created`, `request.assigned`, `request.reassigned`, `request.accepted`, `request.started`, `request.approvalRequested`, `request.approved`, `request.approvalDeclined`, `request.paused`, `request.resumed`, `request.completed`, `request.returned`, `request.cancelled`, `request.rejected`, `request.reopened` с полями `requestId`, `actorId`, `fromStatus`, `toStatus`, `assigneeId`, `previousAssigneeId`, `departmentId`, `occurredAt`.

`request.completed` дополнительно несёт `acceptance` (`"ACCEPTED"` | `"ABSENT"` | `"REFUSED"`) и `acceptanceReason`. Если `acceptance` не `ACCEPTED`, результат передаётся ответственному сотруднику УК (ТЗ 3.2.5): по умолчанию руководителю и замещающему подразделения заявки (`departmentId`), без подразделения — администраторам. Правила получателей ведёт чат 4.

## 10. Окружение, логи, локальная БД, сид

- `lib/env.ts`: `getEnv()` — типизированные переменные, проверка zod; в production старт останавливается с понятной ошибкой. Ключи модулей уже объявлены необязательными: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`, `SMTP_SECURE`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (чат 4), `INGEST_TOKEN_SHA256` (чат 6: в окружении хранится sha256 токена коннектора, не сам токен), `INGEST_MAX_BODY_MB` (по умолчанию 50).
- `lib/logger.ts`: `logger.info|warn|error(msg, fields)`, `logger.child({ module })`; JSON в stdout; email, телефон, ФИО, токены и пароли маскируются. `console.log` в новом коде не используем.
- Локальная БД: `npm run db:dev` (`scripts/dev-db.sh start`) поднимает PostgreSQL 16 на порту 5433 в `./.pgdata` (или через `docker compose up -d db`) и печатает `DATABASE_URL`. Затем `npx prisma generate`, `npx prisma migrate deploy` и `npm run db:seed`. Строки подключения лежат в `.env`, адрес приложения и флаги — в `.env.development.local`: клиент Prisma подгружает `.env` и во время `npm test`, поэтому флагов `UKETRO_FEATURE_*` в `.env` быть не должно. Подробно — `docs/DEV-SETUP.md`.
- `prisma/seed.ts` (`npm run db:seed`): идемпотентные демо-данные — подразделения, по пользователю каждой роли, здания, помещения, договоры, заявки во всех статусах. Пароль демо-пользователей из `SEED_DEMO_PASSWORD`. В production запуск запрещён.
- Флаги (решение 1.3). `.env.example` — шаблон production, поэтому флаги Этапа 2 в нём `false`, и контрактный тест это проверяет. Для разработки их включает `.env.development.local`, который создаёт `npm run db:dev`; его читает только `next dev`. `npm test` и CI идут с выключенными флагами: тест модуля передаёт окружение явно (`getCapability(name, env)`, `getStage1Surface(path, method, { env })`). Строку TEAM.md (раздел 4) «`.env.example` (true для разработки)» читать так: true — в `.env.development.local`.
- Флаги модулей Этапа 2 в `lib/capabilities.ts` (список — `STAGE2_CAPABILITIES`): `services`, `inquiries`, `employeeCabinet`, `paidWorks`, `notifications`, `meters`, `premiseAvailability`, `mail`, `ingest`, `migration`, `departments`, `audit`. Имя переменной — `UKETRO_FEATURE_` и имя флага в верхнем регистре через подчёркивание: `employeeCabinet` → `UKETRO_FEATURE_EMPLOYEE_CABINET`.

## 11. CI

`npm run test:integration` (PR #3) применяет миграции к `TEST_DATABASE_URL` (база `*_test`, `*_ci` или `*_e2e`) и запускает `tests/integration/**/*.itest.ts` через node:test. Тест сам создаёт и удаляет свои записи, сессии заводит через `createUserSession`. Пример — `tests/integration/request-access.itest.ts`.

`.github/workflows/ci.yml` на каждый PR в `main`: `npm ci`, `prisma validate`, `prisma migrate deploy` на PostgreSQL 16, проверка, что схема совпадает с миграциями, `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:integration`, `npm run build`. Если в репозитории есть `playwright.config.ts`, отдельная задача запускает e2e (чат 7).

Каталог `services/` исключён из корневых `tsconfig.json` и ESLint. Пакет коннектора `services/exchange-connector` (чат 6) держит свои `package.json`, `package-lock.json`, `tsconfig.json` и скрипты `typecheck`, `test` (и `lint`, если нужен); `.github/workflows/connector.yml` запускает их на Node 22 только при изменениях в пакете.

## 12. Ключи импорта: договоры из двух баз 1С (решение 1.2, сделано в PR #10)

`Contract.contractNumber` сейчас уникален по всей таблице, а две базы 1С могут выдать одинаковые номера (вопрос чата 6). Решение:

```prisma
model Contract {
  // …
  contractNumber String
  source         String  @default("manual") // "manual" — создан в админке; "1c:<код базы>" — импорт (чат 6)
  externalId     String?                    // id договора в источнике (GUID 1С)
  @@unique([source, contractNumber])
  @@unique([source, externalId])
}
```

- Миграция делает три вещи: снимает глобальный `@unique` с `contractNumber`, добавляет `source` со значением по умолчанию `manual`, создаёт оба составных индекса. Данные production подходят без правок: у всех текущих договоров будет `source = "manual"`, а номера среди них уже уникальны.
- Ручное создание в админке, как и раньше, не даёт повторить номер: уникальность проверяется среди `manual`. Код Этапа 1, который ищет договор по номеру (`findUnique({ where: { contractNumber } })`), переходит на `findFirst` или на составной ключ в той же миграции.
- Загрузчик чата 6 делает upsert по `(source, externalId)`. Если `externalId` в выгрузке нет, upsert идёт по `(source, contractNumber)`. Коды баз (`1c:etro`, `1c:<вторая>`) чат 6 фиксирует в `docs/MIGRATION.md`.
- Срок: миграция в PR-3 (цель 12.10), до загрузчика договоров (26–30.10). На экранах номер договора показывается как есть; если номера совпали, рядом выводится источник.
