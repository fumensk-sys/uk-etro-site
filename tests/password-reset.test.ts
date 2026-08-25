import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import test from "node:test"
import { makePasswordResetService } from "../lib/auth/password-reset-service"

const genericAccepted = { ok: true, code: "ACCEPTED" } as const

type UserRow = {
  id: string
  email: string
  isActive: boolean
  password: string
  sessionVersion: number
}

type TokenRow = {
  id: string
  userId: string
  tokenHash: string
  expiresAt: Date
  usedAt: Date | null
  invalidated: boolean
}

function sha256(value: string) {
  return createHash("sha256").update(value).digest("hex")
}

function createHarness(options?: { smtpConfigured?: boolean; failDelivery?: boolean }) {
  const now = new Date("2026-08-24T12:00:00.000Z")
  const users = new Map<string, UserRow>([
    [
      "tenant@example.ru",
      {
        id: "user-1",
        email: "tenant@example.ru",
        isActive: true,
        password: "$2b$10$existing",
        sessionVersion: 1,
      },
    ],
  ])
  const tokens: TokenRow[] = []
  const sessions = new Map<string, { id: string; userId: string; revokedAt: Date | null }>([
    ["s1", { id: "s1", userId: "user-1", revokedAt: null }],
    ["s2", { id: "s2", userId: "user-1", revokedAt: null }],
  ])
  const audits: Array<Record<string, unknown>> = []
  const sent: Array<{ to: string; resetLink: string }> = []
  let failDelivery = options?.failDelivery ?? false
  let tokenSeq = 0
  const lookups: string[] = []
  let creates = 0

  const resetRepository = {
    created: tokens,
    lookups,
    get createsAfterDeniedRequest() {
      return creates
    },
    get lookupsAfterDeniedRequest() {
      return lookups.length
    },
    latest() {
      return tokens[tokens.length - 1]
    },
  }

  const sessionRepository = {
    activeForUser(userId: string) {
      return [...sessions.values()].filter((row) => row.userId === userId && row.revokedAt === null).length
    },
  }

  const fakeMailAdapter = {
    lastResetLink() {
      return sent.at(-1)?.resetLink ?? ""
    },
    lastResetToken() {
      const link = this.lastResetLink()
      return decodeURIComponent(link.split("#token=")[1] ?? "")
    },
    failNextDelivery() {
      failDelivery = true
    },
  }

  const service = makePasswordResetService({
    repository: {
      async findUserByEmail(email: string) {
        lookups.push(email)
        return users.get(email) ?? null
      },
      async createToken(input: { userId: string; tokenHash: string; expiresAt: Date }) {
        creates += 1
        const row: TokenRow = {
          id: `tok-${++tokenSeq}`,
          userId: input.userId,
          tokenHash: input.tokenHash,
          expiresAt: input.expiresAt,
          usedAt: null,
          invalidated: false,
        }
        tokens.push(row)
        return row
      },
      async invalidateToken(id: string) {
        const row = tokens.find((token) => token.id === id)
        if (row) {
          row.invalidated = true
          row.usedAt = now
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
      async confirmReset(input: {
        tokenId: string
        userId: string
        passwordHash: string
        now: Date
      }) {
        const token = tokens.find((row) => row.id === input.tokenId)
        const user = [...users.values()].find((row) => row.id === input.userId)
        if (!token || !user) throw new Error("INVALID_TOKEN")
        token.usedAt = input.now
        user.password = input.passwordHash
        user.sessionVersion += 1
      },
    },
    sessionService: {
      async revokeAllUserSessions(userId: string) {
        for (const row of sessions.values()) {
          if (row.userId === userId) row.revokedAt = now
        }
      },
    },
    mailAdapter: {
      isConfigured() {
        return options?.smtpConfigured !== false
      },
      async sendPasswordReset(input: { to: string; resetLink: string }) {
        if (failDelivery) {
          failDelivery = false
          throw new Error("SMTP_TRANSPORT_FAILED")
        }
        sent.push(input)
      },
    },
    clock: () => now,
    randomToken: () => "raw-reset-token-value",
    writeSecurityAudit: async (event) => {
      audits.push(event as unknown as Record<string, unknown>)
    },
    getPublicOrigin: () => "https://uketro.ru",
    hashPassword: async (password: string) => `$2b$10$hashed-${password.length}`,
  })

  return {
    now,
    users,
    resetRepository,
    sessionRepository,
    fakeMailAdapter,
    audits,
    requestPasswordReset: service.requestPasswordReset,
    confirmPasswordReset: service.confirmPasswordReset,
  }
}

test("request returns SMTP_NOT_CONFIGURED without writing a token", async () => {
  const { requestPasswordReset, resetRepository } = createHarness({ smtpConfigured: false })
  const result = await requestPasswordReset("tenant@example.ru")
  assert.deepEqual(result, { ok: false, code: "SMTP_NOT_CONFIGURED" })
  assert.equal(resetRepository.created.length, 0)
})

test("stored reset value is a hash and expires after 30 minutes", async () => {
  const { requestPasswordReset, resetRepository, fakeMailAdapter, now } = createHarness()
  await requestPasswordReset("tenant@example.ru")
  const tokenFromCapturedMailLink = fakeMailAdapter.lastResetToken()
  assert.notEqual(resetRepository.created[0].tokenHash, tokenFromCapturedMailLink)
  assert.equal(resetRepository.created[0].tokenHash, sha256(tokenFromCapturedMailLink))
  assert.equal(+resetRepository.created[0].expiresAt, +now + 30 * 60 * 1000)
})

test("successful reset is single-use and revokes every session", async () => {
  const harness = createHarness()
  await harness.requestPasswordReset("tenant@example.ru")
  const validToken = harness.fakeMailAdapter.lastResetToken()
  await harness.confirmPasswordReset(validToken, "new-strong-password")
  await assert.rejects(harness.confirmPasswordReset(validToken, "another-strong-password"))
  assert.equal(harness.sessionRepository.activeForUser("user-1"), 0)
  assert.ok(harness.users.get("tenant@example.ru")?.password.startsWith("$2"))
  assert.notEqual(harness.users.get("tenant@example.ru")?.password, "new-strong-password")
  const types = harness.audits.map((event) => event.type)
  assert.ok(types.includes("PASSWORD_RESET_SUCCESS"))
  assert.ok(types.includes("SESSION_REVOKED"))
  assert.doesNotMatch(JSON.stringify(harness.audits), /raw-reset-token-value/)
  assert.doesNotMatch(JSON.stringify(harness.audits), /new-strong-password/)
})

test("configured SMTP has one enumeration-safe accepted response", async () => {
  const harness = createHarness()
  assert.deepEqual(await harness.requestPasswordReset("tenant@example.ru"), genericAccepted)
  assert.deepEqual(await harness.requestPasswordReset("missing@example.ru"), genericAccepted)
  harness.fakeMailAdapter.failNextDelivery()
  assert.deepEqual(await harness.requestPasswordReset("tenant@example.ru"), genericAccepted)
  assert.equal(harness.resetRepository.latest().invalidated, true)
})
