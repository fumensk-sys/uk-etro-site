/**
 * Сквозной путь восстановления пароля: запрос → письмо со ссылкой
 * `/reset-password#token=…` → форма → POST подтверждения.
 *
 * Регрессия r2: в режиме `EMAIL_TRANSPORT=connector_relay` письмо ставилось в
 * `EmailOutbox` (outcome QUEUED), но старый маппер считал это отказом доставки.
 * Сервис сразу помечал токен использованным, и ссылка из уже доставленного
 * письма отвечала 400 «Ссылка недействительна».
 */
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import test from "node:test"
import { NextRequest } from "next/server"
import { makePasswordResetService, type PasswordResetTokenRecord } from "../lib/auth/password-reset-service"
import { createPasswordResetConfirmHandler } from "../lib/auth/password-reset-confirm-route"
import { readResetTokenFromHash } from "../lib/auth/reset-token"
import { createLegacyMailer } from "../lib/notifications/email/legacy"
import { buildConfirmationMail } from "../lib/inquiries/notify"
import { ResetPasswordClient } from "../app/reset-password/reset-password-client"

const NOW = new Date("2026-11-30T00:00:00.000Z")

function hash(value: string) {
  return createHash("sha256").update(value).digest("hex")
}

function createHarness() {
  const user = { id: "user-1", email: "tenant@example.ru", isActive: true, password: "old-password", sessionVersion: 1 }
  const tokens: Array<PasswordResetTokenRecord & { invalidated: boolean }> = []
  const audits: Array<{ type: string; success: boolean }> = []
  const revoked: string[] = []
  const enqueued: Array<{ text: string; sensitive: boolean }> = []

  const repository = {
    async findUserByEmail(email: string) {
      return email === user.email ? { id: user.id, email: user.email, isActive: user.isActive } : null
    },
    async createToken(input: { userId: string; tokenHash: string; expiresAt: Date }) {
      const row = { id: `tok-${tokens.length + 1}`, usedAt: null, invalidated: false, ...input }
      tokens.push(row)
      return row
    },
    async invalidateToken(id: string) {
      const row = tokens.find((token) => token.id === id)
      if (row) {
        row.invalidated = true
        row.usedAt = NOW
      }
    },
    async findValidToken(tokenHash: string, at: Date) {
      return (
        tokens.find(
          (token) =>
            token.tokenHash === tokenHash &&
            token.usedAt === null &&
            !token.invalidated &&
            token.expiresAt.getTime() > at.getTime(),
        ) ?? null
      )
    },
    async confirmReset(input: { tokenId: string; userId: string; passwordHash: string; now: Date }) {
      const token = tokens.find((row) => row.id === input.tokenId)
      if (!token || input.userId !== user.id) throw new Error("INVALID_RESET")
      token.usedAt = input.now
      user.password = input.passwordHash
      user.sessionVersion += 1
    },
  }

  // Очередь релея: письмо принято в EmailOutbox, отправляет LAN-шлюз.
  const mailer = createLegacyMailer({
    isConfigured: () => true,
    hasDatabase: () => true,
    async enqueue(input) {
      enqueued.push({ text: input.text, sensitive: input.sensitive ?? false })
      return `outbox-${enqueued.length}`
    },
    async deliverNow() {
      return "QUEUED"
    },
  })

  const service = makePasswordResetService({
    repository,
    sessionService: {
      async revokeAllUserSessions(userId: string) {
        revoked.push(userId)
      },
    },
    mailAdapter: {
      isConfigured: () => true,
      sendPasswordReset: (input) => mailer.sendPasswordResetMail(input),
    },
    clock: () => NOW,
    randomToken: () => "raw-fragment-token",
    writeSecurityAudit: async (event) => {
      audits.push(event)
    },
    getPublicOrigin: () => "https://uketro.ru",
    hashPassword: async (password) => `hashed:${password}`,
  })

  return { user, tokens, audits, revoked, enqueued, mailer, service }
}

function confirmRequest(token: string, password: string) {
  return new NextRequest("https://uketro.ru/api/auth/password-reset/confirm", {
    method: "POST",
    headers: { origin: "https://uketro.ru", "content-type": "application/json" },
    body: JSON.stringify({ token, password }),
  })
}

test("relay QUEUED is not a delivery failure: the reset link stays valid until confirm", async () => {
  const harness = createHarness()
  const accepted = await harness.service.requestPasswordReset("tenant@example.ru")

  assert.deepEqual(accepted, { ok: true, code: "ACCEPTED" })
  assert.equal(harness.tokens.length, 1)
  assert.equal(harness.tokens[0].usedAt, null, "токен не аннулируется, пока письмо в очереди")
  assert.equal(harness.enqueued.length, 1)
  assert.equal(harness.enqueued[0].sensitive, true)

  const link = /https:\/\/uketro\.ru\/reset-password#token=\S+/.exec(harness.enqueued[0].text)?.[0]
  assert.ok(link, "письмо содержит ссылку с фрагментом")
  assert.ok(link.endsWith("#token=raw-fragment-token"))
  const token = readResetTokenFromHash(new URL(link).hash)
  assert.equal(token, "raw-fragment-token")

  // Рендер формы до отправки: пользователь видит форму, а не «Ссылка недействительна».
  const form = renderToStaticMarkup(createElement(ResetPasswordClient))
  assert.match(form, /Новый пароль/)
  assert.match(form, /Сохранить пароль/)
  assert.doesNotMatch(form, /Ссылка недействительна/)

  const POST = createPasswordResetConfirmHandler({
    confirmPasswordReset: harness.service.confirmPasswordReset,
    env: { APP_BASE_URL: "https://uketro.ru" } as unknown as NodeJS.ProcessEnv,
  })
  const confirmed = await POST(confirmRequest(token, "new-strong-password"))
  assert.equal(confirmed.status, 200)
  assert.deepEqual(await confirmed.json(), { ok: true })
  assert.ok(harness.tokens[0].usedAt)
  assert.equal(harness.user.password, "hashed:new-strong-password")
  assert.deepEqual(harness.revoked, ["user-1"])
  assert.ok(harness.audits.some((event) => event.type === "PASSWORD_RESET_SUCCESS" && event.success))

  const replay = await POST(confirmRequest(token, "another-strong-password"))
  assert.equal(replay.status, 400)
  assert.deepEqual(await replay.json(), { error: "RESET_INVALID" })
})

test("queued mail reports queued, not a hard failure", async () => {
  const enqueued: string[] = []
  const mailer = createLegacyMailer({
    isConfigured: () => true,
    hasDatabase: () => true,
    async enqueue() {
      enqueued.push("outbox-1")
      return "outbox-1"
    },
    async deliverNow() {
      return "QUEUED"
    },
  })

  assert.deepEqual(
    await mailer.sendMailSafe({ to: "tenant@example.ru", subject: "Тема", text: "Текст" }),
    { delivered: false, reason: "failed", queued: true },
  )
  await assert.doesNotReject(
    mailer.sendPasswordResetMail({ to: "tenant@example.ru", resetLink: "https://uketro.ru/reset-password#token=x" }),
  )
  assert.equal(enqueued.length, 2)
})

test("inquiry confirmation letter uses Russian wording instead of e-mail", () => {
  const mail = buildConfirmationMail({ number: 9, serviceLabel: "Клининг" })
  assert.match(mail.text, /электронной почте/)
  assert.doesNotMatch(mail.text, /e-?mail/i)
  assert.doesNotMatch(mail.subject, /e-?mail/i)
})
