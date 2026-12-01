import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import {
  authenticate,
  getDefaultRouteForRole,
  getSessionCookieOptions,
  type AuthLookupUser,
} from "@/lib/auth"
import { createUserSession, type SupportedAuthRole } from "@/lib/auth/session-service"
import { safeNextPath } from "@/lib/auth/login-redirect"
import { writeSecurityAudit } from "@/lib/security/audit-log"
import {
  RATE_LIMITS,
  SameOriginError,
  consumeRateLimit,
  getClientAddress,
  requireSameOrigin,
} from "@/lib/security/request-security"

type LoginBody = {
  email?: string
  password?: string
  /** Адрес возврата из `/login?next=…`; проверяет safeNextPath. */
  next?: string
}

type LoginUser = AuthLookupUser & {
  email: string
  firstName: string
  lastName: string
}

const UNAUTHORIZED_BODY = { error: "Неверная электронная почта или пароль." }

async function recordLoginAudit(
  write: typeof writeSecurityAudit,
  event: Parameters<typeof writeSecurityAudit>[0],
) {
  try {
    await write(event)
  } catch (error) {
    console.error("[security-audit] persist failed")
    if (error instanceof Error) {
      console.error("[security-audit]", error.name)
    }
  }
}

export function createLoginHandler(deps: {
  findUserByEmail: (email: string) => Promise<LoginUser | null>
  createUserSession: typeof createUserSession
  consumeRateLimit?: typeof consumeRateLimit
  writeSecurityAudit?: typeof writeSecurityAudit
  env?: NodeJS.ProcessEnv
}) {
  const consume = deps.consumeRateLimit ?? consumeRateLimit
  const writeAudit = deps.writeSecurityAudit ?? writeSecurityAudit

  return async function POST(request: Request) {
    const env = deps.env ?? process.env
    try {
      requireSameOrigin(request, env)
    } catch (error) {
      if (error instanceof SameOriginError) {
        return NextResponse.json({ error: "ORIGIN_DENIED" }, { status: 403 })
      }
      throw error
    }

    let body: LoginBody
    try {
      body = (await request.json()) as LoginBody
    } catch {
      return NextResponse.json({ error: "Требуются электронная почта и пароль." }, { status: 400 })
    }

    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : ""
    const password = typeof body.password === "string" ? body.password : ""

    if (!email || password.length === 0) {
      return NextResponse.json({ error: "Требуются электронная почта и пароль." }, { status: 400 })
    }

    const ipAddress = getClientAddress(request, env) ?? "unknown"
    const userAgent = request.headers.get("user-agent")
    const emailLimit = await consume({
      scope: RATE_LIMITS.loginEmail.scope,
      key: `${email}|${ipAddress}`,
      limit: RATE_LIMITS.loginEmail.limit,
      windowSeconds: RATE_LIMITS.loginEmail.windowSeconds,
    })
    const ipLimit = await consume({
      scope: RATE_LIMITS.loginIp.scope,
      key: ipAddress,
      limit: RATE_LIMITS.loginIp.limit,
      windowSeconds: RATE_LIMITS.loginIp.windowSeconds,
    })

    if (!emailLimit.allowed || !ipLimit.allowed) {
      return NextResponse.json(
        { error: "RATE_LIMITED" },
        {
          status: 429,
          headers: {
            "Retry-After": String(
              Math.max(emailLimit.retryAfterSeconds, ipLimit.retryAfterSeconds),
            ),
          },
        },
      )
    }

    const user = await deps.findUserByEmail(email)
    const authenticated = await authenticate({ user }, password)

    if (!authenticated || !user) {
      await recordLoginAudit(writeAudit, {
        type: "LOGIN_FAILURE",
        success: false,
        userId: user?.id ?? null,
        normalizedEmail: email,
        ipAddress,
        userAgent,
        metadata: { reason: "invalid-credentials" },
      })
      return NextResponse.json(UNAUTHORIZED_BODY, { status: 401 })
    }

    const session = await deps.createUserSession({
      userId: user.id,
      role: authenticated.role as SupportedAuthRole,
      sessionVersion: user.sessionVersion,
      ipAddress,
      userAgent,
    })

    await recordLoginAudit(writeAudit, {
      type: "LOGIN_SUCCESS",
      success: true,
      userId: user.id,
      normalizedEmail: email,
      ipAddress,
      userAgent,
    })

    const response = NextResponse.json({
      user: {
        id: user.id,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        role: user.role,
      },
      redirectTo: safeNextPath(body.next, user.role, env) ?? getDefaultRouteForRole(user.role, env),
    })

    response.cookies.set({
      ...getSessionCookieOptions(),
      value: session.cookieValue,
    })

    return response
  }
}

export const POST = createLoginHandler({
  async findUserByEmail(email) {
    return prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        email: true,
        password: true,
        firstName: true,
        lastName: true,
        role: true,
        isActive: true,
        sessionVersion: true,
      },
    })
  },
  createUserSession,
})
