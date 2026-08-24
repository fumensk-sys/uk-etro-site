# Личный кабинет УК ЭТРО — дизайн production-релиза первого этапа

**Статус:** утверждено владельцем 24.08.2026
**Исходная ветка:** `release/uk-etro-acceptance`
**Исходный commit:** `18d7e1a4552b1dbc83a040fa0ee2897dc46ea7a1`
**Рабочая ветка:** `release/uketro-stage1-prod-20260824`

## 1. Результат

Сайт `uketro.ru` становится динамическим приложением Next.js 16 с рабочим
минимальным личным кабинетом первого этапа. Публичная часть сохраняет уже
принятый контент. Личный кабинет предоставляет только утверждённые функции,
а задел следующих этапов остаётся в исходном коде, но закрыт одновременно на
трёх уровнях: навигация, страницы и серверные маршруты.

Текущий статический релиз остаётся неизменным и служит мгновенным rollback.
Локальные PostgreSQL, Docker, процессы и занятые порты не используются.

## 2. Источники требований

Приоритет требований:

1. подтверждение владельца от 24.08.2026;
2. зелёная разметка страницы 9 итогового договора/ТЗ;
3. общие требования безопасности и стека страницы 8;
4. настоящий документ;
5. implementation plan.

В DOCX отсутствует текстовая легенда цветов. Поэтому трактовка зелёной
разметки как первого этапа является утверждённым владельцем проектным
решением, а не самостоятельным юридическим выводом.

Кроме того, зелёный текст связывает `EMPLOYEE` с Helpdesk, тогда как вариант A
владельца переносит Helpdesk в следующий договор. Это не блокирует техническую
публикацию утверждённого промежуточного Stage-1 релиза, но блокирует заявление
о полном исполнении исходного ТЗ и подписание финального Акта без отдельного
письменного протокола/допсоглашения о границе этапа и роли EMPLOYEE.

## 3. Граница первого этапа

### 3.1 Активные функции

- вход по e-mail и паролю;
- создание, активация и деактивация учётных записей администратором;
- роли `TENANT`, `ADMIN`, `EMPLOYEE`;
- `EMPLOYEE` входит только в ограниченный административный контур;
- восстановление пароля по одноразовой ссылке при настроенном SMTP;
- честный ответ «временно недоступно» при отсутствии SMTP;
- tenant-dashboard с реальными агрегатами или корректным zero-state;
- выход и отзыв текущей сессии;
- отзыв всех сессий пользователя при смене пароля или деактивации.

Уже принятый публичный контур сохраняется: каталог, контакты и публичные
обращения не относятся к stage-2 кабинету. `POST /api/feedback` используется
только публичными формами, проходит same-origin/rate-limit и пишет в
`FEEDBACK_DIR=/var/lib/uketro/data`, а не внутрь immutable release. Он не
создаёт пользователя и не используется для восстановления пароля.

### 3.2 Отключённые функции

Следующие возможности остаются заделом и по умолчанию выключены:

- документы арендатора;
- Helpdesk и заявки;
- административный CRUD объектов и помещений;
- административная загрузка и управление документами;
- отчёты, аналитика, рейтинги и Excel-экспорт;
- роль и кабинет `LANDLORD`;
- 1С, СБИС и webhook-интеграции;
- drag-and-drop;
- сложные почтовые HTML-шаблоны.
- показания счётчиков;
- уведомления кабинета;
- настройки арендатора и административные настройки.

Отключённая возможность возвращает явную страницу следующего этапа в UI и
`404 FEATURE_DISABLED` из внутренних API. Она не может выполнить запись или
раскрыть данные. Публичный каталог недвижимости не считается
административным CRUD и остаётся активным.

### 3.3 Запрещённые production-пути

- саморегистрация и роль `LEAD`;
- создание или вход `LANDLORD`;
- production seed с демонстрационными данными;
- `prisma db push`;
- SQLite;
- plaintext-проверка пароля;
- JWT или иной токен в JSON-ответе, `Authorization: Bearer` и localStorage;
- прямой URL к приватному файлу;
- фиктивная отправка письма или интеграции;
- сборка с подавленными TypeScript-ошибками.

## 4. Модульные интерфейсы

### 4.1 Capability module

Seam располагается в `lib/capabilities.ts`.

