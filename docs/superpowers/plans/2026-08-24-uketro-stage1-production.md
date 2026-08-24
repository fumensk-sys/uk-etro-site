# UK ETRO Stage 1 Production Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Safely publish the approved first-stage personal cabinet on `uketro.ru` while preserving the current static release as immediate rollback.

**Architecture:** Build from exact commit `18d7e1a` in an isolated worktree. A fail-closed capability module closes every next-stage function at UI, page, and route seams; a PostgreSQL-backed session/security implementation protects the enabled cabinet. Package Next.js as an immutable standalone A/B release and switch Nginx only after offline and inactive-slot gates pass.

**Tech Stack:** Next.js 16.2, React 19, TypeScript 5.7, Prisma 6.19, PostgreSQL, bcrypt, Node.js 22+, Nginx, systemd.

**Spec:** `docs/superpowers/specs/2026-08-24-uketro-stage1-production-design.md`

## Global Constraints

- Base commit is exactly `18d7e1a4552b1dbc83a040fa0ee2897dc46ea7a1`.
- Work only in branch `release/uketro-stage1-prod-20260824` and its isolated worktree.
- Leave every local PostgreSQL, Docker workload, process and occupied port untouched.
- Active roles are exactly `TENANT`, `ADMIN`, `EMPLOYEE`; `LANDLORD` and `LEAD` cannot obtain a production session.
- The enabled first-stage interface is login, admin-created accounts, restricted roles, password recovery, logout/session revocation, and tenant dashboard real/zero aggregates.
- Documents, Helpdesk, admin property/document CRUD, reports, analytics, ratings, Excel, LANDLORD, 1C, SBIS, webhooks, drag-and-drop and complex email templates default to disabled.
- Tenant meters/notifications/settings and administrative settings default to disabled.
- The public catalog/contact surfaces remain active, but catalog rows are only the owner-approved seven-record real-data manifest; the current ten demo cards are not carried forward. Public feedback is same-origin/rate-limited and writes only under `/var/lib/uketro/data`.
- Disabled functions are closed at navigation, page and server-route seams; internal routes return `404 FEATURE_DISABLED`.
- Password verification is bcrypt only.
- Session material travels only in `uketro_session`, an HttpOnly cookie that is Secure in production; no token JSON, Bearer authentication or localStorage.
- All internal `POST`, `PUT`, `PATCH`, `DELETE` routes require exact same-origin validation.
- Rate limits are PostgreSQL-backed and use the exact limits recorded in the Spec.
- Password reset returns `503 SMTP_NOT_CONFIGURED` when SMTP is absent and never reports fictitious delivery.
- Private files live outside `public` and immutable releases and are never addressable directly.
- Production uses PostgreSQL, committed migrations and `prisma migrate deploy`; SQLite, `prisma db push` and production seed are forbidden.
- Next.js output is `standalone`; TypeScript build errors fail the build.
- `D:\Терре\САЙТ УК ЭТРО\TEST_USERS_LOCAL.txt` remains outside Git, build and server artifacts.
- The current static production release remains live until every candidate gate passes.
- Owner-approved Variant A authorizes this intermediate publication, but the
  DOCX has no textual stage legend and its green EMPLOYEE wording includes
  Helpdesk. Full contractual-completion/Act language remains
  `BLOCKED_EXTERNAL` until a written stage-boundary protocol/addendum confirms
  deferred Helpdesk and the limited EMPLOYEE role.

## Pre-implementation evidence

- Isolated worktree created from the exact base.
- Dependencies installed only in the worktree.
- Prisma Client generated without connecting to a database.
- Baseline `npm test`: 30 passed, 0 failed.
- Baseline `npm run typecheck`: pass.
- Baseline `npm run lint`: pass.
- No local database, Docker workload, listener or remote state changed.

## Stage gates and stop points

| Gate | Ready when | Stop action on failure |
|---|---|---|
| P0 Planning | Spec, this plan, `HANDOVER.md`, `CLAUDE.md`, portable progress snapshot, ignore guard and local test-user file exist | Commit only planning artifacts; do not edit application code |
| P1 Security core | Tasks 1–3 reviewed; focused tests and full suite pass | Keep dynamic routes unpublished; record failing commit/test in `HANDOVER.md` |
| P2 Stage-1 behavior | Tasks 4–7 reviewed; no mocks/demo credentials/excluded routes reachable | Keep static production live; disable any incomplete capability fail-closed |
| P3 Release candidate | Tasks 8–9 committed; final clean-HEAD gate, history bundle and exact-commit source artifact pass | Do not SSH or create server resources |
| P4 Server candidate | Remote inventory, backup, isolated DB, migration, inactive-slot smoke pass | Stop candidate; current static Nginx configuration remains active |
| P5 Production | Atomic switch, external smoke and rollback proof pass | Restore static Nginx configuration immediately and preserve evidence |

---

### Task 1: Fail-closed capability seam

**Files:**
- Create: `lib/capabilities.ts`
- Create: `lib/route-guards.ts`
- Create: `lib/stage1-surface.ts`
- Create: `components/stage1/feature-placeholder.tsx`
- Create: `tests/capabilities.test.ts`
- Create: `tests/route-capability-guard.test.ts`
- Create: `tests/stage1-surface-contract.test.ts`
- Modify: `.env.example`

**Interfaces:**
- Produces: `Capability`, `CapabilityState`, `getCapability(name, env)`.
- Produces: `requireCapability(name, env): NextResponse | null`.
- Produces: `FeaturePlaceholder({ title, description })`.
- Produces: strict `Stage1SurfaceDecision` from
  `getStage1Surface(pathname, method)` with `kind`, `requiredRoles` and optional
  `capability`, distinguishing `allow`, `placeholder` and `notFound`. Tenant
  placeholders require TENANT; admin placeholders require their exact
  ADMIN/EMPLOYEE policy; `/landlord/**` is a public noindex placeholder with no
  data and no LANDLORD session; disabled APIs/unknown protected routes are 404
  before repository access.
- Consumers: Task 2 wires the decision into Proxy; Tasks 4, 6 and 8 preserve
  and verify it.

- [ ] **Step 1: Write the RED capability tests**

```ts
import assert from "node:assert/strict"
import test from "node:test"
import { getCapability } from "../lib/capabilities"

test("missing stage-2 flag is fail-closed", () => {
  assert.deepEqual(getCapability("documents", {}), {
    enabled: false,
    reason: "next-stage",
  })
})

test("only the exact string true enables a capability", () => {
  assert.equal(getCapability("documents", { UKETRO_FEATURE_DOCUMENTS: "TRUE" }).enabled, false)
  assert.equal(getCapability("documents", { UKETRO_FEATURE_DOCUMENTS: "1" }).enabled, false)
  assert.equal(getCapability("documents", { UKETRO_FEATURE_DOCUMENTS: "true" }).enabled, true)
})
```

- [ ] **Step 2: Run RED and confirm the missing module is the failure**

Run: `npx tsx --test tests/capabilities.test.ts tests/route-capability-guard.test.ts tests/stage1-surface-contract.test.ts`
Expected: FAIL because `lib/capabilities.ts` and `lib/route-guards.ts` do not exist.

- [ ] **Step 3: Implement the small interface**

```ts
const envNames = {
  documents: "UKETRO_FEATURE_DOCUMENTS",
  helpdesk: "UKETRO_FEATURE_HELPDESK",
  adminProperties: "UKETRO_FEATURE_ADMIN_PROPERTIES",
  adminDocuments: "UKETRO_FEATURE_ADMIN_DOCUMENTS",
  reports: "UKETRO_FEATURE_REPORTS",
  ratings: "UKETRO_FEATURE_RATINGS",
  excelExport: "UKETRO_FEATURE_EXCEL_EXPORT",
  landlord: "UKETRO_FEATURE_LANDLORD",
  oneC: "UKETRO_FEATURE_ONE_C",
  sbis: "UKETRO_FEATURE_SBIS",
  webhooks: "UKETRO_FEATURE_WEBHOOKS",
  dragAndDrop: "UKETRO_FEATURE_DRAG_AND_DROP",
  complexEmailTemplates: "UKETRO_FEATURE_COMPLEX_EMAIL_TEMPLATES",
  meters: "UKETRO_FEATURE_METERS",
  tenantNotifications: "UKETRO_FEATURE_TENANT_NOTIFICATIONS",
  tenantSettings: "UKETRO_FEATURE_TENANT_SETTINGS",
  adminSettings: "UKETRO_FEATURE_ADMIN_SETTINGS",
} as const

export type Capability = keyof typeof envNames
export type CapabilityState = Readonly<{ enabled: boolean; reason: "stage-1" | "next-stage" }>

export function getCapability(name: Capability, env = process.env): CapabilityState {
  const enabled = env[envNames[name]] === "true"
  return { enabled, reason: enabled ? "stage-1" : "next-stage" }
}
```

`requireCapability` returns `null` when enabled; otherwise it returns JSON
`{ error: "FEATURE_DISABLED", feature: name }` with status 404 and
`Cache-Control: no-store`.

`getStage1Surface` explicitly allows only public `/`, `/properties/**`,
`/about`, `/contacts`, `/privacy`, `/login`, `/forgot-password`,
`/reset-password`; TENANT `/dashboard`; ADMIN/EMPLOYEE `/admin`; ADMIN-only
`/admin/users`; and the approved auth/users/public-feedback APIs. Every other
protected path defaults disabled even when a new route is added later. Exact
known Stage-2 UI pages are classified `placeholder`; their APIs are
`notFound`. The contract test enumerates representative unknown `/api/**`,
`/admin/**`, `/dashboard/**`, `/landlord/**`, `/register` and `/rate-request`
paths, distinguishes placeholder pages from 404 APIs, and requires fail-closed
decisions. Creating the seam without a Proxy consumer is not complete.
Tests assert `requiredRoles` for every known placeholder group and prove a
wrong/missing session cannot reach tenant/admin placeholder rendering while the
reserved public LANDLORD placeholder performs no lookup.

