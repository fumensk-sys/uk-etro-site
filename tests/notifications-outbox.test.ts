import assert from "node:assert/strict"
import test from "node:test"
import { DEFAULT_LIMITS, type OutboxLimits } from "../lib/notifications/email/config"
import {
  createOutboxProcessor,
  retryDelayMs,
  type ClaimedEmail,
  type OutboxStore,
  type OutboxUpdate,
} from "../lib/notifications/email/outbox"
import type { MailTransport, OutgoingMail } from "../lib/notifications/email/transport"

type Row = ClaimedEmail & { status: string; nextAttemptAt: Date; lockedUntil: Date | null; sentAt: Date | null; lastError: string | null; delivery: string | null }

function row(id: string, overrides: Partial<Row> = {}): Row {
  return {
    id,
    category: "notification:request.assigned",
    to: `${id}@example.test`,
    subject: "Тема",
    text: "Текст",
    html: null,
    sensitive: false,
    attempts: 0,
    maxAttempts: 3,
    expiresAt: null,
    deliveryId: `d-${id}`,
    status: "PENDING",
    nextAttemptAt: new Date(0),
    lockedUntil: null,
    sentAt: null,
    lastError: null,
    delivery: "CREATED",
    ...overrides,
  }
}

function memoryOutbox(rows: Row[]) {
  const updates: Array<{ id: string; update: OutboxUpdate }> = []
  const claimable = (item: Row, now: Date) =>
    (item.status === "PENDING" && item.nextAttemptAt <= now) ||
    (item.status === "SENDING" && item.lockedUntil !== null && item.lockedUntil <= now)
  const claim = (item: Row, lockUntil: Date): ClaimedEmail => {
    item.status = "SENDING"
    item.lockedUntil = lockUntil
    item.attempts += 1
    return { ...item }
  }
  const store: OutboxStore = {
    async countSentSince(since) {
      return rows.filter((item) => item.status === "SENT" && item.sentAt && item.sentAt >= since).length
    },
    async claimDue(now, limit, lockUntil) {
      return rows.filter((item) => claimable(item, now)).slice(0, limit).map((item) => claim(item, lockUntil))
    },
    async claimById(id, now, lockUntil) {
      const item = rows.find((candidate) => candidate.id === id)
      return item && claimable(item, now) ? claim(item, lockUntil) : null
    },
    async finish(email, update) {
      updates.push({ id: email.id, update })
      const item = rows.find((candidate) => candidate.id === email.id)!
      item.status = update.status
      item.lastError = update.error
      item.lockedUntil = null
      item.delivery = update.delivery
      if (update.nextAttemptAt) item.nextAttemptAt = update.nextAttemptAt
      if (update.status === "SENT") item.sentAt = update.now
    },
    async skipAllPending(_now, reason) {
      const pending = rows.filter((item) => item.status === "PENDING")
      for (const item of pending) {
        item.status = "SKIPPED"
        item.lastError = reason
        item.delivery = "SKIPPED"
      }
      return pending.length
    },
  }
  return { store, rows, updates }
}

function transport(behaviour: (mail: OutgoingMail) => void = () => {}) {
  const sent: OutgoingMail[] = []
  const instance: MailTransport = {
    async send(mail) {
      behaviour(mail)
      sent.push(mail)
    },
    close() {},
  }
  return { instance, sent }
}

const NOW = new Date("2026-10-06T08:00:00.000Z")

function processor(store: OutboxStore, mail: MailTransport | null, limits: Partial<OutboxLimits> = {}, now = () => NOW) {
  return createOutboxProcessor({
    store,
    transport: async () => mail,
    limits: () => ({ ...DEFAULT_LIMITS, ...limits }),
    clock: now,
    random: () => 0.5,
  })
}

function smtpError(code: string, responseCode?: number) {
  return Object.assign(new Error(`smtp ${code}`), { code, responseCode })
}

test("SMTP not configured: pending mail is SKIPPED, not delivered and not failed", async () => {
  const memory = memoryOutbox([row("a"), row("b")])
  const report = await processor(memory.store, null).processBatch()
  assert.equal(report.smtpConfigured, false)
  assert.equal(report.skipped, 2)
  assert.equal(report.sent, 0)
  assert.deepEqual(memory.rows.map((item) => [item.status, item.delivery, item.lastError]), [
    ["SKIPPED", "SKIPPED", "SMTP_NOT_CONFIGURED"],
    ["SKIPPED", "SKIPPED", "SMTP_NOT_CONFIGURED"],
  ])
})

