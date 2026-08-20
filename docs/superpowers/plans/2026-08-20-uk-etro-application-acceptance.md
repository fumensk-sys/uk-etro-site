# УК «ЭТРО»: прикладная приёмка Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Подготовить динамическое приложение УК «ЭТРО» к приёмке на PostgreSQL: защитить runtime, внедрить рейтинг и обязательную отчётность, а также подготовить поставочные материалы.

**Architecture:** GitHub `main` остаётся единственной технической базой. Локальная версия является источником только проверяемых тестов и изолированных исправлений; `_api` и статический экспорт не переносятся. Отчёты получают серверный контракт, а внешние интеграции возвращают честный статус вместо фиктивного успеха.

**Tech Stack:** Next.js 16, React 19, TypeScript, Prisma 6/PostgreSQL, Node.js `node:test` + `tsx`, SheetJS `xlsx`, Recharts 2.

**Spec:** `docs/superpowers/specs/2026-08-20-uk-etro-acceptance-release-design.md`

## Global Constraints

- Не запускать локальный PostgreSQL, Docker Compose или HTTP-сервер и не использовать локальные порты.
- Не применять `output: "export"`; API остаётся в `app/api/**`.
- Production требует непустой `JWT_SECRET`; секреты не попадают в Git, журнал или браузерный код.
- Production-схема PostgreSQL применяется только через зафиксированную миграцию и `prisma migrate deploy`.
- В каждом изменении сначала наблюдается RED-тест, затем вносится минимальный production-код.
- Финальные команды: `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`, `git diff --check`.

## File Structure

- Modify: `package.json`, `next.config.mjs`, `scripts/run-next.mjs`, `.env.example`.
- Modify: `lib/auth.ts`, `middleware.ts`, `lib/auth-server.ts`, `app/api/requests/route.ts`, `lib/file-storage.ts`.
- Modify: `prisma/schema.prisma`, `prisma/seed.ts`, `lib/request-serializers.ts`, `lib/types.ts`.
- Create: `prisma/migrations/20260820000100_initial_postgresql/migration.sql`, `lib/bootstrap-config.ts`, `prisma/bootstrap-admin.ts`.
- Create: `lib/request-rating.ts`, `app/api/requests/[id]/rating/route.ts`, `app/rate-request/page.tsx`.
- Create: `lib/admin-reporting.ts`, `app/api/admin/reports/route.ts`, `app/admin/reports/reports-client.tsx`.
- Modify: `app/admin/reports/page.tsx`, `app/api/requests/[id]/status/route.ts`, `lib/mailer.ts`, `lib/edo-service.ts`, `app/api/webhooks/sbis/route.ts`.
- Create: `tests/*.test.ts`, `docs/ACCEPTANCE-CHECKLIST.md`, `docs/ADMIN-GUIDE.md`, `docs/CONTENT-INVENTORY.md`.

### Task 1: Test harness and fail-closed production JWT

**Files:**
- Modify: `package.json`, `lib/auth.ts`, `middleware.ts`
- Test: `tests/auth-production.test.ts`

**Interfaces:**
- Produces: `getJwtSecret(): string`, rejecting an empty production secret.
- Produces: `npm test` and `npm run typecheck` scripts.

- [ ] **Step 1: Add test scripts and the failing test**

```ts
import assert from "node:assert/strict"
import { test } from "node:test"
import { generateAccessToken } from "../lib/auth"

test("production JWT refuses a default secret", () => {
  const previousEnv = process.env.NODE_ENV
  const previousSecret = process.env.JWT_SECRET
  process.env.NODE_ENV = "production"
  delete process.env.JWT_SECRET
  try {
    assert.throws(() => generateAccessToken({ userId: "user-1", role: "ADMIN" }), /JWT_SECRET is not set/)
  } finally {
    if (previousEnv === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = previousEnv
    if (previousSecret === undefined) delete process.env.JWT_SECRET
    else process.env.JWT_SECRET = previousSecret
  }
})
```

Add `"test": "tsx --test \"tests/**/*.test.ts\""` and `"typecheck": "tsc --noEmit --incremental false --pretty false"` to `package.json`.

- [ ] **Step 2: Run RED**

Run: `npm test -- tests/auth-production.test.ts`

Expected: assertion fails because `dev-jwt-secret-change-me` currently signs a production token.

- [ ] **Step 3: Implement the smallest safe policy**

