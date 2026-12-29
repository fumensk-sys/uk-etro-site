import { createHash, randomBytes } from "node:crypto"
import bcrypt from "bcrypt"
import { revokeAllUserSessions } from "./session-service"
import { isSmtpConfigured, sendMailSafe, sendPasswordResetMail } from "../mailer"
import { getConfiguredPublicOrigin } from "../public-url"
import { ROLE_LABELS, isProductionRole } from "../role-policy"
import { writeSecurityAudit, type SecurityAuditEvent } from "../security/audit-log"

const TOKEN_TTL_MS = 30 * 60 * 1000
export const INVITE_TOKEN_TTL_MS = 24 * 60 * 60 * 1000
export const PORTAL_INVITE_SUBJECT = "Приглашение в портал УК „ЭТРО“ (uketro.ru)"

export type AccountInviteResult = "sent" | "queued" | "not-configured" | "failed"

export type PasswordResetRequestResult =
  | { ok: true; code: "ACCEPTED" }
  | { ok: false; code: "SMTP_NOT_CONFIGURED" }

export type PasswordResetUser = {
  id: string
  email: string
  isActive: boolean
}

export type PasswordResetTokenRecord = {
  id: string
  userId: string
  tokenHash: string
  expiresAt: Date
  usedAt: Date | null
}

export type PasswordResetRepository = {
  findUserByEmail(email: string): Promise<PasswordResetUser | null>
  createToken(input: { userId: string; tokenHash: string; expiresAt: Date }): Promise<PasswordResetTokenRecord>
  invalidateToken(id: string): Promise<void>
  invalidateUserTokens?(userId: string, at?: Date): Promise<void>
  findValidToken(tokenHash: string, at: Date): Promise<PasswordResetTokenRecord | null>
  confirmReset(input: {
    tokenId: string
    userId: string
    passwordHash: string
    now: Date
  }): Promise<void>
}

function hashToken(value: string) {
  return createHash("sha256").update(value).digest("hex")
}

export function makePasswordResetService(deps: {
  repository: PasswordResetRepository
  sessionService: { revokeAllUserSessions: (userId: string) => Promise<void> }
  mailAdapter: {
    isConfigured: () => boolean
    sendPasswordReset: (input: { to: string; resetLink: string }) => Promise<void>
  }
  clock?: () => Date
  randomToken?: () => string
  writeSecurityAudit?: (event: SecurityAuditEvent) => Promise<void>
  getPublicOrigin?: () => string
  hashPassword?: (password: string) => Promise<string>
}) {
  const clock = deps.clock ?? (() => new Date())
  const randomToken = deps.randomToken ?? (() => randomBytes(32).toString("base64url"))
  const writeAudit = deps.writeSecurityAudit ?? writeSecurityAudit
  const publicOrigin = deps.getPublicOrigin ?? (() => getConfiguredPublicOrigin())
  const hashPassword = deps.hashPassword ?? ((password: string) => bcrypt.hash(password, 10))

  async function recordAudit(event: SecurityAuditEvent) {
    try {
      await writeAudit(event)
    } catch {
      console.error("[security-audit] persist failed")
    }
  }

  async function requestPasswordReset(email: string): Promise<PasswordResetRequestResult> {
    if (!deps.mailAdapter.isConfigured()) {
      return { ok: false, code: "SMTP_NOT_CONFIGURED" }
    }

    const normalized = email.trim().toLowerCase()
    const user = await deps.repository.findUserByEmail(normalized)
    await recordAudit({
      type: "PASSWORD_RESET_REQUEST",
      success: true,
      userId: user?.id ?? null,
      normalizedEmail: normalized,
    })

    if (!user || !user.isActive) {
      return { ok: true, code: "ACCEPTED" }
    }

    const now = clock()
    const raw = randomToken()
    await deps.repository.invalidateUserTokens?.(user.id, now)
    const created = await deps.repository.createToken({
      userId: user.id,
      tokenHash: hashToken(raw),
      expiresAt: new Date(now.getTime() + TOKEN_TTL_MS),
    })

    try {
      await deps.mailAdapter.sendPasswordReset({
        to: user.email,
        resetLink: `${publicOrigin()}/reset-password#token=${raw}`,
      })
    } catch {
      await deps.repository.invalidateToken(created.id)
      await recordAudit({
        type: "PASSWORD_RESET_REQUEST",
        success: false,
        userId: user.id,
        normalizedEmail: normalized,
        metadata: { reason: "delivery-failed" },
      })
    }

    return { ok: true, code: "ACCEPTED" }
  }

  async function confirmPasswordReset(token: string, newPassword: string) {
    if (!token || newPassword.length < 12) {
      throw new Error("INVALID_RESET")
    }

    const now = clock()
    const record = await deps.repository.findValidToken(hashToken(token), now)
    if (!record) {
      throw new Error("INVALID_RESET")
    }

    const passwordHash = await hashPassword(newPassword)
    await deps.repository.confirmReset({
      tokenId: record.id,
      userId: record.userId,
      passwordHash,
      now,
    })
    await deps.sessionService.revokeAllUserSessions(record.userId)
    await recordAudit({ type: "PASSWORD_RESET_SUCCESS", success: true, userId: record.userId })
    await recordAudit({ type: "SESSION_REVOKED", success: true, userId: record.userId })
  }

  return { requestPasswordReset, confirmPasswordReset }
}

