import { readSessionFromRequest } from "@/lib/auth/session-service"
import { getCapability, type Capability } from "@/lib/capabilities"
import { logger } from "@/lib/logger"
import { prisma } from "@/lib/prisma"
import { isProductionRole, type ProductionRole } from "@/lib/role-policy"
import {
  consumeRateLimit as consumeProductionRateLimit,
  getClientAddress,
  type RateLimitScope,
} from "@/lib/security/request-security"
import { ApiError, apiErrorResponse, errorResponse } from "./errors"

// Обёртки обработчиков API (контракт платформы, раздел 3). Роль, isActive и подразделение
// читаются из БД при каждом запросе, поэтому смена роли или блокировка действуют сразу.

export type AppRole = ProductionRole

export type Actor = {
  id: string
  role: AppRole
  email: string
  firstName: string
  lastName: string
  departmentId: string | null
  sessionId: string
}

type Env = NodeJS.ProcessEnv | Record<string, string | undefined>

export type AuthDeps = {
  loadActor?: (request: Request) => Promise<Actor | null>
  env?: Env
  consumeRateLimit?: typeof consumeProductionRateLimit
}

async function loadActorFromSession(request: Request): Promise<Actor | null> {
  const principal = await readSessionFromRequest(request)
  if (!principal) return null
  const user = await prisma.user.findUnique({
    where: { id: principal.userId },
    select: { id: true, role: true, email: true, firstName: true, lastName: true, departmentId: true, isActive: true },
  })
  if (!user || !user.isActive || !isProductionRole(user.role)) return null
  return {
    id: user.id,
    role: user.role,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    departmentId: user.departmentId ?? null,
    sessionId: principal.sessionId,
  }
}

function withNoStore(response: Response): Response {
  if (!response.headers.has("Cache-Control")) response.headers.set("Cache-Control", "no-store")
  return response
}

function handleError(error: unknown): Response {
  if (error instanceof ApiError) return apiErrorResponse(error)
  const id = crypto.randomUUID()
  logger.error("Необработанная ошибка API", { errorId: id, error: error instanceof Error ? error : String(error) })
  return errorResponse(500, "INTERNAL", `Внутренняя ошибка сервера. Код: ${id}.`)
}

export function createWithAuth(deps: AuthDeps = {}) {
  return function withAuth<P extends Record<string, string> = Record<string, never>>(
    handler: (ctx: { request: Request; actor: Actor; params: P }) => Promise<Response>,
    options: { roles?: readonly AppRole[]; capability?: Capability } = {},
  ): (request: Request, context: { params: Promise<P> }) => Promise<Response> {
    return async (request, context) => {
      try {
        if (options.capability && !getCapability(options.capability, deps.env ?? process.env).enabled) {
          return errorResponse(404, "FEATURE_DISABLED", "Раздел недоступен.")
        }
        const actor = await (deps.loadActor ?? loadActorFromSession)(request)
        if (!actor) return errorResponse(401, "UNAUTHORIZED", "Требуется авторизация.")
        // Роль не из списка — 404, как в proxy.ts: не раскрываем, что маршрут существует.
        if (options.roles && !options.roles.includes(actor.role)) {
          return errorResponse(404, "NOT_FOUND", "Не найдено.")
        }
        const params = ((await context?.params) ?? {}) as P
        return withNoStore(await handler({ request, actor, params }))
      } catch (error) {
        return handleError(error)
      }
    }
  }
}

export function createWithPublic(deps: AuthDeps = {}) {
  return function withPublic<P extends Record<string, string> = Record<string, never>>(
    handler: (ctx: { request: Request; params: P; clientIp: string | null }) => Promise<Response>,
    options: {
      capability?: Capability
      rateLimit?: { scope: RateLimitScope; limit: number; windowSeconds: number }
    } = {},
  ): (request: Request, context: { params: Promise<P> }) => Promise<Response> {
    return async (request, context) => {
      try {
        const env = deps.env ?? process.env
        if (options.capability && !getCapability(options.capability, env).enabled) {
          return errorResponse(404, "FEATURE_DISABLED", "Раздел недоступен.")
        }
        const clientIp = getClientAddress(request, env as NodeJS.ProcessEnv)
        if (options.rateLimit) {
          const consume = deps.consumeRateLimit ?? consumeProductionRateLimit
          const result = await consume({ ...options.rateLimit, key: clientIp ?? "unknown" })
          if (!result.allowed) {
            return errorResponse(429, "RATE_LIMITED", "Слишком много запросов, повторите позже.", {
              headers: { "Retry-After": String(result.retryAfterSeconds) },
            })
          }
        }
        const params = ((await context?.params) ?? {}) as P
        return withNoStore(await handler({ request, params, clientIp }))
      } catch (error) {
        return handleError(error)
      }
    }
  }
}

export const withAuth = createWithAuth()
export const withPublic = createWithPublic()
