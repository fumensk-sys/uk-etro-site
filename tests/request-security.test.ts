import assert from "node:assert/strict"
import test from "node:test"
import { NextRequest } from "next/server"
import {
  SameOriginError,
  getClientAddress,
  requireSameOrigin,
} from "../lib/security/request-security"

const PUBLIC_ORIGIN = "https://uketro.ru"

function withEnv(values: Record<string, string | undefined>, run: () => void) {
  const previous: Record<string, string | undefined> = {}
  for (const [key, value] of Object.entries(values)) {
    previous[key] = process.env[key]
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  try {
    run()
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

test("mutation rejects a missing Origin in production", () => {
  withEnv({ NODE_ENV: "production", APP_BASE_URL: PUBLIC_ORIGIN }, () => {
    const prodPostWithoutOrigin = new NextRequest("https://uketro.ru/api/users", { method: "POST" })
    assert.throws(() => requireSameOrigin(prodPostWithoutOrigin), SameOriginError)
  })
})

test("mutation rejects a foreign Origin", () => {
  withEnv({ NODE_ENV: "production", APP_BASE_URL: PUBLIC_ORIGIN }, () => {
    const postFromEvilOrigin = new NextRequest("https://uketro.ru/api/users", {
      method: "POST",
      headers: { origin: "https://evil.example" },
    })
    assert.throws(() => requireSameOrigin(postFromEvilOrigin), SameOriginError)
  })
})

test("mutation accepts the configured public Origin", () => {
  withEnv({ NODE_ENV: "production", APP_BASE_URL: PUBLIC_ORIGIN }, () => {
    const postFromPublicOrigin = new NextRequest("https://uketro.ru/api/users", {
      method: "POST",
      headers: { origin: PUBLIC_ORIGIN },
    })
    assert.doesNotThrow(() => requireSameOrigin(postFromPublicOrigin))
  })
})

test("getPublicOrigin never trusts forwarded host headers", () => {
  withEnv({ APP_BASE_URL: PUBLIC_ORIGIN }, () => {
    const { getPublicOrigin } = require("../lib/public-url") as typeof import("../lib/public-url")
    const request = new NextRequest("http://127.0.0.1:43117/login", {
      headers: {
        host: "evil.example",
        "x-forwarded-host": "evil.example",
        "x-forwarded-proto": "https",
      },
    })
    assert.equal(getPublicOrigin(request), PUBLIC_ORIGIN)
  })
})

test("production client address ignores multi-value forwarding chains", () => {
  withEnv(
    { NODE_ENV: "production", UKETRO_TRUST_PROXY: "true", APP_BASE_URL: PUBLIC_ORIGIN },
    () => {
      const chained = new NextRequest("https://uketro.ru/api/auth/login", {
        method: "POST",
        headers: { "x-forwarded-for": "1.2.3.4, 5.6.7.8", "x-real-ip": "9.9.9.9" },
      })
      assert.equal(getClientAddress(chained), "9.9.9.9")
      const onlyChain = new NextRequest("https://uketro.ru/api/auth/login", {
        method: "POST",
        headers: { "x-forwarded-for": "1.2.3.4, 5.6.7.8" },
      })
      assert.equal(getClientAddress(onlyChain), null)
    },
  )
})

test("production without proxy trust ignores client-supplied forwarding headers", () => {
  withEnv({ NODE_ENV: "production", APP_BASE_URL: PUBLIC_ORIGIN }, () => {
    const request = new NextRequest("https://uketro.ru/api/auth/login", {
      method: "POST",
      headers: { "x-forwarded-for": "1.2.3.4", "x-real-ip": "1.2.3.4" },
    })
    assert.equal(getClientAddress(request), null)
  })
})