- [ ] **Step 4: Add every flag to `.env.example` with value `false`**

Keep the complete list from `envNames`; no stage-2 flag may default true.

- [ ] **Step 5: Run GREEN and the full baseline suite**

Run: `npx tsx --test tests/capabilities.test.ts tests/route-capability-guard.test.ts tests/stage1-surface-contract.test.ts`
Expected: PASS.
Run: `npm test`
Expected: all tests pass.

- [ ] **Step 6: Commit**

```bash
git add .env.example lib/capabilities.ts lib/route-guards.ts lib/stage1-surface.ts components/stage1/feature-placeholder.tsx tests/capabilities.test.ts tests/route-capability-guard.test.ts tests/stage1-surface-contract.test.ts
git commit -m "feat: add fail-closed stage one capabilities"
```

---

### Task 2: Revocable cookie sessions and bcrypt-only login

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/20260824000100_stage1_auth_security/migration.sql`
- Create: `lib/auth/session-service.ts`
- Modify: `lib/auth.ts`
- Modify: `lib/auth-server.ts`
- Modify: `app/api/auth/login/route.ts`
- Create: `app/api/auth/logout/route.ts`
- Modify: `app/logout/route.ts`
- Modify: `components/dashboard/sidebar.tsx`
- Rename: `middleware.ts` to `proxy.ts`
- Modify: `package.json`
- Modify: `package-lock.json`
- Create: `tests/auth-session.test.ts`
- Modify: `tests/auth-production.test.ts`
- Rename and modify: `tests/middleware-production.test.ts` to `tests/proxy-production.test.ts`

**Interfaces:**
- Consumes: Prisma `User`.
- Produces: `SessionPrincipal`, `createUserSession`, `readSessionFromRequest`, `revokeSession`, `revokeAllUserSessions` exactly as defined in the Spec.
- Preserves the existing `requireCurrentUser()` caller interface used across
  the application; its implementation delegates to the new session service.
- Produces: the single additive migration
  `20260824000100_stage1_auth_security`, containing `AuthSession`,
  `PasswordResetToken`, `SecurityAuditEvent`, `RateLimitBucket` and
  `User.sessionVersion` required by Tasks 2, 3 and 5, plus nullable
  `Building.landlordId` required for the approved real catalog without creating
  a forbidden LANDLORD user and `CatalogRevision` for the applied manifest SHA.
- Consumes: `getStage1Surface` from Task 1 and wires it into `proxy.ts` before
  authentication/authorization routing.
- Consumers: Tasks 3–6.

- [ ] **Step 1: Write RED tests for the security regressions**

Cover these independently observable outcomes:

```ts
test("plaintext stored password never authenticates", async () => {
  assert.equal(await comparePassword("legacy-password", "legacy-password"), false)
})

test("missing, inactive and unsupported users still perform one bcrypt compare", async () => {
  for (const lookup of [missingUser, inactiveUser, landlordUser]) {
    passwordVerifier.reset()
    assert.equal(await authenticate(lookup, suppliedPassword), null)
    assert.equal(passwordVerifier.compareCalls, 1)
  }
})

test("login response never exposes a token", async () => {
  const response = await loginRoute(validRequest)
  const body = await response.json()
  assert.equal("token" in body, false)
  assert.match(response.headers.get("set-cookie") ?? "", /uketro_session=/)
  assert.match(response.headers.get("set-cookie") ?? "", /HttpOnly/i)
})

test("authorization bearer cannot authenticate", async () => {
  assert.equal(await readSessionFromRequest(requestWithBearerOnly), null)
})

test("revoked session cannot authenticate", async () => {
  await revokeSession(sessionId)
  assert.equal(await readSessionFromRequest(requestWithCookie), null)
})