```ts
const DEV_JWT_SECRET_FALLBACK = "dev-jwt-secret-change-me"

export function getJwtSecret() {
  const secret = process.env.JWT_SECRET?.trim()
  if (secret) return secret
  if (process.env.NODE_ENV === "production") {
    throw new Error("JWT_SECRET is not set. Refusing to start in production without an explicit secret.")
  }
  return DEV_JWT_SECRET_FALLBACK
}
```

Make `middleware.ts` follow the same rule: if the production secret is unavailable, clear the auth cookie and redirect to `/login`; do not verify with a fallback.

- [ ] **Step 4: Run GREEN and typecheck**

Run:

```powershell
npm test -- tests/auth-production.test.ts
npm run typecheck
```

Expected: both commands exit 0.

- [ ] **Step 5: Commit**

```powershell
git add package.json package-lock.json lib/auth.ts middleware.ts tests/auth-production.test.ts
git commit -m "fix: require explicit production JWT secret"
```

### Task 2: Tenant request authorization and persistent uploads

**Files:**
- Modify: `lib/auth-server.ts`, `app/api/requests/route.ts:104-271`, `lib/file-storage.ts`, `scripts/run-next.mjs`
- Test: `tests/requests-idor.test.ts`, `tests/file-storage-config.test.ts`

**Interfaces:**
- Produces: `canAuthorCreateRequestOnPremise(db, author, premise): Promise<boolean>`.
- Produces: `getUploadsDirectory(): string` which prefers `UPLOAD_DIR`.

- [ ] **Step 1: Add failing authorization and upload-root tests**

Copy `tests/requests-idor.test.ts` from the local source. Add:

```ts
import assert from "node:assert/strict"
import { test } from "node:test"

test("UPLOAD_DIR overrides the release directory", async () => {
  const previous = process.env.UPLOAD_DIR
  process.env.UPLOAD_DIR = "/var/lib/uk-etro/uploads"
  try {
    const module = await import("../lib/file-storage")
    assert.equal(module.getUploadsDirectory(), "/var/lib/uk-etro/uploads")
  } finally {
    if (previous === undefined) delete process.env.UPLOAD_DIR
    else process.env.UPLOAD_DIR = previous
  }
})
```

- [ ] **Step 2: Run RED**

Run: `npm test -- tests/requests-idor.test.ts tests/file-storage-config.test.ts`

Expected: helper import fails and upload root is still `<cwd>/uploads`.

- [ ] **Step 3: Implement the protected boundary**

Add this pure helper to `lib/auth-server.ts`:

```ts
export async function canAuthorCreateRequestOnPremise(
  db: ContractLookup,
  author: { id: string; role: string },
  premise: { id: string; landlordId: string },
) {
  if (author.role === "ADMIN" || author.role === "EMPLOYEE") return true
  if (author.role === "LANDLORD") return premise.landlordId === author.id
  return Boolean(await db.contract.findFirst({
    where: { premiseId: premise.id, tenantId: author.id, status: "ACTIVE" },
    select: { id: true },
  }))
}
```

Call it immediately after the existing premise lookup in `POST /api/requests`; return 403 on false. Change the file root to `process.env.UPLOAD_DIR?.trim() || path.join(process.cwd(), "uploads")`. Make `scripts/run-next.mjs` bind `start` to `process.env.HOST || "127.0.0.1"` and retain `0.0.0.0` only for `dev`.

- [ ] **Step 4: Run GREEN**

Run:

```powershell
npm test -- tests/requests-idor.test.ts tests/file-storage-config.test.ts
npm run typecheck
npm run lint
```

Expected: a tenant without an active contract is denied and all checks exit 0.

- [ ] **Step 5: Commit**

```powershell
git add lib/auth-server.ts app/api/requests/route.ts lib/file-storage.ts scripts/run-next.mjs tests/requests-idor.test.ts tests/file-storage-config.test.ts
git commit -m "fix: protect request creation and persistent uploads"
```

### Task 3: PostgreSQL migration and one-time administrator bootstrap

**Files:**
- Modify: `prisma/schema.prisma`, `prisma/seed.ts`, `package.json`, `.env.example`
- Create: `prisma/migrations/20260820000100_initial_postgresql/migration.sql`, `lib/bootstrap-config.ts`, `prisma/bootstrap-admin.ts`
- Test: `tests/bootstrap-config.test.ts`

**Interfaces:**
- Produces: `readBootstrapAdminConfig(env)` with required e-mail, password, name and phone.
- Produces: `npm run prisma:bootstrap-admin`, an idempotent `ADMIN` upsert.

