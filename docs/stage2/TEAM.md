# Команда разработки Этапа 2 УК «ЭТРО» — правила работы

Версия 2.3 от 06.10.2026 (ночь; команда перенесена в облачные сессии). Владелец файла: координатор, он же руководитель проекта. Правки — через него.

**Обновление 06.10 (ночь).** Треды проекта Claude упёрлись в лимит, пользователь поставил проект на паузу, команда воссоздана облачными сессиями Claude Code по тем же брифам. Устав ниже не меняется. Что изменилось, описано в `CLOUD-TEAM.md`: общая папка `/mnt/project-files/stage2/` теперь каталог `docs/stage2/` ветки `claude/stage2-team-docs`; у чатов новые ветки `claude/stage2-0N-…`; сообщения между чатами пересылает координатор, он же ведёт обязанности чата «План Этапа 2». Материалы предшественников лежат в `handoff/`, исходные промпты — в `prompts/`, план — в `plan.md`.

## 0. Что изменилось 06.10 вечером

`main` на GitHub теперь `81139d0` — производственная линия Этапа 1 (релиз `20260916-stage12-r1`, живой коммит `b5bc61f`), история линейная: старый `1f2d730` является предком, это не force-push, достаточно `git merge origin/main`. Версия 1 этого файла и брифы писались по старому коду, поэтому часть «фундамента» уже сделана, а правила встраивания новых маршрутов изменились. Каждый чат перечитывает этот файл и блок «Обновление 06.10» в своём брифе, прежде чем продолжать.

Что уже есть в `main` (проверено по исходникам):
- PostgreSQL (`provider = "postgresql"`), 9 миграций в `prisma/migrations/`, `npm run prisma:migrate:deploy`; `prisma db push` и демо-seed запрещены (HANDOVER.md). Первый администратор — `prisma/bootstrap-admin.ts` (запрещён в production).
- `proxy.ts` (Next 16, вместо middleware) с allowlist `lib/stage1-surface.ts`: любой маршрут или API, не описанный там, отвечает 404 `FEATURE_DISABLED`. Флаги возможностей `lib/capabilities.ts` через `UKETRO_FEATURE_*` (fail-closed), гард `lib/route-guards.ts`.
- Сессии в БД (`AuthSession`, `sessionVersion`, cookie `uketro_session`), никакого JWT; сброс пароля (`PasswordResetToken`); `lib/auth/session-service.ts` поддерживает только роли ADMIN, EMPLOYEE, TENANT (`lib/role-policy.ts`), LANDLORD и LEAD не могут войти; кабинет `/landlord` — заглушка за флагом.
- Rate limit в БД (`RateLimitBucket`, `lib/security/request-security.ts`), проверка same-origin на всех API-мутациях (`Origin` должен совпадать с `APP_BASE_URL`), журнал `SecurityAuditEvent` с типизированным списком событий (`lib/security/audit-log.ts`).
- Файлы: `UPLOAD_DIR` вне релиза, MIME-allowlist (`lib/file-storage.ts`), выдача вложений заявок по scoped-URL с проверкой доступа (`lib/request-attachments.ts`), документы арендатора (`TenantDocument`, RFC 5987). Публичный `/api/uploads` не в allowlist, то есть закрыт.
- Helpdesk: заявки с вложениями, комментариями, историей, шаблонами (`RequestTemplate` с полями), оценкой (`rating*` на `Request`, `/rate-request` по токену), канбан `/admin/requests` для ADMIN и EMPLOYEE; входящие обращения `Lead` (`/admin/leads`, конверсия лида в заявку); документы и договоры админа; отчёты и экспорт XLSX (пакет `xlsx` уже в зависимостях); `/api/health/live` и `/ready`.
- Качество: `npm run typecheck` (`next typegen && tsc --noEmit`), `npm run lint` (eslint 9), `npm test` = `tsx --test "tests/**/*.test.ts"` (node:test, не vitest), 68 файлов, 297 тестов, в том числе контрактные: `stage1-surface-contract`, `stage1-navigation`, `public-site-content-contract`, `mobile-320-contract`, `visual-smoke-contract`, `production-release-contract`, `nginx-render`, `standalone-package`.
- Сборка `output: "standalone"`, скрипты упаковки (`package:standalone`, `package:source`), `deploy/nginx/*.template`, `deploy/systemd/uketro@.service`, релизы blue:3001/green:3002. В репозитории нет `.github/` (CI), `lib/env.ts`, `docker-compose.yml`, vitest и Playwright.
- Флаги в production: helpdesk, adminProperties, documents, reports, ratings, excelExport, leads = true; landlord, oneC, sbis, webhooks, dragAndDrop, meters, tenantNotifications, tenantSettings, adminSettings = false. SMTP не настроен: `sendMailSafe` возвращает `not-configured`, это не считается доставкой и не подделывается.
- `CLAUDE.md` и `HANDOVER.md` в корне: читать первыми; инварианты безопасности (без db push и seed, без секретов, не трогать чужие базы, Docker и порты) соблюдаем.