```ts
export type Capability =
  | "documents"
  | "helpdesk"
  | "adminProperties"
  | "adminDocuments"
  | "reports"
  | "ratings"
  | "excelExport"
  | "landlord"
  | "oneC"
  | "sbis"
  | "webhooks"
  | "dragAndDrop"
  | "complexEmailTemplates"
  | "meters"
  | "tenantNotifications"
  | "tenantSettings"
  | "adminSettings"

export type CapabilityState = Readonly<{
  enabled: boolean
  reason: "stage-1" | "next-stage"
}>

export function getCapability(
  name: Capability,
  env?: NodeJS.ProcessEnv,
): CapabilityState
```

Отсутствующая или некорректная переменная окружения означает `false`.
У interface два адаптера: UI (`FeaturePlaceholder`) и route guard
(`requireCapability`). Это концентрирует fail-closed поведение в одном месте.
`getStage1Surface(pathname, method)` различает три исхода: `allow`,
`placeholder` для точно известных отключённых UI-страниц и `notFound` для
отключённых API/неизвестных protected-маршрутов. Proxy применяет решение до
auth/repository; placeholder-страницы пропускаются к своему безопасному
рендеру, а не заменяются JSON 404. Task-8 health routes добавляются как точные
GET-only allowlist entries; остальные методы остаются закрыты.

### 4.2 Session module

Seam располагается в `lib/auth/session-service.ts`.

```ts
export type SessionPrincipal = Readonly<{
  userId: string
  role: "TENANT" | "ADMIN" | "EMPLOYEE"
  sessionId: string
}>

export function createUserSession(input: {
  userId: string
  role: SessionPrincipal["role"]
  sessionVersion: number
  ipAddress: string | null
  userAgent: string | null
}): Promise<{ cookieValue: string; expiresAt: Date }>

export function readSessionFromRequest(
  request: Request,
): Promise<SessionPrincipal | null>

export function revokeSession(sessionId: string): Promise<void>
export function revokeAllUserSessions(userId: string): Promise<void>
```

Только cookie `uketro_session` с `HttpOnly`, `Secure` в production,
`SameSite=Lax`, `Path=/` и конечным сроком жизни передаёт случайный opaque
идентификатор сессии. В БД хранится только его SHA-256. JSON-ответ входа не
содержит token. Bearer не принимается; JWT для auth не используется.

### 4.3 Request-security module

Seam располагается в `lib/security/request-security.ts`.

```ts
export function requireSameOrigin(request: Request): void
export function getClientAddress(request: Request): string | null
export function consumeRateLimit(input: {
  scope: "login-email" | "login-ip" | "reset-email" | "reset-ip" | "mutation" | "feedback-ip"
  key: string
  limit: number
  windowSeconds: number
}): Promise<{ allowed: boolean; retryAfterSeconds: number }>
```

Все browser/session-authenticated `POST`, `PUT`, `PATCH`, `DELETE` внутренних
API проходят точное сравнение `Origin` с `APP_BASE_URL`. Webhook routes на
первом этапе выключены, возвращают `404 FEATURE_DISABLED` до выполнения и не
получают исключения. Rate limit хранится в PostgreSQL и не сбрасывается при
перезапуске Node или переключении слота.

Production Node слушает только loopback. Nginx не дополняет переданный
клиентом `X-Forwarded-For`, а перезаписывает `X-Real-IP` и
`X-Forwarded-For` значением `$remote_addr`. `getClientAddress` доверяет этому
единственному адресу только при включённом production proxy mode;
произвольные цепочки и заголовки прямого запроса не считаются адресом клиента.
Inactive-slot smoke использует явно отмеченный тестовый адрес, а не ослабляет
production policy.

Утверждённые лимиты:

- login: 5 попыток на e-mail+IP за 15 минут;
- login: 20 попыток на IP за 15 минут;
- reset: 3 запроса на e-mail+IP за 60 минут;
- reset: 10 запросов на IP за 60 минут;
- прочие mutating API: 60 запросов на user+IP за 60 секунд.
- публичная форма обратной связи: 5 запросов на IP за 15 минут.

### 4.4 Audit module

