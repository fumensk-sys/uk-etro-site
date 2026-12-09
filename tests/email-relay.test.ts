import assert from "node:assert/strict"
import test from "node:test"
import { DEFAULT_LIMITS, isSmtpConfigured, readEmailTransport, readRelaySender, readSmtpConfig } from "../lib/notifications/email/config"
import { createOutboxProcessor, type ClaimedEmail, type OutboxStore, type OutboxUpdate } from "../lib/notifications/email/outbox"
import { createRelayService, relayResultRequestSchema } from "../lib/notifications/email/relay"
import { createRelayHandlers } from "../lib/notifications/email/relay-routes"

type Row = ClaimedEmail & { status: string; nextAttemptAt: Date; lockedUntil: Date | null; sentAt: Date | null; lastError: string | null }

function memoryStore(rows: Row[]): OutboxStore & { rows: Row[] } {
  const claimed = (row: Row): ClaimedEmail => ({ ...row })
  const apply = (row: Row, update: OutboxUpdate) => {
    row.status = update.status
    row.lastError = update.error
    row.lockedUntil = null
    if (update.nextAttemptAt) row.nextAttemptAt = update.nextAttemptAt
    if (update.status === "SENT") row.sentAt = update.now
  }
  return {
    rows,
    async countSentSince(since) {
      return rows.filter((row) => row.status === "SENT" && row.sentAt && row.sentAt >= since).length
    },
    async claimDue(now, limit, lockUntil) {
      const due = rows.filter((row) => (row.status === "PENDING" && row.nextAttemptAt <= now) || (row.status === "SENDING" && row.lockedUntil! < now)).slice(0, limit)
      for (const row of due) {
        row.status = "SENDING"
        row.attempts += 1
        row.lockedUntil = lockUntil
      }
      return due.map(claimed)
    },
    async claimById() {
      return null
    },
    async finish(email, update) {
      apply(rows.find((row) => row.id === email.id)!, update)
    },
    async findLeased(id, lease) {
      const row = rows.find((r) => r.id === id && r.status === "SENDING" && r.attempts === lease)
      return row ? claimed(row) : null
    },
    async finishLeased(email, update) {
      const row = rows.find((r) => r.id === email.id && r.status === "SENDING" && r.attempts === email.attempts)
      if (!row) return false
      apply(row, update)
      return true
    },
    async skipAllPending(_now, reason) {
      let n = 0
      for (const row of rows) if (row.status === "PENDING") ((row.status = "SKIPPED"), (row.lastError = reason), (n += 1))
      return n
    },
  }
}

const NOW = new Date("2026-11-20T06:00:00Z")
const row = (id: string, extra: Partial<Row> = {}): Row => ({
  id,
  category: "notify.request",
  to: "tenant@example.test",
  subject: "Заявка 17",
  text: "Ссылка: https://uketro.ru/dashboard/requests/17",
  html: null,
  sensitive: false,
  attempts: 0,
  maxAttempts: 3,
  expiresAt: null,
  deliveryId: null,
  status: "PENDING",
  nextAttemptAt: new Date(NOW.getTime() - 1000),
  lockedUntil: null,
  sentAt: null,
  lastError: null,
  ...extra,
})

const sender = () => ({ from: "УК ЭТРО <noreply@uketro.ru>", fromAddress: "noreply@uketro.ru", fromName: "УК ЭТРО", replyTo: null })

test("relay: выдача с арендой, SENT по аренде, устаревший отчёт не меняет запись", async () => {
  const store = memoryStore([row("cmrelaytest01"), row("cmrelaytest02")])
  let now = NOW
  const service = createRelayService({ store, sender, limits: () => DEFAULT_LIMITS, clock: () => now, random: () => 0.5 })
  const jobs = await service.claim(10, "lan-gw-1")
  assert.equal(jobs.length, 2)
  assert.deepEqual(jobs[0], {
    id: "cmrelaytest01",
    lease: 1,
    from: "noreply@uketro.ru",
    fromName: "УК ЭТРО",
    replyTo: null,
    to: ["tenant@example.test"],
    subject: "Заявка 17",
    text: "Ссылка: https://uketro.ru/dashboard/requests/17",
    html: null,
    messageId: "<cmrelaytest01@uketro.ru>",
  })
  assert.equal((await service.claim(10, "lan-gw-1")).length, 0, "захваченные письма повторно не выдаются до истечения блокировки")

  const first = await service.applyResults([{ id: "cmrelaytest01", lease: 1, outcome: "SENT", route: "exchange-587", smtpCode: 250, detail: null }], "lan-gw-1")
  assert.deepEqual(first, { accepted: 1, stale: 0 })
  assert.equal(store.rows[0]!.status, "SENT")
  const again = await service.applyResults([{ id: "cmrelaytest01", lease: 1, outcome: "TEMPFAIL", route: null, smtpCode: null, detail: null }], "lan-gw-1")
  assert.deepEqual(again, { accepted: 0, stale: 1 }, "повтор отчёта по завершённой записи — stale")
  assert.equal(store.rows[0]!.status, "SENT")

  // Блокировка истекла — письмо переарендовано: отчёт по старой аренде устарел.
  now = new Date(NOW.getTime() + 11 * 60_000)
  const reclaimed = await service.claim(10, "lan-gw-1")
  assert.deepEqual(reclaimed.map((job) => [job.id, job.lease]), [["cmrelaytest02", 2]])
  assert.deepEqual(await service.applyResults([{ id: "cmrelaytest02", lease: 1, outcome: "SENT", route: null, smtpCode: null, detail: null }], null), { accepted: 0, stale: 1 })
  assert.deepEqual(await service.applyResults([{ id: "cmrelaytest02", lease: 2, outcome: "SENT", route: null, smtpCode: null, detail: null }], null), { accepted: 1, stale: 0 })
})

