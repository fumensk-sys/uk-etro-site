# Этап 2 — прогресс Чата 1 (бэкенд, данные, интеграции)

Источник требований: `Этап_2_Допсоглашение_1_ТЗ_фин.docx` (21.09.2026), срок сдачи 30.11.2026.
Рабочая ветка: `integration/stage2-merge-train` (локальный worktree `uk-etro-integration`), база — `main` 793493e.
В `main` ничего не пушится и PR не закрываются без явного «Пушь/Мёрджи».

## Блок 1. Среда и merge train — готово (2026-11-20)

| Шаг | Результат |
|---|---|
| `npm ci` | ok; для npm 11 добавлен `allowScripts` в package.json (prisma, sharp, bcrypt, esbuild, unrs-resolver) |
| `prisma validate` / `check-drift` на `main` | чисто, оба `20261006180000_*` применяются по порядку |
| #14 → #15 | без конфликтов |
| legacy-assign | восстановлен по тестам #17 (коммит 8b8c88c), см. ниже |
| #17, #18 | без конфликтов |
| #16 | конфликты: `lib/role-policy.ts`, `lib/users/users-collection-route.ts`, `app/admin/layout.tsx`, `components/dashboard/sidebar.tsx` — все аддитивные (меню/опции), объединены |
| #19 | конфликты: `lib/role-policy.ts`, `app/admin/layout.tsx`, `app/dashboard/layout.tsx`, `components/dashboard/sidebar.tsx` — аддитивные, объединены |
| #20 | конфликт `lib/requests/transition-guards.ts` (две строки импорта guard-файлов) — объединён |
| Миграции | 20261103120000 (#18) → 20261106030000 (#16) → 20261106120000/140000 (#20) → 20261120090000 (legacy-assign). Только CREATE/ADD, деструктива нет. Путь обновления main→train и чистая база: drift чист |
| typecheck | 0 ошибок |
| unit (`npm test`) | 774/782; 8 падений только на Windows (CRLF в фикстурах ingest, `\` в путях surface-теста, symlink без прав) — на Linux CI зелёные |
| Playwright API (`--project=api`) | stage2-флаги: 54 passed / 4 skipped; production-флаги: 52 passed / 8 skipped |

### legacy-assign (ТЗ 3.2.2–3.2.3, 3.3; решения PM 06.11)
- `PATCH /api/requests/[id]` с `assignedToId` при включённом кабинете идёт через `transition("assign")`: статус «Назначена», событие `assign`, уведомление.
- Следующая итерация плановой задачи создаётся при DONE любым маршрутом (`lib/requests/recurrence.ts`): уникальный `Request.recurrenceSourceId` → ровно одна итерация; итерация «Назначена» тому же исполнителю, если он в подразделении задачи (или подразделения нет), иначе «Новая» + `request.created` руководителю. Без кабинета — линия Этапа 1.
- Правило 29–31: `SiteSetting["requests.recurrence"]`, по умолчанию `CLAMP_TO_MONTH_END`; альтернатива `NEXT_MONTH_FIRST_DAY`; перенос на рабочий день `NEXT_BUSINESS_DAY`/`PREVIOUS_BUSINESS_DAY` с праздниками; якорь дня месяца — без дрейфа 31→28→28.
- Страховка: задание планировщика `requests.recurrence-reconcile` (каждые 15 мин, окно 48 ч), «усыновление» итераций старого кода без дублей.
- Сняты `knownDefect` в `planned-task.spec`, `scenario-03-assign.spec`, `legacy-status.spec` (дефекты закрыты #15 и этим PR).

## Блок 2. Скрипты для LAN — готово (2026-11-20), `scripts/lan-tools/`

- `export-1c-uk-etro.ps1` — PS 5.1 x64, COM через `InvokeMember`; buh_uk_etro_83 + ukdoc83 → пакеты P-201…P-213 (S2) и P-301 (S5), `Реестр-выгрузок.xlsx` без Excel, `-WithScans`, `-OnlyActive` (по умолчанию $true). Проверено: функции под PS 5.1, реестр и CSV читаются загрузчиком #14 (`check`).
- `audit-exchange-pmg.ps1` — read-only; пробный прогон из LAN выполнен (части 1–4).

### Факты из пробного обследования (2026-11-20)
- Exchange 192.168.10.4: IIS 10, EWS `/EWS/Exchange.asmx` → 401 **Negotiate, NTLM** (Basic нет); сертификат самоподписанный CN=mail.uketro.ru (SAN: srv-mail.uk.local, autodiscover.uketro.ru…), до 2029-08-16.
- SMTP Exchange: 25 (STARTTLS, AUTH NTLM), 587 (STARTTLS, AUTH GSSAPI NTLM — LOGIN/PLAIN нет), 2525; лимит 100 МБ.
- PMG 192.168.10.5: 25/26 без STARTTLS, лимит 50 МБ, веб 8006 (самоподписанный), 443 закрыт.
- DNS: MX 10 mail.uketro.ru (81.1.247.226), SPF `a mx ip4:81.1.247.226 ~all`, DMARC нет, autodiscover.uketro.ru не резолвится.
- Из LAN есть исходящий HTTPS к https://uketro.ru (`/api/health/live` 200).

## Блок 3. Ход работ

### 3.1 Draft PR #21 — открыт (ветка `integration/stage2-merge-train`, не main)
- Первый прогон CI упал на typecheck (`tests/requests-recurrence.test.ts`, TS7022) — исправлено.
- `export-1c-uk-etro.ps1`: исправлено разворачивание COM-коллекций 1С в `Object[]` в PS 5.1 (Колонки, Массив, Справочники).

### 3.2 LAN-шлюз и машинный контур — готово (2026-11-20)
- Платформа: `/api/ingest/*` и новый `/api/connector/*` — IP allowlist (`CONNECTOR_ALLOWED_IPS`), HMAC-SHA256 (`X-Connector-Id/X-Timestamp/X-Nonce/X-Signature`, окно ±5 мин), одноразовый nonce (`MachineNonce`, миграция `20261120100000`), Bearer вторым фактором; в production без ключей — 503; проверка env при старте.
- Relay писем: `EMAIL_TRANSPORT=connector_relay`, `POST /api/connector/v1/email-outbox/claim|result`, аренда = номер попытки, устаревшие отчёты — stale, журнал `connector.emailRelay.results`.
- Шлюз: EWS NTLMv2 (MS-NLMP, MD4 свой, EPA/channel binding, MIC), TLS — цепочка + SHA-256 pin + SAN, запрет `NODE_TLS_REJECT_UNAUTHORIZED=0`; HMAC-подпись; очистка HTML до выхода из LAN; relay Exchange 587 (STARTTLS + AUTH NTLM) → PMG 26, локальная политика отправителя/адресатов/размера/частоты, журнал отправленных (без дублей при обрыве).
- Шаблоны с фактическими параметрами: `services/exchange-connector/deploy/config.example.json`, `.env.example`; документы `docs/CONNECTOR-CONNECTION.md`, `docs/ARCHITECTURE_SECURITY_AND_STAGE3.md`.
- Тесты: шлюз 45/45 (векторы MS-NLMP, реальный TLS с подменённым сертификатом, relay, «золотой» вектор HMAC); платформа — machine-auth 11, email-relay 5, контракт маршрутов (заодно исправлена Windows-ошибка путей).
- Открыто у Заказчика: версия Exchange и правила транспорта (EMS на сервере), адрес служебного ящика и FullAccess, Send As `noreply@uketro.ru`, `mynetworks` PMG для VM.

### 3.3 Уменьшенные копии фото — готово (2026-11-20)
- `lib/files/thumbnails.ts`: sharp, автоповорот EXIF, WebP ≤ 480 px, удаление EXIF/GPS, лимит 40 Мп; копия — `StoredFile` с тем же владельцем (`variantOfId` + `variant`, уникальная пара, каскад; миграция `20261120110000`).
- Выдача: `GET /api/files/<id>?variant=thumb` — права по оригиналу, затем генерация (лениво для старых файлов и любых изображений); при сбое — оригинал. Заголовки `private, no-store`, `nosniff`, CSP sandbox.
- Кабинет сотрудника: копия готовится сразу после загрузки фото «до/после»; в ответах `thumbnailUrl`. Удаление фото удаляет и файлы копий.
- Тесты: 4 (реальный sharp с EXIF-ориентацией 6 и GPS; права до генерации). Полный unit: 795/802 (7 — только Windows).

### 3.4 Импорт 1С в PostgreSQL и фотобанк — готово (2026-11-20)
- Реестр учётных систем (миграция `20261120120000`, только CREATE): `Counterparty`, `CounterpartyContact`, `LeaseContract` (+ `LeaseContractPremise`), `LeaseAmendment`, `ExternalDocument`, `ImportRun`, `ImportEntityMap`; enum `ExternalSystem` (PORTAL, ONE_C_BUH, ONE_C_DOC, EXCHANGE, SBIS), `SigningStatus` (NONE…REJECTED); поля `edoProvider/edoDocumentId/signingStatus` — задел СБИС.
- `scripts/migrate cli import` (поверх проверки #14): `--confirm <база>`, идемпотентно по ключу источника и отпечатку; без учётных записей; помещения HIDDEN; похожее на объект сайта — «на решение» + `--links`; сканы — приватные `StoredFile`, неподдерживаемые форматы — ошибки.
- `cli photos <папка>`: дозагрузка фотобанка по описи, без дублей, с отчётом несопоставленных.
- Доступ к сканам 1С: ADMIN и договорной отдел; скачивание договоров/сканов/документов платных работ пишется в `AuditLog`.
- Выдача файлов: inline только JPEG/PNG/WebP/GIF/PDF; SVG/HTML/XML/скрипты — всегда attachment + `application/octet-stream`; Nginx: nosniff и attachment+CSP sandbox для SVG в статике.
- Проверено: контрольные выгрузки #14 → 7 контрагентов, 4 договора, повтор — 0 созданий/0 обновлений; itest 3/3 (импорт, повтор, фотобанк).
- CI #21 на `9f88b1a`: всё зелёное, включая браузерные e2e (production и stage2).
- PMG: `mynetworks` уже включает 192.168.10.0/24 — для VM коннектора в этой подсети донастройка не нужна.

### 3.5 Приборы и начисления — готово (2026-11-20)
- Миграция `20261120130000_billing_cycles_vat_components` (только ADD): `Meter.periodStartDay`, `Tariff.component/vatRate/priceWithVat`, `ChargeLine.component`, ресурс `MAKEUP_WATER`.
- Периоды прибора 26–25 (тепло), 22–21 (вода), календарный месяц (электроэнергия) — по умолчанию по ресурсу, меняются в карточке; показания проверяются по периоду прибора.
- Составляющие тарифа (вода + водоотведение по одному счётчику), НДС 22 % с ценой за единицу до копеек; правила `billing.rules` в SiteSetting: смена тарифа по показанию на границе (по умолчанию) или по дням, цена с НДС/без.
- `scripts/seed-stage2-reference.ts`: тарифы 2026 (по 30.09 / с 01.10) и 7 подразделений из «Структура.docx»; идемпотентно (проверено двумя запусками), ручные правки не трогает, учётки не создаёт, ФИО вне Git.
- Тесты: 128 × 30 = 3840, коэффициент 900, смена тарифа 01.10 (по показанию и по дням), цены с НДС из уведомления, периоды; unit 814/821 (7 — только Windows).
- Открытые вопросы — `docs/SETTINGS-PROTOCOL.md` (подпитка теплосети, виды подразделений, руководители, база цены).

### 3.6 Уведомления и протокол настройки — готово (2026-11-20)
- `SiteSetting` + API `/api/admin/settings[/<ключ>]` (только ADMIN, журнал): сроки 08:00–17:00 пн–пт, эскалация 120 рабочих минут, напоминание за 2 ч; правило 29–31; правила начислений. Планировщик перечитывает настройки каждую минуту; идемпотентность — ключи событий + lease.
- Выход/блокировка/смена пароля отзывают web-push подписки; текст push фиксированный и нейтральный (тест по всем типам событий).

### 3.7 Аудит RBAC/IDOR — готово (2026-11-20)
- Матрица всех маршрутов и регрессионный тест поверхности (`scripts/audit/rbac-inventory.ts`, `tests/rbac-inventory.test.ts`); отчёт `docs/RBAC_AUDIT.md`.
- Исправлено: лиды мастеру, 404 вместо 403 на чужих документах, сводка без мастера, связывание обращений, лишние поля карточки заявки, выведен `/api/uploads`, документы Этапа 1, лимит скачиваний.
- Добавлено: API переписки (сопоставление, очередь разбора, ручные связи, вложения только проверенные) — миграция `20261120140000_mail_triage_links`; реестр контрагентов; контракт `lib/integrations/contract.ts`.
- Тесты: itest переписки 6/6, настройки и push 4/4; Playwright сценарий 12 дополнен.

### Блок 4 — передача: `docs/STAGE2_BACKEND_HANDOFF.md`.

## Блок 3. Оставшиеся пункты

1. Коннектор: **NTLMv2 для EWS** (сейчас только Basic — с этим Exchange не заработает), закрепление сертификата (pin по отпечатку / caFile + servername), санитайзинг HTML и блокировка внешних картинок на стороне коннектора, карантин, heartbeat.
2. SMTP-очередь `EmailOutbox`: конфигурация через `.env` (хост/порт/TLS/auth/отправитель/лимиты). Учесть: сайт вне LAN, Exchange требует NTLM, SPF не включает IP сайта → вероятный маршрут — отправка через коннектор в LAN или публичный submission с NTLM; решение после полного обследования.
3. Фото кабинета: thumbnails (sharp, EXIF-автоповорот), выдача с проверкой прав.
4. Импорт 1С в PostgreSQL (идемпотентный, отчёт сверки), дозагрузка фотобанка.
5. Приборы и начисления: периоды 26–25 / 22–21 / календарный, доли, коэффициент трансформации, тарифы 2026 с НДС 22 %, граница/пропорция, сиды подразделений и тарифов.
6. Уведомления: параметры сроков в SiteSetting (08:00–17:00, порог 2 ч), отвязка push при выходе/блокировке, ревизия #19.
7. Аудит RBAC/IDOR по всем маршрутам.

## Блок 4. Передача в Чат 2 — после Блока 3
