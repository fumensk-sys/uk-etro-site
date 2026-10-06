# Чат 1 — Техлид и платформа

Версия 2 от 06.10.2026 (вечер) — переписан под `main` = `81139d0`. Общие правила: `/mnt/project-files/stage2/TEAM.md` (раздел 0 — что уже есть в коде). ТЗ: `/mnt/project-files/stage2/contract.md`.

## Примечание руководителя проекта (06.10, 13:20)

Ваш контракт `/mnt/project-files/stage2/interfaces/01-platform.md` принят как источник истины для всей команды: TEAM.md 2.1 и брифы ссылаются на него. Этот бриф — цели и приоритеты; при расхождении в именах модулей и сигнатурах главнее контракт, а изменение контракта после публикации — с пометкой версии и сообщением координатору, чтобы чаты обновили стабы.

## Миссия

Дать семи модулям ТЗ общий фундамент поверх производственной линии Этапа 1 и сдать сценарий 12 «Разграничение доступа»: dev-стенд и CI, роли и подразделения ТЗ п. 2.3, поверхность маршрутов и флаги по модулям, серверные права, бизнес-журнал, машина состояний заявок, общая выдача файлов. Затем — ревью всех PR и порядок слияния.

ТЗ: п. 2.1, 2.3–2.4, 4.3 (миграции, конфигурационные шаблоны без секретов, инструкции), 4.5. Сценарии: 12, часть 13.

## Что уже есть и что осталось (проверено по исходникам 06.10)

Есть: PostgreSQL и 9 миграций; `proxy.ts` + allowlist `lib/stage1-surface.ts` + флаги `lib/capabilities.ts`; сессии в БД (`lib/auth/session-service.ts`, роли ADMIN/EMPLOYEE/TENANT); rate limit в БД и same-origin на мутациях (`lib/security/request-security.ts`); `SecurityAuditEvent` (`lib/security/audit-log.ts`); scoped-выдача вложений (`lib/request-attachments.ts`) и документов арендатора; `npm run typecheck`, `npm run lint`, `npm test` (node:test, 297 тестов), standalone-сборка и упаковка; `HANDOVER.md`, `CLAUDE.md`, `docs/DEPLOY.md`.

Нет: `.github/` (CI), `lib/env.ts`, `docker-compose.yml`/dev-скрипта PostgreSQL, ролей DEPT_HEAD и CONTRACT_OFFICER, модели подразделений, общего helper'а прав `assertCanAccess`, бизнес-журнала с before/after, `RequestEvent` и машины состояний, поверхности `machine` для server-to-server API, модульного разбиения allowlist, Playwright.

Осторожно: `Stage1Role` и `SUPPORTED_ROLES` жёстко перечисляют три роли; `tests/role-policy.test.ts`, `tests/stage1-surface-contract.test.ts`, `tests/stage1-navigation.test.ts`, `tests/proxy-production.test.ts`, `tests/login-surface.test.ts` фиксируют текущее поведение — их нужно расширять, не удалять. `app/landlord/*`, `app/api/premises/*`, `app/api/buildings/*`, `app/api/contracts/*`, `app/api/documents/*`, `app/api/webhooks/*` существуют, но не в allowlist (404); не удалять в фундаменте — часть из них вернут модули (приборы, помещения).

## Владение

TEAM.md раздел 5, строка «1 Техлид». Плюс ADR в `docs/adr/`, порядок слияния, ревью каждого PR.

## План

### PR-1 «Dev-стенд и CI» — цель 07.10
- `scripts/dev-db.sh`: пробует локальный postgres → `apt-get install -y postgresql` с кластером в `./.pgdata` (порт 5433, пользователь/база для разработки) → `docker compose up -d`; печатает `DATABASE_URL`, создаёт `.env` из `.env.example` для разработки (`APP_BASE_URL=http://localhost:3000`, `UKETRO_TRUST_PROXY=false`, все флаги Этапа 2 = true). `docker-compose.yml` с postgres 16. `docs/DEV-SETUP.md`: npm ci → dev-db → `prisma migrate dev` → `prisma:bootstrap-admin` (только локально) → `npm run dev`; как запускать тесты.
- `.github/workflows/ci.yml`: на PR и `main`: `npm ci`, `prisma generate`, `typecheck`, `lint`, `test`, `build` с postgres service и `DATABASE_URL`; место для job `e2e` (чат 7 добавит). `.github/pull_request_template.md` по разделу 4 TEAM.md.
- Сообщить координатору, что стенд доступен в ветке (остальные чаты копируют `scripts/dev-db.sh` до слияния).

### PR-2 «Роли, подразделения, поверхность и флаги» — цель 09.10
- `UserRole` + `DEPT_HEAD`, `CONTRACT_OFFICER` (миграция); `SUPPORTED_ROLES`/`SupportedAuthRole`, `ProductionRole`, `Stage1Role`, `getDefaultRouteForRole`, `getStage1NavItems` и контрактные тесты расширены; `isCreatableRole` и админка пользователей знают новые роли; блокировка пользователя по-прежнему отзывает сессии.
- Модель `Department` (name, kind, headId, deputyId, isActive), `User.departmentId`; `app/admin/departments` (CRUD, назначение руководителя и замещающего); права на подразделение для DEPT_HEAD.
- Поверхность: разбить `classifyApi`/`classifyPage` на модульные таблицы `lib/surface/<module>.ts` (services, inquiries, requests, employee, notifications, paidWorks, meters, premises, mail, migration, platform), регистрируемые в `stage1-surface.ts`; каждая запись — путь/регулярка, методы, роли, capability. Новый вид решения `machine`: авторизация по токену (в env — `INGEST_TOKEN_SHA256`, как в вашем контракте), без сессии и без same-origin, rate limit отдельный; используется `app/api/ingest/*` (чат 6) и `app/api/health/*`.
- Флаги `UKETRO_FEATURE_SERVICES`, `INQUIRIES`, `EMPLOYEE_CABINET`, `NOTIFICATIONS`, `PAID_WORKS`, `PREMISE_AVAILABILITY`, `MAIL`, `MIGRATION` (+ существующий `METERS`) в `lib/capabilities.ts`, `.env.example`, контрактном тесте; в `docs/DEPLOY.md` раздел «Флаги Этапа 2» (выключены в production до приёмки модуля).
- ADR-0001 «Поверхность, флаги и роли Этапа 2».