test("relay: TEMPFAIL — повтор с паузой, после maxAttempts и при PERMFAIL/POLICY_REJECTED — FAILED", async () => {
  const store = memoryStore([row("cmrelaytemp1", { maxAttempts: 2 }), row("cmrelayperm1")])
  let now = NOW
  const service = createRelayService({ store, sender, limits: () => DEFAULT_LIMITS, clock: () => now, random: () => 0.5 })
  await service.claim(10, null)
  await service.applyResults(
    [
      { id: "cmrelaytemp1", lease: 1, outcome: "TEMPFAIL", route: "exchange-587", smtpCode: 451, detail: "try later" },
      { id: "cmrelayperm1", lease: 1, outcome: "POLICY_REJECTED", route: null, smtpCode: null, detail: "SENDER_NOT_ALLOWED" },
    ],
    null,
  )
  assert.equal(store.rows[0]!.status, "PENDING")
  assert.ok(store.rows[0]!.nextAttemptAt > now)
  assert.match(store.rows[0]!.lastError!, /RELAY_TEMPFAIL/)
  assert.equal(store.rows[1]!.status, "FAILED")
  assert.match(store.rows[1]!.lastError!, /POLICY_REJECTED/)
  now = new Date(store.rows[0]!.nextAttemptAt.getTime() + 1)
  await service.claim(10, null)
  await service.applyResults([{ id: "cmrelaytemp1", lease: 2, outcome: "TEMPFAIL", route: null, smtpCode: null, detail: null }], null)
  assert.equal(store.rows[0]!.status, "FAILED", "попытки исчерпаны")
})

test("relay: лимит в минуту, истёкшие письма и неразрешённые адресаты не выдаются", async () => {
  const store = memoryStore([
    row("cmrelayexp01", { expiresAt: new Date(NOW.getTime() - 1) }),
    row("cmrelayblk01", { to: "someone@outside.test" }),
    row("cmrelayok001", { to: "qa@uketro.ru" }),
    row("cmrelayok002", { to: "qa@uketro.ru" }),
  ])
  const service = createRelayService({ store, sender, limits: () => ({ ...DEFAULT_LIMITS, allowedRecipients: ["uketro.ru"], perMinute: 1 }), clock: () => NOW })
  const jobs = await service.claim(10, null)
  assert.deepEqual(jobs.map((job) => job.id), [])
  assert.equal(store.rows[0]!.status, "EXPIRED")
  // perMinute=1 ограничивает выдачу одним письмом за проход (выдано 1 из захваченного окна).
  const fresh = memoryStore([row("cmrelayok003", { to: "qa@uketro.ru" }), row("cmrelayok004", { to: "qa@uketro.ru" })])
  const limited = createRelayService({ store: fresh, sender, limits: () => ({ ...DEFAULT_LIMITS, perMinute: 1 }), clock: () => NOW })
  assert.equal((await limited.claim(10, null)).length, 1)
})

