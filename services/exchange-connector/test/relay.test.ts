import assert from "node:assert/strict"
import test from "node:test"
import { silentLogger } from "../src/log.js"
import type { PlatformResult } from "../src/platform/client.js"
import { signHeaders } from "../src/platform/client.js"
import { relayClaimResponseSchema, type RelayJob } from "../src/platform/schema.js"
import { Queue } from "../src/queue.js"
import { checkJob, classifySmtpError, RateLimiter, relayOnce, type RelayPolicy, type SmtpSender } from "../src/relay.js"

const policy: RelayPolicy = {
  allowedSenders: ["noreply@uketro.ru"],
  allowedRecipients: [],
  maxRecipients: 5,
  maxMessageBytes: 1024 * 1024,
  ratePerMinute: 100,
}

const job = (overrides: Partial<RelayJob> = {}): RelayJob => ({
  id: "cmoutbox0001",
  lease: 1,
  from: "noreply@uketro.ru",
  fromName: "УК ЭТРО",
  replyTo: null,
  to: ["tenant@example.test"],
  subject: "Заявка №17: назначен исполнитель",
  text: "Откройте кабинет: https://uketro.ru/dashboard/requests/17",
  html: null,
  messageId: "<cmoutbox0001@uketro.ru>",
  ...overrides,
})

function fakePlatform(batches: RelayJob[][]) {
  const reports: unknown[][] = []
  let reportOk = true
  return {
    reports,
    failReports(value: boolean) {
      reportOk = !value
    },
    claimEmails: async (): Promise<PlatformResult<{ schemaVersion: 1; jobs: RelayJob[] }>> => ({ kind: "ok", value: { schemaVersion: 1, jobs: batches.shift() ?? [] } }),
    reportEmails: async (results: unknown[]): Promise<PlatformResult<{ schemaVersion: 1; accepted: number; stale: number }>> => {
      if (!reportOk) return { kind: "uncertain", reason: "network" }
      reports.push(results)
      return { kind: "ok", value: { schemaVersion: 1, accepted: results.length, stale: 0 } }
    },
  }
}

function sender(name: string, behaviour: (job: RelayJob) => void) {
  const sent: string[] = []
  const s: SmtpSender & { sent: string[] } = {
    name,
    sent,
    async send(j) {
      behaviour(j)
      sent.push(j.id)
    },
    close() {},
  }
  return s
}

const smtpError = (responseCode: number, command: string) => Object.assign(new Error(`${responseCode} error for user@example.test`), { responseCode, command })

test("письмо уходит основным маршрутом, исход сообщается платформе с номером аренды", async () => {
  const queue = new Queue(":memory:")
  const platform = fakePlatform([[job()]])
  const exchange = sender("exchange-587", () => {})
  const report = await relayOnce({ platform, queue, senders: [exchange], policy, limiter: new RateLimiter(10), batchSize: 10, log: silentLogger })
  assert.deepEqual({ sent: report.sent, reported: report.reported }, { sent: 1, reported: 1 })
  assert.deepEqual(exchange.sent, ["cmoutbox0001"])
  assert.deepEqual(platform.reports[0], [{ id: "cmoutbox0001", lease: 1, outcome: "SENT", route: "exchange-587", smtpCode: 250, detail: null }])
})

test("сбой Exchange (сеть, AUTH 535) — резервный маршрут PMG; 550 на RCPT — окончательный отказ без резерва", async () => {
  const queue = new Queue(":memory:")
  const platform = fakePlatform([[job(), job({ id: "cmoutbox0002", messageId: "<cmoutbox0002@uketro.ru>" })]])
  const exchange = sender("exchange-587", (j) => {
    if (j.id === "cmoutbox0001") throw smtpError(535, "AUTH NTLM")
    throw smtpError(550, "RCPT TO:<x@example.test>")
  })
  const pmg = sender("pmg-26", () => {})
  const report = await relayOnce({ platform, queue, senders: [exchange, pmg], policy, limiter: new RateLimiter(10), batchSize: 10, log: silentLogger })
  assert.deepEqual(pmg.sent, ["cmoutbox0001"])
  assert.equal(report.sent, 1)
  assert.equal(report.failed, 1)
  const results = platform.reports.flat() as Array<{ id: string; outcome: string; route: string; detail: string | null }>
  assert.equal(results.find((r) => r.id === "cmoutbox0001")?.route, "pmg-26")
  const perm = results.find((r) => r.id === "cmoutbox0002")!
  assert.equal(perm.outcome, "PERMFAIL")
  assert.ok(!perm.detail?.includes("example.test"), "адрес замаскирован в отчёте")
})

test("повторная выдача уже отправленного письма (обрыв отчёта) не отправляет его второй раз", async () => {
  const queue = new Queue(":memory:")
  const platform = fakePlatform([[job()], [job({ lease: 2 })]])
  const exchange = sender("exchange-587", () => {})
  platform.failReports(true)
  await relayOnce({ platform, queue, senders: [exchange], policy, limiter: new RateLimiter(10), batchSize: 10, log: silentLogger })
  platform.failReports(false)
  await relayOnce({ platform, queue, senders: [exchange], policy, limiter: new RateLimiter(10), batchSize: 10, log: silentLogger })
  assert.deepEqual(exchange.sent, ["cmoutbox0001"], "отправлено один раз")
  const reported = platform.reports.flat() as Array<{ lease: number; outcome: string }>
  // Отчёт со старой арендой платформа примет как устаревший (stale); решающий — последний, с новой арендой.
  const last = reported.at(-1)!
  assert.deepEqual([last.lease, last.outcome], [2, "SENT"])
})