type PrismaLike = {
  user: {
    findUnique(args: unknown): Promise<PasswordResetUser | null>
    update(args: unknown): Promise<unknown>
  }
  passwordResetToken: {
    create(args: unknown): Promise<PasswordResetTokenRecord>
    update(args: unknown): Promise<unknown>
    updateMany(args: unknown): Promise<{ count: number }>
    findFirst(args: unknown): Promise<PasswordResetTokenRecord | null>
  }
  authSession: {
    updateMany(args: unknown): Promise<unknown>
  }
  $transaction<T>(fn: (tx: PrismaLike) => Promise<T>): Promise<T>
}

function getPrisma(): PrismaLike {
  return require("../prisma").prisma as PrismaLike
}

export function createPrismaPasswordResetRepository(prismaOverride?: PrismaLike): PasswordResetRepository {
  const db = () => prismaOverride ?? getPrisma()
  return {
    findUserByEmail(email) {
      return db().user.findUnique({
        where: { email },
        select: { id: true, email: true, isActive: true },
      })
    },
    async createToken(input) {
      const prisma = db()
      const now = new Date()
      return prisma.$transaction(async (tx) => {
        await tx.passwordResetToken.updateMany({
          where: { userId: input.userId, usedAt: null },
          data: { usedAt: now },
        })
        return tx.passwordResetToken.create({
          data: {
            userId: input.userId,
            tokenHash: input.tokenHash,
            expiresAt: input.expiresAt,
          },
        })
      })
    },
    async invalidateToken(id) {
      await db().passwordResetToken.update({
        where: { id },
        data: { usedAt: new Date() },
      })
    },
    async invalidateUserTokens(userId, at = new Date()) {
      await db().passwordResetToken.updateMany({
        where: { userId, usedAt: null },
        data: { usedAt: at },
      })
    },
    findValidToken(tokenHash, at) {
      return db().passwordResetToken.findFirst({
        where: { tokenHash, usedAt: null, expiresAt: { gt: at } },
      })
    },
    async confirmReset(input) {
      const prisma = db()
      await prisma.$transaction(async (tx) => {
        const consumed = await tx.passwordResetToken.updateMany({
          where: {
            id: input.tokenId,
            userId: input.userId,
            usedAt: null,
            expiresAt: { gt: input.now },
          },
          data: { usedAt: input.now },
        })
        if (consumed.count === 0) {
          throw new Error("INVALID_RESET")
        }
        await tx.passwordResetToken.updateMany({
          where: { userId: input.userId, usedAt: null },
          data: { usedAt: input.now },
        })
        await tx.user.update({
          where: { id: input.userId },
          data: {
            password: input.passwordHash,
            sessionVersion: { increment: 1 },
          },
        })
        await tx.authSession.updateMany({
          where: { userId: input.userId, revokedAt: null },
          data: { revokedAt: input.now },
        })
      })
    },
  }
}

function getProductionService() {
  return makePasswordResetService({
    repository: createPrismaPasswordResetRepository(),
    sessionService: { revokeAllUserSessions },
    mailAdapter: {
      isConfigured: () => isSmtpConfigured(),
      sendPasswordReset: sendPasswordResetMail,
    },
  })
}

export function requestPasswordReset(email: string) {
  return getProductionService().requestPasswordReset(email)
}

export function confirmPasswordReset(token: string, newPassword: string) {
  return getProductionService().confirmPasswordReset(token, newPassword)
}

/**
 * Приглашение нового арендатора в личный кабинет через существующий контур
 * PasswordResetToken + EmailOutbox (поддерживает direct_smtp и connector_relay).
 */
export async function sendTenantAccountInvite(input: {
  userId: string
  email: string
  organizationName: string
}): Promise<AccountInviteResult> {
  if (!isSmtpConfigured()) return "not-configured"

  const repository = createPrismaPasswordResetRepository()
  const now = new Date()
  const raw = randomBytes(32).toString("base64url")
  const expiresAt = new Date(now.getTime() + INVITE_TOKEN_TTL_MS)
  await repository.invalidateUserTokens?.(input.userId, now)
  const created = await repository.createToken({
    userId: input.userId,
    tokenHash: hashToken(raw),
    expiresAt,
  })
  const resetLink = `${getConfiguredPublicOrigin()}/reset-password#token=${raw}`
  const orgLabel = input.organizationName.trim() ? `для организации «${input.organizationName.trim()}» ` : ""
  const delivery = await sendMailSafe(
    {
      to: input.email,
      subject: "Доступ в личный кабинет арендатора УК «ЭТРО»",
      text:
        `Здравствуйте!\n\n` +
        `Открыт доступ в личный кабинет арендатора УК «ЭТРО» ${orgLabel}(логин: ${input.email}).\n\n` +
        `Чтобы задать постоянный пароль и войти в кабинет, откройте ссылку:\n${resetLink}\n\n` +
        `Ссылка действует 24 часа.`,
    },
    {
      category: "auth.tenant-invite",
      sensitive: true,
      expiresAt,
    },
  )

  if (delivery.delivered) return "sent"
  if (delivery.queued) return "queued"
  await repository.invalidateToken(created.id).catch(() => undefined)
  return delivery.reason === "not-configured" ? "not-configured" : "failed"
}

