# Этап 2: передача бэкенда (Чат 1 → Чат 2, фронтенд и PWA)

Ветка `integration/stage2-merge-train`, Draft PR #21 (не сливать без «ОК» Заказчика). Исходные PR #14–#20 влиты
в неё локально и остаются открытыми. Источник требований — `Этап_2_Допсоглашение_1_ТЗ_фин.docx`.
Статус по блокам — `PROGRESS.md`.

## 1. Правила для фронтенда

- **Права только на сервере.** Скрытие кнопок — удобство, а не защита: каждый маршрут ниже проверяет роль и объект.
  Отказ — `404 NOT_FOUND` (раздел/объект «не существует» для этой роли) или `403 FORBIDDEN` (объект виден, действие
  нет). Не показывайте пользователю разницу как «доступ запрещён к существующему объекту».
- Ошибки API: `{ error: "<текст для человека>", code: "<КОД>", details? }`; 400 `VALIDATION_ERROR` —
  `details.issues[{ path|field, message }]`; 429 — заголовок `Retry-After`.
- Списки: `?page=1&pageSize=20` (до 100) → `{ items, total, page, pageSize }`.
- Изменяющие запросы — тот же Origin (proxy отклоняет чужой Origin: `403 ORIGIN_DENIED`), общий лимит 60/мин.
- Даты без времени — `YYYY-MM-DD`; деньги и количества — строки с точкой (`"28.61"`), не float.
- Файлы — только по `downloadUrl` из ответа (`/api/files/<id>`, `/api/mail/messages/<id>/attachments/<id>`):
  не собирайте URL сами, не вставляйте SVG/HTML в DOM. Превью: `?variant=thumb` для фото (`thumbnailUrl`).
- HTML письма (`message.html`) уже очищен дважды, но показывайте его в `<iframe sandbox>` без `allow-scripts`
  и без `allow-same-origin`, с `srcdoc`; внешние картинки заблокированы (`externalImagesBlocked: true` — покажите пометку).

## 2. Новые и изменённые API Чата 1

### 2.1 Протокол настройки (ТЗ 1.3) — только ADMIN

| Метод | Путь | Что |
|---|---|---|
| GET | `/api/admin/settings` | `{ items: [{ key, title, value }] }` |
| GET / PATCH | `/api/admin/settings/<key>` | частичное изменение; лишнее поле или неверное значение — 400; неизвестный ключ — 404 |

Ключи и поля (по умолчанию):
- `notifications.deadlines`: `workHours "08:00-17:00"`, `workDays [1..5]`, `unacceptedMinutes 120`,
  `reminderLeadMinutes 120`, `overdueRepeatHours 0`, `overdueLookbackHours 24`, `timeZone "Asia/Novosibirsk"`.
- `requests.recurrence`: `monthEndRule "CLAMP_TO_MONTH_END" | "NEXT_MONTH_FIRST_DAY"`,
  `businessDayShift "NONE" | "NEXT_BUSINESS_DAY" | "PREVIOUS_BUSINESS_DAY"`, `timeZone`, `workDays`, `holidays ["YYYY-MM-DD"]`.
- `billing.rules`: `tariffSplit "BOUNDARY_ONLY" | "PROPORTIONAL_DAYS"`, `missingPeriod "CARRY_OVER" | "REQUIRE_PREVIOUS"`,
  `priceBasis "GROSS" | "NET"`.

Экран: `/admin/settings` (только `ADMIN`, открывается вместе с флагом `notifications`; отдельного флага нет).
Подписи и открытые вопросы — `docs/SETTINGS-PROTOCOL.md`.

### 2.2 Корпоративная переписка (ТЗ 3.6.4–3.6.5; флаг `mail`) — ADMIN и CONTRACT_OFFICER

