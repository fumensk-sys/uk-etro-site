import assert from "node:assert/strict"
import test from "node:test"
import { NextRequest } from "next/server"
import { createProxy } from "../proxy"
import { createMemoryRateLimitRepository } from "../lib/security/rate-limit-repository"
import { makeRateLimiter } from "../lib/security/request-security"

const PUBLIC_ORIGIN = "https://uketro.ru"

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

function makeTestProxy() {
  const limiter = makeRateLimiter({
    repository: createMemoryRateLimitRepository(),
    clock: () => new Date(1_000_000),
  })
  return createProxy({
    async readSession() {
      return { userId: "admin-1", role: "ADMIN", sessionId: "s1" }
    },
    consumeRateLimit: (input) => limiter.consumeRateLimit(input),
    env: process.env,
  })
}

test("proxy rejects a foreign origin on internal API mutations", async () => {
  await withEnv({ NODE_ENV: "production", APP_BASE_URL: PUBLIC_ORIGIN }, async () => {
    const proxy = makeTestProxy()
    const response = await proxy(
      new NextRequest("https://uketro.ru/api/users", {
        method: "POST",
        headers: { origin: "https://evil.example" },
      }),
    )
    assert.equal(response.status, 403)
  })
})

test("disabled webhook mutations stay FEATURE_DISABLED without an origin bypass", async () => {
  await withEnv({ NODE_ENV: "production", APP_BASE_URL: PUBLIC_ORIGIN }, async () => {
    const proxy = makeTestProxy()
    const response = await proxy(
      new NextRequest("https://uketro.ru/api/webhooks/sbis", {
        method: "POST",
      }),
    )
    assert.equal(response.status, 404)
    assert.deepEqual(await response.json(), { error: "FEATURE_DISABLED", feature: "unknown" })
  })
})

test("proxy returns 429 with Retry-After after the mutation limit", async () => {
  await withEnv(
    {
      NODE_ENV: "production",
      APP_BASE_URL: PUBLIC_ORIGIN,
      UKETRO_TRUST_PROXY: "true",
    },
    async () => {
      const proxy = makeTestProxy()
      let last = new Response()
      for (let i = 0; i < 61; i += 1) {
        last = await proxy(
          new NextRequest("https://uketro.ru/api/users", {
            method: "POST",
            headers: {
              origin: PUBLIC_ORIGIN,
              "x-real-ip": "10.0.0.8",
            },
          }),
        )
      }
      assert.equal(last.status, 429)
      assert.ok(Number(last.headers.get("retry-after")) > 0)
    },
  )
})