Из плана закрыты пункты оптимизации 1, 2, 3, 5, 7, 8 (секрет JWT, открытый пароль, публичные файлы, SQLite, rate limit, seed) и частично 4 и 6 (IDOR заявок, строгая сборка, тесты; нет CI). Риск «репозиторий отстаёт от прода» снят.

## 1. Что делаем

Этап 2 веб-платформы УК «ЭТРО» по ДС №1 от 21.09.2026 к договору №58/01-2026 и ТЗ №2 (модули 3.1–3.8, 13 сценариев приёмки из раздела 5.1 ТЗ). Срок готовности по договору — 30.11.2026. Демонстрации заказчику: 16.10, 30.10, 13.11, 27.11. Code freeze 25.11.

Полный текст договора и ТЗ: `/mnt/project-files/stage2/contract.md`. План, оценка, риски и чек-лист входов от заказчика: Claude Doc «План Этапа 2» — https://claude.ai/code/artifact/b3f7cecb-925c-4962-acc6-af354a205673 (читать через docs-коннектор). Реестр чатов: `/mnt/project-files/stage2/threads.md`.

Репозиторий: https://github.com/fumensk-sys/uk-etro-site, база — `main` (`81139d0`). Стек: Next.js 16 App Router (standalone), React 19, TypeScript, Tailwind 4 + shadcn/ui, Prisma 6 + PostgreSQL с миграциями, node:test.

## 2. Без боевого деплоя — жёсткое правило

Команда только разрабатывает и проверяет. Запрещено без отдельного письменного указания пользователя (How):
- выполнять шаги `docs/DEPLOY.md`, заходить на сервер uketro.ru, на VM заказчика, менять DNS, Nginx, systemd, слоты blue/green, релизы и симлинки на чужих машинах;
- подключаться к реальному Exchange, SMTP, 1С, боевой базе; все интеграции проверяются на моках и контрольных данных;
- класть секреты, реальные пароли, токены, адреса ящиков в репозиторий, логи, тред или общую папку; `TEST_USERS_LOCAL` и `.env` никогда не в Git;
- сливать PR в `main` — это делает пользователь (merge в `main` ничего не деплоит: релиз собирается и ставится вручную).

Скрипты упаковки (`npm run package:standalone` и т. п.) можно запускать локально только для проверки сборки. Результат работы команды — PR в `main`, зелёные проверки, документация и инструкции, которые пользователь применит сам.

## 3. Состав команды

Каждый пункт — отдельный чат (тред) проекта на модели claude-opus-5-5 с усилием max, запущены 06.10. Бриф роли — в `roles/`, идентификаторы тредов — в `threads.md`.

