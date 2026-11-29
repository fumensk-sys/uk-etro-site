import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { createWithMachine, getMachineMaxBodyBytes, sha256Hex } from "../lib/api/with-machine"

const TOKEN = "connector-token-for-tests"
const env = {
  UKETRO_FEATURE_INGEST: "true",
  INGEST_TOKEN_SHA256: sha256Hex(TOKEN),
  NODE_ENV: "test",
}

function allowAll() {
  const calls: Array<{ scope: string; key: string; limit: number }> = []
  return {
    calls,
    consumeRateLimit: async (input: { scope: string; key: string; limit: number; windowSeconds: number }) => {
      calls.push(input)
      return { allowed: true, retryAfterSeconds: 0 }
    },
  }
}

function req(init: { token?: string | null; body?: BodyInit; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { ...init.headers }
  if (init.token !== null) headers.authorization = `Bearer ${init.token ?? TOKEN}`
  return new Request("http://localhost/api/ingest/messages", {
    method: "POST",
    headers,
    body: init.body,
    ...(init.body ? { duplex: "half" } : {}),
  } as RequestInit)
}

const ctx = { params: Promise.resolve({}) }
const echo = async ({ request }: { request: Request }) =>
  Response.json({ bytes: (await request.arrayBuffer()).byteLength })

test("disabled flag answers 404 FEATURE_DISABLED before the token check", async () => {
  const wrap = createWithMachine({ env: { ...env, UKETRO_FEATURE_INGEST: "false" }, ...allowAll() })
  const res = await wrap(echo, { capability: "ingest" })(req({ token: null }), ctx)
  assert.equal(res.status, 404)
  assert.equal((await res.json()).code, "FEATURE_DISABLED")
})

test("missing or malformed INGEST_TOKEN_SHA256 answers 503 MACHINE_DISABLED", async () => {
  for (const value of [undefined, "", "not-a-hash"]) {
    const wrap = createWithMachine({ env: { ...env, INGEST_TOKEN_SHA256: value }, ...allowAll() })
    const res = await wrap(echo, { capability: "ingest" })(req(), ctx)
    assert.equal(res.status, 503)
    assert.equal((await res.json()).code, "MACHINE_DISABLED")
  }
})

test("missing or wrong bearer token answers 401 with Russian text", async () => {
  const wrap = createWithMachine({ env, ...allowAll() })
  for (const token of [null, "wrong"]) {
    const res = await wrap(echo, { capability: "ingest" })(req({ token }), ctx)
    assert.equal(res.status, 401)
    const body = await res.json()
    assert.equal(body.code, "MACHINE_UNAUTHORIZED")
    assert.match(body.error, /[а-я]/)
    assert.equal(res.headers.get("cache-control"), "no-store")
  }
})

test("valid token reaches the handler without an Origin header and is rate limited by token hash", async () => {
  const limiter = allowAll()
  const wrap = createWithMachine({ env, ...limiter })
  const res = await wrap(echo, { capability: "ingest" })(req({ body: "hello" }), ctx)
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), { bytes: 5 })
  assert.equal(limiter.calls.length, 1)
  assert.equal(limiter.calls[0].scope, "machine-token")
  assert.equal(limiter.calls[0].limit, 600)
  assert.equal(limiter.calls[0].key, sha256Hex(TOKEN))
  assert.notEqual(limiter.calls[0].key, TOKEN)
})

test("rate limit answers 429 with Retry-After", async () => {
  const wrap = createWithMachine({
    env,
    consumeRateLimit: async () => ({ allowed: false, retryAfterSeconds: 17 }),
  })
  const res = await wrap(echo, { capability: "ingest" })(req(), ctx)
  assert.equal(res.status, 429)
  assert.equal(res.headers.get("retry-after"), "17")
})

test("declared Content-Length above the limit answers 413 without calling the handler", async () => {
  let called = false
  const wrap = createWithMachine({ env, ...allowAll() })
  const res = await wrap(async () => {
    called = true
    return new Response(null)
  }, { capability: "ingest", maxBodyBytes: 10 })(req({ headers: { "content-length": "11" } }), ctx)
  assert.equal(res.status, 413)
  assert.equal(called, false)
})

test("streamed body is cut at the limit and answers 413", async () => {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(8))
      controller.enqueue(new Uint8Array(8))
      controller.close()
    },
  })
  const wrap = createWithMachine({ env, ...allowAll() })
  const res = await wrap(echo, { capability: "ingest", maxBodyBytes: 10 })(req({ body: stream }), ctx)
  assert.equal(res.status, 413)
  assert.equal((await res.json()).code, "PAYLOAD_TOO_LARGE")
})

test("body limit defaults to 50 MB and follows INGEST_MAX_BODY_MB", () => {
  assert.equal(getMachineMaxBodyBytes({}), 50 * 1024 * 1024)
  assert.equal(getMachineMaxBodyBytes({ INGEST_MAX_BODY_MB: "64" }), 64 * 1024 * 1024)
  assert.equal(getMachineMaxBodyBytes({ INGEST_MAX_BODY_MB: "oops" }), 50 * 1024 * 1024)
})

test("proxy matcher leaves /api/ingest/ and /api/connector/ to withMachine and keeps the rest of /api", () => {
  const source = readFileSync(new URL("../proxy.ts", import.meta.url), "utf8")
  assert.match(source, /"\/api\/\(\(\?!ingest\/\|connector\/\)\.\*\)"/)
  assert.doesNotMatch(source, /"\/api\/:path\*"/)
  const pattern = new RegExp("^/api/((?!ingest/|connector/).*)$")
  assert.equal(pattern.test("/api/requests"), true)
  assert.equal(pattern.test("/api/ingest"), true)
  assert.equal(pattern.test("/api/ingest/messages"), false)
  assert.equal(pattern.test("/api/connector/v1/email-outbox/claim"), false)
  assert.equal(pattern.test("/api/connectors"), true)
})
