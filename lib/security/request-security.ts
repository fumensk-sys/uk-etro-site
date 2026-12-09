import { createHash } from "node:crypto"
import { getConfiguredPublicOrigin } from "../public-url"
import {
  createPrismaRateLimitRepository,
  type RateLimitRepository,
} from "./rate-limit-repository"

export class SameOriginError extends Error {
  constructor(message = "Origin does not match APP_BASE_URL") {
    super(message)
    this.name = "SameOriginError"
  }
}

export type RateLimitScope =
  | "login-email"
  | "login-ip"
  | "reset-email"
  | "reset-ip"
  | "mutation"
  | "feedback-ip"
  | "machine-token"
  | "file-download"

export const RATE_LIMITS = {
  loginEmail: { scope: "login-email", limit: 5, windowSeconds: 15 * 60 },
  loginIp: { scope: "login-ip", limit: 20, windowSeconds: 15 * 60 },
  resetEmail: { scope: "reset-email", limit: 3, windowSeconds: 60 * 60 },
  resetIp: { scope: "reset-ip", limit: 10, windowSeconds: 60 * 60 },
  mutation: { scope: "mutation", limit: 60, windowSeconds: 60 },
  feedbackIp: { scope: "feedback-ip", limit: 5, windowSeconds: 15 * 60 },
  // machine-поверхность (/api/ingest/*, /api/connector/*): ключ — sha256 connectorId/токена, не пользователь и IP.
  // 600 req/мин (= 6 000 req/10 мин) с большим запасом покрывает claim каждые 20 с (30/10 мин) + heartbeat каждые 60 с (10/10 мин).
  machineToken: { scope: "machine-token", limit: 600, windowSeconds: 60 },
  // Скачивание закрытых файлов: ключ — пользователь и IP; против массовой выгрузки перебором id (3.7).
  fileDownload: { scope: "file-download", limit: 300, windowSeconds: 60 },
} as const

function isSingleAddress(value: string) {
  return Boolean(value) && !value.includes(",") && !/\s/.test(value) && value.length <= 64
}

export function requireSameOrigin(
  request: Request,
  env: NodeJS.ProcessEnv = process.env,
): void {
  const method = request.method.toUpperCase()
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return

  const expected = getConfiguredPublicOrigin(env)
  const origin = request.headers.get("origin")
  if (!origin || origin !== expected) {
    throw new SameOriginError()
  }
}

export function getClientAddress(
  request: Request,
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  if (env.UKETRO_TRUST_PROXY === "true") {
    const realIp = request.headers.get("x-real-ip")?.trim()
    if (realIp && isSingleAddress(realIp)) return realIp
    const forwarded = request.headers.get("x-forwarded-for")?.trim()
    if (forwarded && isSingleAddress(forwarded)) return forwarded
    return null
  }

  if (env.NODE_ENV !== "production" && env.UKETRO_TEST_CLIENT_ADDRESS) {
    return env.UKETRO_TEST_CLIENT_ADDRESS
  }

  return null
}

function hashKey(value: string) {
  return createHash("sha256").update(value).digest("hex")
}

export function makeRateLimiter(deps: {
  repository: RateLimitRepository
  clock?: () => Date
  hashKey?: (value: string) => string
}) {
  const clock = deps.clock ?? (() => new Date())
  const toHash = deps.hashKey ?? hashKey

  async function consumeRateLimit(input: {
    scope: RateLimitScope
    key: string
    limit: number
    windowSeconds: number
  }): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
    const now = clock()
    const windowMs = input.windowSeconds * 1000
    const windowStart = new Date(Math.floor(now.getTime() / windowMs) * windowMs)
    const count = await deps.repository.increment({
      scope: input.scope,
      keyHash: toHash(input.key),
      windowStart,
    })
    if (count <= input.limit) {
      return { allowed: true, retryAfterSeconds: 0 }
    }
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((windowStart.getTime() + windowMs - now.getTime()) / 1000),
    )
    return { allowed: false, retryAfterSeconds }
  }

  return { consumeRateLimit }
}

const productionLimiter = makeRateLimiter({
  repository: createPrismaRateLimitRepository(),
})

export function consumeRateLimit(input: {
  scope: RateLimitScope
  key: string
  limit: number
  windowSeconds: number
}) {
  return productionLimiter.consumeRateLimit(input)
}
