import { createHash, timingSafeEqual } from "node:crypto"
import { getCapability, type Capability } from "@/lib/capabilities"
import { getClientAddress } from "@/lib/security/request-security"
import { ingestError } from "./http"

// Временная обёртка до PR-2 чата 1: та же сигнатура и правила, что у lib/api/with-machine.ts
// в контракте платформы v1.1, раздел 8. После слияния PR-2 маршруты переходят на общую обёртку,
// а этот файл удаляется. Лимит частоты здесь в памяти процесса; общий — в PR-2.

export type MachineContext<P> = { request: Request; params: P; clientIp: string | null }
export type MachineHandler<P> = (ctx: MachineContext<P>) => Promise<Response>
export type MachineOptions = { capability: Capability; maxBodyBytes?: number }

type Env = NodeJS.ProcessEnv | Record<string, string | undefined>

export const MACHINE_RATE_LIMIT = { limit: 600, windowSeconds: 60 }

export function createWithMachine(deps: { env?: () => Env; now?: () => number } = {}) {
  const readEnv = deps.env ?? (() => process.env)
  const now = deps.now ?? (() => Date.now())
  const buckets = new Map<string, { windowStart: number; count: number }>()

  function consume(tokenHash: string): { allowed: boolean; retryAfterSeconds: number } {
    const windowMs = MACHINE_RATE_LIMIT.windowSeconds * 1000
    const current = now()
    const bucket = buckets.get(tokenHash)
    if (!bucket || current - bucket.windowStart >= windowMs) {
      buckets.set(tokenHash, { windowStart: current, count: 1 })
      return { allowed: true, retryAfterSeconds: 0 }
    }
    bucket.count += 1
    if (bucket.count > MACHINE_RATE_LIMIT.limit) {
      return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((bucket.windowStart + windowMs - current) / 1000)) }
    }
    return { allowed: true, retryAfterSeconds: 0 }
  }

  return function withMachine<P extends Record<string, string> = Record<string, never>>(
    handler: MachineHandler<P>,
    options: MachineOptions,
  ): (request: Request, context: { params: Promise<P> }) => Promise<Response> {
    return async (request, context) => {
      const env = readEnv()
      if (!getCapability(options.capability, env).enabled) {
        return ingestError(404, "FEATURE_DISABLED", "Приём данных выключен.")
      }
      const expected = parseSha256(env.INGEST_TOKEN_SHA256)
      if (!expected) {
        return ingestError(503, "MACHINE_DISABLED", "Приём данных не настроен.")
      }
      const header = request.headers.get("authorization") ?? ""
      const match = /^Bearer ([\x21-\x7e]{16,512})$/.exec(header)
      const actual = match ? createHash("sha256").update(match[1], "utf8").digest() : null
      if (!actual || !timingSafeEqual(actual, expected)) {
        return ingestError(401, "MACHINE_UNAUTHORIZED", "Неверный токен коннектора.")
      }
      const limit = consume(actual.toString("hex"))
      if (!limit.allowed) {
        return ingestError(429, "RATE_LIMITED", "Слишком много запросов.", {
          headers: { "Retry-After": String(limit.retryAfterSeconds) },
        })
      }
      const maxBodyBytes = options.maxBodyBytes ?? maxBodyFromEnv(env)
      const length = request.headers.get("content-length")
      if (length !== null && (!/^\d+$/.test(length) || Number(length) > maxBodyBytes)) {
        return ingestError(413, "PAYLOAD_TOO_LARGE", "Тело запроса больше допустимого.")
      }
      const params = (await context.params) ?? ({} as P)
      return handler({ request, params, clientIp: getClientAddress(request) })
    }
  }
}

function parseSha256(value: string | undefined): Buffer | null {
  const normalized = value?.trim().toLowerCase() ?? ""
  return /^[0-9a-f]{64}$/.test(normalized) ? Buffer.from(normalized, "hex") : null
}

function maxBodyFromEnv(env: Env): number {
  const megabytes = Number(env.INGEST_MAX_BODY_MB ?? "50")
  return (Number.isFinite(megabytes) && megabytes > 0 ? megabytes : 50) * 1024 * 1024
}

export const withMachine = createWithMachine()