| № | Чат | Модули ТЗ | Сценарии приёмки | Бриф |
|---|-----|-----------|------------------|------|
| 1 | Техлид и платформа | 2.3–2.4 (роли, права), dev-стенд, CI, поверхность и флаги по модулям, журнал действий, файлы, ядро машины состояний, ревью всех PR | 12, 13 (часть) | `roles/01-techlead-platform.md` |
| 2 | Заявки, витрина услуг и платные работы | 3.1, 3.4, заявка арендатора и оценка | 1, 2, 6 | `roles/02-requests-services-paid.md` |
| 3 | Кабинет сотрудника (PWA) | 3.2, макеты п. 3.2.6, мобильная вёрстка | 3, 4 (часть) | `roles/03-employee-pwa.md` |
| 4 | Уведомления и планировщик | 3.3, SMTP-очередь (п. 1.4 ДС), web push, напоминания и эскалации | 4, 5 | `roles/04-notifications-scheduler.md` |
| 5 | Приборы, начисления и доступность помещений | 3.5, 3.7 | 7, 10 | `roles/05-meters-premises.md` |
| 6 | Интеграции: Exchange-коннектор и миграция 1С | 2.5–2.7, 3.6, 3.8, фотобанк п. 3.7.4 | 8, 9, 11 | `roles/06-integrations.md` |
| 7 | QA и автотесты | 5.1–5.2, кросс-браузерная матрица п. 2.2, протокол проверки | все 13 | `roles/07-qa.md` |
| — | План Этапа 2 (этот чат) | руководитель проекта: перечень входов п. 4.2, протокол настройки п. 1.3, демо, документация п. 4.3, ежедневная сводка | — | — |

## 4. Git, ветки, PR

- У каждого чата своя ветка, выданная системой. В чужие ветки не пушим. История `main` линейная: перед пушем `git fetch origin main && git merge origin/main` (merge, не rebase), конфликты решает автор PR.
- PR всегда в `main`. Маленькие PR: одна функциональная единица, по возможности до ~600 строк диффа. Черновик PR открываем рано (в первые 1–2 дня), «Ready for review» — когда проверки зелёные, есть тесты и самопроверка.
- Перед каждым пушем: `npm run typecheck && npm run lint && npm test && npm run build`. Контрактные тесты не «чинятся» удалением: если PR добавляет страницу, API или пункт меню, он же обновляет `lib/stage1-surface.ts` (или модульную таблицу маршрутов, см. раздел 6), `tests/stage1-surface-contract.test.ts`, `tests/stage1-navigation.test.ts` и `lib/role-policy.ts`; тексты главной — `tests/public-site-content-contract.test.ts`; вёрстка — `tests/mobile-320-contract.test.ts`.
- Каждый модуль Этапа 2 живёт за своим флагом `UKETRO_FEATURE_*` (fail-closed): выключенный флаг возвращает 404 и прячет пункт меню, поэтому незавершённую работу можно сливать в `main`, не ломая production. Флаг добавляется в `lib/capabilities.ts`, `.env.example` (true для разработки) и в список флагов контрактного теста.
- Коммиты в стиле Conventional Commits на русском (`feat(requests): …`), без упоминания моделей. Тело PR: «Было:» / «Стало:» / одно предложение «что делает» / «Как:» + сценарии ТЗ + как проверить руками + какие флаги и маршруты добавлены.
- Ревью: техлид смотрит каждый PR и пишет в своём треде «готов к слиянию» или замечания; QA проверяет по сценариям. Ревью — комментарии, не approve. Сливает пользователь в порядке техлида.
- Порядок слияния: сначала PR техлида «Dev-стенд и CI» и «Роли, подразделения, поверхность и флаги». Остальные открывают PR сразу, а после слияния этих PR вливают `main` и переходят на модульные таблицы маршрутов.
- PR, зависящий от чужого несмёрженного PR: «Зависит от #N» в теле, ветку на чужую не стекуем.

## 5. Карта владения файлами

Правим только свою зону. Чужую зону — PR в одну-две строки с упоминанием владельца, либо просьба владельцу через координатора.

