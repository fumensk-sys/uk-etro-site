import assert from "node:assert/strict"
import test from "node:test"
import { createHash, randomBytes } from "node:crypto"
import { NextRequest } from "next/server"
import { comparePassword, authenticate } from "../lib/auth"
import {
  makeSessionService,
  SESSION_COOKIE_NAME,
  type SessionRecord,
  type SessionRepository,
  type SessionUser,
} from "../lib/auth/session-service"
import { createLoginHandler } from "../lib/auth/login-route"
import { createMemoryRateLimitRepository } from "../lib/security/rate-limit-repository"
import { makeRateLimiter } from "../lib/security/request-security"

class MemorySessionRepository implements SessionRepository {
  rows: SessionRecord[] = []
  users = new Map<string, SessionUser>()

  async createSession(row: SessionRecord) {
    this.rows.push({ ...row })
  }

  async findSessionByTokenHash(tokenHash: string) {
    return this.rows.find((row) => row.tokenHash === tokenHash) ?? null
  }

  async findUserById(userId: string) {
    return this.users.get(userId) ?? null
  }

  async revokeSession(sessionId: string, revokedAt: Date) {
    const row = this.rows.find((item) => item.id === sessionId)
    if (row) row.revokedAt = revokedAt
  }

  async revokeAllUserSessions(userId: string, revokedAt: Date) {
    for (const row of this.rows) {
      if (row.userId === userId && !row.revokedAt) row.revokedAt = revokedAt
    }
  }

  async incrementSessionVersion(userId: string) {
    const user = this.users.get(userId)
    if (!user) return 0
    user.sessionVersion += 1
    return user.sessionVersion
  }
}

function sha256(value: string) {
  return createHash("sha256").update(value).digest("hex")
}

test("plaintext stored password never authenticates", async () => {
  assert.equal(await comparePassword("legacy-password", "legacy-password"), false)
})

test("missing, inactive and unsupported users still perform one bcrypt compare", async () => {
  const suppliedPassword = "supplied-password"
  const passwordVerifier = {
    compareCalls: 0,
    reset() {
      this.compareCalls = 0
    },
    async compare() {
      this.compareCalls += 1
      return false
    },
  }

  const lookups = [
    { user: null },
    {
      user: {
        id: "inactive-1",
        password: "$2b$10$LENBF8.DZX9LPpVYQ/ZMj.s9zj4a8Ii5m681EHGyTBxbJulDgwqKG",
        isActive: false,
        role: "TENANT" as const,
        sessionVersion: 1,
      },
    },
    {
      user: {
        id: "landlord-1",
        password: "$2b$10$LENBF8.DZX9LPpVYQ/ZMj.s9zj4a8Ii5m681EHGyTBxbJulDgwqKG",
        isActive: true,
        role: "LANDLORD" as const,
        sessionVersion: 1,
      },
    },
  ]

  for (const lookup of lookups) {
    passwordVerifier.reset()
    assert.equal(await authenticate(lookup, suppliedPassword, passwordVerifier), null)
    assert.equal(passwordVerifier.compareCalls, 1)
  }
})

test("database stores only a hash of the opaque cookie", async () => {
  const repository = new MemorySessionRepository()
  repository.users.set("user-1", {
    id: "user-1",
    role: "ADMIN",
    isActive: true,
    sessionVersion: 1,
  })
  const cookieValue = "opaque-session-token"
  const service = makeSessionService({
    repository,
    randomToken: () => cookieValue,
    clock: () => new Date("2026-08-24T00:00:00.000Z"),
  })

  const session = await service.createUserSession({
    userId: "user-1",
    role: "ADMIN",
    sessionVersion: 1,
    ipAddress: null,
    userAgent: null,
  })

  assert.equal(session.cookieValue, cookieValue)
  assert.notEqual(repository.rows[0]?.tokenHash, session.cookieValue)
  assert.equal(repository.rows[0]?.tokenHash, sha256(cookieValue))
  assert.equal(repository.rows[0]?.tokenHash.length, 64)
})

test("authorization bearer cannot authenticate", async () => {
  const repository = new MemorySessionRepository()
  const service = makeSessionService({ repository })
  const request = new NextRequest("http://localhost/admin", {
    headers: { authorization: "Bearer totally-a-jwt" },
  })
  assert.equal(await service.readSessionFromRequest(request), null)
})

