import assert from "node:assert/strict"
import test from "node:test"
import { NextRequest } from "next/server"
import { createPasswordResetRequestHandler } from "../app/api/auth/password-reset/request/route"
import { createPasswordResetConfirmHandler } from "../app/api/auth/password-reset/confirm/route"
import { createProxy } from "../proxy"
import { createMemoryRateLimitRepository } from "../lib/security/rate-limit-repository"
import { makeRateLimiter, RATE_LIMITS } from "../lib/security/request-security"

const genericAcceptedBody = { accepted: true }

async function withEnv(values: Record<string, string | undefined>, run: () => Promise<void>) {
  const previous: Record<string, string | undefined> = {}
  for (const [key, value] of Object.entries(values)) {
    previous[key] = process.env[key]
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  try {
    await run()
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

function originRequest(path: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}) {
  return new NextRequest(`https://uketro.ru${path}`, {
    method: init.method ?? "POST",
    headers: {
      origin: "https://uketro.ru",
      "content-type": "application/json",
      ...init.headers,
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  })
}

test("reset limits run before lookup or token creation", async () => {
  await withEnv({ APP_BASE_URL: "https://uketro.ru" }, async () => {
    const lookups: string[] = []
    const creates: string[] = []

    async function assertResetBoundary(input: {
      scope: "reset-email" | "reset-ip"
      allowed: number
      denied: number
    }) {
      lookups.length = 0
      creates.length = 0
      const limiter = makeRateLimiter({ repository: createMemoryRateLimitRepository() })
      const POST = createPasswordResetRequestHandler({
        consumeRateLimit: (payload) => limiter.consumeRateLimit(payload),
        isSmtpConfigured: () => true,
        async requestPasswordReset(email) {
          lookups.push(email)
          creates.push(email)
          return { ok: true, code: "ACCEPTED" }
        },
        env: process.env,
      })

      const body =
        input.scope === "reset-email"
          ? { email: "tenant@example.ru" }
          : { email: `user-${Math.random()}@example.ru` }

      for (let i = 0; i < input.allowed; i += 1) {
        const response = await POST(
          originRequest("/api/auth/password-reset/request", {
            body: input.scope === "reset-ip" ? { email: `user-${i}@example.ru` } : body,
          }),
        )
        assert.equal(response.status, 202, `allowed ${i}`)
      }

      const denied = await POST(originRequest("/api/auth/password-reset/request", { body }))
      assert.equal(denied.status, 429)
      assert.equal(denied.headers.get("retry-after") !== null, true)
      assert.equal(denied.headers.get("cache-control"), "no-store")
      assert.equal(denied.headers.get("referrer-policy"), "no-referrer")
      assert.equal(lookups.length, input.allowed)
      assert.equal(creates.length, input.allowed)
    }

    await assertResetBoundary({ scope: "reset-email", allowed: 3, denied: 4 })
    await assertResetBoundary({ scope: "reset-ip", allowed: 10, denied: 11 })
  })
})

test("SMTP absence returns 503 before any account lookup", async () => {
  await withEnv({ APP_BASE_URL: "https://uketro.ru" }, async () => {
    let lookedUp = false
    const limiter = makeRateLimiter({ repository: createMemoryRateLimitRepository() })
    const POST = createPasswordResetRequestHandler({
      consumeRateLimit: (payload) => limiter.consumeRateLimit(payload),
      isSmtpConfigured: () => false,
      async requestPasswordReset() {
        lookedUp = true
        throw new Error("must not run")
      },
      env: process.env,
    })
    const response = await POST(
      originRequest("/api/auth/password-reset/request", { body: { email: "tenant@example.ru" } }),
    )
    assert.equal(response.status, 503)
    assert.deepEqual(await response.json(), { error: "SMTP_NOT_CONFIGURED" })
    assert.equal(lookedUp, false)
  })
})

test("configured SMTP returns one accepted response for known and missing emails", async () => {
  await withEnv({ APP_BASE_URL: "https://uketro.ru" }, async () => {
    const limiter = makeRateLimiter({ repository: createMemoryRateLimitRepository() })
    const POST = createPasswordResetRequestHandler({
      consumeRateLimit: (payload) => limiter.consumeRateLimit(payload),
      isSmtpConfigured: () => true,
      async requestPasswordReset() {
        return { ok: true, code: "ACCEPTED" }
      },
      env: process.env,
    })
    const known = await POST(
      originRequest("/api/auth/password-reset/request", { body: { email: "tenant@example.ru" } }),
    )
    const missing = await POST(
      originRequest("/api/auth/password-reset/request", { body: { email: "missing@example.ru" } }),
    )
    assert.equal(known.status, 202)
    assert.equal(missing.status, 202)
    assert.deepEqual(await known.json(), genericAcceptedBody)
    assert.deepEqual(await missing.json(), genericAcceptedBody)
    assert.equal(known.headers.get("cache-control"), "no-store")
    assert.equal(known.headers.get("referrer-policy"), "no-referrer")
  })
})

test("confirm accepts token only from JSON body and hides token failure reason", async () => {
  await withEnv({ APP_BASE_URL: "https://uketro.ru" }, async () => {
    const seen: Array<{ token?: string; password?: string }> = []
    const POST = createPasswordResetConfirmHandler({
      async confirmPasswordReset(token, password) {
        seen.push({ token, password })
        if (token !== "valid-token" || password.length < 12) {
          throw new Error("INVALID_RESET")
        }
      },
      env: process.env,
    })

    const queryAttempt = await POST(
      new NextRequest("https://uketro.ru/api/auth/password-reset/confirm?token=valid-token", {
        method: "POST",
        headers: { origin: "https://uketro.ru", "content-type": "application/json" },
        body: JSON.stringify({ password: "new-strong-password" }),
      }),
    )
    assert.equal(queryAttempt.status, 400)
    assert.deepEqual(await queryAttempt.json(), { error: "RESET_INVALID" })
    assert.equal(seen.length, 0)

    const badToken = await POST(
      originRequest("/api/auth/password-reset/confirm", {
        body: { token: "missing-token", password: "new-strong-password" },
      }),
    )
    const expired = await POST(
      originRequest("/api/auth/password-reset/confirm", {
        body: { token: "expired-token", password: "new-strong-password" },
      }),
    )
    assert.equal(badToken.status, 400)
    assert.equal(expired.status, 400)
    assert.deepEqual(await badToken.json(), { error: "RESET_INVALID" })
    assert.deepEqual(await expired.json(), { error: "RESET_INVALID" })

    const ok = await POST(
      originRequest("/api/auth/password-reset/confirm", {
        body: { token: "valid-token", password: "new-strong-password" },
      }),
    )
    assert.equal(ok.status, 200)
    assert.equal(ok.headers.get("cache-control"), "no-store")
    assert.equal(ok.headers.get("referrer-policy"), "no-referrer")
    assert.equal(seen[2]?.token, "valid-token")
  })
})

test("proxy sets no-store and no-referrer on reset surfaces", async () => {
  await withEnv({ APP_BASE_URL: "https://uketro.ru" }, async () => {
    const proxy = createProxy({
      async readSession() {
        return null
      },
      env: process.env,
    })
    const page = await proxy(new NextRequest("https://uketro.ru/reset-password"))
    assert.equal(page.headers.get("cache-control"), "no-store")
    assert.equal(page.headers.get("referrer-policy"), "no-referrer")

    const requestApi = await proxy(
      originRequest("/api/auth/password-reset/request", { body: { email: "tenant@example.ru" } }),
    )
    assert.equal(requestApi.headers.get("cache-control"), "no-store")
    assert.equal(requestApi.headers.get("referrer-policy"), "no-referrer")
    assert.notEqual(requestApi.status, 404)
  })
})

test("RATE_LIMITS expose the exact reset buckets", () => {
  assert.deepEqual(RATE_LIMITS.resetEmail, { scope: "reset-email", limit: 3, windowSeconds: 60 * 60 })
  assert.deepEqual(RATE_LIMITS.resetIp, { scope: "reset-ip", limit: 10, windowSeconds: 60 * 60 })
})
