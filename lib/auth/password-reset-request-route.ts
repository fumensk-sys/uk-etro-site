import { NextResponse } from "next/server"
import { requestPasswordReset as requestProductionReset } from "@/lib/auth/password-reset-service"
import { isSmtpConfigured } from "@/lib/mailer"
import {
  RATE_LIMITS,
  SameOriginError,
  consumeRateLimit,
  getClientAddress,
  requireSameOrigin,
} from "@/lib/security/request-security"

const RESET_HEADERS = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
}

function json(body: unknown, status: number, extra?: HeadersInit) {
  return NextResponse.json(body, { status, headers: { ...RESET_HEADERS, ...extra } })
}

export function createPasswordResetRequestHandler(deps: {
  consumeRateLimit?: typeof consumeRateLimit
  isSmtpConfigured?: () => boolean
  requestPasswordReset?: (email: string) => Promise<{ ok: boolean; code: string }>
  env?: NodeJS.ProcessEnv
}) {
  const consume = deps.consumeRateLimit ?? consumeRateLimit
  const smtpReady = deps.isSmtpConfigured ?? (() => isSmtpConfigured(deps.env ?? process.env))
  const requestReset = deps.requestPasswordReset ?? requestProductionReset

  return async function POST(request: Request) {
    const env = deps.env ?? process.env
    try {
      requireSameOrigin(request, env)
    } catch (error) {
      if (error instanceof SameOriginError) {
        return json({ error: "ORIGIN_DENIED" }, 403)
      }
      throw error
    }

    let email = ""
    try {
      const body = (await request.json()) as { email?: unknown }
      email = typeof body.email === "string" ? body.email.trim().toLowerCase() : ""
    } catch {
      email = ""
    }

    const ip = getClientAddress(request, env) ?? "unknown"
    const emailLimit = await consume({
      scope: RATE_LIMITS.resetEmail.scope,
      key: `${email}|${ip}`,
      limit: RATE_LIMITS.resetEmail.limit,
      windowSeconds: RATE_LIMITS.resetEmail.windowSeconds,
    })
    const ipLimit = await consume({
      scope: RATE_LIMITS.resetIp.scope,
      key: ip,
      limit: RATE_LIMITS.resetIp.limit,
      windowSeconds: RATE_LIMITS.resetIp.windowSeconds,
    })

    if (!emailLimit.allowed || !ipLimit.allowed) {
      return json(
        { error: "RATE_LIMITED" },
        429,
        {
          "Retry-After": String(Math.max(emailLimit.retryAfterSeconds, ipLimit.retryAfterSeconds)),
        },
      )
    }

    if (!smtpReady()) {
      return json({ error: "SMTP_NOT_CONFIGURED" }, 503)
    }

    const result = await requestReset(email)
    if (!result.ok && result.code === "SMTP_NOT_CONFIGURED") {
      return json({ error: "SMTP_NOT_CONFIGURED" }, 503)
    }
    return json({ accepted: true }, 202)
  }
}

export const POST = createPasswordResetRequestHandler({})
