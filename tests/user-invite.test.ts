import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import test from "node:test"
import {
  INVITE_TOKEN_TTL_MS,
  PORTAL_INVITE_SUBJECT,
  makePortalUserInviteService,
} from "../lib/auth/password-reset-service"
import type { SecurityAuditEvent } from "../lib/security/audit-log"
import { getStage1Surface } from "../lib/stage1-surface"
import { createUserInviteHandler } from "../lib/users/user-invite-route"
import { createUsersCollectionHandlers } from "../lib/users/users-collection-route"

const T0 = Date.UTC(2026, 11, 24, 10, 0, 0)

test("sendPortalUserInvite хранит только хеш токена, шлёт русское письмо и принимает QUEUED от connector_relay", async () => {
  const tokens: Array<{ id: string; userId: string; tokenHash: string; expiresAt: Date; usedAt: Date | null }> = []
  const invalidated: string[] = []
  const userInvalidations: string[] = []
  const mails: Array<{ message: { to: string; subject: string; text: string }; options: { category: string; sensitive: boolean; expiresAt: Date } }> = []
  const audits: SecurityAuditEvent[] = []
  const rawToken = "secret-invite-raw-token-value-123456"

  const makeService = (delivery: { delivered?: boolean; queued?: boolean; reason?: string }, configured = true) =>
    makePortalUserInviteService({
      repository: {
        async createToken(input) {
          const rec = { id: `tok-${tokens.length + 1}`, ...input, usedAt: null }
          tokens.push(rec)
          return rec
        },
        async invalidateToken(id) {
          invalidated.push(id)
          const found = tokens.find((t) => t.id === id)
          if (found) found.usedAt = new Date(T0)
        },
        async invalidateUserTokens(userId, at = new Date(T0)) {
          userInvalidations.push(userId)
          for (const t of tokens) {
            if (t.userId === userId && t.usedAt === null) t.usedAt = at
          }
        },
      },
      isMailConfigured: () => configured,
      sendMail: async (message, options) => {
        mails.push({ message, options })
        return delivery
      },
      clock: () => new Date(T0),
      randomToken: () => rawToken,
      getPublicOrigin: () => "https://uketro.ru",
      writeSecurityAudit: async (event) => {
        audits.push(event)
      },
    })

  // 1. Почта не настроена — токен не создаётся
  const notConfigured = await makeService({}, false)({
    userId: "u-1",
    email: "Master@uketro.ru",
    firstName: "Иван",
    lastName: "Мастер",
    role: "EMPLOYEE",
    actorId: "admin-1",
  })
  assert.equal(notConfigured, "not-configured")
  assert.equal(tokens.length, 0)

  // 2. Успешная постановка в очередь connector_relay (QUEUED) — токен сохраняется
  const queued = await makeService({ queued: true })({
    userId: "u-1",
    email: "Master@uketro.ru",
    firstName: "Иван",
    lastName: "Мастер",
    role: "EMPLOYEE",
    actorId: "admin-1",
  })
  assert.equal(queued, "queued")
  assert.equal(tokens.length, 1)
  assert.equal(invalidated.length, 0, "QUEUED — успешная отправка, токен не аннулируется")
  assert.equal(tokens[0].tokenHash, createHash("sha256").update(rawToken).digest("hex"))
  assert.notEqual(tokens[0].tokenHash, rawToken, "сырой токен не хранится в БД")
  assert.equal(tokens[0].expiresAt.getTime(), T0 + INVITE_TOKEN_TTL_MS)

  assert.equal(mails.length, 1)
  assert.equal(mails[0].message.to, "master@uketro.ru")
  assert.equal(mails[0].message.subject, PORTAL_INVITE_SUBJECT)
  assert.equal(mails[0].message.subject, "Приглашение в портал УК „ЭТРО“ (uketro.ru)")
  assert.match(mails[0].message.text, /https:\/\/uketro\.ru\/reset-password#token=secret-invite-raw-token-value-123456/)
  assert.match(mails[0].message.text, /Сотрудник/)
  assert.match(mails[0].message.text, /12 символов/)
  assert.equal(mails[0].options.category, "auth.user-invite")
  assert.equal(mails[0].options.sensitive, true)

  assert.equal(audits.length, 1)
  assert.equal(audits[0].type, "USER_INVITE_SENT")
  assert.equal(audits[0].success, true)
  assert.equal(JSON.stringify(audits).includes(rawToken), false, "секретный токен не попадает в аудит")

  // 3. Ошибка отправки — токен немедленно аннулируется
  const failed = await makeService({ delivered: false, queued: false, reason: "smtp-error" })({
    userId: "u-1",
    email: "master@uketro.ru",
    role: "EMPLOYEE",
  })
  assert.equal(failed, "failed")
  assert.deepEqual(invalidated, ["tok-2"])
  assert.deepEqual(userInvalidations, ["u-1", "u-1"], "перед каждым выпуском нового инвайта отзываются старые активные токены пользователя")
  assert.notEqual(tokens[0].usedAt, null, "предыдущий инвайт tok-1 отозван при повторной отправке")
})

test("POST /api/users/[id]/invite доступен только ADMIN, проверяет активность и не раскрывает токен в ответе", async () => {
  assert.deepEqual(getStage1Surface("/api/users/u-1/invite", "POST"), {
    kind: "allow",
    requiredRoles: ["ADMIN"],
  })
  assert.equal(getStage1Surface("/api/users/u-1/invite", "GET").kind, "notFound")

  const targetActive = {
    id: "u-1",
    email: "staff@uketro.ru",
    firstName: "Сергей",
    lastName: "Петров",
    role: "EMPLOYEE",
    isActive: true,
  }
  const targetInactive = { ...targetActive, id: "u-off", isActive: false }

  const makeHandler = (
    actor: { id: string; role: string } | null,
    outcome: "sent" | "queued" | "not-configured" | "failed" = "sent",
  ) =>
    createUserInviteHandler({
      requireCurrentUser: async () => actor,
      findUserById: async (id) => (id === "u-1" ? targetActive : id === "u-off" ? targetInactive : null),
      sendInvite: async () => outcome,
    })

  const call = (handler: ReturnType<typeof createUserInviteHandler>, id = "u-1") =>
    handler(new Request(`https://uketro.ru/api/users/${id}/invite`, { method: "POST" }), {
      params: Promise.resolve({ id }),
    })

  assert.equal((await call(makeHandler(null))).status, 401)
  for (const role of ["DEPT_HEAD", "CONTRACT_OFFICER", "EMPLOYEE", "TENANT"]) {
    assert.equal((await call(makeHandler({ id: "x", role }))).status, 403, role)
  }
  assert.equal((await call(makeHandler({ id: "a", role: "ADMIN" }), "missing")).status, 404)
  assert.equal((await call(makeHandler({ id: "a", role: "ADMIN" }), "u-off")).status, 409)

  const sentRes = await call(makeHandler({ id: "a", role: "ADMIN" }, "sent"))
  assert.equal(sentRes.status, 200)
  const sentJson = (await sentRes.json()) as Record<string, unknown>
  assert.equal(sentJson.ok, true)
  assert.equal(sentJson.status, "sent")
  assert.equal("token" in sentJson, false)
  assert.equal("resetLink" in sentJson, false)

  const queuedRes = await call(makeHandler({ id: "a", role: "ADMIN" }, "queued"))
  assert.equal(queuedRes.status, 200)
  assert.equal(((await queuedRes.json()) as { status: string }).status, "queued")

  const noSmtpRes = await call(makeHandler({ id: "a", role: "ADMIN" }, "not-configured"))
  assert.equal(noSmtpRes.status, 503)
  assert.equal(((await noSmtpRes.json()) as { code: string }).code, "SMTP_NOT_CONFIGURED")

  const failedRes = await call(makeHandler({ id: "a", role: "ADMIN" }, "failed"))
  assert.equal(failedRes.status, 502)
})

test("POST /api/users с sendInvite: true генерирует стойкий пароль при пустом поле и отправляет приглашение", async () => {
  const hashedPasswords: string[] = []
  const invited: Array<{ userId: string; email: string }> = []
  const collection = createUsersCollectionHandlers({
    requireCurrentUser: async () => ({
      id: "admin-1",
      role: "ADMIN",
      isActive: true,
      email: "admin@uketro.ru",
      firstName: "Админ",
      lastName: "УК",
    }),
    listUsers: async () => [],
    countUsers: async () => 0,
    findUserByEmail: async () => null,
    createUser: async (input) => ({
      id: "u-new",
      email: input.email,
      firstName: input.firstName,
      lastName: input.lastName,
      phone: input.phone,
      role: input.role,
      isActive: true,
      createdAt: new Date(T0),
    }),
    writeSecurityAudit: async () => {},
    hashPassword: async (plain) => {
      hashedPasswords.push(plain)
      return `hashed:${plain.length}`
    },
    sendInvite: async (input) => {
      invited.push({ userId: input.userId, email: input.email })
      return "queued"
    },
  })

  const response = await collection.POST(
    new Request("https://uketro.ru/api/users", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        firstName: "Павел",
        lastName: "Смирнов",
        email: "pavel@uketro.ru",
        phone: "+7 (913) 482-19-35",
        role: "EMPLOYEE",
        password: "",
        sendInvite: true,
      }),
    }),
  )
  assert.equal(response.status, 201)
  const body = (await response.json()) as { user: { id: string }; inviteStatus: string }
  assert.equal(body.user.id, "u-new")
  assert.equal(body.inviteStatus, "queued")
  assert.equal(hashedPasswords.length, 1)
  assert.ok(hashedPasswords[0].length >= 16, "временный пароль должен быть длинным и случайным")
  assert.equal(JSON.stringify(body).includes(hashedPasswords[0]), false, "пароль не возвращается клиенту")
  assert.deepEqual(invited, [{ userId: "u-new", email: "pavel@uketro.ru" }])
})
