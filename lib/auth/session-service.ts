import { createHash, randomBytes, randomUUID } from "node:crypto"

export const SESSION_COOKIE_NAME = "uketro_session"
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 7

const SUPPORTED_ROLES = new Set(["TENANT", "ADMIN", "EMPLOYEE", "DEPT_HEAD", "CONTRACT_OFFICER"])

export type SupportedAuthRole = "TENANT" | "ADMIN" | "EMPLOYEE" | "DEPT_HEAD" | "CONTRACT_OFFICER"

export function isSupportedAuthRole(role: string): role is SupportedAuthRole {
  return SUPPORTED_ROLES.has(role)
}

export type SessionPrincipal = Readonly<{
  userId: string
  role: SupportedAuthRole
  sessionId: string
}>

export type SessionRecord = {
  id: string
  tokenHash: string
  userId: string
  sessionVersion: number
  expiresAt: Date
  revokedAt: Date | null
  ipAddress: string | null
  userAgent: string | null
  createdAt: Date
}

export type SessionUser = {
  id: string
  role: string
  isActive: boolean
  sessionVersion: number
}

export type SessionRepository = {
  createSession(row: SessionRecord): Promise<void>
  findSessionByTokenHash(tokenHash: string): Promise<SessionRecord | null>
  findUserById(userId: string): Promise<SessionUser | null>
  revokeSession(sessionId: string, revokedAt: Date): Promise<void>
  revokeAllUserSessions(userId: string, revokedAt: Date): Promise<void>
  incrementSessionVersion(userId: string): Promise<number>
}

export type CreateUserSessionInput = {
  userId: string
  role: SupportedAuthRole
  sessionVersion: number
  ipAddress: string | null
  userAgent: string | null
}

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex")
}

function readCookieValue(request: Request) {
  const cookieApi = (request as Request & { cookies?: { get(name: string): { value: string } | undefined } }).cookies
  const fromApi = cookieApi?.get?.(SESSION_COOKIE_NAME)?.value
  if (fromApi) return fromApi

  const header = request.headers.get("cookie")
  if (!header) return null
  const parts = header.split(";").map((part) => part.trim())
  const match = parts.find((part) => part.startsWith(`${SESSION_COOKIE_NAME}=`))
  if (!match) return null
  return decodeURIComponent(match.slice(`${SESSION_COOKIE_NAME}=`.length))
}

export function makeSessionService(deps: {
  repository: SessionRepository
  clock?: () => Date
  randomToken?: () => string
  hashToken?: (token: string) => string
}) {
  const clock = deps.clock ?? (() => new Date())
  const randomToken = deps.randomToken ?? (() => randomBytes(32).toString("base64url"))
  const toHash = deps.hashToken ?? hashToken

  async function createUserSession(input: CreateUserSessionInput) {
    if (!isSupportedAuthRole(input.role)) {
      throw new Error("Unsupported role cannot receive a session")
    }

    const now = clock()
    const cookieValue = randomToken()
    const record: SessionRecord = {
      id: randomUUID(),
      tokenHash: toHash(cookieValue),
      userId: input.userId,
      sessionVersion: input.sessionVersion,
      expiresAt: new Date(now.getTime() + SESSION_MAX_AGE_SECONDS * 1000),
      revokedAt: null,
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
      createdAt: now,
    }
    await deps.repository.createSession(record)
    return { cookieValue, expiresAt: record.expiresAt, sessionId: record.id }
  }

  async function readSessionFromCookieValue(cookieValue: string | null | undefined): Promise<SessionPrincipal | null> {
    if (!cookieValue) return null
    const record = await deps.repository.findSessionByTokenHash(toHash(cookieValue))
    if (!record || record.revokedAt) return null
    if (record.expiresAt.getTime() <= clock().getTime()) return null
    const user = await deps.repository.findUserById(record.userId)
    if (!user || !user.isActive || !isSupportedAuthRole(user.role)) return null
    if (user.sessionVersion !== record.sessionVersion) return null
    return { userId: user.id, role: user.role, sessionId: record.id }
  }

  async function readSessionFromRequest(request: Request) {
    return readSessionFromCookieValue(readCookieValue(request))
  }

  async function revokeSession(sessionId: string) {
    await deps.repository.revokeSession(sessionId, clock())
  }

  async function revokeAllUserSessions(userId: string) {
    await deps.repository.revokeAllUserSessions(userId, clock())
    await deps.repository.incrementSessionVersion(userId)
  }

  return {
    createUserSession,
    readSessionFromRequest,
    readSessionFromCookieValue,
    revokeSession,
    revokeAllUserSessions,
  }
}