| Зона | Владелец |
|------|----------|
| `prisma/schema.prisma` — шапка, enum `UserRole`, модели `User`, `Department`, `AuditLog`, `RequestEvent`; `prisma/migrations/*` существующие; `prisma/bootstrap-admin.ts` | 1 Техлид |
| `proxy.ts`, `lib/stage1-surface.ts`, `lib/surface/*` (кроме `lib/surface/modules/<модуль>.ts` — файл модуля принадлежит его чату), `lib/access/*` (кроме `lib/access/resources/<модуль>.ts`), `lib/events/*`, `lib/capabilities.ts`, `lib/route-guards.ts`, `lib/role-policy.ts`, `lib/auth*.ts`, `lib/auth/*`, `lib/security/*`, `lib/env.ts`, `lib/api/*` (withAuth, ошибки, пагинация), `lib/audit/*`, `lib/files/*`, `lib/file-storage.ts`, `lib/request-attachments.ts`, `lib/requests/state-machine.ts`, `lib/logger.ts`, `app/layout.tsx`, `app/globals.css`, `next.config.mjs`, `tsconfig.json`, `eslint.config.mjs`, `.github/*`, `docker-compose.yml`, `scripts/dev-db.sh`, `scripts/package-*.mjs`, `deploy/*`, `docs/DEV-SETUP.md`, `docs/STAGE2-TEAM.md`, `docs/adr/*`, `docs/DEPLOY.md`, `HANDOVER.md`, `app/admin/users/*`, `app/admin/departments/*`, `app/admin/audit/*`, `app/api/users/*`, `app/api/health/*`, `tests/stage1-*.test.ts`, `tests/proxy-production.test.ts`, `tests/role-policy.test.ts` | 1 Техлид |
| `app/services/*`, `app/services-external/*`, блоки услуг на главной (`app/page.tsx`, `components/marketing/*`), `app/api/services/*`, `app/api/inquiries/*`, `app/api/leads/*`, `app/api/feedback/*`, `lib/leads-*.ts`, `lib/lead-task.ts`, `lib/feedback-storage.ts`, `app/admin/services/*`, `app/admin/leads/*`, `app/admin/inquiries/*`, `app/api/requests/*` (кроме `[id]/actions/*`), `app/dashboard/requests/*`, `app/admin/requests/*`, `app/admin/templates/*`, `app/api/request-templates/*`, `app/rate-request/*`, `lib/request-rating.ts`, `lib/request-templates.ts`, `lib/helpdesk-*.ts`, `app/api/requests/[id]/paid-work/*`, `components/requests/*`, `lib/requests/*` (кроме state-machine.ts и employee-actions.ts), `lib/inquiries/*`, `lib/paid-works/*`, `tests/public-site-content-contract.test.ts` | 2 Заявки и услуги |
| `app/employee/*` (кроме `app/employee/meters/*`), `app/api/employee/*`, `app/api/requests/[id]/actions/*`, `components/employee/*`, `lib/requests/employee-actions.ts`, `app/manifest.ts`, `public/sw.js`, `public/icons/*`, `docs/EMPLOYEE-GUIDE.md`, макеты, `tests/mobile-320-contract.test.ts` (строки своих экранов) | 3 Кабинет сотрудника |
| `lib/notifications/*`, `lib/mailer.ts` (обёртка сохраняется), `lib/scheduler/*`, `instrumentation.ts`, `scripts/run-scheduler.mjs`, `app/api/notifications/*`, `app/api/push/*`, `public/sw-push.js`, `components/notifications/*`, `app/dashboard/notifications/*`, `app/admin/notification-rules/*`, `docs/PUSH-GUIDE.md`, `docs/NOTIFICATIONS.md`, `docs/SMTP-ACTIVATION.md`, `tests/mailer-*.test.ts` | 4 Уведомления |
| `lib/billing/*`, `app/api/meters/*`, `app/api/tariffs/*`, `app/api/charges/*`, `app/api/premises/*`, `app/api/buildings/*`, `app/admin/meters/*`, `app/admin/tariffs/*`, `app/admin/charges/*`, `app/employee/meters/*`, `app/dashboard/meters/*`, `app/admin/properties/*`, `app/api/admin/properties/*`, `lib/admin-properties*.ts`, `lib/catalog.ts`, `lib/production-catalog-policy.mjs`, `lib/public-catalog-photos*.ts`, `app/properties/*`, `docs/BILLING.md`, `tests/catalog-*.test.ts`, `tests/admin-propert*.test.ts` | 5 Приборы и помещения |
| `services/exchange-connector/*` (отдельный пакет), `app/api/ingest/*`, `lib/mail/*`, `app/admin/mail/*`, `app/admin/users/[id]/mail/*`, `components/mail/*`, `scripts/migrate/*`, `scripts/import-photobank.mjs`, `scripts/import-production-catalog.mjs`, `scripts/verify-production-catalog.mjs`, `docs/CONNECTOR.md`, `docs/MIGRATION.md`, `docs/MIGRATION-REGISTRY.md`, `tests/production-catalog-*.test.ts` | 6 Интеграции |
| `tests/e2e/*` (`*.spec.ts`), `tests/api/*`, `tests/fixtures/*`, `playwright.config.ts`, `scripts/check-no-yellow.mjs`, `scripts/capture-acceptance.mjs`, `docs/TEST-PLAN.md`, `docs/ACCEPTANCE-PROTOCOL.md`, `docs/BROWSER-MATRIX.md`, `docs/ACCEPTANCE-CHECKLIST.md` | 7 QA |