test("database stores only a hash of the opaque cookie", async () => {
  const session = await createUserSession(validUserContext)
  assert.notEqual(sessionRepository.rows[0].tokenHash, session.cookieValue)
  assert.equal(sessionRepository.rows[0].tokenHash.length, 64)
})
```

Expose `makeSessionService({ repository, clock, randomToken })` as the internal
test seam; production wrappers use the Prisma adapter. Unit tests use an
in-memory adapter and do not connect to a local database.

- [ ] **Step 2: Run RED and capture the exact insecure outcomes**

Run: `npx tsx --test tests/auth-session.test.ts tests/auth-production.test.ts tests/proxy-production.test.ts`
Expected: FAIL because plaintext fallback, token JSON/Bearer acceptance or
missing session revocation still exists.

- [ ] **Step 3: Add the additive migration and session implementation**

The SQL creates all security changes and the nullable landlord relation named
in Interfaces. Making the existing FK nullable must not delete or rewrite
business rows. Tasks 3, 5 and 7 consume this
canonical migration and do not create or rewrite a second migration.

Session cookie settings:

```ts
{
  name: "uketro_session",
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax",
  path: "/",
  maxAge: 60 * 60 * 24 * 7,
}
```

Generate the cookie with `randomBytes(32).toString("base64url")`; persist only
its SHA-256 as `AuthSession.tokenHash`. Reading hashes the cookie and verifies
the database row, expiry, `revokedAt`, active user and matching
`sessionVersion`. Authentication uses no JWT or signing-secret fallback.

- [ ] **Step 4: Remove every legacy authentication path**

- Delete plaintext equality fallback from `comparePassword`.
- Preserve the password bytes supplied by the user; do not trim passwords.
- Do not return token from login JSON.
- Reject `LEAD` and `LANDLORD` before session creation.
- Perform exactly one bcrypt comparison for every rate-limit-accepted login,
  using a fixed valid dummy bcrypt hash when the user is missing, inactive or
  unsupported. Return the same 401 body and comparable work factor; never skip
  hashing based on lookup outcome.
- Remove Bearer parsing from server auth and Proxy.
- Call `getStage1Surface(pathname, method)` in Proxy for all matched protected
  pages and `/api/**`. Permit exact `allow` decisions; let exact known disabled
  UI `placeholder` routes continue only after the decision's exact role policy
  passes (except the public no-data LANDLORD placeholder); return
  `404 FEATURE_DISABLED` before auth/repository access for `notFound`. The
  matcher covers every protected group asserted by Task 1, so the allowlist is
  an enforced boundary, not dead code.
- Remove `jsonwebtoken` and `@types/jsonwebtoken` from package files.
- Logout revokes the database session before expiring the cookie.
- `POST /api/auth/logout` performs the mutation; legacy `GET /logout` performs
  no mutation, and the sidebar submits the POST route.

- [ ] **Step 5: Run GREEN, Prisma validation and full tests**

Run: `npx prisma validate`
Expected: schema valid.
Run: `npm run prisma:generate`
Expected: generated Prisma Client contains the new session/reset/audit/rate
models and `User.sessionVersion`; this is code generation only and connects to
no database.
Run: `npx tsx --test tests/auth-session.test.ts tests/auth-production.test.ts tests/proxy-production.test.ts`
Expected: PASS.
Run: `npm test`
Expected: all tests pass.

- [ ] **Step 6: Commit**

```bash
git add prisma lib/auth/session-service.ts lib/auth.ts lib/auth-server.ts app/api/auth/login/route.ts app/api/auth/logout/route.ts app/logout/route.ts components/dashboard/sidebar.tsx proxy.ts package.json package-lock.json tests
git commit -m "fix: harden authentication sessions"
git status --short
```

Expected: commit succeeds and the last command prints nothing.

---

### Task 3: Same-origin enforcement, durable rate limits and security audit

**Files:**
- Create: `lib/security/request-security.ts`
- Create: `lib/security/rate-limit-repository.ts`
- Create: `lib/security/audit-log.ts`
- Modify: `lib/public-url.ts`
- Modify: `proxy.ts`
- Modify: `app/api/auth/login/route.ts`
- Modify: `app/api/auth/logout/route.ts`
- Create: `tests/request-security.test.ts`
- Create: `tests/rate-limit.test.ts`
- Create: `tests/security-audit.test.ts`
- Create: `tests/mutating-routes-security.test.ts`

**Interfaces:**
- Consumes: `SessionPrincipal` from Task 2.
- Produces: `requireSameOrigin`, `getClientAddress`, `consumeRateLimit` exactly as defined in the Spec.
- Produces: `writeSecurityAudit(event)` without secret fields.
- Consumers: Tasks 4–6.

- [ ] **Step 1: Write RED tests for missing/mismatched origin**

```ts
test("mutation rejects a missing Origin in production", () => {
  assert.throws(() => requireSameOrigin(prodPostWithoutOrigin), SameOriginError)
})

test("mutation rejects a foreign Origin", () => {
  assert.throws(() => requireSameOrigin(postFromEvilOrigin), SameOriginError)
})

test("mutation accepts the configured public Origin", () => {
  assert.doesNotThrow(() => requireSameOrigin(postFromPublicOrigin))
})
```

- [ ] **Step 2: Write RED rate-limit and audit tests**

Use an in-memory repository adapter that implements the same atomic consume
interface as PostgreSQL. Prove every approved boundary independently: login
e-mail+IP allows 5 and rejects 6 within 15 minutes; login IP allows 20 and
rejects 21 within 15 minutes; reset e-mail+IP allows 3 and rejects 4 within
60 minutes; reset IP allows 10 and rejects 11 within 60 minutes; other
mutations allow 60 and reject 61 within 60 seconds; feedback IP allows 5 and
rejects 6 within 15 minutes. Prove windows do not bleed into each other and
audit data contains no `password`, `cookie`, `token` or `authorization`
property. Assert the exact event contract includes `LOGIN_SUCCESS`,
`LOGIN_FAILURE`, `PASSWORD_RESET_REQUEST`, `PASSWORD_RESET_SUCCESS`,
`LOGOUT`, `SESSION_REVOKED`, `USER_CREATED` and `USER_DEACTIVATED`.

- [ ] **Step 3: Run RED**

Run: `npx tsx --test tests/request-security.test.ts tests/rate-limit.test.ts tests/security-audit.test.ts tests/mutating-routes-security.test.ts`
Expected: FAIL because the modules and global mutation guard do not exist.

- [ ] **Step 4: Implement the deep request-security module**

Resolve the canonical origin only from validated `APP_BASE_URL`; delete the
existing forwarded-host/host-header trust path so request headers can never
select the public origin. Hash
rate-limit keys with SHA-256 before persistence. Use a transactional
upsert that increments the bucket count atomically. Set `Retry-After` on 429.
In production accept one canonical client address only from the explicitly
enabled Nginx proxy boundary: the Node listener is loopback-only and the
Nginx template overwrites, rather than appends, `X-Real-IP` and
`X-Forwarded-For` with `$remote_addr`. Reject malformed or multi-value chains
instead of trusting arbitrary client-supplied forwarding headers.
Apply the global guard in Proxy to internal `/api/**` mutations before
route execution. Disabled webhook routes remain closed and receive no bypass.

- [ ] **Step 5: Instrument login and logout**

Login consumes both e-mail+IP and IP buckets, records every accepted or
rejected attempt, and uses a uniform 401 message. Logout records both `LOGOUT`
and `SESSION_REVOKED` for the revoked current session.
`POST /api/feedback` remains active only for already accepted public forms;
it receives same-origin and the exact 5/IP/15-minute public-feedback rate
limit and cannot create an account or serve password recovery.
Logging failure must be visible in server logs without leaking authentication
material; it must not convert a valid login into a fictitious success.

- [ ] **Step 6: Run GREEN and full tests**

Run focused command from Step 3; expected PASS.
Run: `npm test`; expected all pass.

- [ ] **Step 7: Commit**

```bash
git add lib/security lib/public-url.ts proxy.ts app/api/auth tests
git commit -m "feat: enforce request security and login audit"
git status --short
```

Expected: commit succeeds and the last command prints nothing.

**Stop gate P1:** task reviews for Tasks 1–3 are clean; `npm test`,
`npm run typecheck`, `npm run lint` pass. Otherwise do not begin UI behavior.

---

### Task 4: Approved roles and administrator-created accounts

**Files:**
- Modify: `app/admin/layout.tsx`
- Modify: `app/admin/page.tsx`
- Modify: `app/admin/users/page.tsx`
- Modify: `app/api/users/route.ts`
- Modify: `app/api/users/[id]/route.ts`
- Modify: `components/dashboard/sidebar.tsx`
- Modify: `app/register/register-client.tsx`
- Modify: `app/login/login-client.tsx`
- Modify: `app/api/auth/register/route.ts`
- Modify: `lib/bootstrap-config.ts`
- Modify: `prisma/bootstrap-admin.ts`
- Create: `lib/role-policy.ts`
- Create: `tests/role-policy.test.ts`
- Create: `tests/admin-user-management.test.ts`
- Create: `tests/register-disabled.test.ts`
- Create: `tests/login-surface.test.ts`
- Create: `tests/stage1-navigation.test.ts`
- Create or modify: `tests/bootstrap-admin.test.ts`

**Interfaces:**
- Consumes: session/request-security/audit modules from Tasks 2–3.
- Produces: `getRoleAccess(role)` and `assertAdminAccountManager(principal)`.
- Produces: minimal ADMIN-only create/activate/deactivate user behavior.

- [ ] **Step 1: Write RED policy tests**

```ts
assert.deepEqual(getRoleAccess("ADMIN"), { dashboard: true, users: true, helpdeskPlaceholder: false })
assert.deepEqual(getRoleAccess("EMPLOYEE"), { dashboard: true, users: false, helpdeskPlaceholder: true })
assert.deepEqual(getRoleAccess("TENANT"), { dashboard: true, users: false, helpdeskPlaceholder: false })
assert.throws(() => getRoleAccess("LANDLORD"), UnsupportedProductionRoleError)
assert.throws(() => getRoleAccess("LEAD"), UnsupportedProductionRoleError)
```

Add route tests proving EMPLOYEE receives 403 from account-management routes,
ADMIN can create only `TENANT`/`EMPLOYEE`/`ADMIN`, deactivation revokes all
sessions, existing-user password mutation is rejected, and the public register
route never creates a user. An administrator supplies the temporary password
only at account creation; later password changes use the reset flow so session
revocation remains atomic and audited.
Prove the bootstrap accepts only `ADMIN`, enforces the same 12-character
password floor, bcrypt-hashes it, is idempotent by normalized e-mail and writes
`USER_CREATED` without the password. Production bootstrap reads its secret only
from the exact protected runtime env-file contract used in Task 10.
For an existing normalized e-mail, only an active ADMIN with a valid bcrypt
hash is a safe no-op; inactive/wrong-role/non-bcrypt state is a hard failure,
and rerunning bootstrap never changes the password.

Render the login surface and prove it contains no test e-mail/password values,
no demo-access block and no link that creates an account. The expected UI
contains only e-mail/password inputs, password-recovery link and submit.

- [ ] **Step 2: Run RED**

Run: `npx tsx --test tests/role-policy.test.ts tests/admin-user-management.test.ts tests/register-disabled.test.ts tests/login-surface.test.ts tests/stage1-navigation.test.ts tests/bootstrap-admin.test.ts`
Expected: FAIL on existing LANDLORD/LEAD/self-registration behavior.

- [ ] **Step 3: Implement policy and minimal account manager**

Validate e-mail, names, role and a minimum 12-character temporary password.
Hash with bcrypt before persistence. Never return `password` in serializers.
Creation writes `USER_CREATED`; deactivation increments `sessionVersion`,
revokes sessions and writes both `USER_DEACTIVATED` and `SESSION_REVOKED`.
`PUT /api/users/[id]` accepts exactly `{ isActive: boolean }`. It rejects
password, role, company, INN/KPP, legal address, e-mail, name and every unknown
field. It never offers an admin-side password replacement or profile-edit
shortcut.

Harden `lib/bootstrap-config.ts` and `prisma/bootstrap-admin.ts` now, not during
deployment: validate normalized e-mail/name, `ADMIN` role and password policy;
hash with bcrypt; create the user and `USER_CREATED` event transactionally; do
not print the password or hash. Task 10 supplies the values through a root-only
one-time env file and proves its deletion.

- [ ] **Step 4: Replace self-registration with an access-request message**

The public page may direct the visitor to contact the administrator, but
`POST /api/auth/register` returns `404 FEATURE_DISABLED` and performs no write.

- [ ] **Step 5: Restrict EMPLOYEE navigation and routes**

EMPLOYEE sees only the admin shell and an honest Helpdesk next-stage
placeholder. It cannot open users, properties, contracts, reports or settings.
Replace the current admin landing analytics with a minimal Stage-1 page: ADMIN
gets only account-management navigation; EMPLOYEE gets only the Helpdesk
next-stage placeholder. Remove revenue, contracts, buildings, request counts,
LANDLORD metrics and every fake statistic. Add rendered-navigation tests that
assert the complete allowed link set per role and the absence of documents,
requests, properties, contracts, reports, ratings, meters, notifications and
settings links.

- [ ] **Step 6: Run GREEN and full tests**

Run focused command from Step 2; expected PASS.
Run: `npm test`; expected all pass.

- [ ] **Step 7: Commit**

```bash
git add app/admin app/api/users app/register app/login/login-client.tsx app/api/auth/register components/dashboard/sidebar.tsx lib/role-policy.ts lib/bootstrap-config.ts prisma/bootstrap-admin.ts tests
git commit -m "feat: enforce approved account roles"
git status --short
```

Expected: commit succeeds and the last command prints nothing.

---

### Task 5: Honest password recovery with session revocation

**Files:**
- Create: `lib/auth/password-reset-service.ts`
- Create: `app/api/auth/password-reset/request/route.ts`
- Create: `app/api/auth/password-reset/confirm/route.ts`
- Modify: `app/forgot-password/page.tsx`
- Create: `app/reset-password/page.tsx`
- Create: `app/reset-password/reset-password-client.tsx`
- Modify: `proxy.ts`
- Modify: `lib/mailer.ts`
- Create: `tests/password-reset.test.ts`
- Create: `tests/password-reset-route-security.test.ts`
- Create: `tests/password-reset-transport.test.ts`
- Modify: `tests/mailer-status.test.ts`

**Interfaces:**
- Consumes: rate-limit, audit and session revocation.
- Produces: `requestPasswordReset(email, context)` and
  `confirmPasswordReset(token, newPassword)`.
- Produces internal test seam `makePasswordResetService({ repository,
  sessionService, mailAdapter, clock, randomToken })`; production wrappers use
  Prisma, the real mail adapter and cryptographic randomness.

- [ ] **Step 1: Write RED tests**

Prove these independent outcomes:

```ts
test("request returns SMTP_NOT_CONFIGURED without writing a token", async () => {
  const result = await requestPasswordReset("tenant@example.ru", smtpMissingContext)
  assert.deepEqual(result, { ok: false, code: "SMTP_NOT_CONFIGURED" })
  assert.equal(resetRepository.created.length, 0)
})

test("stored reset value is a hash and expires after 30 minutes", async () => {
  await requestPasswordReset("tenant@example.ru", smtpReadyContext)
  const tokenFromCapturedMailLink = fakeMailAdapter.lastResetToken()
  assert.notEqual(resetRepository.created[0].tokenHash, tokenFromCapturedMailLink)
  assert.equal(+resetRepository.created[0].expiresAt, +now + 30 * 60 * 1000)
})

test("successful reset is single-use and revokes every session", async () => {
  await confirmPasswordReset(validToken, "new-strong-password")
  await assert.rejects(confirmPasswordReset(validToken, "another-strong-password"))
  assert.equal(sessionRepository.activeForUser(userId), 0)
})

test("configured SMTP has one enumeration-safe accepted response", async () => {
  assert.deepEqual(await requestPasswordReset("known@example.ru", smtpReadyContext), genericAccepted)
  assert.deepEqual(await requestPasswordReset("missing@example.ru", smtpReadyContext), genericAccepted)
  fakeMailAdapter.failNextDelivery()
  assert.deepEqual(await requestPasswordReset("known@example.ru", smtpReadyContext), genericAccepted)
  assert.equal(resetRepository.latest().invalidated, true)
})

test("reset limits run before lookup or token creation", async () => {
  await assertResetBoundary({ scope: "reset-email", allowed: 3, denied: 4 })
  await assertResetBoundary({ scope: "reset-ip", allowed: 10, denied: 11 })
  assert.equal(repository.lookupsAfterDeniedRequest, 0)
  assert.equal(resetRepository.createsAfterDeniedRequest, 0)
})

test("raw reset token travels only in a fragment then POST body", async () => {
  assert.match(fakeMailAdapter.lastResetLink(), /\/reset-password#token=/)
  assert.doesNotMatch(fakeMailAdapter.lastResetLink(), /[?&]token=/)
  assert.equal(confirmRequest.url.includes(validToken), false)
  assert.equal(confirmRequest.json.token, validToken)
})
```

- [ ] **Step 2: Run RED**

Run: `npx tsx --test tests/password-reset.test.ts tests/password-reset-route-security.test.ts tests/password-reset-transport.test.ts tests/mailer-status.test.ts`
Expected: FAIL because real token-based recovery is absent.

- [ ] **Step 3: Implement service and routes**

Use `randomBytes(32).toString("base64url")`; store SHA-256 only. If SMTP is
configured, return the same generic 202 accepted response for existing and
absent e-mail. The response states that the request was accepted, not that a
message was delivered.
Confirm requires an unused unexpired token and a password of at least 12
characters, hashes it with bcrypt, increments `sessionVersion`, marks token
used and revokes all sessions in one transaction.

The reset service passes the raw token only to an injected mail adapter; it
never returns it to a route or caller. If SMTP transport fails, invalidate the
just-created token, record the failure without secret fields, and still return
the same generic 202 so delivery behavior cannot disclose account existence.
Record `PASSWORD_RESET_REQUEST` for every request;
`PASSWORD_RESET_SUCCESS` and `SESSION_REVOKED` only after the atomic successful
reset. When SMTP configuration is absent, return uniform
`503 SMTP_NOT_CONFIGURED` before any account lookup and create no token.
Before SMTP status, account lookup or token creation, the request route consumes
both exact durable buckets: normalized e-mail+IP 3/60 minutes and IP 10/60
minutes. A denial returns sanitized 429 with `Retry-After` and performs no
account or token repository call.

The mail link is exactly `${APP_BASE_URL}/reset-password#token=<raw>`; query and
path tokens are rejected. Browser fragments never reach HTTP/Nginx logs. The
client reads the fragment once, immediately removes it with
`history.replaceState`, and sends the raw token only in the JSON body of the
same-origin confirm POST. Proxy responses for `/reset-password` and both reset
APIs set `Cache-Control: no-store` and `Referrer-Policy: no-referrer`; tests
prove the raw token is absent from request URLs, redirects, logs and rendered
markup.

- [ ] **Step 4: Implement UI states**

- SMTP missing: show temporary unavailability and phone/contact path.
- SMTP ready: show the generic accepted message.
- Reset page: invalid/expired token, successful reset and validation errors are
  distinct; no account-existence leak.
- Reset page never accepts `?token=`, never renders the token, and clears the
  fragment before any navigation or external resource can observe it.

- [ ] **Step 5: Run GREEN and full tests**

Run focused command from Step 2; expected PASS.
Run: `npm test`; expected all pass.

- [ ] **Step 6: Commit**

```bash
git add lib/auth lib/mailer.ts proxy.ts app/api/auth/password-reset app/forgot-password app/reset-password tests
git commit -m "feat: add secure password recovery"
git status --short
```

Expected: commit succeeds and the last command prints nothing.

---

### Task 6: Close next-stage pages/APIs and protect private files

**Files:**
- Modify: `app/dashboard/contracts/page.tsx`
- Modify: `app/dashboard/requests/page.tsx`
- Modify: `app/dashboard/requests/new/page.tsx`
- Modify: `app/dashboard/requests/[id]/page.tsx`
- Modify: `app/dashboard/meters/page.tsx`
- Modify: `app/dashboard/notifications/page.tsx`
- Modify: `app/dashboard/settings/page.tsx`
- Modify: `app/admin/contracts/page.tsx`
- Modify: `app/admin/properties/page.tsx`
- Modify: `app/admin/properties/[id]/page.tsx`
- Modify: `app/admin/requests/page.tsx`
- Modify: `app/admin/reports/page.tsx`
- Modify: `app/admin/templates/page.tsx`
- Modify: `app/admin/settings/page.tsx`
- Modify: `app/admin/leads/page.tsx`
- Modify: `app/rate-request/page.tsx`
- Modify: `app/landlord/layout.tsx`
- Modify: `app/landlord/page.tsx`
- Modify: `app/api/documents/[id]/download/route.ts`
- Modify: `app/api/uploads/[filename]/route.ts`
- Modify: `app/api/users/me/route.ts` so `PUT` is disabled while `GET` remains active
- Modify: every mutating/read API belonging to a disabled capability under `app/api/`
- Modify: `lib/file-storage.ts`
- Modify: `next.config.mjs` to remove the `/uploads` rewrite
- Create: `tests/stage1-disabled-routes.test.ts`
- Create: `tests/private-files.test.ts`

**Interfaces:**
- Consumes: capability and request-security modules.
- Produces: no new public interface; applies guards at every disabled seam.

- [ ] **Step 1: Create an explicit route-to-capability table in the test**

The table must name every disabled page and API file. Each test entry imports
the route handler or page adapter and asserts placeholder/404 with zero
repository writes. Include documents, requests/comments/photos/ratings,
admin buildings/premises/contracts/documents/reports/templates, landlord,
SBIS, webhooks and Excel routes.

The minimum exact groups are:

- contracts/documents/uploads: all `/api/contracts*`, `/api/documents*`,
  `/api/uploads*`;
- Helpdesk: all `/api/requests*` and `/api/request-templates*`;
- admin properties: all `/api/buildings*`, `/api/premises*` including photos;
- meters: all `/api/premises/[id]/meters*`;
- reports/Excel: `/api/admin/reports` and report export code;
- integrations: `/api/webhooks/sbis` and document send;
- account settings mutation: `PUT /api/users/me`;
- hard-disabled registration/leads: `/api/auth/register`, `/api/leads*`.

The page matrix also names `/admin/leads` explicitly and requires the same
fail-closed placeholder/404 behavior; no LEAD data or role is reachable.

`POST /api/feedback` is deliberately absent from this disabled table because
it preserves the accepted public contact surface; Task 8 relocates its data
root outside the release.

- [ ] **Step 2: Write RED private-file tests**

Prove `/api/uploads/<guessed-name>` never returns file bytes, disabled document
download returns 404, `UPLOAD_DIR` must be absolute in production, and file
responses cannot use `public` cache headers.

- [ ] **Step 3: Run RED**

Run: `npx tsx --test tests/stage1-disabled-routes.test.ts tests/private-files.test.ts`
Expected: FAIL because current pages/routes remain reachable and upload route
redirects or streams without the approved guard.

- [ ] **Step 4: Apply capability guards**

UI pages render `FeaturePlaceholder` with no mutating control. Route handlers
call `requireCapability` before authentication, lookup, file I/O or writes.
LANDLORD layout always renders the reserved-role placeholder and no session is
accepted for that role.

Placeholder pages set `robots: { index: false, follow: false }`. Client
navigation is filtered by server layouts; client code does not read feature
environment variables.

- [ ] **Step 5: Deepen private storage**

Resolve files only under absolute `UPLOAD_DIR`, validate canonical containment,
never redirect to `/uploads`, and respond `Cache-Control: private, no-store`.
The stage-1 document guard remains the first check.

- [ ] **Step 6: Run GREEN, source scan and full tests**

Run focused command from Step 3; expected PASS.
Run: `rg -n "href=.?/landlord|/api/uploads|public/uploads" app components lib`
Expected: no reachable direct-file or LANDLORD navigation path.
Run: `npm test`; expected all pass.

- [ ] **Step 7: Commit**

```bash
git add app components lib next.config.mjs tests
git commit -m "fix: close next-stage routes and private files"
```

---

### Task 7: Real tenant dashboard and accepted public content parity

**Files:**
- Modify: `app/dashboard/page.tsx`
- Modify: `components/dashboard/sidebar.tsx`
- Modify: `app/page.tsx`
- Modify: `app/layout.tsx`
- Modify: `app/about/page.tsx`
- Modify: `app/contacts/page.tsx`
- Modify: `app/contacts/contacts-client.tsx`
- Modify: `app/properties/page.tsx`
- Modify: `app/properties/[id]/page.tsx`
- Modify: `app/properties/properties-client.tsx`
- Modify: `app/privacy/page.tsx`
- Modify: `app/login/page.tsx`
- Modify: `app/login/login-client.tsx`
- Modify: `app/sitemap.ts`
- Modify: `components/marketing/header.tsx`
- Modify: `components/marketing/footer.tsx`
- Create or modify: `components/marketing/home-hero-brand.tsx`
- Modify: `lib/site-config.ts`
- Modify: `lib/catalog.ts`
- Create or modify: `lib/production-catalog-policy.mjs`
- Create: `data/catalog/production-catalog-20260824.json`
- Create: `data/catalog/production-catalog-20260824.sha256`
- Create: `data/catalog/catalog-assets.manifest.sha256.tsv`
- Create: `scripts/import-production-catalog.mjs`
- Create: `scripts/verify-production-catalog.mjs`
- Create: `scripts/package-production-catalog-assets.mjs`
- Modify: `package.json`
- Add: `public/images/uk-etro-planetnaya-30-1a.png`
- Create: `tests/dashboard-zero-state.test.ts`
- Create or modify: `tests/public-site-content-contract.test.ts`
- Create or modify: `tests/production-catalog-denylist.test.ts`
- Create: `tests/production-catalog-import.test.ts`
- Create: `tests/production-catalog-manifest.test.ts`

**Interfaces:**
- Consumes: capability state from Task 1.
- Produces: tenant dashboard view model built only from real DB aggregates.
- Preserves public identity without importing auth/SQLite behavior from `afd12e5`.
- Produces an owner-approvable seven-record production catalog manifest and an
  idempotent transactional importer; the source SQLite is provenance only and
  is never a runtime database or deployment input.

- [ ] **Step 1: Write RED dashboard tests**

Prove an empty database view model returns zero counts, disabled modules mark
cards unavailable, and the dashboard module never imports `lib/mock-data`.
The observable test renders the dashboard with literal zero aggregate input
and checks text/disabled links, rather than grepping source.

- [ ] **Step 2: Write RED public-contract tests**

Assert these literals through rendered metadata/content and catalog results:

- `ООО "УК Этро"` and `УК ЭТРО`, with no Latin `ETRO` brand;
- `+7 (383) 278-72-51`;
- `Планетная ул., 30, корп. 1А, Новосибирск`;
- hero image `/images/uk-etro-planetnaya-30-1a.png`;
- no `Практик`, `пр-т Дзержинского, 1/3` or the four rejected property IDs.

Render the home page, about page and marketing footer and assert they do not
promise disabled Stage-2 behavior: online documents, Helpdesk/SLA service
requests, LANDLORD revenue/reporting, analytics, ratings or integrations. Keep
only truthful public rental/contact feedback wording, clearly distinct from a
tenant Helpdesk request.

The four IDs are literals:

```text
cmslcffoc0039dfcok07xaw0p
cmslcffph003tdfcos40gchps
cmslcffq20045dfcoqyujof5r
cmslcffuj0063dfcoluw7vlvs
```

The only production-catalog candidates are these seven Jhon `cms*` property
IDs, preserving their paired Building IDs exactly:

```text
cmslcffhf0003dfcori8sn78p -> cmslcffha0001dfco6d35fgc6
cmslcffj8000xdfco3zarlndc -> cmslcffj4000vdfcozf8qt7y9
cmslcfflo0021dfcobmlz16cm -> cmslcfflj001zdfcoqsnfzy3e
cmslcffr1004ndfcoibxwo1i0 -> cmslcffqy004ldfco8yg0n3a7
cmslcfftl005pdfco62joewzd -> cmslcfftf005ndfcoritdqwrh
cmslcffvf006fdfco9g9s25gs -> cmslcffva006ddfcourcz9c83
cmslcffwc006vdfco0oynwmqu -> cmslcffw9006tdfcoxtfxgsij
```

Manifest invariants are exact: 7 buildings, 7 premises/public premises,
85 photos, total area `6416.7`, total monthly rent `568323000` kopecks and at
least five photos per premise. It records provenance SQLite SHA-256
`2F021F557A4CC07B5B36C1EB25B76BD6FBD946831600624A57D9DEAEB639639F`
without packaging/using SQLite. It rejects all `cmr7*` demo premises, demo
users/contracts/documents/requests/notifications/meters, asset directories
`object-{4,5,6,9}` and any normalized Дзержинского 1/3 address.

The hero file must have SHA-256
`22a3441c70585f5d2a7764e5e6b4205f3190447b9382c9168e10559d80b62ef8`.

- [ ] **Step 3: Run RED**

Run: `npx tsx --test tests/dashboard-zero-state.test.ts tests/public-site-content-contract.test.ts tests/production-catalog-denylist.test.ts tests/production-catalog-import.test.ts tests/production-catalog-manifest.test.ts`
Expected: FAIL on the old brand/content or missing dashboard view model.

- [ ] **Step 4: Implement dashboard with real aggregates**

Query only current tenant rows. For disabled documents/Helpdesk, render literal
zero and next-stage copy; do not infer business values from seed or mocks.

- [ ] **Step 5: Port only accepted public hunks from `afd12e5`**

Use file-level/manual patches. Do not cherry-pick SQLite schema, demo auth,
middleware, seed, `_api`, reports, LANDLORD, EDO or relaxed build settings.
Keep the production denylist centralized in `lib/production-catalog-policy.mjs`.
Rewrite or remove every public marketing claim for disabled documents,
Helpdesk/SLA and LANDLORD reporting in `app/page.tsx`, `app/about/page.tsx` and
`components/marketing/footer.tsx`; placeholders may say only that a function is
planned for the next contractual stage.

Build the catalog candidate only from the local Jhon provenance file after
verifying its exact size `233472` and SHA-256 above; never open it as the app DB
or copy it into Git/artifacts. Preserve explicit cms IDs and never merge
buildings. The JSON stores monthly rent in kopecks; the importer converts to the
current Prisma ruble field only at the boundary and verifies the round-trip
integer kopeck totals.

The asset TSV covers only `properties/object-{1,2,3,7,8,10,11}`, exactly 85
regular non-reparse files and `167864546` bytes, sorted by ordinal `/` path as
`UPPER_SHA256<TAB>Bytes<TAB>RelativePath`. The packager takes an explicit
absolute source root, rejects traversal/symlinks/extra/missing files, and emits
an external checksummed asset bundle; the 168 MB payload is not silently added
to Git. Production serves the verified read-only bundle from
`/var/lib/uketro/catalog-assets/20260824` under the exact public asset prefix.
Canonical directory tree hashes are: object-1
`DE05E6223C3D295C07C32524DEEB9AEDD19759ACE4618D60660E64DB79DBF64E`,
object-2 `36FCF25FACE12A7C982652AC1EC85CB173384F2F195373D432144D9CF4C5C72C`,
object-3 `FBD7EE118DFFED9ACBCD6F669BFB57BAB052AB7D105A09B5B159F46D3344CA83`,
object-7 `E9B142831E5BA252E0F862BC78BF61E9B89847F0623D9DAA583AEDDCC5A503A4`,
object-8 `6AD3F7278CAD2F036D49BCBF924BBB7D2A20009FE91519A1034EF4807077C2D6`,
object-10 `425AF87310BEBBDF02C218BA5A9E08F7256483ECBC8C57EB0265C72062CC3AF2`
and object-11
`943476F0D03FC98038C606DC78C578F90DEFF36C38D31C234E6FE4C8BCF2A3C0`.

The importer verifies JSON/asset-manifest hashes before DB access, requires the
owner-approval fields, takes a PostgreSQL advisory lock and uses one
transaction. Empty DB inserts explicit IDs; an exact prior graph is `noop`;
any partial/different graph fails with a sanitized diff. It performs no global
`deleteMany`, blind upsert, user/LANDLORD creation or seed. It writes
`CatalogRevision` only after exact 7/7/85 and financial/denylist reconciliation.
`verify-production-catalog.mjs` provides read-only DB and HTTP modes with the
same exact assertions.

Present the final manifest SHA-256 and the explicit change from the current
static 17 cards (10 demo + 7 real) to the honest dynamic 7-card catalog to the
owner. Record explicit approval without modifying the approved bytes. Until
that confirmation exists, importer tests may pass but P2/P4 remain stopped and
static production stays live.

- [ ] **Step 6: Run GREEN, visual build check and full tests**

Run focused command from Step 3; expected PASS.
Run: `npm test`; expected all pass.
No local listener is started. Desktop and 320px visual verification is part of
the remote inactive-slot gate in Task 10.

- [ ] **Step 7: Commit**

```bash
git add app components lib data/catalog scripts/import-production-catalog.mjs scripts/verify-production-catalog.mjs scripts/package-production-catalog-assets.mjs public/images package.json tests
git commit -m "feat: align stage one dashboard and public content"
git status --short
```

Expected: commit succeeds and the last command prints nothing.

**Stop gate P2:** Tasks 4–7 reviews clean; no excluded feature, fake business
data, demo credential or rejected property is reachable; the exact seven-record
catalog manifest SHA and 17→7 change are explicitly approved by the owner.

---

### Task 8: Strict standalone release and operational probes

**Files:**
- Modify: `next.config.mjs`
- Modify: `package.json`
- Modify: `package-lock.json` only if script/dependency metadata requires it
- Modify: `scripts/check-build.mjs`
- Modify: `scripts/run-next.mjs` so it remains development-only
- Create: `scripts/start-standalone.mjs`
- Create: `scripts/package-source.mjs`
- Create: `scripts/package-standalone.mjs`
- Create: `scripts/verify-standalone.mjs`
- Create: `scripts/verify-runtime.mjs`
- Create: `scripts/render-nginx-config.mjs`
- Create: `scripts/capture-acceptance.mjs`
- Create: `scripts/package-transfer.mjs`
- Create: `lib/runtime-config.mjs`
- Create: `lib/health.ts`
- Create: `lib/release-contract.ts`
- Create: `lib/feedback-storage.ts`
- Modify: `app/api/feedback/route.ts`
- Create: `app/api/health/live/route.ts`
- Create: `app/api/health/ready/route.ts`
- Modify: `lib/stage1-surface.ts`
- Create: `deploy/systemd/uketro@.service`
- Create: `deploy/nginx/uketro-site.conf.template`
- Modify: `.env.example`
- Delete: `prisma/seed.ts`
- Modify: `README.md`
- Modify: `docs/CONTENT-INVENTORY.md`
- Modify: `docs/DEPLOY.md`
- Modify: `docs/ADMIN-GUIDE.md`
- Create: `docs/ADMIN-GUIDE.pdf`
- Modify: `docs/INTEGRATIONS.md`
- Create: `tests/runtime-config.test.ts`
- Create: `tests/feedback-storage.test.ts`
- Create: `tests/health-routes.test.ts`
- Create: `tests/standalone-package.test.ts`
- Create: `tests/nginx-render.test.ts`
- Create: `tests/visual-smoke-contract.test.ts`
- Create: `tests/transfer-package.test.ts`
- Modify or create: `tests/dynamic-release-contract.test.ts`
- Create: `tests/production-release-contract.test.ts`

**Interfaces:**
- Consumes: schema, capability and security configuration from prior tasks.
- Produces: strict runtime config, `live` and `ready` probes, a checksummed
  exact-commit source/transfer packager for Task 9, verified standalone quality
  artifact and exact A/B deployment templates.

- [ ] **Step 1: Write RED runtime and release tests**

Prove production refuses non-PostgreSQL `DATABASE_URL`, missing/invalid
`APP_BASE_URL`, relative `UPLOAD_DIR`, `FEEDBACK_DIR`, `CACHE_DIR` or
`CATALOG_ASSET_DIR`, invalid
`HOSTNAME`/`PORT`, invalid production proxy mode, mismatched `RELEASE_ID` and
enabled out-of-scope feature.
SMTP is optional and does not make global readiness fail. Prove `live` does not
require DB/fs/config probes; `ready` reports DB/config/migration/storage failure
as sanitized 503. Prove packaged runtime contains `server.js`, `public` and
`.next/static` and excludes every `.env*`; the exact-source/transfer ZIP must
include the tracked required `.env.example` while excluding `.env` and every
other `.env.*`, demo seed, `TEST_USERS_LOCAL.txt`, uploads and embedded
credentials. Prove the Nginx
renderer accepts only an inventoried numeric loopback port, replaces every
template marker, writes a release-versioned candidate include and rejects
unresolved markers or a destination outside its explicit staging directory.
Prove the strict surface adds exact GET-only entries for `/api/health/live`
and `/api/health/ready`, rejects mutations to both, and leaves all other
unknown APIs closed. Prove active source/config/docs contain no `JWT_SECRET`,
Bearer/JWT requirement or enabled SBIS webhook response contract.

- [ ] **Step 2: Run RED**

Run: `npx tsx --test tests/runtime-config.test.ts tests/feedback-storage.test.ts tests/health-routes.test.ts tests/standalone-package.test.ts tests/nginx-render.test.ts tests/visual-smoke-contract.test.ts tests/transfer-package.test.ts tests/stage1-surface-contract.test.ts tests/dynamic-release-contract.test.ts tests/production-release-contract.test.ts`
Expected: FAIL because strict config/probes/packager are absent and build errors
are ignored.

- [ ] **Step 3: Make build strict and standalone**

`next.config.mjs` contains `output: "standalone"`, removes `ignoreBuildErrors`
and the `/uploads` rewrite. The `typecheck` script is exactly
`next typegen && tsc --noEmit --incremental false --pretty false`; fix only
diagnostics actually emitted. `package-standalone.mjs` copies `public` and
`.next/static`, `scripts/start-standalone.mjs` and
`scripts/verify-runtime.mjs` into a staging runtime; verifier writes a SHA-256
manifest and fails on forbidden content. `start-standalone.mjs` requires
validated `HOSTNAME` and `PORT`, calls the runtime verifier, and only then
starts the generated `server.js`, never `next start`.

`package-source.mjs` refuses a dirty tracked/untracked tree, archives exactly
`HEAD`, and emits a manifest that contains the full release commit plus the
bundle SHA-256; it never packages the mutable working directory directly.
`feedback-storage.ts` requires the validated external `FEEDBACK_DIR` in
production, appends newline-delimited records with restrictive permissions,
and never falls back to a release-local `data` directory. The route stores no
password/session/reset material and returns a sanitized receipt identifier.
Runtime config requires the versioned absolute read-only
`CATALOG_ASSET_DIR`; startup verification matches its committed manifest while
readiness verifies the expected revision/paths without re-hashing 168 MB on
every request.

Package scripts are:

```json
{
  "start": "node scripts/start-standalone.mjs",
  "package:source": "node scripts/package-source.mjs",
  "package:standalone": "node scripts/package-standalone.mjs",
  "typecheck": "next typegen && tsc --noEmit --incremental false --pretty false"
}
```

- [ ] **Step 4: Implement health probes**

- `/api/health/live`: process alive and release id; no dependency probe or
  secret/config dump.
- `/api/health/ready`: validated config, DB `SELECT 1`, canonical
  `20260824000100_stage1_auth_security` row with `finished_at IS NOT NULL`,
  `rolled_back_at IS NULL` and checksum equal to the committed migration, and
  read/write probes for upload, feedback and external Next cache roots. It
  returns no connection string, filesystem path or raw exception.

Extend the Task-1 surface table with GET-only live/ready entries. Nginx exposes
`live` with no secret fields for external monitoring but returns 404 for
external `ready`; the inactive-slot loopback smoke calls both directly.

- [ ] **Step 5: Write production templates and guides**

The template unit `deploy/systemd/uketro@.service` runs the `%i` slot as
`etro`, reads `/etc/uketro/uketro.env` plus
`/etc/uketro/slots/%i.env`, sets
`WorkingDirectory=/var/www/uketro-app/slots/%i`, executes
`ExecStartPre=/usr/bin/node scripts/verify-runtime.mjs` and
`ExecStart=/usr/bin/node scripts/start-standalone.mjs`, binds `127.0.0.1`,
uses `NoNewPrivileges=true` and `ProtectSystem=strict`, and grants write access
only to `/var/lib/uketro/uploads`, `/var/lib/uketro/data` and
`/var/cache/uketro`.
Slot links are `/var/www/uketro-app/slots/{blue,green}`. Each runtime links
`.next/cache` to `/var/cache/uketro/<release-id>`. Nginx include points at one
inventoried slot port, overwrites `X-Real-IP` and `X-Forwarded-For` with
`$remote_addr`, and never passes an incoming forwarding chain through. Static
rollback is a separately preserved config. The guide defines the exact
lifecycle: atomically repoint only the selected inactive slot to the new
runtime, start and smoke it, switch Nginx, then atomically update
`/var/www/uketro-app/current` to that selected slot after external success.
The other slot and the checksummed static configuration remain untouched.
The committed Nginx file is a complete placeholder site template, never a
guessed concrete port/certificate path. After Task 10 inventory,
`render-nginx-config.mjs` creates a release-versioned candidate site file from
the selected free port and inventoried certificate paths only below the unique
release staging root; unresolved placeholders or an output outside that root
are a hard failure. Root later installs the verified immutable file and checks
that source/destination SHA-256 match.
The site template serves only the verified versioned catalog asset directory
under the exact public prefix with immutable public cache headers; it exposes
no directory listing and maps no private `UPLOAD_DIR`.

Delete the destructive demo seed and `prisma:seed` script. Update all active
guides so production and release commands contain no `db push`, `migrate dev`
or seed invocation. Remove `JWT_SECRET` from `.env.example`, deployment docs
and runtime validation. `docs/INTEGRATIONS.md` states that disabled
SBIS/webhooks return unconditional 404. Keep one-time
`prisma:bootstrap-admin` distinct.

Render `docs/ADMIN-GUIDE.pdf` from the approved Markdown admin guide and verify
every page visually before commit; it is a contractual transfer artifact.
`capture-acceptance.mjs` uses `playwright-core` with an inventoried remote
Chromium binary under a non-root transient unit with systemd `LoadCredential`.
It preserves browser origin `https://uketro.ru`, intercepts only that origin to
the loopback candidate, blocks every other network origin, writes desktop/320px
evidence and never logs passwords or cookies.

- [ ] **Step 6: Run GREEN and complete offline quality gate**

Run in order:

```bash
npm test
npm run typecheck
npm run lint
npm run build
npm run package:standalone
node scripts/verify-standalone.mjs
```

Expected: all exit 0; build output has no type suppression; runtime manifest
passes. This Windows build is quality evidence only and is never
uploaded as the Linux runtime because Prisma, bcrypt and sharp contain native
binaries.

- [ ] **Step 7: Commit**

```bash
git add next.config.mjs package.json package-lock.json lib app/api/feedback/route.ts app/api/health scripts deploy .env.example prisma README.md docs tests
git commit -m "build: prepare strict standalone production release"
git status --short
```

Expected: commit succeeds and the last command prints nothing.

Task 8 is not P3 by itself: Task 9 still changes and commits release documents.
Do not package or upload the source bundle until Task 9 has committed and the
tree is clean. Deployable standalone is built later on Linux/Node 22 from that
checksummed exact-commit source bundle and clean lockfile.

---

### Task 9: Acceptance evidence and CLI handover refresh

**Files:**
- Modify: `HANDOVER.md`
- Modify: `docs/ACCEPTANCE-CHECKLIST.md`
- Create: `docs/PRODUCTION-RELEASE-EVIDENCE.md`
- Create: `docs/DB-DUMP-TEST-DATA.md`
- Modify: `docs/SDD-PROGRESS-SNAPSHOT.md`

**Interfaces:**
- Consumes: verified commit SHA and command outputs; artifact fields remain
  `NOT_RUN` until the post-commit packaging step.
- Produces: self-contained recovery and transfer package for another CLI LLM.
- Produces after its own commit: the exact clean-HEAD source bundle and
  commit-bound external SHA-256 manifest plus a verified Git-history bundle
  consumed by Task 10/another CLI LLM.

- [ ] **Step 1: Record exact evidence**

Include branch, HEAD, base, clean/dirty state, tests counts, typecheck/lint/build
exit codes, migration names, feature-flag state and known external blockers.
Before Step 5, artifact path/SHA-256 is explicitly `NOT_RUN`; do not create a
self-referential evidence commit. Distinguish `VERIFIED`, `BLOCKED_EXTERNAL`
and `NOT_RUN`.
Correct `docs/ACCEPTANCE-CHECKLIST.md`: ADMIN-GUIDE.pdf, a source ZIP with
verified history, restored test-data dump, `.env.example` and Deploy Guide are
unconditional TЗ §7 deliverables. Record the missing written stage-boundary/
EMPLOYEE-without-Helpdesk protocol as `BLOCKED_EXTERNAL` for the final Act, not
as a blocker to the authorized intermediate technical publication.

- [ ] **Step 2: Document test-data dump procedure**

The procedure does not run a seed or touch a local database. It records
`NOT_RUN` until Task 10 has inventoried the server and can create a separately
named non-production acceptance database and role. Acceptance ADMIN, TENANT
and EMPLOYEE accounts exist only in that database, are created through
bootstrap/admin interfaces with strong credentials stored in the external
local test-user file, and are never copied to production. After acceptance,
run `pg_dump --format=custom`, restore into another disposable server database,
verify schema/counts, and store the dump outside Git with a checksum before
removing the disposable restore database. Do not invent business documents,
requests or personal data.

- [ ] **Step 3: Refresh handover stop point**

Point to the SDD ledger, exact next command, remote changes not yet made, and
the static rollback invariant. Keep `CLAUDE.md` as the short trigger pointer.
The ignored `.superpowers/sdd/**` ledger is controller-local and never the sole
recovery source: copy its current task/commit/review status into committed
`docs/SDD-PROGRESS-SNAPSHOT.md` and `HANDOVER.md` at every stop gate or early
safe stop.

- [ ] **Step 4: Verify transfer documents and commit**

Run: `rg -n "T[B]D|T[O]DO|password:|pass:|DATABASE_URL=" HANDOVER.md CLAUDE.md docs/PRODUCTION-RELEASE-EVIDENCE.md docs/DB-DUMP-TEST-DATA.md`
Expected: no placeholder or embedded secret.
Commit:

```bash
git add HANDOVER.md CLAUDE.md docs
git commit -m "docs: prepare stage one release handover"
```

- [ ] **Step 5: Create the exact-commit source artifact and close P3**

Require `git status --porcelain --untracked-files=all` to be empty apart from
the ignored plan-specific SDD workspace. Capture the full `git rev-parse HEAD`,
run the final whole-branch review, and rerun the complete Task 8 quality gate.
Then run `npm run package:source -- --output <external-release-artifact-dir>`.
The packager must archive exactly that HEAD, not the mutable filesystem. It
writes a sibling external manifest containing `sourceCommit` and the source
bundle SHA-256; the hash is not embedded into the bundle it hashes. Create a
Git-history bundle in the same external directory with
`git bundle create <path> release/uketro-stage1-prod-20260824`, including the
accepted release branch and all reachable ancestors without unrelated rejected
refs. Run `git bundle verify`, clone the bundle into a temporary clean
directory, require cloned HEAD/tree equality with `sourceCommit`/expanded
source, run the reachable-history secret scan, and record SHA-256. A secret
finding stops transfer; history is not rewritten without separate owner
authorization. Run `package-production-catalog-assets.mjs` against the explicit
Jhon public-assets source root; require the committed 85-file manifest/tree
hashes and emit a sibling external asset bundle plus SHA-256. Verify all
external artifacts for runtime env files (`.env`/`.env.*` except the required
tracked `.env.example` in source), test users, seed payload, credentials and
unexpected files. Artifacts and manifests stay outside Git. Any mismatch
invalidates P3 and requires a new commit, full gate and regenerated artifacts.

Use `package-transfer.mjs` to create the contractual
`uketro-source-<sourceCommit>.zip` containing expanded `source/`,
`history/uketro-history.bundle` and `MANIFEST.sha256`. The ZIP includes the
tracked `.env.example` but excludes `.env`, every other `.env.*`,
`TEST_USERS_LOCAL.txt`, credentials, `.next`, `node_modules` and uploads; its
own SHA-256 is external. Adjacent source/history files are not a substitute for
this single source-with-history ZIP.

Task 10 may update and commit production evidence after deployment as a
distinct `evidenceCommit`; it must preserve the immutable `sourceCommit` and
external artifact SHA-256 instead of pretending both commits are identical.

**Stop gate P3:** the final whole-branch review is clean; tests, typecheck,
lint, build and Windows standalone verification pass on the same clean HEAD;
the exact-commit source/checksum, verified scoped Git-history bundle,
source-with-history ZIP and catalog-assets bundle are generated after the last
source commit. Otherwise do not access production.

---

### Task 10: Remote inventory, inactive-slot deployment and atomic publication

**Files changed on server only after P3:**
- Build staging release: `/var/www/uketro-app/staging/<release-id>.<nonce>`
- Atomically publish immutable release: `/var/www/uketro-app/releases/<release-id>`
- Create/update symlinks: `/var/www/uketro-app/slots/{blue,green}` and
  `/var/www/uketro-app/current`
- Create persistent root: `/var/lib/uketro/uploads`
- Create persistent feedback root: `/var/lib/uketro/data`
- Atomically publish verified read-only catalog assets:
  `/var/lib/uketro/catalog-assets/20260824`
- Create release cache: `/var/cache/uketro/<release-id>`
- Create protected env: `/etc/uketro/uketro.env`
- Create then delete one-time acceptance/bootstrap env files under
  `/run/uketro/<release-id>/`
- Install slot unit from: `deploy/systemd/uketro@.service`
- Render candidate from `deploy/nginx/uketro-site.conf.template` inside release
  staging, then install the hash-identical immutable file to
  `/etc/nginx/sites-available/uketro-<release-id>.conf`; update only the
  inventoried enabled-site symlink after validation
- Update local evidence: `docs/PRODUCTION-RELEASE-EVIDENCE.md`, `HANDOVER.md`

**Interfaces:**
- Consumes: immutable artifact SHA-256 and committed Prisma migration.
- Produces: live production first-stage cabinet with verified static rollback.

- [ ] **Step 1: Run read-only inventory before choosing resources**

```bash
hostnamectl
id
uname -a
free -h
df -hT
node --version
npm --version
nginx -V
nginx -T
ss -H -ltnp
pg_lsclusters
sudo -u postgres psql -Atqc 'select datname from pg_database order by 1'
sudo -u postgres psql -Atqc 'select rolname from pg_roles order by 1'
systemctl list-units --type=service
command -v chromium
command -v chromium-browser
command -v google-chrome
readlink -f /var/www/uketro/current
readlink -f /var/www/uketro-app/current
readlink -f /var/www/uketro-app/slots/blue
readlink -f /var/www/uketro-app/slots/green
find /var/www/uketro-app/releases -mindepth 1 -maxdepth 1 -type d -printf '%f\n'
```

Record occupied ports, PostgreSQL clusters/roles/databases, current Nginx
config, its enabled symlink and resolved static document root, certificates,
releases, service state, uploads, data/cache roots and backups. Missing new-app
paths are acceptable before creation; do not reinterpret them as the current
static root. Record whether a remote Chromium binary and enough disk/RAM exist
for loopback-only visual capture. If no browser exists, review the distro
package-manager simulation and capacity before installing its packaged
Chromium; do not open a local tunnel/listener. Do not create anything until the
inventory is reviewed.

- [ ] **Step 2: Back up recoverable state**

Save current Nginx configuration and symlink target. If PostgreSQL production
state exists, run a timestamped custom-format `pg_dump`; archive persistent
uploads. Verify every backup exists and has non-zero size.

- [ ] **Step 3: Create isolated runtime identity and database**

Use dedicated runtime Linux user `etro` and separate no-login build identity
`etro-build`; the build identity receives no production env/database access.
Create two names/roles proven absent in
inventory: one isolated production database and one separately named temporary
non-production acceptance database. Each gets a different cryptographically
random password and least-privilege role; neither reuses another project's
database, role, cluster, container or port. Protect the production config at
`/etc/uketro/uketro.env` (`root:etro`, `0640`) and per-slot env files under
`/etc/uketro/slots/{blue,green}.env`. Acceptance/bootstrap secrets live only in
`/run/uketro/<release-id>/` on tmpfs as `root:root 0600` and never in release
files, shell history or logs.

Immediately after creating each empty isolated database and before its first
migration, create a custom-format baseline `pg_dump`, verify non-zero size and
record SHA-256. These pre-migration backups are mandatory even when no earlier
application database existed. Record separate production/acceptance names and
checksums without recording passwords.

- [ ] **Step 4: Verify source bundle and build on matching Linux**

Compare the uploaded source-bundle, catalog-asset-bundle SHA-256 and
`sourceCommit` with the external P3 manifests. Extract catalog assets first to
an exact resolved `/var/lib/uketro/catalog-assets/.staging-20260824-<nonce>`,
verify all 85 paths/hashes/bytes and denylisted absence, set `root:root`
read-only modes, and atomically rename to the versioned final directory. Never
modify an existing versioned asset directory in place.

Unpack source only into a unique
`/var/www/uketro-app/staging/<release-id>.<nonce>/source`, and verify it has no
runtime env (`.env`/`.env.*` except tracked `.env.example`), test-user or seed
payload. A dedicated unprivileged, non-runtime `etro-build`
user owns only this staging tree and `/var/cache/uketro-build`; dependency
lifecycle scripts never run as root or as the production `etro` identity. Run
the Linux Node 22 gate in a hardened transient unit with those exact writable
paths and the committed lockfile:

```bash
npm ci --no-audit --no-fund
npm run prisma:generate
npm test
npm run typecheck
npm run lint
npm run build
npm run package:standalone
node scripts/verify-standalone.mjs
```

Using the port and certificate paths already captured by inventory, run
`render-nginx-config.mjs` as `etro-build` with its output constrained to
`<release-staging>/nginx/uketro-site.conf`; verify it contains no unresolved
marker and record its SHA-256. Re-run `ss` before starting the slot; if the port
is no longer free, abandon this staged candidate and create a new release/port
instead of mutating a published release.

Copy the verified standalone result to the staging `runtime` directory. Create
`/var/cache/uketro/<release-id>` and link `runtime/.next/cache` to it. Verify
the runtime manifest again after the copy; set release source/runtime ownership
to `root:root`, directories `0555`, verified executable files `0555` and other
regular files `0444` (equivalently remove all write bits without removing
required execute bits), preserving only the cache symlink to the external
writable root. Prove `sudo -u etro test ! -w`
for `server.js`, starter, manifest and release directories. Atomically rename
the fully verified staging directory to
`/var/www/uketro-app/releases/<release-id>`; never edit it afterward. On any
failure remove only the resolved staging directory, never a release/current
path. Never upload or run the Windows-built native artifact.

- [ ] **Step 5: Migrate isolated databases, import approved catalog and bootstrap**

Run checked-in npm scripts/local binaries from the immutable release source via
transient `systemd-run --wait --collect --uid=etro` units. Pass configuration
only with repeated `--property=EnvironmentFile=<absolute-protected-file>`:
production uses `/etc/uketro/uketro.env`; acceptance and bootstrap credentials
use exact `root:root 0600` files below `/run/uketro/<release-id>/`. Never source
an env file into an interactive shell and never put a password in argv/history.

For both acceptance and production databases run only:

```bash
npm run prisma:migrate:deploy
./node_modules/.bin/prisma migrate status --schema prisma/schema.prisma
```

On production, run the committed idempotent
`npm run catalog:import:production` against the owner-approved catalog manifest
from Task 7, then execute its exact count/content/denylist verification. This is
an explicit authoritative-data import, not demo seed. Missing or unreconciled
catalog evidence stops P4; never switch an empty or inferred catalog live.

Bootstrap an acceptance ADMIN in the acceptance database. Bootstrap exactly
one owner-approved operational ADMIN in production; do not invent a test
identity or create TENANT/EMPLOYEE test accounts there. Both commands enforce
the Task-4 policy and write `USER_CREATED`. Immediately after each successful
bootstrap, unlink its one-time `/run/uketro/<release-id>/*.env`, verify it is
absent, clear the transient unit, and scan journal/process output for secret
leakage without printing secret values. Preserve only the production runtime
env, which never contains the bootstrap password. If the operational ADMIN
identity has not been approved, stop at P4 with static production live.

Do not run `db push`, `migrate dev` or any seed.

- [ ] **Step 6: Verify the non-production acceptance instance, then start the production candidate**

Select a port proven free by current `ss`, bind only `127.0.0.1`, atomically
point only the selected inactive `/var/www/uketro-app/slots/{blue|green}`
symlink at the immutable runtime, and initially configure that slot with the
temporary acceptance database env. Leave the other slot and
`/var/www/uketro-app/current` unchanged. Start the matching systemd instance
and verify logs plus direct loopback `/api/health/live` and
`/api/health/ready`.

Through the acceptance ADMIN, create strong TENANT and EMPLOYEE accounts in
the acceptance database only. Store acceptance credentials only in
`D:\Терре\САЙТ УК ЭТРО\TEST_USERS_LOCAL.txt`; never in Git, artifacts, command
arguments, remote logs or production. Run the full role/security/zero-state
smoke and remote visual capture described in Step 7. Then create a custom dump,
restore-test it into another separately named disposable database, verify
schema/counts/roles, copy the checksummed dump to the external handover archive,
and remove the disposable restore database.

Stop the slot, replace only its env file with the production DB/runtime config,
prove no acceptance/bootstrap password remains under `/run` or the slot env,
and restart it on the same inventoried loopback port. Verify both health probes,
the operational ADMIN login, anonymous public pages and exact production
catalog reconciliation. Acceptance identities are never copied to production.

- [ ] **Step 7: Run split acceptance and production candidate smoke**

Against the acceptance DB instance verify ADMIN, TENANT and EMPLOYEE success;
LANDLORD/LEAD denial; logout/revocation; foreign/missing Origin rejection;
exact login/reset rate limits; SMTP-absent state; disabled route/API behavior;
and guessed private-file denial. Against the restarted production candidate
verify the owner-approved ADMIN, anonymous public pages, exact approved catalog
IDs/counts/content and all denylisted addresses/IDs absent. Never print cookie,
password or reset-token values.

Run `scripts/capture-acceptance.mjs` in a transient non-root capture unit with
systemd `LoadCredential` from the root-only tmpfs file; the script reads only
`$CREDENTIALS_DIRECTORY`, and the source secret is removed immediately after
the unit. Chromium keeps browser origin `https://uketro.ru`; Playwright
intercepts only that origin and fulfills it from the loopback candidate while
blocking every other network origin. Thus Secure-cookie/origin behavior remains
production-equivalent without DNS switch, SSH tunnel or local listener. It
captures desktop and 320px screenshots of `/`, `/login` and each acceptance
role landing page into an external evidence directory and never logs secrets.
If a safe remote headless browser is unavailable or visual assertions fail,
P4 stops and static production remains live.

- [ ] **Step 8: Stage, validate and atomically switch Nginx**

Take the already rendered immutable
`/var/www/uketro-app/releases/<release-id>/nginx/uketro-site.conf`. Recheck its
recorded hash, install it as `root:root 0644` at
`/etc/nginx/sites-available/uketro-<release-id>.conf`, and require the installed
SHA-256 to equal the immutable source. Run the unresolved-marker scan again.
Preserve the exact enabled-site symlink path, its old link text
and resolved static target. Atomically repoint that same enabled-site symlink
to the versioned candidate while the old Nginx workers keep serving static,
then run `nginx -t`. If validation fails, restore the exact prior symlink (or
remove the new one if none existed), read it back, and do not reload. Only a
validated candidate may be reloaded.

After reload run external HTTPS smoke for `/`, `/login`, authenticated
dashboard, disabled routes, public `live`, externally denied `ready`, headers
and certificate.
Only after that smoke succeeds, atomically point
`/var/www/uketro-app/current` at the promoted slot and record the previous and
new link targets.

- [ ] **Step 9: Prove rollback and finalize evidence**

Keep checksummed copies of the exact previously enabled static Nginx file,
symlink and resolved document root. Verify the documented rollback sequence:
restore the static enabled-site symlink and restore the previous
`/var/www/uketro-app/current` target (or remove `current` if it did not exist),
read both back, run `nginx -t`, reload and external static smoke; never reverse
the database migration automatically. Because the requested final state is the
dynamic Stage-1 release, immediately re-stage the already validated candidate,
run `nginx -t`, reload and repeat the external dynamic smoke. Keep `current` at
its previous/absent rollback state until re-promotion succeeds; only then
atomically repoint it to the promoted slot and read it back. If re-promotion
fails, leave static active with the truthful previous/absent `current` state and
stop. After acceptance create a custom-format
database dump, restore-test it into a separately named disposable server DB,
store it outside Git with SHA-256, and then update evidence and `HANDOVER.md`
with immutable `sourceCommit`, later `evidenceCommit`, exact live release,
slot/port, service, checksums, backup locations and residual external SMTP
blocker. Commit only sanitized evidence. After the verified acceptance dump is
copied to the external handover archive, remove the temporary acceptance
database/role and every `/run/uketro/<release-id>` secret file; verify absence
without deleting the production DB or evidence dump.

After the sanitized `evidenceCommit`, rebuild the final contractual transfer
ZIP under `D:\Терре\САЙТ УК ЭТРО\arhive_240826` with the exact deployed
`sourceCommit` tree, scoped verified Git bundle including the later evidence
commit where reachable, checked catalog-assets bundle, restored-and-verified
acceptance DB dump, `.env.example`, Deploy Guide, ADMIN-GUIDE.pdf, HANDOVER and
external checksums. Record both commits in its manifest. Never include
`TEST_USERS_LOCAL.txt`, passwords, cookies, reset tokens or production env.
Verify ZIP SHA-256 and a clean extraction/readback before declaring transfer
complete.

**Stop gate P4/P5:** any failed inventory assumption, backup, migration,
health, auth/RBAC/IDOR/CSRF, `nginx -t` or external smoke prevents or reverses
the switch. Static production remains the authoritative fallback.

## Final verification matrix

Before declaring completion, every row must have current evidence:

| Area | Required evidence |
|---|---|
| Scope | capability test table covers every disabled page and route |
| Auth | bcrypt-only, no token JSON/Bearer/localStorage, cookie flags verified |
| Sessions | revoke current/all and deactivation behavior verified |
| Security | origin, durable rate limits and audit tests pass |
| Roles | ADMIN/TENANT/EMPLOYEE success; LANDLORD/LEAD denial |
| Recovery | SMTP absent 503; configured path generic 202; token single-use |
| Data | committed additive migration; migrate status current |
| Files | guessed/direct URL denied; persistent private root outside release |
| Content | identity/phone/address/hero correct; exact approved 7/7/85 catalog and totals; demo/Praktik/Dzerzhinskogo absent |
| Quality | test, typecheck, lint and build exit 0 without suppression |
| Artifact | immutable standalone, exact source ZIP with scoped verified history, catalog-assets bundle and SHA-256 manifests verified |
| Production | inactive-slot and external smoke pass; static rollback retained |
| Transfer | final source-with-history ZIP; restored test-data dump; `.env.example`; Deploy Guide; visually verified ADMIN-GUIDE.pdf; HANDOVER/evidence/checksums |
| Contract | Stage-1/limited-EMPLOYEE written protocol recorded, or final Act status explicitly `BLOCKED_EXTERNAL` |
