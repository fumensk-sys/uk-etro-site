import { createHash, timingSafeEqual } from "node:crypto"
import { getCapability, type Capability } from "@/lib/capabilities"
import {
  RATE_LIMITS,
  consumeRateLimit as consumeProductionRateLimit,
  getClientAddress,
} from "@/lib/security/request-security"
import { ApiError, apiErrorResponse, errorResponse } from "./errors"

// API для серверов без сессии и без проверки Origin (контракт платформы, раздел 8).
// Сейчас это только /api/ingest/* (коннектор Exchange, чат 6). Префикс исключён из matcher
// в proxy.ts, чтобы Next не обрезал большие тела, поэтому все проверки делает эта обёртка.

const DEFAULT_MAX_BODY_MB = 50

type MachineContext<P> = { request: Request; params: P; clientIp: string | null }

export type MachineDeps = {
  env?: NodeJS.ProcessEnv | Record<string, string | undefined>
  consumeRateLimit?: typeof consumeProductionRateLimit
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

function limitBody(request: Request, maxBytes: number): { request: Request; exceeded: () => boolean } {
  let over = false
  if (!request.body) return { request, exceeded: () => over }
  let seen = 0
  const limited = request.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        seen += chunk.byteLength
        if (seen > maxBytes) {
          over = true
          controller.error(new BodyTooLargeError())
          return
        }
        controller.enqueue(chunk)
      },
    }),
  )
  const init: RequestInit & { duplex: "half" } = {
    method: request.method,
    headers: request.headers,
    body: limited,
    signal: request.signal,
    duplex: "half",
  }
  return { request: new Request(request.url, init), exceeded: () => over }
}

function bodyTooLarge(maxBytes: number): Response {
  const mb = Math.round(maxBytes / 1024 / 1024)
  return errorResponse(413, "PAYLOAD_TOO_LARGE", `Тело запроса больше ${mb} МБ.`)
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

      const expected = env.INGEST_TOKEN_SHA256?.trim()
      if (!expected || !/^[0-9a-fA-F]{64}$/.test(expected)) {
        return errorResponse(503, "MACHINE_DISABLED", "Приём данных не настроен.")
      }

      const token = readBearer(request)
      if (!token || !tokenMatches(token, expected)) {
        return errorResponse(401, "MACHINE_UNAUTHORIZED", "Неверный токен.")
      }

      const consume = deps.consumeRateLimit ?? consumeProductionRateLimit
      const limited = await consume({ ...RATE_LIMITS.machineToken, key: sha256Hex(token) })
      if (!limited.allowed) {
        return errorResponse(429, "RATE_LIMITED", "Слишком много запросов, повторите позже.", {
          headers: { "Retry-After": String(limited.retryAfterSeconds) },
        })
      }

      const maxBytes = options.maxBodyBytes ?? getMachineMaxBodyBytes(env)
      const declared = request.headers.get("content-length")
      if (declared !== null && Number(declared) > maxBytes) {
        return bodyTooLarge(maxBytes)
      }

      const body = limitBody(request, maxBytes)
      try {
        const params = (await context.params) ?? ({} as P)
        return await handler({
          request: body.request,
          params,
          clientIp: getClientAddress(request, env as NodeJS.ProcessEnv),
        })
      } catch (error) {
        if (body.exceeded()) return bodyTooLarge(maxBytes)
        if (error instanceof ApiError) return apiErrorResponse(error)
        throw error
      }
    }
  }
}

export const withMachine = createWithMachine()

// Маркер для контрактного теста: обработчики app/api/ingest/** создаются только через withMachine.
export const MACHINE_ROUTE_PREFIX = "/api/ingest/"