test("delivered mail is SENT and the notification delivery becomes SENT", async () => {
  const memory = memoryOutbox([row("a")])
  const mail = transport()
  const report = await processor(memory.store, mail.instance).processBatch()
  assert.equal(report.sent, 1)
  assert.equal(mail.sent[0].outboxId, "a")
  assert.deepEqual([memory.rows[0].status, memory.rows[0].delivery], ["SENT", "SENT"])
})

test("unreachable SMTP keeps the mail queued with the error logged, and it goes out after recovery", async () => {
  const memory = memoryOutbox([row("a")])
  let clock = NOW
  const down = transport(() => {
    throw smtpError("ECONNREFUSED")
  })
  const first = await processor(memory.store, down.instance, {}, () => clock).processBatch()
  assert.equal(first.retried, 1)
  assert.equal(memory.rows[0].status, "PENDING")
  assert.match(memory.rows[0].lastError ?? "", /^ECONNREFUSED/)
  assert.equal(memory.rows[0].delivery, "CREATED")
  assert.equal(memory.rows[0].nextAttemptAt.getTime(), NOW.getTime() + 60_000)

  // До срока повтора письмо не трогается.
  const early = await processor(memory.store, transport().instance, {}, () => clock).processBatch()
  assert.equal(early.sent, 0)

  clock = new Date(NOW.getTime() + 61_000)
  const up = transport()
  const second = await processor(memory.store, up.instance, {}, () => clock).processBatch()
  assert.equal(second.sent, 1)
  assert.deepEqual([memory.rows[0].status, memory.rows[0].attempts], ["SENT", 2])
})

test("permanent SMTP rejection fails at once", async () => {
  const memory = memoryOutbox([row("a")])
  const rejecting = transport(() => {
    throw smtpError("EENVELOPE", 550)
  })
  const report = await processor(memory.store, rejecting.instance).processBatch()
  assert.equal(report.failed, 1)
  assert.deepEqual([memory.rows[0].status, memory.rows[0].delivery], ["FAILED", "FAILED"])
})

test("transient errors stop after maxAttempts", async () => {
  const memory = memoryOutbox([row("a", { attempts: 2, maxAttempts: 3 })])
  const down = transport(() => {
    throw smtpError("ETIMEDOUT")
  })
  const report = await processor(memory.store, down.instance).processBatch()
  assert.equal(report.failed, 1)
  assert.equal(memory.rows[0].status, "FAILED")
})

test("per-minute limit holds back the rest of the queue", async () => {
  const memory = memoryOutbox([row("a"), row("b"), row("c")])
  const mail = transport()
  const first = await processor(memory.store, mail.instance, { perMinute: 2 }).processBatch()
  assert.equal(first.sent, 2)
  const second = await processor(memory.store, mail.instance, { perMinute: 2 }).processBatch()
  assert.equal(second.rateLimited, true)
  assert.equal(memory.rows[2].status, "PENDING")
})

test("expired sensitive mail is not sent", async () => {
  const memory = memoryOutbox([row("a", { sensitive: true, expiresAt: new Date(NOW.getTime() - 1) })])
  const mail = transport()
  const report = await processor(memory.store, mail.instance).processBatch()
  assert.equal(report.expired, 1)
  assert.equal(mail.sent.length, 0)
  assert.equal(memory.rows[0].status, "EXPIRED")
})

test("address outside the allowed list is skipped", async () => {
  const memory = memoryOutbox([row("a")])
  const mail = transport()
  const report = await processor(memory.store, mail.instance, { allowedRecipients: ["@uketro.ru"] }).processBatch()
  assert.equal(report.skipped, 1)
  assert.equal(mail.sent.length, 0)
  assert.equal(memory.rows[0].lastError, "RECIPIENT_NOT_ALLOWED")
})

test("a claimed row is not sent twice by a second slot", async () => {
  const memory = memoryOutbox([row("a")])
  const claimed = await memory.store.claimDue(NOW, 10, new Date(NOW.getTime() + 300_000))
  assert.equal(claimed.length, 1)
  const mail = transport()
  assert.equal(await processor(memory.store, mail.instance).deliverNow("a"), "BUSY")
  assert.equal(mail.sent.length, 0)
})

test("retry delay grows and is capped", () => {
  const fixed = () => 0.5
  assert.equal(retryDelayMs(1, fixed), 60_000)
  assert.equal(retryDelayMs(2, fixed), 120_000)
  assert.equal(retryDelayMs(8, fixed), 14_400_000)
  assert.equal(retryDelayMs(50, fixed), 14_400_000)
})