| Метод | Путь | Что |
|---|---|---|
| GET | `/api/mail/messages` | список: `counterpartyId`, `requestId`, `triage=queue\|PENDING\|MATCHED\|AMBIGUOUS\|UNMATCHED\|DISMISSED`, `direction`, `q` (тема, текст, адреса, имена вложений), `from`/`to` (`YYYY-MM-DD`). Элемент: `id, subject, fromAddress, fromName, sentAt, direction, triageStatus, snippet, attachmentsCount, links[]` |
| GET | `/api/mail/messages/<id>` | карточка: `participants[{ role FROM\|TO\|CC\|REPLY_TO, address, name }]` (скрытых копий нет), `text`, `html`, `attachments[{ id, fileName, size, detectedType, state, scanStatus, reason, downloadable, downloadUrl }]`, `thread[]`, `links[]` |
| PATCH | `/api/mail/messages/<id>` | `{ triageStatus: "DISMISSED" \| "UNMATCHED", reason }` — убрать из очереди / вернуть |
| GET | `/api/mail/messages/<id>/attachments/<attId>` | только `STORED`+`CLEAN`; иначе 409 `ATTACHMENT_NOT_AVAILABLE` (покажите «карантин/не проверено»). `?inline=1` — превью PDF/картинок |
| POST | `/api/mail/messages/<id>/links` | `{ counterpartyId }` или `{ requestId }` — ручная связь (журнал); 409 `ALREADY_LINKED` |
| DELETE | `/api/mail/messages/<id>/links/<linkId>` | `{ reason }` — отвязать (журнал) |

Очередь ручного разбора = `?triage=queue` (неоднозначные и несопоставленные). Сопоставление — задача `mail.match`
раз в минуту: подтверждённый e-mail контрагента/контакта/учётки арендатора или цепочка ответа. Письма заявок
автоматически не создают; привязка к арендатору **не** публикует письмо в его кабинете.

### 2.3 Реестр контрагентов и договоров из 1С (ТЗ 3.8) — ADMIN и CONTRACT_OFFICER, только чтение

| Метод | Путь | Что |
|---|---|---|
| GET | `/api/counterparties` | `q` (название, ИНН, контакт), `archived`; `contractsCount`, `mailCount` |
| GET | `/api/counterparties/<id>` | карточка: реквизиты, `contacts`, `contracts[{ premises, amendments, documents }]`, `documents`, `mailCount`, `mailUrl` |

Сканы — `downloadUrl` (`/api/files/<id>`), каждое скачивание пишется в журнал. Импортированные помещения скрыты с
витрины (`HIDDEN`), сопоставление с объектами сайта — отчёт импорта «на решение».

### 2.4 Приборы и начисления (ТЗ 3.5; флаг `meters`)

- Прибор: `periodStartDay` (1…28; по умолчанию тепло 26, ХВС/ГВС 22, остальное 1) — в форме прибора поле
  «День начала расчётного периода», подпись периода «26.09.2026 – 25.10.2026». Меняется до первого показания.
  Показание за период принимается с первого дня периода до 10-го дня после его конца.
- Новый ресурс `MAKEUP_WATER` — «Хим. очищенная вода (подпитка теплосети)», м³.
- Тариф: `component` (`""`, `water`, `wastewater`), `vatRate` (%), ответ — `price` (без НДС), `priceWithVat`.
  Строка расчёта: `component`, `details.priceBasis`. По одному счётчику ХВС — две строки (вода, водоотведение).
- Расход электроэнергии = (текущее − предыдущее) × коэффициент трансформации; поле коэффициента без верхнего
  предела (900 проверено). Смена тарифа внутри периода по умолчанию требует показания на дату смены
  (`NO_BOUNDARY_READING` — покажите «внесите показание на 01.10»).

### 2.5 Уведомления (ТЗ 3.3)

- Выход и блокировка отзывают web-push подписки (сервер). На клиенте при выходе всё равно вызывайте
  `POST /api/push/unsubscribe` и `registration.pushManager.getSubscription()?.unsubscribe()`.
- Текст push нейтральный и фиксированный; содержимое — только во внутренней ленте после входа.

### 2.6 Изменения, которые видит фронтенд

- `/api/admin/overview` — только ADMIN, DEPT_HEAD, CONTRACT_OFFICER. **Мастеру 404**: на `/admin` для EMPLOYEE не
  запрашивайте сводку (мастер работает в `/employee`).
- `/api/leads`: мастеру — только назначенные ему обращения (при выключенных inquiries — пусто).
- Карточка заявки больше не содержит `premise.monthlyRent` и `comments[].user.email`.
- Документ чужого арендатора — 404 (было 403).
- Скачивание закрытых файлов — не более 300/мин на пользователя: при 429 повторить после `Retry-After`.