test("локальная политика: чужой отправитель, лишние адресаты и размер — отказ без отправки", () => {
  assert.equal(checkJob(job({ from: "ceo@uketro.ru" }), policy), "SENDER_NOT_ALLOWED")
  assert.equal(checkJob(job({ to: Array.from({ length: 6 }, (_, i) => `u${i}@example.test`) }), policy), "TOO_MANY_RECIPIENTS")
  assert.equal(checkJob(job(), { ...policy, allowedRecipients: ["uketro.ru"] }), "RECIPIENT_NOT_ALLOWED")
  assert.equal(checkJob(job({ text: "x".repeat(2 * 1024 * 1024) }), policy), "MESSAGE_TOO_LARGE")
  assert.equal(checkJob(job(), policy), null)
})

test("схема ответа платформы: лишние поля, инъекция заголовков и неверные адреса — отказ всего пакета", () => {
  const ok = { schemaVersion: 1, jobs: [job()] }
  assert.ok(relayClaimResponseSchema.safeParse(ok).success)
  assert.ok(!relayClaimResponseSchema.safeParse({ ...ok, smtpHost: "evil.example" }).success)
  assert.ok(!relayClaimResponseSchema.safeParse({ schemaVersion: 1, jobs: [{ ...job(), command: "rm -rf /" }] }).success)
  assert.ok(!relayClaimResponseSchema.safeParse({ schemaVersion: 1, jobs: [job({ subject: "Тема\r\nBcc: all@corp" })] }).success)
  assert.ok(!relayClaimResponseSchema.safeParse({ schemaVersion: 1, jobs: [job({ to: ["a@b.c>, x@y.z"] })] }).success)
})

test("лимит частоты и классификация ошибок SMTP", () => {
  let now = 0
  const limiter = new RateLimiter(2, () => now)
  assert.ok(limiter.take() && limiter.take())
  assert.ok(!limiter.take())
  now = 60_001
  assert.ok(limiter.take())
  assert.equal(classifySmtpError(smtpError(550, "RCPT TO:<a@b.c>")).permanentForRecipient, true)
  assert.equal(classifySmtpError(smtpError(535, "AUTH NTLM")).permanentForRecipient, false)
  assert.equal(classifySmtpError(new Error("ECONNREFUSED")).code, null)
})

// Тот же вектор проверяет платформа (tests/machine-auth.test.ts): подпись совпадает байт в байт.
export const GOLDEN = {
  secretHex: "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff",
  method: "POST",
  path: "/api/connector/v1/email-outbox/claim",
  body: '{"schemaVersion":1,"limit":10}',
  timestamp: 1795000000,
  nonce: "golden-nonce-0001",
  signature: "e2d52f242faf5f74648f779c73d2e7688a09ab705e5ad683fafbf5cc726fc184",
}

test("подпись HMAC: формат заголовков и золотой вектор", () => {
  const headers = signHeaders({
    method: GOLDEN.method,
    pathWithQuery: GOLDEN.path,
    body: Buffer.from(GOLDEN.body),
    keyId: "lan-gw-1",
    secret: Buffer.from(GOLDEN.secretHex, "hex"),
    nowMs: GOLDEN.timestamp * 1000,
    nonce: GOLDEN.nonce,
  })
  assert.equal(headers["X-Connector-Id"], "lan-gw-1")
  assert.equal(headers["X-Timestamp"], "1795000000")
  assert.match(headers["X-Signature"]!, /^[0-9a-f]{64}$/)
  assert.equal(headers["X-Signature"], GOLDEN.signature)
})

test("relay.claim_failed логирует диагностическую причину при uncertain и код при retry", async () => {
  const events: Array<{ level: string; event: string; data?: Record<string, unknown> }> = []
  const captureLog = (level: "info" | "warn" | "error", event: string, data?: Record<string, unknown>) => {
    events.push({ level, event, data })
  }
  const queue = new Queue(":memory:")

  await relayOnce({
    platform: {
      claimEmails: async () => ({ kind: "uncertain", reason: "Ответ платформы не соответствует схеме" }),
      reportEmails: async () => ({ kind: "ok", value: { schemaVersion: 1, accepted: 0, stale: 0 } }),
    },
    queue,
    senders: [],
    policy,
    limiter: new RateLimiter(10),
    batchSize: 10,
    log: captureLog,
  })
  assert.deepEqual(events.at(-1), {
    level: "warn",
    event: "relay.claim_failed",
    data: { kind: "uncertain", reason: "Ответ платформы не соответствует схеме" },
  })

  await relayOnce({
    platform: {
      claimEmails: async () => ({ kind: "retry", code: "RATE_LIMITED", retryAfterMs: 15_000 }),
      reportEmails: async () => ({ kind: "ok", value: { schemaVersion: 1, accepted: 0, stale: 0 } }),
    },
    queue,
    senders: [],
    policy,
    limiter: new RateLimiter(10),
    batchSize: 10,
    log: captureLog,
  })
  assert.deepEqual(events.at(-1), {
    level: "warn",
    event: "relay.claim_failed",
    data: { kind: "retry", code: "RATE_LIMITED", retryAfterMs: 15_000 },
  })
})