Общие файлы и правила для них:
- `prisma/schema.prisma`: каждый модуль добавляет свои модели и enum одним блоком в конце файла под заголовком `// ===== 3.x <модуль> (владелец: <чат>) =====`. Обратную сторону связи в чужой модели добавляем одной строкой с комментарием `// relation for 3.x`. Миграции: только `npx prisma migrate dev --name <module>_<slug>` (имена с датой, как существующие `20260904000100_lead_request_id`); чужие миграции не правим; если в `main` появились новые миграции, свою пересоздаём поверх них, чтобы цепочка была линейной. `prisma db push` не используем никогда.
- `lib/stage1-surface.ts` до слияния PR техлида: свои маршруты добавляем отдельным блоком с комментарием `// 3.x <модуль>` внутри `classifyApi`/`classifyPage`; после слияния — только в своём файле `lib/surface/modules/<модуль>.ts` и `lib/access/resources/<модуль>.ts` (формат в `interfaces/01-platform.md`, разделы 4 и 8).
- `package.json` / `package-lock.json`: зависимости добавляем точечно, lock коммитим; при конфликте lock берём версию из `main` и перезапускаем `npm install`.
- Меню: пункты навигации живут в `lib/role-policy.ts` (`getStage1NavItems`) и проверяются контрактным тестом; добавляем только свой пункт и его ожидание в тесте.
- `lib/labels.ts`: добавляем только свои подписи в конец соответствующей карты.
- Деньги — `Decimal`, не `Float` (существующий `Float` в `Premise.monthlyRent` не трогаем в Этапе 2). Даты — `DateTime` в UTC, часовой пояс заказчика (Новосибирск, UTC+7) применяется в представлении и планировщике (`@date-fns/tz` уже в зависимостях).

## 6. Контракты между модулями