`lib/security/audit-log.ts` записывает `LOGIN_SUCCESS`, `LOGIN_FAILURE`,
`PASSWORD_RESET_REQUEST`, `PASSWORD_RESET_SUCCESS`, `LOGOUT`,
`SESSION_REVOKED`, `USER_CREATED`, `USER_DEACTIVATED`. Пароли, cookie,
session identifiers и reset-token в журнал не попадают.

## 5. Данные PostgreSQL

Используются versioned Prisma migrations. Изменения аддитивны:

- `User.sessionVersion Int @default(0)`;
- `AuthSession`: id, tokenHash unique, userId, sessionVersion, expiresAt, revokedAt,
  ipAddress, userAgent, createdAt;
- `PasswordResetToken`: id, userId, tokenHash, expiresAt, usedAt, createdAt;
- `SecurityAuditEvent`: type, success, userId?, normalizedEmail?, ipAddress?,
  userAgent?, metadata?, createdAt;
- `RateLimitBucket`: scope, keyHash, windowStart, count, updatedAt с уникальным
  индексом `(scope, keyHash, windowStart)`.
- `Building.landlordId` становится nullable: real catalog не создаёт
  production-пользователя `LANDLORD`; существующие FK-значения сохраняются.
- `CatalogRevision`: catalogVersion, manifestSha256 unique, appliedAt; importer
  фиксирует только проверенную утверждённую ревизию.

Первый production ADMIN создаётся одноразовой idempotent bootstrap-командой.
Production seed запрещён. Тестовые данные для договорной передачи создаются
только в отдельной непроизводственной БД и экспортируются отдельно.

## 6. Пользовательские потоки

### 6.1 Вход

1. Same-origin и rate-limit проверки.
2. Поиск активного пользователя по нормализованному e-mail.
3. Только bcrypt comparison.
4. Отказ для `LEAD`, `LANDLORD` и неизвестной роли.
5. Audit успеха или отказа.
6. Создание криптографически случайной opaque revocable session, сохранение
   SHA-256 и установка raw значения только в cookie.
7. Ответ содержит пользователя и redirect, но не token.

Ошибки входа не позволяют определить, существует ли e-mail.
Каждая прошедшая rate-limit попытка выполняет ровно один bcrypt compare. Для
отсутствующего, неактивного или неподдерживаемого пользователя используется
фиксированный валидный dummy bcrypt hash с тем же cost, после чего возвращается
тот же 401; lookup outcome не создаёт timing shortcut.

### 6.2 Восстановление пароля

Если SMTP не настроен, endpoint возвращает `503 SMTP_NOT_CONFIGURED`, а UI
показывает временную недоступность. При настроенном SMTP endpoint всегда
возвращает одинаковый `202`, независимо от существования пользователя и
результата отдельной попытки доставки. Такой ответ означает только принятие
запроса, а не гарантированную доставку; сбой transport записывается в
security audit, а только что созданный token немедленно инвалидируется.
Для активного пользователя создаётся криптографически случайный token,
в БД хранится только SHA-256, срок действия — 30 минут. После успешной смены
пароля token помечается использованным, `sessionVersion` увеличивается, все
сессии отзываются.

Оба reset rate limit (`3/e-mail+IP/60m`, `10/IP/60m`) применяются до lookup и
создания token. Ссылка передаёт raw token только во fragment
`/reset-password#token=...`; query/path token запрещён. Клиент немедленно
очищает fragment и отправляет token только JSON-body same-origin POST. Страница
и API используют `Cache-Control: no-store` и `Referrer-Policy: no-referrer`;
raw token не попадает в HTTP/Nginx URL, redirect, markup или log.

### 6.3 Управление пользователями

Только `ADMIN` видит минимальный экран пользователей. Он создаёт
`TENANT`/`EMPLOYEE` и при необходимости другого `ADMIN`, задаёт временный
случайный пароль, активирует/деактивирует пользователя. `EMPLOYEE` не имеет
этого доступа. Update существующего пользователя принимает только
`{ isActive: boolean }`; password/role/requisites/profile fields запрещены.
Bootstrap первого ADMIN соблюдает ту же 12-character/bcrypt policy, создаёт
`USER_CREATED` в транзакции и не печатает secret. Саморегистрация не создаёт
пользователя.

### 6.4 Tenant dashboard