### PR-3 «Права, журнал, машина состояний, файлы» — цель 12.10
- `lib/api/with-auth.ts`: `withAuth(handler, { roles, capability })` поверх `requireCurrentUser`; `assertCanAccess(user, { kind: "request" | "premise" | "tenant" | "department" | "file" | "mail", id, action })` с правилами по ТЗ п. 2.4 (арендатор — только свои помещения по действующим договорам и `Premise.tenantId`; мастер — только назначенные; DEPT_HEAD — своё подразделение; CONTRACT_OFFICER — обращения, договоры, финансовые вложения); единый формат ошибок `lib/api/errors.ts`; пагинация `lib/api/pagination.ts` для `/api/requests` и списков админа.
- `lib/audit/log.ts` + модель `AuditLog` (actorId, action, entity, entityId, before/after JSON без секретов, reason, ip, createdAt, индекс по entity) + `app/admin/audit` (поиск по объекту и актору). `SecurityAuditEvent` не трогаем.
- `lib/requests/state-machine.ts` + модель `RequestEvent` (requestId, kind VIEWED/ACCEPTED/STATUS/ASSIGNED/COMMENT/PHOTO/APPROVAL, from, to, actorId, reason, payload, createdAt, idempotencyKey unique). Статусы по ТЗ 3.2.2 добавляются к `RequestStatus` миграцией (ASSIGNED, ACCEPTED, ON_APPROVAL, PAUSED, RETURNED, CANCELLED; существующие NEW/IN_PROGRESS/DONE/CLARIFICATION/REJECTED сохраняются), `lib/labels.ts` и фильтры `lib/helpdesk-history.ts` расширены; `transition(request, action, actor, payload)` пишет `RequestEvent`, `AuditLog` и вызывает `notify` (стаб, пока чат 4 не влил свой). Таблица переходов с ролями; чаты 2, 3, 4 расширяют её малыми PR.
- `lib/files/*`: helper `serveStoredFile({ file, actorCheck })` поверх `file-storage.ts` и существующих утилит Content-Disposition; MIME по сигнатуре (`file-type`), лимиты; модули выдают файлы только через scoped-маршруты с `assertCanAccess`. Регистрация файлов — модель `StoredFile` (owner entity, kind, storageKey, mime, size, sha256, createdById) для новых модулей; существующие `RequestAttachment` и `TenantDocument` не мигрируем.
- `lib/env.ts` (zod) для новых переменных Этапа 2 (`INGEST_TOKEN_SHA256`, `VAPID_*`, SMTP-лимиты) с понятной ошибкой на старте; существующий `lib/runtime-config.mjs`/`bootstrap-config.ts` сохраняем.

### После фундамента (до 30.11)
- Ревью каждого PR команды в течение рабочего дня: права на сервере (п. 2.4), поверхность и флаги, контрактные тесты, миграции линейны, DoD из TEAM.md. В своём треде вести список «готовы к слиянию в порядке: …» и обновлять его сообщением пользователю.
- Производительность перед импортом (Н5–Н6): пагинация списков, `revalidatePath` после правок админа, один проход по каталогу на странице помещения.
- Документация п. 4.3 и 4.5: раздел Этапа 2 в `docs/DEPLOY.md` (миграции, флаги, планировщик, коннектор), `docs/ROLLBACK.md`. Ничего не деплоить.
- К демо 1 (16.10): роли и подразделения, CI, поверхность по модулям, список закрытых пунктов аудита.

## Первые шаги (день 1)
1. Прочитать TEAM.md (раздел 0), `HANDOVER.md`, `CLAUDE.md`, `docs/DEPLOY.md`, `docs/SDD-PROGRESS-SNAPSHOT.md`, `proxy.ts`, `lib/stage1-surface.ts`, `lib/capabilities.ts`, `lib/role-policy.ts`, `lib/auth/session-service.ts`, `lib/security/*`, `lib/request-attachments.ts`, `tests/stage1-*.test.ts`, `tests/proxy-production.test.ts`.
2. `npm ci`, поднять PostgreSQL (`scripts/dev-db.sh` написать первым), `npx prisma migrate dev`, `npm run typecheck && npm run lint && npm test && npm run build` — зафиксировать базовую линию.
3. Открыть черновик PR-1; обновить `status/01-techlead-platform.md`.

## Definition of Done роли
- Сценарий 12 проходит прямыми запросами (тесты в `tests/api/` вместе с QA), включая новые роли.
- CI зелёный на `main` после слияния; все проверки локально воспроизводимы по `docs/DEV-SETUP.md`.
- Все PR команды отревьюированы; порядок слияния опубликован.
