import assert from "node:assert/strict"
import { test } from "node:test"
import { sendMailSafe } from "../lib/mailer"

const smtpVariables = [
  "SMTP_HOST",
  "SMTP_PORT",
  "SMTP_SECURE",
  "SMTP_USER",
  "SMTP_PASS",
  "SMTP_FROM",
] as const

test("mailer reports SMTP absence instead of implying delivery", async () => {
  const previous = new Map(
    smtpVariables.map((name) => [name, process.env[name]]),
  )

  for (const name of smtpVariables) delete process.env[name]

  try {
    const result = await sendMailSafe({
      to: "tenant@example.ru",
      subject: "Заявка",
      text: "Статус изменен",
    })

    assert.deepEqual(result, { delivered: false, reason: "not-configured" })
  } finally {
    for (const name of smtpVariables) {
      const value = previous.get(name)
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
})