Dashboard читает только реальные counts из БД. Если задел документов и
Helpdesk выключен, карточки показывают ноль и текст следующего этапа без
ссылки на активное действие. Mock-data не импортируется.

## 7. Приватные файлы

Persistent root задаётся абсолютным `UPLOAD_DIR=/var/lib/uketro/uploads`.
Он находится вне `public` и immutable release. Прямой `/uploads/*` закрыт.
Даже при выключенном модуле documents серверные маршруты должны быть закрыты
capability guard. После будущего включения файл выдаётся только после
аутентификации, проверки принадлежности и stream-ответом `private, no-store`.

## 8. Public parity

Из content-ветки `afd12e5` переносятся только проверенные публичные изменения:

- `ООО "УК Этро"`/кириллический `УК ЭТРО`;
- телефон `+7 (383) 278-72-51`;
- адрес `Планетная ул., 30, корп. 1А, Новосибирск`;
- правильная карта и hero image;
- denylist БЦ «Практик» и всех помещений по проспекту Дзержинского, 1/3.

SQLite, demo-auth, ослабления security и stage-2 поведение из этой ветки не
переносятся.

Авторитетный catalog candidate строится из Jhon SQLite только как read-only
provenance: size `233472`, SHA-256
`2F021F557A4CC07B5B36C1EB25B76BD6FBD946831600624A57D9DEAEB639639F`.
Сам SQLite не входит в Git/runtime. Импортируются только 7 оставшихся `cms*`
premises с исходными Building IDs: 7 buildings, 7 public premises, 85 photos,
area `6416.7`, monthly rent `568323000` kopecks. Десять `cmr7*` demo помещений,
demo users/business rows, четыре запрещённых cms ID и asset directories
object-4/5/6/9 не импортируются. Совпадающие адреса не дают права автоматически
сливать Building.

Catalog JSON и asset hash manifest коммитятся; 85 проверенных public assets
передаются отдельным checksummed bundle и публикуются read-only из
`/var/lib/uketro/catalog-assets/20260824`. Idempotent importer проверяет
owner-approval, hashes, exact IDs/counts/money, advisory lock и одну transaction;
empty DB получает explicit IDs, exact graph даёт noop, любое расхождение
fail-closed. Текущий static содержит 17 карточек (10 demo + 7 real), поэтому
переход на честный dynamic catalog 17→7 требует отдельного подтверждения
владельцем итогового manifest SHA до P2/P4.

## 9. Production architecture

- Linux user: `etro`;
- unprivileged no-login build user: `etro-build`, writable only to unique
  staging/build cache and never given production env/database access;
- build staging: `/var/www/uketro-app/staging/<release-id>.<nonce>`;
- releases: `/var/www/uketro-app/releases/<release-id>`;
- current symlink: `/var/www/uketro-app/current`;
- persistent uploads: `/var/lib/uketro/uploads`;
- persistent feedback: `/var/lib/uketro/data`;
- versioned read-only public catalog assets:
  `/var/lib/uketro/catalog-assets/<catalog-version>`;
- external Next image/ISR cache: `/var/cache/uketro/<release-id>`;
- secrets: `/etc/uketro/uketro.env`, mode `0640`;
- отдельные PostgreSQL role/database после read-only inventory: production и
  временная non-production acceptance DB используют разные least-privilege
  роли/пароли; acceptance accounts никогда не копируются в production;
- `output: "standalone"`; deployable artifact собирается на Linux/Node 22 из
  чистого lockfile, потому что Windows binaries Prisma/bcrypt/sharp не
  переносятся на Linux;
- A/B slots только на проверенных свободных loopback-портах;
- candidate examples `127.0.0.1:3101/3102`, но значения не резервируются до
  `ss -H -ltnp`;
- Nginx переключается только после `live`, `ready`, auth/RBAC smoke и
  `nginx -t`.

Runtime строится во staging, проверяется по manifest, получает `root:root` и
read-only mode, затем атомарно переименовывается в releases. Пользователь
`etro` не может менять release files; запись разрешена только во внешние
persistent roots. Packager включает verifier и starter, а systemd обязан
выполнять verifier до starter. Source artifact создаётся только из чистого
commit HEAD; внешний manifest связывает `sourceCommit` и SHA-256. Отдельный
проверенный Git bundle передаёт историю, а поздний production evidence commit
записывается как отличный `evidenceCommit`.
Договорный transfer artifact — единый ZIP с expanded exact source, вложенным
проверенным scoped Git bundle и manifest; соседний source archive без истории
не считается достаточной передачей.
`npm ci`, dependency lifecycle, build и packaging никогда не выполняются от
root: их запускает hardened transient unit под `etro-build`; root только
проверяет результат, меняет ownership/mode и делает atomic rename.