## 3. Флаги и окружение для релиза Этапа 2

Включить: `UKETRO_FEATURE_DEPARTMENTS=true` (**обязательно** — без него мастер видит все заявки, `docs/RBAC_AUDIT.md`),
`SERVICES`, `INQUIRIES`, `EMPLOYEE_CABINET`, `PAID_WORKS`, `NOTIFICATIONS`, `PREMISE_AVAILABILITY`, `METERS`, `AUDIT`;
`MAIL` и `INGEST` — после развёртывания VM коннектора и утверждения хранения переписки (ТЗ 3.6.9); `MIGRATION` — на
время импорта 1С. `SBIS`, `WEBHOOKS`, `LANDLORD` — выключены.

Новые переменные (`.env.example`): `CONNECTOR_HMAC_KEYS`, `CONNECTOR_ALLOWED_IPS="81.1.247.226"`,
`CONNECTOR_AUTH_ALLOW_TOKEN_ONLY` (только на переходный период), `EMAIL_TRANSPORT=direct_smtp|connector_relay`,
`MAIL_OWN_DOMAINS="uketro.ru"`, `NOTIFY_*` (значения до правки администратором). Секреты — только в EnvironmentFile.

## 4. Миграции (все добавляющие, без удаления данных)

`20261103120000_paid_works_document_files`, `20261106030000_premises_availability`,
`20261106120000_employee_request_photos`, `20261106140000_employee_signature_signer`,
`20261120090000_requests_recurrence_chain`, `20261120100000_machine_nonce`, `20261120110000_stored_file_variants`,
`20261120120000_lease_registry_external_systems`, `20261120130000_billing_cycles_vat_components`,
`20261120140000_mail_triage_links`. Перед деплоем — резервная копия БД (`docs/ROLLBACK.md`); `prisma migrate deploy`.

Справочники после миграции (по «ОК» Заказчика):
```
node node_modules/tsx/dist/cli.mjs scripts/seed-stage2-reference.ts --staff "<путь>\Структура.docx"
node node_modules/tsx/dist/cli.mjs scripts/seed-stage2-reference.ts --staff "<путь>\Структура.docx" --apply --confirm <база>
```
Импорт 1С — `docs/MIGRATION-TRIAL.md` (выгрузка `scripts/lan-tools/export-1c-uk-etro.ps1` на 192.168.10.10, в Git не попадает).

## 5. Документы

- `docs/RBAC_AUDIT.md` — аудит прав, найденное и исправленное, матрица всех маршрутов.
- `docs/SETTINGS-PROTOCOL.md` — параметры и открытые вопросы протокола настройки.
- `docs/BILLING.md` — приборы, периоды, тарифы, НДС, контрольные примеры.
- `docs/NOTIFICATIONS.md` — сроки, эскалация, push.
- `docs/CONNECTOR-CONNECTION.md`, `docs/CONNECTOR.md` — коннектор, Exchange 2019 (только исходящий канал), PMG.
- `docs/ARCHITECTURE_SECURITY_AND_STAGE3.md` — модель угроз, точки расширения СБИС/УКЭП (`lib/integrations/contract.ts`).
- `docs/MIGRATION-TRIAL.md` — импорт 1С и фотобанка.

## 6. Что остаётся вне бэкенда Чата 1

- **Экраны (Чат 2):** протокол настройки; переписка (список, карточка с iframe, вложения, очередь разбора, связывание);
  карточка контрагента; поля прибора и тарифа (день начала периода, составляющая, НДС); PWA и подписка на push.
- **Заказчик / ИТ:** развёртывание VM коннектора, служебный ящик и правило копирования (Organization Management),
  FullAccess для `svc-connector`, Send As `noreply@uketro.ru`; повторная выгрузка 1С с контактами (`5ac1492`);
  решения по открытым вопросам `docs/SETTINGS-PROTOCOL.md` и `docs/RBAC_AUDIT.md`.
- **Тесты на Windows:** 7 известных падений только под Windows (CRLF в примерах ingest, symlink без прав) — на Linux CI зелёные.
