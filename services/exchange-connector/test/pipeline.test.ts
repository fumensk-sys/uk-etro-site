import assert from "node:assert/strict"
import { existsSync, mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import test from "node:test"
import { configSchema } from "../src/config.js"
import { Connector } from "../src/connector.js"
import { createEwsClient } from "../src/ews/client.js"
import { startMockEws } from "../src/ews/mock-server.js"
import { silentLogger } from "../src/log.js"
import { createPlatformClient } from "../src/platform/client.js"
import { Queue } from "../src/queue.js"
import type { Scanner } from "../src/scan.js"
import { startFakePlatform } from "./support/fake-platform.js"
import { EICAR, mail, PDF } from "./support/mail.js"

// Сценарий 9 (ТЗ 5.1): обрыв связи и перезапуск не теряют подтверждённых элементов и не дублируют их.

const TOKEN = "connector-test-token-0123456789"
const scanner: Scanner = async (content) =>
  content.includes("EICAR")
    ? { status: "INFECTED", engine: "test", signature: "Eicar-Test-Signature", scannedAt: new Date().toISOString() }
    : { status: "CLEAN", engine: "test", signature: null, scannedAt: new Date().toISOString() }

async function setup(t: test.TestContext, pageSize = 2) {
  const dir = mkdtempSync(path.join(tmpdir(), "connector-"))
  const ews = await startMockEws({ username: "svc-connector", password: "mock-password", pageSize })
  const platform = await startFakePlatform(TOKEN)
  t.after(async () => {
    await ews.close()
    await platform.close()
  })
  const config = configSchema.parse({
    connectorId: "etro-connector-01",
    source: { key: "exchange-main", kind: "EXCHANGE_MAILBOX" },
    platform: { baseUrl: platform.url, tokenFile: "/unused", timeoutMs: 2000 },
    ews: { url: ews.url, username: "svc-connector", passwordFile: "/unused", pageSize, timeoutMs: 2000 },
    internalDomains: ["uk.example.ru"],
    queue: { path: path.join(dir, "queue.sqlite") },
    quarantineDir: path.join(dir, "quarantine"),
    scan: { mode: "none" },
    retry: { baseSeconds: 1, maxSeconds: 1 },
  })
  let clock = Date.parse("2026-10-06T03:00:00Z")
  const make = (token = TOKEN) => {
    const queue = new Queue(config.queue.path, () => clock)
    const connector = new Connector({
      config,
      queue,
      ews: createEwsClient({ ...config.ews, password: "mock-password" }),
      platform: createPlatformClient({ ...config.platform, token }),
      scanner,
      log: silentLogger,
      now: () => clock,
      random: () => 1,
    })
    return { queue, connector }
  }
  const advance = (ms: number) => { clock += ms }
  return { ews, platform, make, advance, config }
}

async function drain(connector: Connector, advance: (ms: number) => void, rounds = 10) {
  for (let round = 0; round < rounds; round += 1) {
    await connector.syncOnce()
    await connector.processDue()
    advance(2000)
  }
}

test("сценарий 9: повторная обработка ящика не создаёт дубликатов (письма с вложениями, полная пересинхронизация)", async (t) => {
  const { ews, platform, make, advance } = await setup(t)
  ews.addItem(mail({ id: 1, attachments: [{ name: "Счёт.pdf", type: "application/pdf", content: PDF }] }))
  ews.addItem(mail({ id: 2, attachments: [{ name: "акт.pdf", type: "application/pdf", content: EICAR }] }))
  ews.addItem(mail({ id: 3 }))
  const { queue, connector } = make()
  await drain(connector, advance, 3)

  assert.equal(platform.messages.length, 3)
  assert.equal(platform.blobs.size, 1)
  assert.deepEqual(queue.counts(), { pending: 0, uncertain: 0, failed: 0, quarantined: 1, acked: 3 })

  // Полная пересинхронизация (например, после ErrorInvalidSyncStateData) возвращает те же элементы.
  ews.failNext("invalidSyncState", 1, "SyncFolderItems")
  await drain(connector, advance, 2)
  assert.equal(platform.messages.length, 3)
  assert.equal(platform.log.filter((entry) => entry.path === "/api/ingest/v1/messages").length, 3)
  queue.close()
})

test("сценарий 9: обрыв связи во время отправки — без потерь и без дублей после повтора (сверка через lookup)", async (t) => {
  const { ews, platform, make, advance } = await setup(t)
  ews.addItem(mail({ id: 1, attachments: [{ name: "Счёт.pdf", type: "application/pdf", content: PDF }] }))
  platform.faults.push({ path: /\/messages$/, kind: "drop-after" })
  const { queue, connector } = make()
  await connector.syncOnce()
  await connector.processDue()
  assert.equal(queue.counts().uncertain, 1)
  assert.equal(platform.messages.length, 1)

  await drain(connector, advance, 3)
  assert.equal(platform.messages.length, 1)
  assert.equal(platform.log.filter((entry) => entry.path === "/api/ingest/v1/messages").length, 1)
  assert.equal(queue.counts().acked, 1)
  queue.close()
})

test("сценарий 9: перезапуск процесса посреди очереди — подтверждённые не теряются и не дублируются", async (t) => {
  const { ews, platform, make, advance } = await setup(t, 1)
  for (let id = 1; id <= 4; id += 1) ews.addItem(mail({ id, attachments: [{ name: `doc-${id}.pdf`, type: "application/pdf", content: Buffer.concat([PDF, Buffer.from(String(id))]) }] }))

  const first = make()
  await first.connector.syncOnce()
  // Отправка вложения оборвалась, служба остановилась.
  platform.faults.push({ path: /\/blobs\//, kind: "drop-before" })
  await first.connector.processDue(2)
  first.queue.close()

  const second = make()
  await drain(second.connector, advance, 5)
  assert.equal(platform.messages.length, 4)
  assert.equal(platform.blobs.size, 4)
  assert.equal(new Set(platform.messages.map((m) => m.item)).size, 4)
  assert.equal(second.queue.counts().acked, 4)
  second.queue.close()
})

test("сценарий 9: обрыв связи с Exchange и недоступность платформы — ошибка видна, затем обмен восстанавливается", async (t) => {
  const { ews, platform, make, advance } = await setup(t)
  ews.addItem(mail({ id: 1 }))
  ews.addItem(mail({ id: 2 }))
  ews.failNext("busy", 1, "SyncFolderItems")
  ews.failNext("http500", 1, "GetItem")
  ews.failNext("drop", 1, "GetItem")
  platform.faults.push({ path: /\/messages$/, kind: "status", status: 503, code: "INTERNAL" })
  platform.faults.push({ path: /\/messages$/, kind: "status", status: 429, code: "RATE_LIMITED" })
  const { queue, connector } = make()
  await connector.syncOnce()
  assert.equal(queue.counts().pending, 0)
  await connector.report()
  assert.ok(platform.errors.has("source:exchange-main:FETCH"))

  await drain(connector, advance, 8)
  assert.equal(platform.messages.length, 2)
  assert.equal(queue.counts().acked, 2)
  await connector.report()
  assert.ok(platform.errors.get("source:exchange-main:FETCH")?.resolvedAt)
  queue.close()
})

test("сценарий 9: неверный токен останавливает отправку, состояние очереди видно на платформе", async (t) => {
  const { ews, platform, make, advance } = await setup(t)
  ews.addItem(mail({ id: 1 }))
  const wrong = make("wrong-token-0123456789")
  await drain(wrong.connector, advance, 2)
  assert.equal(wrong.connector.sendingBlocked, true)
  assert.equal(platform.messages.length, 0)
  assert.equal(wrong.queue.counts().uncertain + wrong.queue.counts().pending, 1)
  wrong.queue.close()

  const right = make()
  await drain(right.connector, advance, 2)
  await right.connector.report()
  const heartbeat = platform.heartbeats.at(-1) as { status: string; queue: { pending: number }; lastSuccessAt: string | null }
  assert.equal(platform.messages.length, 1)
  assert.equal(heartbeat.queue.pending, 0)
  assert.ok(heartbeat.lastSuccessAt)
  right.queue.close()
})

test("сценарий 9: ошибка видна в очереди ошибок на платформе, команда retry возвращает элемент в обработку", async (t) => {
  const { ews, platform, make, advance } = await setup(t)
  ews.addItem(mail({ id: 1 }))
  platform.faults.push({ path: /\/messages$/, kind: "status", status: 400, code: "VALIDATION_ERROR" })
  const { queue, connector } = make()
  await drain(connector, advance, 2)
  assert.equal(queue.counts().failed, 1)
  await connector.report()
  const error = [...platform.errors.values()][0] as { code: string; stage: string }
  assert.equal(error.code, "PLATFORM_REJECTED")
  assert.equal((platform.heartbeats.at(-1) as { status: string }).status, "DEGRADED")

  assert.equal(queue.retryFailed(), 1)
  await drain(connector, advance, 2)
  assert.equal(queue.counts().acked, 1)
  queue.close()
})

test("сценарий 9: файл с ошибкой (заражён) уходит в карантин на VM и виден на платформе", async (t) => {
  const { ews, platform, make, advance, config } = await setup(t)
  ews.addItem(mail({ id: 1, attachments: [
    { name: "Счёт.pdf", type: "application/pdf", content: PDF },
    { name: "акт.pdf", type: "application/pdf", content: EICAR },
  ] }))
  const { queue, connector } = make()
  await drain(connector, advance, 2)
  await connector.report()

  const [message] = platform.messages
  assert.deepEqual(message?.attachments.map((a) => [a.partKey, a.state, a.reason]), [["1", "STORED", null], ["2", "QUARANTINED", "INFECTED"]])
  const infected = message!.attachments[1]!.sha256
  assert.equal(platform.blobs.has(infected), false)
  assert.equal(existsSync(path.join(config.quarantineDir, infected)), true)
  assert.equal((platform.heartbeats.at(-1) as { queue: { quarantined: number } }).queue.quarantined, 1)
  assert.equal(queue.counts().acked, 1)
  queue.close()
})