test("revoked session cannot authenticate", async () => {
  const repository = new MemorySessionRepository()
  repository.users.set("user-1", {
    id: "user-1",
    role: "TENANT",
    isActive: true,
    sessionVersion: 1,
  })
  const cookieValue = randomBytes(32).toString("base64url")
  const service = makeSessionService({
    repository,
    randomToken: () => cookieValue,
  })
  const created = await service.createUserSession({
    userId: "user-1",
    role: "TENANT",
    sessionVersion: 1,
    ipAddress: null,
    userAgent: null,
  })
  const requestWithCookie = new NextRequest("http://localhost/dashboard", {
    headers: { cookie: `${SESSION_COOKIE_NAME}=${created.cookieValue}` },
  })
  assert.ok(await service.readSessionFromRequest(requestWithCookie))
  await service.revokeSession(created.sessionId)
  assert.equal(await service.readSessionFromRequest(requestWithCookie), null)
})

test("login response never exposes a token", async () => {
  const repository = new MemorySessionRepository()
  const passwordHash = "$2b$10$LENBF8.DZX9LPpVYQ/ZMj.s9zj4a8Ii5m681EHGyTBxbJulDgwqKG"
  const user = {
    id: "admin-1",
    email: "admin@uketro.ru",
    password: passwordHash,
    firstName: "Админ",
    lastName: "Этро",
    role: "ADMIN" as const,
    isActive: true,
    sessionVersion: 1,
  }
  const service = makeSessionService({
    repository,
    randomToken: () => "login-session-token",
  })
  repository.users.set(user.id, user)

  const limiter = makeRateLimiter({
    repository: createMemoryRateLimitRepository(),
  })
  const POST = createLoginHandler({
    findUserByEmail: async (email) => (email === user.email ? user : null),
    createUserSession: (input) => service.createUserSession(input),
    consumeRateLimit: (input) => limiter.consumeRateLimit(input),
    async writeSecurityAudit() {},
  })

  const previousBase = process.env.APP_BASE_URL
  process.env.APP_BASE_URL = "https://uketro.ru"
  const response = await POST(
    new NextRequest("https://uketro.ru/api/auth/login", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://uketro.ru",
      },
      body: JSON.stringify({ email: user.email, password: "uketro-dummy-password" }),
    }),
  )
  if (previousBase === undefined) delete process.env.APP_BASE_URL
  else process.env.APP_BASE_URL = previousBase

  const body = await response.json()
  assert.equal(response.status, 200)
  assert.equal("token" in body, false)
  const setCookie = response.headers.get("set-cookie") ?? ""
  assert.match(setCookie, /uketro_session=/)
  assert.match(setCookie, /HttpOnly/i)
  assert.doesNotMatch(setCookie, /auth_token=/)
})

test("login returns to the page from ?next= only when it is this site's page for the role", async () => {
  const repository = new MemorySessionRepository()
  const user = {
    id: "tenant-1",
    email: "tenant@uketro.ru",
    password: "$2b$10$LENBF8.DZX9LPpVYQ/ZMj.s9zj4a8Ii5m681EHGyTBxbJulDgwqKG",
    firstName: "Арендатор",
    lastName: "Этро",
    role: "TENANT" as const,
    isActive: true,
    sessionVersion: 1,
  }
  repository.users.set(user.id, user)
  const service = makeSessionService({ repository, randomToken: () => "next-session-token" })
  const limiter = makeRateLimiter({ repository: createMemoryRateLimitRepository() })
  const POST = createLoginHandler({
    findUserByEmail: async (email) => (email === user.email ? user : null),
    createUserSession: (input) => service.createUserSession(input),
    consumeRateLimit: (input) => limiter.consumeRateLimit(input),
    async writeSecurityAudit() {},
    env: { ...process.env, APP_BASE_URL: "https://uketro.ru", UKETRO_FEATURE_HELPDESK: "true" },
  })
  const login = async (next?: string) => {
    const response = await POST(
      new NextRequest("https://uketro.ru/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "https://uketro.ru" },
        body: JSON.stringify({ email: user.email, password: "uketro-dummy-password", next }),
      }),
    )
    assert.equal(response.status, 200)
    return ((await response.json()) as { redirectTo: string }).redirectTo
  }

  assert.equal(await login("/dashboard/requests/r1"), "/dashboard/requests/r1")
  assert.equal(await login("https://evil.example/dashboard"), "/dashboard")
  assert.equal(await login("/admin/users"), "/dashboard")
  assert.equal(await login(), "/dashboard")
})