- [ ] **Step 1: Add the failing bootstrap test**

```ts
import assert from "node:assert/strict"
import { test } from "node:test"
import { readBootstrapAdminConfig } from "../lib/bootstrap-config"

test("bootstrap admin requires its password", () => {
  assert.throws(() => readBootstrapAdminConfig({ BOOTSTRAP_ADMIN_EMAIL: "admin@example.ru" }), /BOOTSTRAP_ADMIN_PASSWORD/)
})

test("bootstrap admin normalizes e-mail", () => {
  const config = readBootstrapAdminConfig({
    BOOTSTRAP_ADMIN_EMAIL: " Admin@Example.ru ", BOOTSTRAP_ADMIN_PASSWORD: "long-secret-password",
    BOOTSTRAP_ADMIN_FIRST_NAME: "Елена", BOOTSTRAP_ADMIN_LAST_NAME: "Иванова", BOOTSTRAP_ADMIN_PHONE: "+7 999 000-00-00",
  })
  assert.equal(config.email, "admin@example.ru")
})
```

- [ ] **Step 2: Run RED**

Run: `npm test -- tests/bootstrap-config.test.ts`

Expected: the module does not exist.

- [ ] **Step 3: Implement fixed PostgreSQL schema and bootstrap**

Set `provider = "postgresql"`. Add to `Request`: `completedAt DateTime?`, `rating Int?`, `ratingComment String?`, `ratedAt DateTime?`, `ratingTokenHash String?`, `ratingTokenExpiresAt DateTime?`, and `ratingTokenUsedAt DateTime?`.

Run this read-only generator, inspect its output, then add the complete result with `apply_patch`:

```powershell
npx prisma migrate diff --from-empty --to-schema-datamodel prisma/schema.prisma --script
```

Implement `readBootstrapAdminConfig`, then `prisma/bootstrap-admin.ts` with `prisma.user.upsert({ where: { email }, update: {}, create: { email, password: await hashPassword(password), firstName, lastName, phone, role: "ADMIN", isActive: true } })`. `prisma/seed.ts` must throw under `NODE_ENV=production` before any `deleteMany` call.

- [ ] **Step 4: Verify generated client and migration**

Run:

```powershell
npm test -- tests/bootstrap-config.test.ts
npx prisma validate
npx prisma generate
git diff --check
```

Expected: all commands exit 0 without starting a local database.

- [ ] **Step 5: Commit**

```powershell
git add prisma/schema.prisma prisma/migrations lib/bootstrap-config.ts prisma/bootstrap-admin.ts prisma/seed.ts package.json package-lock.json .env.example tests/bootstrap-config.test.ts
git commit -m "feat: add reproducible PostgreSQL production bootstrap"
```

### Task 4: One-time post-completion quality rating

**Files:**
- Create: `lib/request-rating.ts`, `app/api/requests/[id]/rating/route.ts`, `app/rate-request/page.tsx`
- Modify: `app/api/requests/[id]/status/route.ts`, `lib/request-serializers.ts`, `lib/types.ts`
- Test: `tests/request-rating.test.ts`

**Interfaces:**
- Produces: `createRatingToken(now): { plainToken: string; tokenHash: string; expiresAt: Date }`.
- Produces: `POST /api/requests/:id/rating` accepting `{ token, rating, comment }` once before expiry.

- [ ] **Step 1: Add failing pure tests**

```ts
import assert from "node:assert/strict"
import { test } from "node:test"
import { createRatingToken, verifyRatingInput } from "../lib/request-rating"

test("rating stores a hash, not its raw token", () => {
  const issued = createRatingToken(new Date("2026-08-20T00:00:00.000Z"))
  assert.notEqual(issued.plainToken, issued.tokenHash)
  assert.equal(issued.expiresAt.toISOString(), "2026-09-19T00:00:00.000Z")
})

test("rating accepts only one through five", () => {
  assert.equal(verifyRatingInput({ rating: 5, comment: "Спасибо" }).rating, 5)
  assert.throws(() => verifyRatingInput({ rating: 6, comment: "" }), /от 1 до 5/)
})
```

- [ ] **Step 2: Run RED**

Run: `npm test -- tests/request-rating.test.ts`

Expected: the rating helper is absent.

- [ ] **Step 3: Implement the secure state transition**

