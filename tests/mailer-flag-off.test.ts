/**
 * Пока флаг `notifications` выключен (production по умолчанию), письма Этапа 1
 * идут прежней прямой отправкой: без очереди `EmailOutbox`, без новых таблиц
 * и с прежними строками журнала. Очередь подключается только с флагом.
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { createDirectMailer } from "../lib/notifications/email/direct"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")

function capture() {
  const lines: string[] = []
  const info = console.info
  const error = console.error
  console.info = (...args: unknown[]) => void lines.push(args.map(String).join(" "))
  console.error = (...args: unknown[]) => void lines.push(args.map(String).join(" "))
  return {
    lines,
    restore() {
      console.info = info
      console.error = error
    },
  }
}

const SMTP = { SMTP_HOST: "smtp.example.test", SMTP_FROM: "noreply@uketro.ru", SMTP_PORT: "2525" }

test("flag off: configured SMTP sends directly, as in Stage 1", async () => {
  const sent: unknown[] = []
  const seenEnv: unknown[] = []
  const mailer = createDirectMailer({
    env: () => SMTP,
    createTransport: async (env) => {
      seenEnv.push(env)
      return { sendMail: async (mail) => void sent.push(mail) }
    },
  })
  const log = capture()
  try {
    const result = await mailer.sendMailSafe({ to: "a@example.test", subject: "Тема", text: "Строка 1\nСтрока 2" })
    assert.deepEqual(result, { delivered: true })
  } finally {
    log.restore()
  }
  assert.deepEqual(sent, [
    { from: "noreply@uketro.ru", to: "a@example.test", subject: "Тема", text: "Строка 1\nСтрока 2", html: "<p>Строка 1<br/>Строка 2</p>" },
  ])
  assert.deepEqual(seenEnv, [SMTP])
  assert.deepEqual(log.lines, ["[mailer] sent"])
})

test("flag off: missing SMTP is not-configured with the Stage 1 log line", async () => {
  const mailer = createDirectMailer({ env: () => ({}) })
  const log = capture()
  try {
    assert.deepEqual(await mailer.sendMailSafe({ to: "a@example.test", subject: "Т", text: "т" }), {
      delivered: false,
      reason: "not-configured",
    })
    await assert.rejects(mailer.sendPasswordResetMail({ to: "a@example.test", resetLink: "https://uketro.ru/r" }), /SMTP_NOT_CONFIGURED/)
  } finally {
    log.restore()
  }
  assert.ok(log.lines.every((line) => line === "[mailer] SMTP skip (not configured)"))
})

test("flag off: transport error is failed, not delivered", async () => {
  const mailer = createDirectMailer({
    env: () => SMTP,
    createTransport: async () => ({
      sendMail: async () => {
        throw new Error("ECONNREFUSED")
      },
    }),
  })
  const log = capture()
  try {
    assert.deepEqual(await mailer.sendMailSafe({ to: "a@example.test", subject: "Т", text: "т" }), { delivered: false, reason: "failed" })
    await assert.rejects(mailer.sendPasswordResetMail({ to: "a@example.test", resetLink: "x" }), /SMTP_TRANSPORT_FAILED/)
  } finally {
    log.restore()
  }
})

test("lib/mailer.ts loads the queue and Prisma only lazily, behind the notifications flag", () => {
  const source = readFileSync(join(root, "lib", "mailer.ts"), "utf8")
  const staticImports = [...source.matchAll(/^import .* from "([^"]+)"/gm)].map((match) => match[1])
  assert.deepEqual(staticImports.sort(), [
    "@/lib/capabilities",
    "@/lib/notifications/email/config",
    "@/lib/notifications/email/direct",
    "@/lib/notifications/email/legacy",
  ])
  assert.match(source, /import type \{[^}]*\} from "@\/lib\/notifications\/email\/legacy"/)
  assert.match(source, /if \(!queueEnabled\(\)\) return direct\.sendMailSafe\(message\)/)
  assert.match(source, /getCapability\("notifications"\)\.enabled/)
})

test("lib/mailer.ts with the flag off and no SMTP reports not-configured", async () => {
  const saved = { flag: process.env.UKETRO_FEATURE_NOTIFICATIONS, host: process.env.SMTP_HOST }
  delete process.env.UKETRO_FEATURE_NOTIFICATIONS
  delete process.env.SMTP_HOST
  const log = capture()
  try {
    const { sendMailSafe } = await import("../lib/mailer")
    assert.deepEqual(await sendMailSafe({ to: "a@example.test", subject: "Т", text: "т" }), {
      delivered: false,
      reason: "not-configured",
    })
  } finally {
    log.restore()
    if (saved.flag !== undefined) process.env.UKETRO_FEATURE_NOTIFICATIONS = saved.flag
    if (saved.host !== undefined) process.env.SMTP_HOST = saved.host
  }
  assert.deepEqual(log.lines, ["[mailer] SMTP skip (not configured)"])
})

test("notify() with the flag off returns FEATURE_DISABLED without touching the database", async () => {
  const saved = process.env.UKETRO_FEATURE_NOTIFICATIONS
  delete process.env.UKETRO_FEATURE_NOTIFICATIONS
  try {
    const { notify } = await import("../lib/notifications")
    assert.deepEqual(await notify({ type: "request.created", requestId: "r1" }), {
      status: "skipped",
      reason: "FEATURE_DISABLED",
    })
  } finally {
    if (saved !== undefined) process.env.UKETRO_FEATURE_NOTIFICATIONS = saved
  }
})

test("flag on: недоступная таблица очереди не роняет бизнес-операцию", async () => {
  const { createLegacyMailer } = await import("../lib/notifications/email/legacy")
  const broken = async () => {
    throw new Error('relation "EmailOutbox" does not exist')
  }
  const mailer = createLegacyMailer({
    isConfigured: () => true,
    hasDatabase: () => true,
    enqueue: broken,
    deliverNow: broken,
  })
  assert.deepEqual(await mailer.sendMailSafe({ to: "a@example.test", subject: "Новая заявка", text: "т" }), {
    delivered: false,
    reason: "failed",
  })
  assert.doesNotThrow(() => mailer.sendMailBackground({ to: "a@example.test", subject: "т", text: "т" }))
  await assert.rejects(mailer.sendPasswordResetMail({ to: "a@example.test", resetLink: "x" }), /SMTP_TRANSPORT_FAILED/)

  const unconfigured = createLegacyMailer({ isConfigured: () => false, hasDatabase: () => true, enqueue: broken, deliverNow: broken })
  assert.deepEqual(await unconfigured.sendMailSafe({ to: "a@example.test", subject: "т", text: "т" }), {
    delivered: false,
    reason: "not-configured",
  })
})