test("режим транспорта: relay не создаёт SMTP-клиент, обработчик очереди не трогает письма", async () => {
  const env = { EMAIL_TRANSPORT: "connector_relay", SMTP_FROM: "УК ЭТРО <noreply@uketro.ru>" }
  assert.equal(readEmailTransport(env), "connector_relay")
  assert.equal(readSmtpConfig(env), null)
  assert.equal(isSmtpConfigured(env), true)
  assert.deepEqual(readRelaySender(env), { from: env.SMTP_FROM, fromAddress: "noreply@uketro.ru", fromName: "УК ЭТРО", replyTo: null })
  const store = memoryStore([row("cmrelaykeep1")])
  let transportCalls = 0
  const processor = createOutboxProcessor({
    store,
    transport: async () => {
      transportCalls += 1
      return null
    },
    limits: () => DEFAULT_LIMITS,
    relayMode: () => ({ enabled: true, senderConfigured: true }),
  })
  const report = await processor.processBatch()
  assert.equal(report.relay, true)
  assert.equal(transportCalls, 0)
  assert.equal(store.rows[0]!.status, "PENDING", "письмо ждёт шлюз, а не помечается SKIPPED")
  assert.equal(await processor.deliverNow("cmrelaykeep1"), "QUEUED")
})

test("маршруты relay: выключенный режим — 404, неверное тело — 400, лишние поля в результате — отказ", async () => {
  const store = memoryStore([row("cmrelayhttp1")])
  const service = createRelayService({ store, sender, limits: () => DEFAULT_LIMITS, clock: () => NOW })
  const audits: unknown[] = []
  const on = createRelayHandlers({ service: () => service, env: () => ({ EMAIL_TRANSPORT: "connector_relay" }), audit: async (entry) => void audits.push(entry) })
  const off = createRelayHandlers({ service: () => service, env: () => ({}) })
  const ctx = (body: unknown) => ({ request: new Request("http://x/", { method: "POST", body: JSON.stringify(body) }), params: {} as Record<string, never>, clientIp: null, connectorId: "lan-gw-1" })
  assert.equal((await off.claim(ctx({ schemaVersion: 1, limit: 5 }))).status, 404)
  assert.equal((await on.claim(ctx({ schemaVersion: 1, limit: 500 }))).status, 400)
  const claimed = await on.claim(ctx({ schemaVersion: 1, limit: 5 }))
  assert.equal(claimed.status, 200)
  assert.equal(claimed.headers.get("cache-control"), "no-store")
  const body = (await claimed.json()) as { jobs: Array<{ id: string; lease: number }> }
  assert.equal(body.jobs.length, 1)
  assert.ok(!relayResultRequestSchema.safeParse({ schemaVersion: 1, results: [{ id: "x", lease: 1, outcome: "SENT", route: null, smtpCode: null, detail: null, extra: 1 }] }).success)
  const result = await on.result(ctx({ schemaVersion: 1, results: [{ id: body.jobs[0]!.id, lease: body.jobs[0]!.lease, outcome: "SENT", route: "exchange-587", smtpCode: 250, detail: null }] }))
  assert.deepEqual(await result.json(), { schemaVersion: 1, accepted: 1, stale: 0 })
  assert.equal(audits.length, 1, "действие коннектора записано в журнал")
})

test("relay: зависшее письмо после истечения maxAttempts завершается FAILED, а не зацикливается каждые 10 минут", async () => {
  const store = memoryStore([row("cmrelaystuck1", { maxAttempts: 2 })])
  let now = NOW
  const service = createRelayService({ store, sender, limits: () => DEFAULT_LIMITS, clock: () => now })

  // Попытка 1 и попытка 2 (после истечения 10-минутной аренды RELAY_LOCK_MS) выдаются шлюзу.
  const first = await service.claim(10, "lan-gw-1")
  assert.equal(first.length, 1)
  assert.equal(first[0]!.lease, 1)

  now = new Date(now.getTime() + 10 * 60_000 + 3_000)
  const second = await service.claim(10, "lan-gw-1")
  assert.equal(second.length, 1)
  assert.equal(second[0]!.lease, 2)

  // После ещё 10 минут attempts превышает maxAttempts: запись закрывается FAILED и больше не отдаётся шлюзу.
  now = new Date(now.getTime() + 10 * 60_000 + 3_000)
  const third = await service.claim(10, "lan-gw-1")
  assert.equal(third.length, 0)
  assert.equal(store.rows[0]!.status, "FAILED")
  assert.equal(store.rows[0]!.lastError, "RELAY_LEASE_EXHAUSTED")
})

test("relay: некорректный адрес с обратным слешем не отравляет весь пакет claim", async () => {
  const store = memoryStore([
    row("cmrelaybad001", { to: "bad\\addr@example.test" }),
    row("cmrelaygood01", { to: "ok@example.test" }),
  ])
  const service = createRelayService({ store, sender, limits: () => DEFAULT_LIMITS, clock: () => NOW })
  const jobs = await service.claim(10, "lan-gw-1")
  assert.deepEqual(jobs.map((job) => job.id), ["cmrelaygood01"])
  assert.equal(store.rows[0]!.status, "FAILED")
  assert.equal(store.rows[0]!.lastError, "INVALID_RECIPIENT")
})
