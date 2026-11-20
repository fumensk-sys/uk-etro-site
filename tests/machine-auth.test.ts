import assert from "node:assert/strict"
import { randomBytes } from "node:crypto"
import test from "node:test"
import {
  bodySha256,
  canonicalRequest,
  createMemoryNonceStore,
  isAddressAllowed,
  parseAllowlist,
  parseHmacKeys,
  signRequest,
} from "../lib/api/machine-auth"
import { createWithMachine, sha256Hex } from "../lib/api/with-machine"

const SECRET = randomBytes(32)
const KEYS = `lan-gw-1:${SECRET.toString("base64")}`
const TOKEN = "connector-token-for-tests"
const NOW = new Date("2026-11-20T10:00:00Z")
const URL_BASE = "http://localhost/api/connector/v1/email-outbox/claim?limit=5"

function allowAll() {
  return { consumeRateLimit: async () => ({ allowed: true, retryAfterSeconds: 0 }) }
}

function signed(
  body: string,
  options: { secret?: Buffer; id?: string; timestamp?: number; nonce?: string; url?: string; method?: string; headers?: Record<string, string>; tamper?: string } = {},
) {
  const url = new URL(options.url ?? URL_BASE)
  const timestamp = String(options.timestamp ?? Math.floor(NOW.getTime() / 1000))
  const nonce = options.nonce ?? randomBytes(16).toString("hex")
  const method = options.method ?? "POST"
  const signature = signRequest(options.secret ?? SECRET, canonicalRequest({ method, pathWithQuery: `${url.pathname}${url.search}`, timestamp, nonce, bodySha256: bodySha256(body) }))
  return new Request(url, {
    method,
    headers: {
      "x-connector-id": options.id ?? "lan-gw-1",
      "x-timestamp": timestamp,
      "x-nonce": nonce,
      "x-signature": signature,
      "content-type": "application/json",
      ...options.headers,
    },
    body: options.tamper ?? body,
  })
}

const ctx = { params: Promise.resolve({}) }
const echo = async ({ request, connectorId }: { request: Request; connectorId: string | null }) =>
  Response.json({ connectorId, body: await request.text() })

function wrap(env: Record<string, string>, nonces = createMemoryNonceStore()) {
  return createWithMachine({ env: { UKETRO_FEATURE_INGEST: "true", NODE_ENV: "production", ...env }, ...allowAll(), nonces, now: () => NOW })(echo, {
    capability: "ingest",
  })
}

test("подписанный запрос доходит до обработчика с connectorId и неизменным телом", async () => {
  const res = await wrap({ CONNECTOR_HMAC_KEYS: KEYS })(signed('{"a":1}'), ctx)
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), { connectorId: "lan-gw-1", body: '{"a":1}' })
})

test("подмена тела, чужой ключ и неизвестный id — 401", async () => {
  const handler = wrap({ CONNECTOR_HMAC_KEYS: KEYS })
  assert.equal((await handler(signed('{"a":1}', { tamper: '{"a":2}' }), ctx)).status, 401)
  assert.equal((await handler(signed("{}", { secret: randomBytes(32) }), ctx)).status, 401)
  const unknown = await handler(signed("{}", { id: "other" }), ctx)
  assert.equal(unknown.status, 401)
  assert.equal((await unknown.json()).code, "MACHINE_UNAUTHORIZED")
})

test("время вне окна ±5 минут — 401, внутри окна — 200", async () => {
  const handler = wrap({ CONNECTOR_HMAC_KEYS: KEYS })
  const base = Math.floor(NOW.getTime() / 1000)
  assert.equal((await handler(signed("{}", { timestamp: base - 301 }), ctx)).status, 401)
  assert.equal((await handler(signed("{}", { timestamp: base + 301 }), ctx)).status, 401)
  assert.equal((await handler(signed("{}", { timestamp: base - 299 }), ctx)).status, 200)
})

test("повтор того же запроса (тот же nonce) отклоняется", async () => {
  const nonces = createMemoryNonceStore()
  const handler = wrap({ CONNECTOR_HMAC_KEYS: KEYS }, nonces)
  const nonce = randomBytes(16).toString("hex")
  assert.equal((await handler(signed("{}", { nonce }), ctx)).status, 200)
  const replay = await handler(signed("{}", { nonce }), ctx)
  assert.equal(replay.status, 401)
  assert.equal(nonces.size(), 1)
})