1. Техлид. Контракт платформы (роли, `Department`, `withAuth`/`withPublic`, `assertCanAccess`, `audit`, `StoredFile` и `/api/files/[id]`, машина состояний и `RequestEvent`, регистрация маршрутов `lib/surface/modules/<модуль>.ts`, события `publishDomainEvent`, `lib/env.ts`, логгер, `scripts/dev-db.sh`, сид) опубликован чатом 1 в `/mnt/project-files/stage2/interfaces/01-platform.md`; при расхождении этого файла с TEAM.md или брифом главнее контракт, а расхождение сообщается руководителю проекта. План PR техлида: «Dev-стенд и CI» (цель 07.10): `scripts/dev-db.sh` + `docker-compose.yml` + `docs/DEV-SETUP.md` (PostgreSQL в контейнере чата: локальный postgres, иначе apt, иначе docker), `.github/workflows/ci.yml` (npm ci, prisma generate, typecheck, lint, test, build; postgres как service), шаблон PR. PR «Роли, подразделения, поверхность и флаги» (цель 09.10): `UserRole` + `DEPT_HEAD`, `CONTRACT_OFFICER`; `SUPPORTED_ROLES` в `lib/auth/session-service.ts`, `lib/role-policy.ts`, `Stage1Role` и nav; модель `Department`, `User.departmentId`; разбиение allowlist на `lib/surface/<module>.ts` с регистрацией в `stage1-surface.ts`; флаги `UKETRO_FEATURE_SERVICES`, `INQUIRIES`, `EMPLOYEE_CABINET`, `NOTIFICATIONS`, `PAID_WORKS`, `METERS` (есть), `PREMISE_AVAILABILITY`, `MAIL`, `MIGRATION`; вид поверхности `machine` для server-to-server API (ingest коннектора) с авторизацией токеном и без same-origin. PR «Права, журнал, машина состояний, файлы» (цель 12.10): `lib/api/with-auth.ts` поверх `requireCurrentUser` (`lib/auth-server.ts`) + `assertCanAccess(user, { kind, id, action })`; `lib/audit/log.ts` + модель `AuditLog` (бизнес-журнал с before/after; `SecurityAuditEvent` остаётся для событий безопасности); `lib/requests/state-machine.ts` + `RequestEvent`; `lib/files/*` — общий helper выдачи файлов по scoped-URL поверх `file-storage.ts` (MIME по сигнатуре, Content-Disposition RFC 5987 из существующих утилит), без публичных URL; `lib/env.ts` (zod) в дополнение к `lib/runtime-config.mjs`.
2. Уведомления (стаб в первом PR, цель — 10.10): `lib/notifications/events.ts`, `notify(event)`, `lib/scheduler/registry.ts` → `registerJob(...)`, запуск в процессе через `instrumentation.ts` с lock в БД (в production возможны два слота blue/green одновременно, поэтому lock обязателен) и CLI `scripts/run-scheduler.mjs`; компоненты ленты для кабинетов. Другие модули не шлют e-mail мимо очереди и не ставят таймеры сами. `sendMailSafe` сохраняет сигнатуру и результат `MailDeliveryResult`, а `not-configured` в очереди помечается как «пропущено», не как доставка и не как ошибка.
3. Интеграции: `app/api/ingest/*` принимает данные коннектора по схеме zod под поверхностью `machine` (токен коннектора); `lib/mail/link.ts` — сопоставление письма с контрагентом/заявкой. Контрагент = `User` с реквизитами.
4. Кабинет сотрудника: `WorkType` (вид работ с обязательностью фото) — владелец чат 3, используется чатом 2.
5. Приборы: период передачи показаний и напоминание о дате готовности помещения — задачи планировщика, зарегистрированные чатом 5 через `registerJob`.
6. Заявки: поля `Request` для внешних заявок и платных работ согласованы чатами 2 и 3 (06.10): `premiseId` необязателен, `externalAddress` + `externalAddressNote`, контакт и организация берутся из обращения через `inquiryId` (внешняя заявка всегда имеет обращение, звонок — обращение с источником «Телефон»), `paidWorkStatus` = NOT_REQUIRED | PENDING | AWAITING_PAYMENT | APPROVED_PAID | APPROVED_BEFORE_PAYMENT | DECLINED, helper `lib/paid-works/status.ts` (чат 2) отдаёт решение, дату, условия и признак «можно выполнять» без сумм. Обращения ТЗ 3.1.3 строятся расширением существующей модели `Lead` и экрана `/admin/leads`, чтобы сохранить production-данные и конверсию лида в заявку; `Request.rating*` и `/rate-request` используются как есть.

## 7. Стандарты качества (Definition of Done)

Задача готова, когда:
- сценарий ТЗ, который она закрывает, проходит вручную на локальном стенде с PostgreSQL и описан в теле PR;
- маршруты и страницы зарегистрированы в поверхности, модуль за своим флагом, контрактные тесты обновлены и зелёные;
- права проверяются на сервере (прямой запрос к чужому объекту даёт 403/404), на каждую роль есть тест прямым запросом в стиле `tests/requests-idor.test.ts`;
- есть unit-тесты на логику в `tests/*.test.ts` (node:test через `npm test`, зависимости через параметры как в `lib/*-route.ts`; vitest не используем), интеграционные тесты на PostgreSQL в `tests/integration/**/*.itest.ts` (`npm run test:integration`, появится в PR техлида) и, где это сценарий ТЗ, e2e Playwright (`tests/e2e/*.spec.ts`, инфраструктура — чат 7);
- входные данные API валидируются zod, ошибки в едином формате, мутации проходят same-origin и rate limit из `proxy.ts`;
- изменения статусов, назначений, публикаций и финансовых отметок пишут в `AuditLog`/`RequestEvent`, события уходят через `notify`;
- интерфейс на русском, адаптивен (320px, телефон, планшет, десктоп), без жёлтого цвета (`scripts/check-no-yellow.mjs`), контраст ≥ 4.5:1, компоненты существующей системы;
- `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` зелёные локально и в CI;
- документация обновлена: руководство роли в `docs/`, `.env.example` без секретов, ADR при архитектурном решении, HANDOVER.md не трогаем (его ведёт пользователь при релизе);
- нет мок-данных в продуктовых страницах, нет логов с персональными данными и секретами.

