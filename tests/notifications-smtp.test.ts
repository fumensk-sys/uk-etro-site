/**
 * Сквозная проверка канала e-mail (ТЗ 3.3.6, демо 1): письма из очереди уходят
 * через настоящий SMTP-транспорт (nodemailer) в локальный приёмник. Приёмник
 * поднимается в тесте на 127.0.0.1 — без Docker и без внешней сети, как
 * Mailpit на стенде разработчика (docs/SMTP-ACTIVATION.md).
 */
import assert from "node:assert/strict"
import { createServer, type AddressInfo, type Server } from "node:net"
import test from "node:test"
import { DEFAULT_LIMITS, readSmtpConfig } from "../lib/notifications/email/config"
import { createOutboxProcessor, type ClaimedEmail, type OutboxStore } from "../lib/notifications/email/outbox"
import { createSmtpTransport } from "../lib/notifications/email/transport"

type Received = { from: string; to: string[]; data: string }

/** Минимальный SMTP-приёмник: EHLO, MAIL, RCPT, DATA. `rejectRcpt` — ответ 550 на адрес. */
function startSmtpSink(options: { rejectRcpt?: (address: string) => boolean } = {}) {
  const received: Received[] = []
  const server: Server = createServer((socket) => {
    socket.setEncoding("utf8")
    let buffer = ""
    let inData = false
    let current: Received = { from: "", to: [], data: "" }
    const reply = (line: string) => socket.write(`${line}\r\n`)
    reply("220 sink.local ESMTP")
    socket.on("data", (chunk: string) => {
      buffer += chunk
      let index: number
      while ((index = buffer.indexOf("\r\n")) >= 0) {
        const line = buffer.slice(0, index)
        buffer = buffer.slice(index + 2)
        if (inData) {
          if (line === ".") {
            inData = false
            received.push(current)
            current = { from: "", to: [], data: "" }
            reply("250 OK queued")
          } else {
            current.data += `${line.startsWith("..") ? line.slice(1) : line}\n`
          }
          continue
        }
        const command = line.slice(0, 4).toUpperCase()
        if (command === "EHLO" || command === "HELO") reply("250 sink.local")
        else if (command === "MAIL") {
          current.from = /<([^>]*)>/.exec(line)?.[1] ?? ""
          reply("250 OK")
        } else if (command === "RCPT") {
          const address = /<([^>]*)>/.exec(line)?.[1] ?? ""
          if (options.rejectRcpt?.(address)) reply("550 5.1.1 No such user")
          else {
            current.to.push(address)
            reply("250 OK")
          }
        } else if (command === "DATA") {
          inData = true
          reply("354 End data with <CR><LF>.<CR><LF>")
        } else if (command === "RSET") {
          current = { from: "", to: [], data: "" }
          reply("250 OK")
        } else if (command === "QUIT") {
          reply("221 Bye")
          socket.end()
        } else reply("502 Command not implemented")
      }
    })
  })
  return new Promise<{ port: number; received: Received[]; close: () => Promise<void> }>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve({
        port: (server.address() as AddressInfo).port,
        received,
        close: () => new Promise((done) => server.close(() => done())),
      })
    })
  })
}

function queue(rows: Array<ClaimedEmail & { status: string }>) {
  const store: OutboxStore = {
    async countSentSince() {
      return 0
    },
    async claimDue(_now, limit) {
      return rows
        .filter((row) => row.status === "PENDING")
        .slice(0, limit)
        .map((row) => {
          row.status = "SENDING"
          row.attempts += 1
          return { ...row }
        })
    },
    async claimById() {
      return null
    },
    async finish(email, update) {
      rows.find((row) => row.id === email.id)!.status = update.status
    },
    async skipAllPending() {
      return 0
    },
  }
  return store
}

function email(id: string, to: string): ClaimedEmail & { status: string } {
  return {
    id,
    category: "notification:request.assigned",
    to,
    subject: "Вам назначена заявка: Протечка",
    text: "Офис 101. Срок выполнения: 06.10.2026 19:00.",
    html: null,
    sensitive: false,
    attempts: 0,
    maxAttempts: 3,
    expiresAt: null,
    deliveryId: null,
    status: "PENDING",
  }
}

test("queued mail goes out through SMTP from the single allowed sender", async (t) => {
  const sink = await startSmtpSink({ rejectRcpt: (address) => address.startsWith("ghost@") })
  t.after(() => sink.close())
  const config = readSmtpConfig({
    SMTP_HOST: "127.0.0.1",
    SMTP_PORT: String(sink.port),
    SMTP_FROM: "УК ЭТРО <noreply@uketro.test>",
  })
  assert.ok(config)
  const rows = [email("m1", "worker@example.test"), email("m2", "ghost@example.test")]
  const report = await createOutboxProcessor({
    store: queue(rows),
    transport: () => createSmtpTransport(config),
    limits: () => DEFAULT_LIMITS,
  }).processBatch()

  assert.deepEqual([report.sent, report.failed], [1, 1])
  assert.deepEqual(rows.map((row) => row.status), ["SENT", "FAILED"])
  assert.equal(sink.received.length, 1)
  const [message] = sink.received
  assert.equal(message.from, "noreply@uketro.test")
  assert.deepEqual(message.to, ["worker@example.test"])
  assert.match(message.data, /Message-ID: <m1@uketro\.test>/i)
  assert.match(message.data, /Auto-Submitted: auto-generated/i)
})