export type PortalUserInviteInput = {
  userId: string
  email: string
  firstName?: string
  lastName?: string
  role?: string
  actorId?: string | null
}

type InviteMailDelivery = {
  delivered?: boolean
  queued?: boolean
  reason?: string
}

export function makePortalUserInviteService(deps: {
  repository: Pick<PasswordResetRepository, "createToken" | "invalidateToken"> & {
    invalidateUserTokens?: PasswordResetRepository["invalidateUserTokens"]
  }
  isMailConfigured: () => boolean
  sendMail: (
    message: { to: string; subject: string; text: string },
    options: { category: string; sensitive: boolean; expiresAt: Date },
  ) => Promise<InviteMailDelivery>
  clock?: () => Date
  randomToken?: () => string
  getPublicOrigin?: () => string
  writeSecurityAudit?: (event: SecurityAuditEvent) => Promise<void>
}) {
  const clock = deps.clock ?? (() => new Date())
  const randomToken = deps.randomToken ?? (() => randomBytes(32).toString("base64url"))
  const publicOrigin = deps.getPublicOrigin ?? (() => getConfiguredPublicOrigin())
  const writeAudit = deps.writeSecurityAudit ?? writeSecurityAudit

  return async function sendPortalUserInviteImpl(input: PortalUserInviteInput): Promise<AccountInviteResult> {
    if (!deps.isMailConfigured()) return "not-configured"

    const normalizedEmail = input.email.trim().toLowerCase()
    const now = clock()
    const raw = randomToken()
    const expiresAt = new Date(now.getTime() + INVITE_TOKEN_TTL_MS)
    await deps.repository.invalidateUserTokens?.(input.userId, now)
    const created = await deps.repository.createToken({
      userId: input.userId,
      tokenHash: hashToken(raw),
      expiresAt,
    })

    const origin = publicOrigin()
    const resetLink = `${origin}/reset-password#token=${raw}`
    const fullName = [input.firstName?.trim(), input.lastName?.trim()].filter(Boolean).join(" ")
    const greeting = fullName ? `Здравствуйте, ${fullName}!` : "Здравствуйте!"
    const roleLabel =
      input.role && isProductionRole(input.role) ? ROLE_LABELS[input.role] : null
    const rolePart = roleLabel ? `, роль: ${roleLabel}` : ""

    const delivery = await deps.sendMail(
      {
        to: normalizedEmail,
        subject: PORTAL_INVITE_SUBJECT,
        text:
          `${greeting}\n\n` +
          `Для вас открыт доступ в портал УК «ЭТРО» (${origin}, логин: ${normalizedEmail}${rolePart}).\n\n` +
          `Чтобы самостоятельно установить пароль (не короче 12 символов) и войти в портал, перейдите по одноразовой ссылке:\n` +
          `${resetLink}\n\n` +
          `Ссылка действует 24 часа. Пароль в письме не передаётся. Если срок действия ссылки истечёт, запросите новую на странице входа через «Забыли пароль?».`,
      },
      {
        category: "auth.user-invite",
        sensitive: true,
        expiresAt,
      },
    )

    let outcome: AccountInviteResult
    if (delivery.delivered) outcome = "sent"
    else if (delivery.queued) outcome = "queued"
    else {
      await deps.repository.invalidateToken(created.id).catch(() => undefined)
      outcome = delivery.reason === "not-configured" ? "not-configured" : "failed"
    }

    try {
      await writeAudit({
        type: "USER_INVITE_SENT",
        success: outcome === "sent" || outcome === "queued",
        userId: input.userId,
        normalizedEmail,
        metadata: {
          outcome,
          ...(input.actorId ? { actorId: input.actorId } : {}),
        },
      })
    } catch {
      console.error("[security-audit] persist failed")
    }

    return outcome
  }
}

/**
 * Приглашение сотрудника или пользователя портала УК «ЭТРО» через PasswordResetToken + EmailOutbox
 * (поддерживает direct_smtp и connector_relay, не передаёт пароль в открытом виде).
 */
export function sendPortalUserInvite(input: PortalUserInviteInput): Promise<AccountInviteResult> {
  return makePortalUserInviteService({
    repository: createPrismaPasswordResetRepository(),
    isMailConfigured: () => isSmtpConfigured(),
    sendMail: (message, options) => sendMailSafe(message, options),
  })(input)
}