Runtime A/B использует template unit `deploy/systemd/uketro@.service`, slot
env `/etc/uketro/slots/{blue,green}.env` и slot links
`/var/www/uketro-app/slots/{blue,green}`. Writable paths ограничены
`/var/lib/uketro/uploads`, `/var/lib/uketro/data` и `/var/cache/uketro`.
`.next/cache` каждого release направляется в его внешний cache directory.
Unit задаёт точный WorkingDirectory slot, `ExecStartPre` runtime verification,
`ExecStart` validated standalone starter, loopback bind и systemd hardening.

Committed Nginx site template рендерится только после inventory свободного
порта и действующих certificate paths. Candidate site получает hash,
атомарно подставляется в точный enabled-site symlink, проверяется `nginx -t` и
только затем reload. External `live` разрешён без secret data; `ready`
доступен только с loopback и внешне возвращает 404. До switch визуальный smoke
выполняет remote headless Chromium против loopback; локальный listener/tunnel
не создаётся.

Миграции применяются только командой `prisma migrate deploy` после `pg_dump`.
Rollback приложения возвращает прежнюю статическую конфигурацию Nginx.
Схема БД автоматически назад не откатывается; первая миграция обязана быть
совместимой со статическим релизом, который БД не использует.

## 10. Stop gates

Работа останавливается и публичный static остаётся live, если:

- исходная ветка/commit или worktree не совпадают с указанными;
- baseline tests/typecheck/lint красные по причине, не объяснённой подготовкой;
- в diff появляется demo credential, default secret или production seed;
- TypeScript, lint, tests или build красные;
- security review имеет Critical/Important finding;
- серверный inventory не подтверждает свободный порт и изолированную БД;
- отсутствует backup перед миграцией;
- отсутствует утверждённый production-catalog manifest/import или exact
  reconciliation не совпадает;
- Linux build не воспроизводится из чистого lockfile или его checksum не
  совпадает с переданным source bundle;
- `live`, `ready`, RBAC/IDOR/CSRF smoke или `nginx -t` красные;
- внешний smoke после switch красный.

При исчерпании ресурсов новый функционал не начинается. Текущий commit,
результаты проверок и следующий безопасный шаг фиксируются в `HANDOVER.md`.

## 11. Definition of done

- первый этап доступен на `https://uketro.ru`;
- UI не показывает demo credentials;
- `TEST_USERS_LOCAL.txt` находится только в корне локального рабочего
  проекта, вне Git/worktree/artifact;
- отключённые функции закрыты UI+route+API и noindex;
- пароли только bcrypt;
- session cookie HttpOnly/Secure, session revocable;
- same-origin и rate limit покрывают mutating endpoints;
- журнал входов/отказов работает;
- reset честно зависит от SMTP;
- dashboard не содержит mock-data;
- production catalog импортирован только из утверждённого real-data manifest;
  demo seed records и denylist отсутствуют, exact counts/content сверены;
- private uploads недоступны прямым URL;
- Next runtime cache и public feedback пишутся только во внешние persistent
  каталоги;
- `npm test`, `npm run typecheck`, `npm run lint`, `npm run build` зелёные;
- Prisma migration committed и применена через `migrate deploy`;
- production smoke зелёный;
- статический rollback проверен;
- `HANDOVER.md`, Deploy Guide, `.env.example`, migration/DB dump procedure и
  admin guide Markdown+визуально проверенный PDF готовы к передаче;
- exact-commit source artifact, внешний SHA-256 manifest, Git-history bundle и
  portable SDD progress snapshot готовы для другого CLI LLM.
- для заявления о полном исполнении/финального Акта получен письменный протокол
  Stage-1/EMPLOYEE без Helpdesk; иначе этот пункт честно `BLOCKED_EXTERNAL`,
  даже если техническая публикация завершена.