Generate a token with `randomBytes(32).toString("base64url")`; store only `createHash("sha256").update(token).digest("hex")`. When staff sets `DONE`, preserve first `completedAt`, create a 30-day token, and send a link only if `APP_BASE_URL` is configured. The public rating route must update only when `id`, token hash, `ratingTokenUsedAt: null`, and `ratingTokenExpiresAt: { gt: new Date() }` all match; it then writes rating/comment/ratedAt/usedAt and clears the stored hash.

- [ ] **Step 4: Run GREEN**

Run:

```powershell
npm test -- tests/request-rating.test.ts
npx prisma validate
npm run typecheck
```

Expected: rating tests pass and schema/client types are valid.

- [ ] **Step 5: Commit**

```powershell
git add lib/request-rating.ts app/api/requests/[id]/status/route.ts app/api/requests/[id]/rating/route.ts app/rate-request/page.tsx lib/request-serializers.ts lib/types.ts tests/request-rating.test.ts
git commit -m "feat: collect verified request ratings"
```

### Task 5: Admin reporting API, XLSX and charts

**Files:**
- Create: `lib/admin-reporting.ts`, `app/api/admin/reports/route.ts`, `app/admin/reports/reports-client.tsx`
- Modify: `app/admin/reports/page.tsx`, `package.json`
- Test: `tests/admin-reporting.test.ts`, `tests/report-export.test.ts`

**Interfaces:**
- Produces: `GET /api/admin/reports` for `ADMIN` only, returning filters, metrics, rows, chart datasets and select options.
- Produces: `toReportExportRows(rows)` and client-only XLSX download of the exact filtered rows.

- [ ] **Step 1: Add a failing SLA metrics test**

```ts
import assert from "node:assert/strict"
import { test } from "node:test"
import { buildReportMetrics } from "../lib/admin-reporting"

test("report calculates SLA, duration, rating and overdue", () => {
  const metrics = buildReportMetrics([
    { status: "DONE", createdAt: new Date("2026-08-01T08:00:00Z"), completedAt: new Date("2026-08-01T10:00:00Z"), slaDeadline: new Date("2026-08-01T12:00:00Z"), rating: 5 },
    { status: "IN_PROGRESS", createdAt: new Date("2026-08-01T08:00:00Z"), completedAt: null, slaDeadline: new Date("2026-08-01T09:00:00Z"), rating: null },
  ], new Date("2026-08-01T11:00:00Z"))
  assert.deepEqual(metrics, { accepted: 2, closed: 1, rejected: 0, slaCompliancePercent: 100, averageCloseHours: 2, averageRating: 5, overdue: 1 })
})
```

- [ ] **Step 2: Run RED**

Run: `npm test -- tests/admin-reporting.test.ts`

Expected: module is absent.

- [ ] **Step 3: Implement the report contract and API**

Define `ReportFilters` with `dateFrom`, `dateTo`, `category`, `status`, `assigneeId`, `tenantId`, `rating: "all" | "rated" | "unrated"`, `sortBy`, and `sortOrder`. Load author, assignee, property, dates, status and rating in one Prisma query; return the required table columns and datasets `byCategory`, `byDay` and `byStatus`. Define SLA compliance as `DONE` with `completedAt <= slaDeadline`; define overdue as a non-terminal row whose deadline is before `now`. Require `ADMIN` before any query.

- [ ] **Step 4: Add export/client behaviour and run GREEN**

Install SheetJS with `npm install xlsx`. Use:

```ts
import { utils, writeFileXLSX } from "xlsx"

const worksheet = utils.json_to_sheet(toReportExportRows(rows))
const workbook = utils.book_new()
utils.book_append_sheet(workbook, worksheet, "Заявки")
writeFileXLSX(workbook, "uk-etro-helpdesk-report.xlsx")
```

Replace the decorative report page with a client component that refetches when any filter/sort changes, renders metric tiles and a sortable table, and wraps a category `BarChart`, daily `AreaChart`, and status `PieChart` in `ResponsiveContainer`.

Run:

```powershell
npm test -- tests/admin-reporting.test.ts tests/report-export.test.ts
npm run typecheck
npm run build
```

Expected: all pass; client charts build without a server-component error.

- [ ] **Step 5: Commit**

```powershell
git add package.json package-lock.json lib/admin-reporting.ts app/api/admin/reports/route.ts app/admin/reports/page.tsx app/admin/reports/reports-client.tsx tests/admin-reporting.test.ts tests/report-export.test.ts
git commit -m "feat: deliver admin helpdesk analytics"
```

