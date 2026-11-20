import { createHash, timingSafeEqual } from "node:crypto"
import { getCapability, type Capability } from "@/lib/capabilities"
import { logger } from "@/lib/logger"
import {
  RATE_LIMITS,
  consumeRateLimit as consumeProductionRateLimit,
  getClientAddress,
} from "@/lib/security/request-security"
import { ApiError, apiErrorResponse, errorResponse } from "./errors"
import {
  MachineConfigError,
  readMachineSecurity,
  verifyMachineRequest,
  type MachineAuthFailure,
  type NonceStore,
} from "./machine-auth"

// API для серверов без сессии и без проверки Origin (контракт платформы, раздел 8):
// /api/ingest/* (приём почты) и /api/connector/* (служебный контур LAN-шлюза: relay писем и т. п.).
// Оба префикса исключены из matcher в proxy.ts, чтобы Next не обрезал большие тела, поэтому все
// проверки делает эта обёртка: флаг модуля → IP allowlist → HMAC-SHA256 + nonce → токен → лимит частоты.

const DEFAULT_MAX_BODY_MB = 50
const log = logger.child({ module: "machine" })

export type MachineContext<P> = { request: Request; params: P; clientIp: string | null; connectorId: string | null }

export type MachineDeps = {
  env?: NodeJS.ProcessEnv | Record<string, string | undefined>
  consumeRateLimit?: typeof consumeProductionRateLimit
  nonces?: NonceStore
  now?: () => Date
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex")
}

export function getMachineMaxBodyBytes(env: MachineDeps["env"] = process.env): number {
  const mb = Number(env?.INGEST_MAX_BODY_MB)
  return Math.floor((Number.isFinite(mb) && mb > 0 ? mb : DEFAULT_MAX_BODY_MB) * 1024 * 1024)
}

function readBearer(request: Request): string | null {
  const header = request.headers.get("authorization")
  if (!header) return null
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim())
  return match ? match[1] : null
}

function tokenMatches(token: string, expectedSha256: string): boolean {
  const actual = Buffer.from(sha256Hex(token), "hex")
  const expected = Buffer.from(expectedSha256.trim().toLowerCase(), "hex")
  return expected.length === actual.length && timingSafeEqual(actual, expected)
}

class BodyTooLargeError extends Error {}

async function readLimitedBody(request: Request, maxBytes: number): Promise<Uint8Array> {
  if (!request.body) return new Uint8Array(0)
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > maxBytes) {
      await reader.cancel().catch(() => undefined)
      throw new BodyTooLargeError()
    }
    chunks.push(value)
  }
  const body = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    body.set(chunk, offset)
    offset += chunk.byteLength
  }
  return body
}

function bodyTooLarge(maxBytes: number): Response {
  const mb = Math.round(maxBytes / 1024 / 1024)
  return errorResponse(413, "PAYLOAD_TOO_LARGE", `Тело запроса больше ${mb} МБ.`)
}

/** Токен без HMAC допускается вне production или по явному разрешению (переходный период). */
function tokenOnlyAllowed(env: NonNullable<MachineDeps["env"]>): boolean {
  return env.NODE_ENV !== "production" || env.CONNECTOR_AUTH_ALLOW_TOKEN_ONLY === "true"
}

let defaultNonces: NonceStore | null = null
async function productionNonces(): Promise<NonceStore> {
  if (!defaultNonces) {
    const [{ prisma }, { createPrismaNonceStore }] = await Promise.all([import("@/lib/prisma"), import("./machine-auth")])
    defaultNonces = createPrismaNonceStore(prisma)
  }
  return defaultNonces
}

const FAILURE_MESSAGES: Record<MachineAuthFailure, string> = {
  IP_NOT_ALLOWED: "Адрес не в списке разрешённых.",
  SIGNATURE_MISSING: "Нет подписи запроса.",
  SIGNATURE_UNKNOWN_KEY: "Неизвестный ключ коннектора.",
  SIGNATURE_STALE: "Время запроса вне допустимого окна.",
  SIGNATURE_INVALID: "Неверная подпись запроса.",
  SIGNATURE_REPLAY: "Повтор запроса отклонён.",
}