test("подпись покрывает метод и строку запроса", async () => {
  const handler = wrap({ CONNECTOR_HMAC_KEYS: KEYS })
  const req = signed("{}")
  const moved = new Request(URL_BASE.replace("limit=5", "limit=500"), { method: "POST", headers: req.headers, body: "{}" })
  assert.equal((await handler(moved, ctx)).status, 401)
})

test("IP allowlist: чужой адрес — 403 до проверки подписи; разрешённый — 200", async () => {
  const env = { CONNECTOR_HMAC_KEYS: KEYS, CONNECTOR_ALLOWED_IPS: "81.1.247.226, 10.0.0.0/8", UKETRO_TRUST_PROXY: "true" }
  const handler = wrap(env)
  const denied = await handler(signed("{}", { headers: { "x-real-ip": "203.0.113.5" } }), ctx)
  assert.equal(denied.status, 403)
  assert.equal((await denied.json()).code, "MACHINE_FORBIDDEN")
  assert.equal((await handler(signed("{}", { headers: { "x-real-ip": "81.1.247.226" } }), ctx)).status, 200)
  assert.equal((await handler(signed("{}", { headers: { "x-real-ip": "10.20.30.40" } }), ctx)).status, 200)
  // Без доверенного прокси адрес неизвестен — при включённом списке это отказ.
  assert.equal((await wrap({ CONNECTOR_HMAC_KEYS: KEYS, CONNECTOR_ALLOWED_IPS: "81.1.247.226" })(signed("{}"), ctx)).status, 403)
})

test("production без CONNECTOR_HMAC_KEYS: только токен не принимается (503), кроме явного переходного режима", async () => {
  const tokenEnv = { INGEST_TOKEN_SHA256: sha256Hex(TOKEN) }
  const bearer = () => new Request(URL_BASE, { method: "POST", headers: { authorization: `Bearer ${TOKEN}` }, body: "{}" })
  assert.equal((await wrap(tokenEnv)(bearer(), ctx)).status, 503)
  assert.equal((await wrap({ ...tokenEnv, CONNECTOR_AUTH_ALLOW_TOKEN_ONLY: "true" })(bearer(), ctx)).status, 200)
})

test("HMAC и токен вместе: без токена — 401, с токеном — 200", async () => {
  const handler = wrap({ CONNECTOR_HMAC_KEYS: KEYS, INGEST_TOKEN_SHA256: sha256Hex(TOKEN) })
  assert.equal((await handler(signed("{}"), ctx)).status, 401)
  assert.equal((await handler(signed("{}", { headers: { authorization: `Bearer ${TOKEN}` } }), ctx)).status, 200)
})

test("неверная настройка ключей — 503 без раскрытия причины", async () => {
  const res = await wrap({ CONNECTOR_HMAC_KEYS: "lan:short" })(signed("{}"), ctx)
  assert.equal(res.status, 503)
})

// Тот же вектор — в services/exchange-connector/test/relay.test.ts (GOLDEN): подпись коннектора совпадает с проверкой платформы.
test("золотой вектор подписи совпадает с коннектором", () => {
  const signature = signRequest(
    Buffer.from("00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff", "hex"),
    canonicalRequest({
      method: "POST",
      pathWithQuery: "/api/connector/v1/email-outbox/claim",
      timestamp: "1795000000",
      nonce: "golden-nonce-0001",
      bodySha256: bodySha256('{"schemaVersion":1,"limit":10}'),
    }),
  )
  assert.equal(signature, "e2d52f242faf5f74648f779c73d2e7688a09ab705e5ad683fafbf5cc726fc184")
})

test("разбор ключей и списка адресов", () => {
  assert.equal(parseHmacKeys(`a:${"ab".repeat(32)}, b:${SECRET.toString("base64url")}`).size, 2)
  assert.throws(() => parseHmacKeys("noformat"))
  const rules = parseAllowlist("81.1.247.226,192.168.10.0/24,2001:db8::/32")
  assert.ok(isAddressAllowed("192.168.10.77", rules))
  assert.ok(isAddressAllowed("::ffff:81.1.247.226", rules))
  assert.ok(isAddressAllowed("2001:db8:1::5", rules))
  assert.ok(!isAddressAllowed("192.168.11.1", rules))
  assert.ok(!isAddressAllowed(null, rules))
  assert.ok(isAddressAllowed(null, []))
  assert.throws(() => parseAllowlist("300.1.1.1"))
})
