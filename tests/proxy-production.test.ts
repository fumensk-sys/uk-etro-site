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

test("wrong role cannot continue to an admin placeholder", async () => {
  const proxy = createProxy({
    async readSession() {
      return { userId: "tenant-1", role: "TENANT", sessionId: "s1" }
    },
  })
  const response = await proxy(new NextRequest("http://localhost/admin/properties"))
  assert.equal(response.status, 404)
  assert.deepEqual(await response.json(), {
    error: "FEATURE_DISABLED",
    feature: "adminProperties",
  })
})

test("public forms are rate limited once, in the handler, not again in the proxy", async () => {
  const { mutationPolicy } = await import("../proxy")
  assert.equal(mutationPolicy("/api/feedback"), null)
  assert.equal(mutationPolicy("/api/inquiries"), null)
  assert.equal(mutationPolicy("/api/requests")?.scope, "mutation")
})