export function createWithMachine(deps: MachineDeps = {}) {
  return function withMachine<P extends Record<string, string> = Record<string, never>>(
    handler: (ctx: MachineContext<P>) => Promise<Response>,
    options: { capability: Capability; maxBodyBytes?: number },
  ): (request: Request, context: { params: Promise<P> }) => Promise<Response> {
    return async (request, context) => {
      const env = deps.env ?? process.env
      if (!getCapability(options.capability, env).enabled) {
        return errorResponse(404, "FEATURE_DISABLED", "Раздел недоступен.")
      }

      let security: ReturnType<typeof readMachineSecurity>
      try {
        security = readMachineSecurity(env)
      } catch (error) {
        log.error("Неверная настройка машинного контура", { reason: error instanceof MachineConfigError ? error.message : "unknown" })
        return errorResponse(503, "MACHINE_DISABLED", "Приём данных не настроен.")
      }
      const expectedToken = env.INGEST_TOKEN_SHA256?.trim()
      const tokenConfigured = Boolean(expectedToken && /^[0-9a-fA-F]{64}$/.test(expectedToken))
      const hmacConfigured = security.keys.size > 0
      if (!hmacConfigured && !(tokenConfigured && tokenOnlyAllowed(env))) {
        return errorResponse(503, "MACHINE_DISABLED", "Приём данных не настроен.")
      }

      const clientIp = getClientAddress(request, env as NodeJS.ProcessEnv)
      const maxBytes = options.maxBodyBytes ?? getMachineMaxBodyBytes(env)
      const declared = request.headers.get("content-length")
      if (declared !== null && Number(declared) > maxBytes) return bodyTooLarge(maxBytes)

      let body: Uint8Array
      try {
        body = await readLimitedBody(request, maxBytes)
      } catch (error) {
        if (error instanceof BodyTooLargeError) return bodyTooLarge(maxBytes)
        throw error
      }

      let connectorId: string | null = null
      if (hmacConfigured) {
        const verdict = await verifyMachineRequest({
          method: request.method,
          url: request.url,
          headers: request.headers,
          body,
          clientIp,
          keys: security.keys,
          allowlist: security.allowlist,
          nonces: deps.nonces ?? (await productionNonces()),
          now: deps.now?.(),
        })
        if (!verdict.ok) {
          log.warn("Машинный запрос отклонён", { reason: verdict.reason, path: new URL(request.url).pathname, ip: clientIp })
          const status = verdict.reason === "IP_NOT_ALLOWED" ? 403 : 401
          return errorResponse(status, verdict.reason === "IP_NOT_ALLOWED" ? "MACHINE_FORBIDDEN" : "MACHINE_UNAUTHORIZED", FAILURE_MESSAGES[verdict.reason])
        }
        connectorId = verdict.connectorId
      } else if (security.allowlist.length > 0) {
        const { isAddressAllowed } = await import("./machine-auth")
        if (!isAddressAllowed(clientIp, security.allowlist)) return errorResponse(403, "MACHINE_FORBIDDEN", FAILURE_MESSAGES.IP_NOT_ALLOWED)
      }

      // Токен — второй фактор: если задан, обязателен и при HMAC.
      const token = readBearer(request)
      if (tokenConfigured && (!token || !tokenMatches(token, expectedToken!))) {
        return errorResponse(401, "MACHINE_UNAUTHORIZED", "Неверный токен.")
      }

      const consume = deps.consumeRateLimit ?? consumeProductionRateLimit
      const limited = await consume({ ...RATE_LIMITS.machineToken, key: sha256Hex(connectorId ?? token ?? "anonymous") })
      if (!limited.allowed) {
        return errorResponse(429, "RATE_LIMITED", "Слишком много запросов, повторите позже.", {
          headers: { "Retry-After": String(limited.retryAfterSeconds) },
        })
      }

      const init: RequestInit = { method: request.method, headers: request.headers, signal: request.signal }
      if (!["GET", "HEAD"].includes(request.method)) init.body = body as BodyInit
      try {
        const params = (await context.params) ?? ({} as P)
        return await handler({ request: new Request(request.url, init), params, clientIp, connectorId })
      } catch (error) {
        if (error instanceof ApiError) return apiErrorResponse(error)
        throw error
      }
    }
  }
}

export const withMachine = createWithMachine()

// Маркер для контрактного теста: обработчики машинных префиксов создаются только через withMachine.
export const MACHINE_ROUTE_PREFIXES = ["/api/ingest/", "/api/connector/"] as const
export const MACHINE_ROUTE_PREFIX = MACHINE_ROUTE_PREFIXES[0]
