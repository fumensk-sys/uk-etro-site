/**
 * Восстановление пароля при `EMAIL_TRANSPORT=connector_relay`: площадка не хранит SMTP-паролей,
 * письма забирает почтовый шлюз из `EmailOutbox`. Готовность почты не должна требовать `SMTP_HOST`,
 * иначе форма показывает «Сервис временно недоступен» при исправном канале.
 */
import assert from "node:assert/strict"
import test from "node:test"
import { NextRequest } from "next/server"
import { createPasswordResetRequestHandler } from "../lib/auth/password-reset-request-route"
import { isSmtpConfigured } from "../lib/mailer"
import { isSmtpConfigured as isTransportConfigured, readEmailTransport } from "../lib/notifications/email/config"

const RELAY_ENV = {
  EMAIL_TRANSPORT: "connector_relay",
  SMTP_FROM: "УК ЭТРО <noreply@uketro.ru>",
} as const

test("relay: почта настроена по SMTP_FROM даже без SMTP_HOST", () => {
  assert.equal(readEmailTransport(RELAY_ENV), "connector_relay")
  assert.equal(isTransportConfigured(RELAY_ENV), true)
  assert.equal(isSmtpConfigured(RELAY_ENV), true)
  // Без разрешённого отправителя релей не считается настроенным.
  assert.equal(isSmtpConfigured({ EMAIL_TRANSPORT: "connector_relay" }), false)
})

test("relay: прямой режим по-прежнему требует SMTP_HOST и SMTP_FROM", () => {
  assert.equal(isSmtpConfigured({ SMTP_FROM: "noreply@uketro.ru" }), false)
  assert.equal(isSmtpConfigured({ SMTP_HOST: "smtp.uketro.ru", SMTP_FROM: "noreply@uketro.ru" }), true)
})

test("relay: запрос сброса пароля принимается и ставит письмо в очередь", async () => {
  const requested: string[] = []
  const consume = async () => ({ allowed: true, retryAfterSeconds: 0 })
  const POST = createPasswordResetRequestHandler({
    consumeRateLimit: consume,
    // deps.isSmtpConfigured не передан: проверка берётся из окружения (режим релея).
    async requestPasswordReset(email) {
      requested.push(email)
      return { ok: true, code: "ACCEPTED" }
    },
    env: { ...RELAY_ENV, APP_BASE_URL: "https://uketro.ru", NODE_ENV: "test" } as NodeJS.ProcessEnv,
  })

  const request = new NextRequest("https://uketro.ru/api/auth/password-reset/request", {
    method: "POST",
    headers: { origin: "https://uketro.ru", "content-type": "application/json" },
    body: JSON.stringify({ email: "tenant@example.ru" }),
  })
  const response = await POST(request)

  assert.equal(response.status, 202)
  assert.deepEqual(await response.json(), { accepted: true })
  assert.deepEqual(requested, ["tenant@example.ru"])
})
