import assert from "node:assert/strict"
import { test } from "node:test"
import { NextRequest } from "next/server"
import { createProxy } from "../proxy"

test("notFound APIs return FEATURE_DISABLED before session lookup", async () => {
  const proxy = createProxy({
    async readSession() {
      throw new Error("session lookup must not run for notFound")
    },
  })
  const response = await proxy(
    new NextRequest("http://localhost/api/documents/upload", { method: "POST" }),
  )
  assert.equal(response.status, 404)
  assert.equal(response.headers.get("cache-control"), "no-store")
  const body = await response.json()
  assert.equal(body.error, "FEATURE_DISABLED")
})

test("authorization bearer cannot open a protected page", async () => {
  const previousBase = process.env.APP_BASE_URL
  process.env.APP_BASE_URL = "https://uketro.ru"
  const proxy = createProxy({
    async readSession() {
      return null
    },
  })
  const response = await proxy(
    new NextRequest("http://localhost/admin", {
      headers: { authorization: "Bearer totally-a-jwt" },
    }),
  )
  if (previousBase === undefined) delete process.env.APP_BASE_URL
  else process.env.APP_BASE_URL = previousBase
  assert.notEqual(response.status, 200)
  const location = response.headers.get("location")
  assert.ok(location)
  assert.equal(new URL(location).pathname, "/login")
})

test("public landlord placeholder continues without a session", async () => {
  let lookedUp = false
  const proxy = createProxy({
    async readSession() {
      lookedUp = true
      return null
    },
  })
  const response = await proxy(new NextRequest("http://localhost/landlord"))
  assert.equal(lookedUp, false)
  assert.equal(response.status, 200)
})

test("wrong role gets the Russian 404 page, not raw JSON, for an admin placeholder", async () => {
  const proxy = createProxy({
    async readSession() {
      return { userId: "tenant-1", role: "TENANT", sessionId: "s1" }
    },
  })
  const response = await proxy(new NextRequest("http://localhost/admin/properties"))
  assert.equal(response.status, 404)
  const rewrite = response.headers.get("x-middleware-rewrite")
  assert.ok(rewrite)
  assert.equal(new URL(rewrite).pathname, "/404")
  assert.equal(response.headers.get("content-type"), null)
  assert.equal(await response.text(), "")
})

test("API keeps the JSON error contract when a role is not allowed", async () => {
  const proxy = createProxy({
    async readSession() {
      return { userId: "tenant-1", role: "TENANT", sessionId: "s1" }
    },
  })
  const response = await proxy(new NextRequest("http://localhost/api/admin/properties"))
  assert.equal(response.status, 404)
  assert.deepEqual(await response.json(), {
    error: "FEATURE_DISABLED",
    feature: "unknown",
  })
})

test("public forms are rate limited once, in the handler, not again in the proxy", async () => {
  const { mutationPolicy } = await import("../proxy")
  assert.equal(mutationPolicy("/api/feedback"), null)
  assert.equal(mutationPolicy("/api/inquiries"), null)
  assert.equal(mutationPolicy("/api/requests")?.scope, "mutation")
})

test("rating by one-time link passes the proxy without a session, limited per IP", async () => {
  const env = { ...process.env, APP_BASE_URL: "https://uketro.ru", UKETRO_TRUST_PROXY: "true", UKETRO_FEATURE_RATINGS: "true" }
  const keys: string[] = []
  const proxy = createProxy({
    env,
    async readSession() {
      throw new Error("оценка по ссылке не читает сессию в proxy")
    },
    async consumeRateLimit(input) {
      keys.push(`${input.scope}:${input.key}`)
      return { allowed: true, retryAfterSeconds: 0 }
    },
  })
  const rate = (origin: string) =>
    proxy(
      new NextRequest("https://uketro.ru/api/requests/r1/rating", {
        method: "POST",
        headers: { origin, "x-real-ip": "203.0.113.7", "content-type": "application/json" },
        body: JSON.stringify({ token: "t", rating: 5 }),
      }),
    )

  const allowed = await rate("https://uketro.ru")
  assert.equal(allowed.status, 200)
  assert.deepEqual(keys, ["mutation:anon|203.0.113.7"])
  // Проверка источника запроса остаётся: чужой сайт не отправит оценку.
  assert.equal((await rate("https://evil.example")).status, 403)

  const disabled = createProxy({ env: { ...env, UKETRO_FEATURE_RATINGS: "false" }, async readSession() { return null } })
  const off = await disabled(new NextRequest("https://uketro.ru/api/requests/r1/rating", { method: "POST", headers: { origin: "https://uketro.ru" } }))
  assert.equal(off.status, 404)
  assert.equal((await off.json()).feature, "ratings")
})