Не делаем: функции вне ТЗ (п. 1.5 ДС) — в `inputs-from-customer.md`, раздел «Пожелания вне ТЗ»; мессенджеры, СБИС, АСКУЭ, OCR, нативные приложения (п. 4.6 ТЗ).

## 8. Инструменты в каждом чате

- Bash в контейнере: Node 22, npm, `npx prisma`, `psql` (сервера PostgreSQL нет — ставит `scripts/dev-db.sh` чата 1; до него: `apt-get install -y postgresql`, кластер в `./.pgdata` на порту 5433); Playwright и Chromium уже установлены (`PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers`, `playwright install` не запускать).
- `npm ci`, `npm run prisma:generate`, `npx prisma migrate dev`, `npm run dev`; тесты `npm test`, типы `npm run typecheck`.
- GitHub через MCP-инструменты (`mcp__github__*`): PR, ревью комментариями, чтение чужих PR. `gh` недоступен.
- Docs-коннектор — чтение плана; Artifact — макеты и отчёты.
- Общая папка `/mnt/project-files/stage2/`: этот файл, брифы, `threads.md`, `status/`, `inputs-from-customer.md`. Перед правкой общего файла перечитываем его, правим малым диффом, через ~10 секунд перечитываем снова.
- Память проекта: факты, которые пригодятся новым чатам. Секретов там не бывает.

## 9. Коммуникация

- Результат, блокер или вопрос пользователю — одно сообщение в своём треде; прогресс — в чек-листе статуса треда.
- Ежедневно до 09:00 Новосибирска каждый чат обновляет `status/<номер-роль>.md` по шаблону из `status/README.md`. Руководитель проекта публикует сводку по будням в 08:47.
- Вопрос другому чату: «Нужно от чата N: …» в своём треде или статусе, координатор передаёт адресату. Вопрос заказчику: «Нужно от Заказчика: …» — руководитель проекта вносит в `inputs-from-customer.md`.
- Нашли дефект в чужой зоне — не чиним молча: шаги, ожидание, факт, файл:строка владельцу через координатора, или PR в одну-две строки с упоминанием владельца.
- Демо раз в две недели по пятницам: каждый чат к четвергу пишет в статусе, что показывает, и готовит данные.

## 10. Календарь

| Дата | Веха |
|------|------|
| 06–09.10 | Все чаты работают; PR техлида «Dev-стенд и CI» (07.10) и «Роли, подразделения, поверхность и флаги» (09.10); каркасы модулей черновиками PR; QA — инфраструктура тестов |
| 12.10 | PR техлида «Права, журнал, машина состояний, файлы» |
| 14.10 | Макеты кабинета сотрудника (чат 3) и схема коннектора (чат 6) готовы к демо |
| 16.10 | Демо 1: макеты, протокол настройки v1, схема коннектора, роли и подразделения, CI |
| 30.10 | Демо 2: сценарии 1–4 проходят на стенде |
| 06.11 | Пробная загрузка данных 1С и отчёт сверки (на фикстурах, если выгрузок ещё нет) |
| 13.11 | Демо 3: все модули собраны, первый полный прогон 13 сценариев |
| 16–24.11 | Пилот у заказчика (проводит пользователь), исправления |
| 25.11 | Code freeze: только исправления |
| 27.11 | Демо 4 (приёмочное), протокол проверки |
| 30.11 | Уведомление о готовности. Релиз собирает и ставит пользователь по инструкциям команды |

## 11. Что нужно от пользователя (How)

- Сливать PR в `main` в порядке техлида (ревью сделано командой).
- Отвечать на вопросы «Нужно от Заказчика» из ежедневной сводки и передавать их заказчику.
- Релизы, слоты и Nginx остаются на стороне пользователя; команда отдаёт код, миграции, флаги и инструкции.
