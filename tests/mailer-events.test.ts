import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import test from "node:test"
import { sendMailSafe } from "../lib/mailer"

test("business mail events exist for status document request and rating", () => {
  const files = [
    "app/api/requests/[id]/status/route.ts",
    "app/api/requests/route.ts",
    "lib/tenant-documents-production.ts",
    "app/api/requests/[id]/rating/route.ts",
  ]
  for (const rel of files) {
    const source = readFileSync(join(process.cwd(), rel), "utf8")
    assert.match(source, /sendMailSafe/, rel)
  }
})

test("HTML payload is accepted and SMTP skip stays honest", async () => {
  const previousHost = process.env.SMTP_HOST
  const previousFrom = process.env.SMTP_FROM
  delete process.env.SMTP_HOST
  delete process.env.SMTP_FROM
  try {
    const result = await sendMailSafe({
      to: "admin@uketro.ru",
      subject: "Новый документ",
      text: "Загружен документ",
      html: "<p>Загружен документ</p>",
    })
    assert.deepEqual(result, { delivered: false, reason: "not-configured" })
  } finally {
    if (previousHost === undefined) delete process.env.SMTP_HOST
    else process.env.SMTP_HOST = previousHost
    if (previousFrom === undefined) delete process.env.SMTP_FROM
    else process.env.SMTP_FROM = previousFrom
  }
})
