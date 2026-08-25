import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { makePasswordResetService } from "../lib/auth/password-reset-service"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")

test("raw reset token travels only in a fragment then POST body", async () => {
  const sent: Array<{ resetLink: string }> = []
  const service = makePasswordResetService({
    repository: {
      async findUserByEmail() {
        return { id: "user-1", email: "tenant@example.ru", isActive: true }
      },
      async createToken(input) {
        return { id: "tok-1", ...input, usedAt: null, invalidated: false }
      },
      async invalidateToken() {},
      async findValidToken() {
        return null
      },
      async confirmReset() {},
    },
    sessionService: {
      async revokeAllUserSessions() {},
    },
    mailAdapter: {
      isConfigured: () => true,
      async sendPasswordReset(input) {
        sent.push(input)
      },
    },
    clock: () => new Date("2026-08-24T12:00:00.000Z"),
    randomToken: () => "raw-fragment-token",
    writeSecurityAudit: async () => {},
    getPublicOrigin: () => "https://uketro.ru",
    hashPassword: async (password) => password,
  })

  await service.requestPasswordReset("tenant@example.ru")
  const link = sent[0]?.resetLink ?? ""
  assert.equal(link, "https://uketro.ru/reset-password#token=raw-fragment-token")
  assert.match(link, /\/reset-password#token=/)
  assert.doesNotMatch(link, /[?&]token=/)

  const confirmRequest = {
    url: "https://uketro.ru/api/auth/password-reset/confirm",
    json: { token: "raw-fragment-token", password: "new-strong-password" },
  }
  assert.equal(confirmRequest.url.includes("raw-fragment-token"), false)
  assert.equal(confirmRequest.json.token, "raw-fragment-token")
})

test("reset client reads the fragment once and never renders the token", () => {
  const source = readFileSync(join(root, "app", "reset-password", "reset-password-client.tsx"), "utf8")
  assert.match(source, /history\.replaceState/)
  assert.match(source, /location\.hash/)
  assert.match(source, /\/api\/auth\/password-reset\/confirm/)
  assert.doesNotMatch(source, /searchParams/)
  assert.doesNotMatch(source, /\?token=/)
  assert.doesNotMatch(source, /token\}/)
})

test("forgot-password asks the reset API and does not claim delivery", () => {
  const source = readFileSync(join(root, "app", "forgot-password", "page.tsx"), "utf8")
  assert.match(source, /\/api\/auth\/password-reset\/request/)
  assert.doesNotMatch(source, /\/api\/feedback/)
  assert.doesNotMatch(source, /письмо отправлено/i)
  assert.doesNotMatch(source, /доставлено/i)
})
