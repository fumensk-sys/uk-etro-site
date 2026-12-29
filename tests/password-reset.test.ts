import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import test from "node:test"
import { createPrismaPasswordResetRepository, makePasswordResetService } from "../lib/auth/password-reset-service"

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
      async invalidateUserTokens(userId: string, at = now) {
        for (const row of tokens) {
          if (row.userId === userId && row.usedAt === null) {
            row.invalidated = true
            row.usedAt = at
          }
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
        const token = tokens.find(
          (row) => row.id === input.tokenId && row.userId === input.userId && row.usedAt === null && row.expiresAt > input.now,
        )
        const user = [...users.values()].find((row) => row.id === input.userId)
        if (!token || !user) throw new Error("INVALID_RESET")
        for (const row of tokens) {
          if (row.userId === input.userId && row.usedAt === null) {
            row.usedAt = input.now
          }
        }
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

test("SEC-03: createPrismaPasswordResetRepository атомарно гасит токен через updateMany, отзывает остальные активные токены userId при смене пароля и при повторном выпуске", async () => {
  const now = new Date("2026-12-29T12:00:00.000Z")
  const tokens: Array<{ id: string; userId: string; tokenHash: string; expiresAt: Date; usedAt: Date | null }> = []
  let userPassword = "initial-hash"
  let userSessionVersion = 1
  let sessionsRevokedAt: Date | null = null

  const fakePrisma = {
    user: {
      findUnique: async () => ({ id: "u-1", email: "user@uketro.ru", isActive: true }),
      update: async ({ data }: { data: { password: string; sessionVersion: { increment: number } } }) => {
        userPassword = data.password
        userSessionVersion += data.sessionVersion.increment
        return {}
      },
    },
    passwordResetToken: {
      create: async ({ data }: { data: { userId: string; tokenHash: string; expiresAt: Date } }) => {
        const row = { id: `t-${tokens.length + 1}`, ...data, usedAt: null }
        tokens.push(row)
        return row
      },
      update: async ({ where, data }: { where: { id: string }; data: { usedAt: Date } }) => {
        const found = tokens.find((t) => t.id === where.id)
        if (found) found.usedAt = data.usedAt
        return found
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: { id?: string; userId?: string; usedAt?: null; expiresAt?: { gt: Date } }
        data: { usedAt: Date }
      }) => {
        let count = 0
        for (const t of tokens) {
          if (where.id !== undefined && t.id !== where.id) continue
          if (where.userId !== undefined && t.userId !== where.userId) continue
          if ("usedAt" in where && t.usedAt !== where.usedAt) continue
          if (where.expiresAt?.gt && !(t.expiresAt > where.expiresAt.gt)) continue
          t.usedAt = data.usedAt
          count += 1
        }
        return { count }
      },
      findFirst: async ({ where }: { where: { tokenHash: string; usedAt: null; expiresAt: { gt: Date } } }) =>
        tokens.find((t) => t.tokenHash === where.tokenHash && t.usedAt === null && t.expiresAt > where.expiresAt.gt) ?? null,
    },
    authSession: {
      updateMany: async ({ data }: { data: { revokedAt: Date } }) => {
        sessionsRevokedAt = data.revokedAt
        return { count: 1 }
      },
    },
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>) => fn(fakePrisma),
  }

  const repo = createPrismaPasswordResetRepository(fakePrisma as never)

  // 1. Повторный createToken отзывает предыдущий активный токен этого userId, не трогая чужого пользователя
  tokens.push({
    id: "t-other",
    userId: "u-other",
    tokenHash: "hash-other",
    expiresAt: new Date(now.getTime() + 86_400_000),
    usedAt: null,
  })
  const first = await repo.createToken({
    userId: "u-1",
    tokenHash: "hash-1",
    expiresAt: new Date(now.getTime() + 86_400_000),
  })
  assert.equal(first.usedAt, null)

  const second = await repo.createToken({
    userId: "u-1",
    tokenHash: "hash-2",
    expiresAt: new Date(now.getTime() + 86_400_000),
  })
  assert.notEqual(tokens.find((t) => t.id === first.id)?.usedAt, null, "первый инвайт-токен должен быть отозван при повторной отправке")
  assert.equal(second.usedAt, null)
  assert.equal(tokens.find((t) => t.id === "t-other")?.usedAt, null, "токен другого пользователя не затрагивается")

  // 2. Если параллельно добавился ещё один активный токен того же userId, confirmReset гасит оба
  tokens.push({
    id: "t-parallel",
    userId: "u-1",
    tokenHash: "hash-parallel",
    expiresAt: new Date(now.getTime() + 86_400_000),
    usedAt: null,
  })

  await repo.confirmReset({
    tokenId: second.id,
    userId: "u-1",
    passwordHash: "new-bcrypt-hash",
    now,
  })
  assert.equal(userPassword, "new-bcrypt-hash")
  assert.equal(userSessionVersion, 2)
  assert.deepEqual(sessionsRevokedAt, now)
  assert.equal(
    tokens.filter((t) => t.userId === "u-1" && t.usedAt === null).length,
    0,
    "все токены u-1 должны быть погашены после смены пароля",
  )

  // 3. Гонка / повторное использование уже погашенного токена: атомарный updateMany возвращает count=0 → INVALID_RESET без смены пароля
  await assert.rejects(
    repo.confirmReset({
      tokenId: second.id,
      userId: "u-1",
      passwordHash: "attacker-hash",
      now,
    }),
    /INVALID_RESET/,
  )
  assert.equal(userPassword, "new-bcrypt-hash")
})
