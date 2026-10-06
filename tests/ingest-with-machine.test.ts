import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import test from "node:test"
import { createWithMachine, MACHINE_RATE_LIMIT } from "../lib/mail/ingest/with-machine"

const TOKEN = "test-connector-token-0123456789"
const TOKEN_SHA = createHash("sha256").update(TOKEN).digest("hex")
const enabledEnv = { UKETRO_FEATURE_INGEST: "true", INGEST_TOKEN_SHA256: TOKEN_SHA }

function call(env: Record<string, string>, headers: Record<string, string> = {}, options: { now?: () => number; maxBodyBytes?: number } = {}) {
  let reached = 0
  const withMachine = createWithMachine({ env: () => env, now: options.now })
  const route = withMachine(async () => {
    reached += 1
    return Response.json({ ok: true })
  }, { capability: "ingest", maxBodyBytes: options.maxBodyBytes })
  const send = () => route(new Request("https://p.test/api/ingest/v1/heartbeat", { method: "POST", headers }), { params: Promise.resolve({}) })
  return { send, reached: () => reached }
}

async function code(response: Response) {
  return ((await response.json()) as { code?: string }).code
}

test("выключенный флаг ingest: 404 FEATURE_DISABLED до проверки токена", async () => {
  const { send, reached } = call({ INGEST_TOKEN_SHA256: TOKEN_SHA }, { authorization: `Bearer ${TOKEN}` })
  const response = await send()
  assert.equal(response.status, 404)
  assert.equal(await code(response), "FEATURE_DISABLED")
  assert.equal(reached(), 0)
})

test("не задан INGEST_TOKEN_SHA256: 503 MACHINE_DISABLED", async () => {
  const response = await call({ UKETRO_FEATURE_INGEST: "true" }, { authorization: `Bearer ${TOKEN}` }).send()
  assert.equal(response.status, 503)
  assert.equal(await code(response), "MACHINE_DISABLED")
})

test("нет токена или чужой токен: 401 MACHINE_UNAUTHORIZED", async () => {
  const variants: Array<Record<string, string>> = [{}, { authorization: "Bearer wrong-token-0123456789" }, { authorization: TOKEN }, { cookie: "uketro_session=x" }]
  for (const headers of variants) {
    const { send, reached } = call(enabledEnv, headers)
    const response = await send()
    assert.equal(response.status, 401, JSON.stringify(headers))
    assert.equal(await code(response), "MACHINE_UNAUTHORIZED")
    assert.equal(reached(), 0)
  }
})

test("верный токен без Origin и cookie проходит в обработчик", async () => {
  const { send, reached } = call(enabledEnv, { authorization: `Bearer ${TOKEN}` })
  const response = await send()
  assert.equal(response.status, 200)
  assert.equal(reached(), 1)
  assert.equal(response.headers.get("cache-control"), null)
})

test("лимит частоты по токену: 429 с Retry-After, через минуту снова можно", async () => {
  let clock = 1_000_000
  const { send } = call(enabledEnv, { authorization: `Bearer ${TOKEN}` }, { now: () => clock })
  for (let index = 0; index < MACHINE_RATE_LIMIT.limit; index += 1) assert.equal((await send()).status, 200)
  const limited = await send()
  assert.equal(limited.status, 429)
  assert.equal(await code(limited), "RATE_LIMITED")
  assert.ok(Number(limited.headers.get("retry-after")) >= 1)
  clock += MACHINE_RATE_LIMIT.windowSeconds * 1000
  assert.equal((await send()).status, 200)
})

test("Content-Length больше лимита: 413 сразу", async () => {
  const { send, reached } = call(enabledEnv, { authorization: `Bearer ${TOKEN}`, "content-length": "2048" }, { maxBodyBytes: 1024 })
  const response = await send()
  assert.equal(response.status, 413)
  assert.equal(await code(response), "PAYLOAD_TOO_LARGE")
  assert.equal(reached(), 0)
})

test("каждый маршрут app/api/ingest экспортирует только обработчики из ingestRoutes (withMachine)", () => {
  const root = path.join(process.cwd(), "app/api/ingest")
  const files: string[] = []
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name)
      if (statSync(full).isDirectory()) walk(full)
      else if (name === "route.ts") files.push(full)
    }
  }
  walk(root)
  assert.equal(files.length, 5)
  for (const file of files) {
    const source = readFileSync(file, "utf8")
    assert.match(source, /from "@\/lib\/mail\/ingest\/production"/, file)
    const exports = [...source.matchAll(/^export const (\w+) = (.+)$/gm)]
    assert.ok(exports.length > 0, file)
    for (const [, method, value] of exports) {
      assert.ok(["GET", "POST", "PUT"].includes(method), `${file}: ${method}`)
      assert.match(value, /^ingestRoutes\.\w+$/, `${file}: ${method}`)
    }
  }
})
