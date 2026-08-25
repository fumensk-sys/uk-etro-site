import { createHash, randomBytes } from "node:crypto"
import bcrypt from "bcrypt"
import { revokeAllUserSessions } from "./session-service"
import { isSmtpConfigured, sendPasswordResetMail } from "../mailer"
import { getConfiguredPublicOrigin } from "../public-url"
import { writeSecurityAudit, type SecurityAuditEvent } from "../security/audit-log"

const TOKEN_TTL_MS = 30 * 60 * 1000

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

    const raw = randomToken()
    const created = await deps.repository.createToken({
      userId: user.id,
      tokenHash: hashToken(raw),
      expiresAt: new Date(clock().getTime() + TOKEN_TTL_MS),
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

export function createPrismaPasswordResetRepository(): PasswordResetRepository {
  return {
    findUserByEmail(email) {
      return getPrisma().user.findUnique({
        where: { email },
        select: { id: true, email: true, isActive: true },
      })
    },
    createToken(input) {
      return getPrisma().passwordResetToken.create({
        data: {
          userId: input.userId,
          tokenHash: input.tokenHash,
          expiresAt: input.expiresAt,
        },
      })
    },
    async invalidateToken(id) {
      await getPrisma().passwordResetToken.update({
        where: { id },
        data: { usedAt: new Date() },
      })
    },
    findValidToken(tokenHash, at) {
      return getPrisma().passwordResetToken.findFirst({
        where: { tokenHash, usedAt: null, expiresAt: { gt: at } },
      })
    },
    async confirmReset(input) {
      const prisma = getPrisma()
      await prisma.$transaction(async (tx) => {
        await tx.passwordResetToken.update({
          where: { id: input.tokenId },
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
