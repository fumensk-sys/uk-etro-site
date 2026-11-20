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

## Блок 3. Бэкенд-пробелы — следующий

1. Коннектор: **NTLMv2 для EWS** (сейчас только Basic — с этим Exchange не заработает), закрепление сертификата (pin по отпечатку / caFile + servername), санитайзинг HTML и блокировка внешних картинок на стороне коннектора, карантин, heartbeat.
2. SMTP-очередь `EmailOutbox`: конфигурация через `.env` (хост/порт/TLS/auth/отправитель/лимиты). Учесть: сайт вне LAN, Exchange требует NTLM, SPF не включает IP сайта → вероятный маршрут — отправка через коннектор в LAN или публичный submission с NTLM; решение после полного обследования.
3. Фото кабинета: thumbnails (sharp, EXIF-автоповорот), выдача с проверкой прав.
4. Импорт 1С в PostgreSQL (идемпотентный, отчёт сверки), дозагрузка фотобанка.
5. Приборы и начисления: периоды 26–25 / 22–21 / календарный, доли, коэффициент трансформации, тарифы 2026 с НДС 22 %, граница/пропорция, сиды подразделений и тарифов.
6. Уведомления: параметры сроков в SiteSetting (08:00–17:00, порог 2 ч), отвязка push при выходе/блокировке, ревизия #19.
7. Аудит RBAC/IDOR по всем маршрутам.

## Блок 4. Передача в Чат 2 — после Блока 3