function getPrisma() {
  return require("../prisma").prisma as {
    authSession: {
      create(args: { data: SessionRecord }): Promise<unknown>
      findUnique(args: { where: { tokenHash: string } }): Promise<SessionRecord | null>
      update(args: { where: { id: string }; data: { revokedAt: Date } }): Promise<unknown>
      updateMany(args: { where: { userId: string; revokedAt: null }; data: { revokedAt: Date } }): Promise<unknown>
    }
    pushSubscription: {
      updateMany(args: {
        where: { sessionId?: string; userId?: string; revokedAt: null }
        data: { revokedAt: Date; revokeReason: string }
      }): Promise<unknown>
    }
    user: {
      findUnique(args: {
        where: { id: string }
        select: { id: true; role: true; isActive: true; sessionVersion: true }
      }): Promise<SessionUser | null>
      update(args: {
        where: { id: string }
        data: { sessionVersion: { increment: number } }
        select: { sessionVersion: true }
      }): Promise<{ sessionVersion: number }>
    }
  }
}

export function createPrismaSessionRepository(): SessionRepository {
  return {
    async createSession(row) {
      await getPrisma().authSession.create({ data: row })
    },
    async findSessionByTokenHash(tokenHash) {
      return getPrisma().authSession.findUnique({ where: { tokenHash } })
    },
    async findUserById(userId) {
      return getPrisma().user.findUnique({
        where: { id: userId },
        select: { id: true, role: true, isActive: true, sessionVersion: true },
      })
    },
    // Вместе с сессией отзываются её web-push подписки (ТЗ 3.3: выход и блокировка — без push на устройство).
    // Отправитель дополнительно проверяет сессию перед каждой доставкой.
    async revokeSession(sessionId, revokedAt) {
      await getPrisma().authSession.update({ where: { id: sessionId }, data: { revokedAt } })
      await getPrisma().pushSubscription.updateMany({
        where: { sessionId, revokedAt: null },
        data: { revokedAt, revokeReason: "SESSION_ENDED" },
      })
    },
    async revokeAllUserSessions(userId, revokedAt) {
      await getPrisma().authSession.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt } })
      await getPrisma().pushSubscription.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt, revokeReason: "SESSION_ENDED" },
      })
    },
    async incrementSessionVersion(userId) {
      const updated = await getPrisma().user.update({
        where: { id: userId },
        data: { sessionVersion: { increment: 1 } },
        select: { sessionVersion: true },
      })
      return updated.sessionVersion
    },
  }
}

let productionService: ReturnType<typeof makeSessionService> | undefined

function getProductionService() {
  if (!productionService) {
    productionService = makeSessionService({
      repository: createPrismaSessionRepository(),
    })
  }
  return productionService
}

export function createUserSession(input: CreateUserSessionInput) {
  return getProductionService().createUserSession(input)
}

export function readSessionFromRequest(request: Request) {
  return getProductionService().readSessionFromRequest(request)
}

export function readSessionFromCookieValue(cookieValue: string | null | undefined) {
  return getProductionService().readSessionFromCookieValue(cookieValue)
}

export function revokeSession(sessionId: string) {
  return getProductionService().revokeSession(sessionId)
}

export function revokeAllUserSessions(userId: string) {
  return getProductionService().revokeAllUserSessions(userId)
}