### Task 6: Honest integrations, content inventory, and delivery evidence

**Files:**
- Modify: `lib/mailer.ts`, `lib/edo-service.ts`, `app/api/webhooks/sbis/route.ts`, `.env.example`, `README.md`, `docs/DEPLOY.md`
- Create: `tests/edo-disabled.test.ts`, `tests/mailer-status.test.ts`, `docs/ADMIN-GUIDE.md`, `docs/CONTENT-INVENTORY.md`, `docs/ACCEPTANCE-CHECKLIST.md`

**Interfaces:**
- Produces: `sendMailSafe(message): Promise<{ delivered: boolean; reason?: "not-configured" | "failed" }>`.
- Produces: disabled SBIS result `{ success: false, error: "SBIS integration is not configured" }` without an ID.

- [ ] **Step 1: Add failing disabled-integration tests**

```ts
test("SBIS adapter cannot fabricate a document id", async () => {
  const result = await sendDocumentToSbis({ documentType: "ACT", counterpartyInn: "5401999727", counterpartyEmail: "test@example.ru" })
  assert.equal(result.success, false)
  assert.equal(result.documentId, undefined)
})
```

Add a mailer test that clears `SMTP_*` and expects `{ delivered: false, reason: "not-configured" }`.

- [ ] **Step 2: Run RED**

Run: `npm test -- tests/edo-disabled.test.ts tests/mailer-status.test.ts`

Expected: current EDO fabricates `SBIS-*` and mailer returns `void`.

- [ ] **Step 3: Implement truthful unavailable states and documents**

Remove synthetic SBIS token, ID, retry and success branches until real credentials exist. Return HTTP 503 from the webhook without a configured secret. Return a structured result from mailer and never record disabled SMTP as sent. Update `.env.example` with `DATABASE_URL`, `JWT_SECRET`, `UPLOAD_DIR`, `APP_BASE_URL`, `BOOTSTRAP_ADMIN_*`, SMTP and optional SBIS values. Write the administrator guide and content inventory; every adopted asset records source, approval state and public page.

- [ ] **Step 4: Run evidence checks**

Run:

```powershell
npm test -- tests/edo-disabled.test.ts tests/mailer-status.test.ts
npx prisma validate
rg -n --glob '!node_modules/**' 'admin@etro.local|output: "export"|SBIS-' README.md .env.example docs lib app
```

Expected: tests and validation pass; the search finds no production code or instruction that treats those values as a valid outcome.

- [ ] **Step 5: Commit**

```powershell
git add lib/mailer.ts lib/edo-service.ts app/api/webhooks/sbis/route.ts .env.example README.md docs tests/edo-disabled.test.ts tests/mailer-status.test.ts
git commit -m "docs: prepare safe acceptance delivery"
```

### Task 7: Full application verification and source delivery archive

**Files:**
- Modify: `docs/ACCEPTANCE-CHECKLIST.md`, `docs/CONTENT-INVENTORY.md`, `docs/ADMIN-GUIDE.md`

**Interfaces:**
- Produces: a dated checklist mapping every contract requirement to proof or an explicit external blocker.

- [ ] **Step 1: Create the acceptance matrix**

Include public pages, consent forms, catalogue filters/pagination, five photos, roles, documents, five-image request limit, Kanban/statuses, SLA, templates, ratings, reports/XLSX/charts, PostgreSQL, Nginx, backups, IP preview, DNS/TLS, source archive, database dump, env example, deploy guide and administrator manual.

- [ ] **Step 2: Run the full verification suite**

Run:

```powershell
npm ci
npm test
npm run typecheck
npm run lint
npm run build
git diff --check
```

Expected: each exits 0; a failed requirement remains unchecked rather than being described as complete.

- [ ] **Step 3: Capture immutable release identity**

Run `git rev-parse HEAD` and `git status --short`; write the hash and clean status into the checklist.

- [ ] **Step 4: Create and inspect a secret-free source archive**

Run:

```powershell
git archive --format=zip --output ..\uk-etro-source.zip HEAD
tar -tf ..\uk-etro-source.zip | Select-String -Pattern '(^|/)\.env$'
```

Expected: the final command has no output.

- [ ] **Step 5: Commit**

```powershell
git add docs/ACCEPTANCE-CHECKLIST.md docs/CONTENT-INVENTORY.md docs/ADMIN-GUIDE.md
git commit -m "docs: record acceptance verification"
```
