import { NextResponse } from "next/server"
import type { NextRequest } from "next/server"
import { getPublicOrigin } from "@/lib/public-url"
import { getCapability } from "@/lib/capabilities"
import { getStage1Surface } from "@/lib/stage1-surface"
import {
  readSessionFromRequest,
  type SessionPrincipal,
} from "@/lib/auth/session-service"
import {
  RATE_LIMITS,
  SameOriginError,
  consumeRateLimit as consumeProductionRateLimit,
  getClientAddress,
  requireSameOrigin,
  type RateLimitScope,
} from "@/lib/security/request-security"
import { isStaffRole } from "@/lib/role-policy"

function redirectToLogin(request: NextRequest, env: NodeJS.ProcessEnv) {
  const loginUrl = new URL("/login", getPublicOrigin(request, env))
  loginUrl.searchParams.set("next", request.nextUrl.pathname)
  return NextResponse.redirect(loginUrl)
}

function featureDisabled(feature: string) {
  return NextResponse.json(
    { error: "FEATURE_DISABLED", feature },
    {
      status: 404,
      headers: { "Cache-Control": "no-store" },
    },
  )
}

function isResetSurface(pathname: string) {
  return (
    pathname === "/reset-password" ||
    pathname === "/api/auth/password-reset/request" ||
    pathname === "/api/auth/password-reset/confirm"
  )
}

function withResetHeaders(pathname: string, response: NextResponse) {
  if (isResetSurface(pathname)) {
    response.headers.set("Cache-Control", "no-store")
    response.headers.set("Referrer-Policy", "no-referrer")
  }
  return response
}

/**
 * Закрытая поверхность: API получает контрактный JSON, браузерная навигация —
 * штатную русскую страницу 404. Сырой английский JSON в адресной строке
 * телефона выглядел как сломанный сайт.
 */
function denySurface(request: NextRequest, pathname: string, feature: string) {
  if (!pathname.startsWith("/api/")) {
    return withResetHeaders(
      pathname,
      NextResponse.rewrite(new URL("/404", request.url), {
        status: 404,
        headers: { "Cache-Control": "no-store" },
      }),
    )
  }
  return withResetHeaders(pathname, featureDisabled(feature))
}

function isApiMutation(method: string, pathname: string) {
  return pathname.startsWith("/api/") && ["POST", "PUT", "PATCH", "DELETE"].includes(method)
}

export function mutationPolicy(pathname: string): { scope: RateLimitScope; limit: number; windowSeconds: number } | null {
  if (pathname === "/api/auth/login" || pathname.startsWith("/api/auth/password-reset/")) {
    return null
  }
  // Публичные формы (обратная связь, обращения ТЗ 3.1.3): лимит feedback-ip по IP считает сам
  // обработчик (app/api/feedback, withPublic({ rateLimit }) у обращений). Здесь не списываем,
  // иначе одна отправка расходует лимит дважды и третья уже получает 429.
  if (pathname === "/api/feedback" || pathname === "/api/inquiries") {
    return null
  }
  return RATE_LIMITS.mutation
}

export function createProxy(deps: {
  readSession: (request: Request) => Promise<SessionPrincipal | null>
  consumeRateLimit?: typeof consumeProductionRateLimit
  env?: NodeJS.ProcessEnv
}) {
  const consume = deps.consumeRateLimit ?? consumeProductionRateLimit

  return async function proxy(request: NextRequest) {
    const env = deps.env ?? process.env
    const pathname = request.nextUrl.pathname
    const method = request.method.toUpperCase()
    const decision = getStage1Surface(pathname, method, { env })

    if (decision.kind === "notFound") {
      return denySurface(request, pathname, decision.feature ?? "unknown")
    }

    if (isApiMutation(method, pathname)) {
      try {
        requireSameOrigin(request, env)
      } catch (error) {
        if (error instanceof SameOriginError) {
          return withResetHeaders(
            pathname,
            NextResponse.json(
              { error: "ORIGIN_DENIED" },
              { status: 403, headers: { "Cache-Control": "no-store" } },
            ),
          )
        }
        throw error
      }

      const policy = mutationPolicy(pathname)
      if (policy) {
        const session = decision.requiredRoles?.length ? await deps.readSession(request) : null
        const ip = getClientAddress(request, env) ?? "unknown"
        const key = policy.scope === "feedback-ip" ? ip : `${session?.userId ?? "anon"}|${ip}`
        const limited = await consume({
          scope: policy.scope,
          key,
          limit: policy.limit,
          windowSeconds: policy.windowSeconds,
        })
        if (!limited.allowed) {
          return withResetHeaders(
            pathname,
            NextResponse.json(
              { error: "RATE_LIMITED" },
              {
                status: 429,
                headers: {
                  "Cache-Control": "no-store",
                  "Retry-After": String(limited.retryAfterSeconds),
                },
              },
            ),
          )
        }
      }
    }

    const requiredRoles = decision.requiredRoles ?? []
    if (requiredRoles.length === 0) {
      return withResetHeaders(pathname, NextResponse.next())
    }

    const session = await deps.readSession(request)
    if (!session) {
      if (pathname.startsWith("/api/")) {
        return withResetHeaders(
          pathname,
          NextResponse.json(
            { error: "UNAUTHORIZED" },
            { status: 401, headers: { "Cache-Control": "no-store" } },
          ),
        )
      }
      return withResetHeaders(pathname, redirectToLogin(request, env))
    }

    if (!requiredRoles.includes(session.role)) {
      if (
        isStaffRole(session.role) &&
        pathname.startsWith("/dashboard/requests/")
      ) {
        const id = pathname.slice("/dashboard/requests/".length).split("/")[0]
        if (id) {
          return withResetHeaders(
            pathname,
            NextResponse.redirect(new URL(`/admin/requests/${id}`, request.url)),
          )
        }
      }
      return denySurface(
        request,
        pathname,
        decision.kind === "placeholder" ? decision.capability ?? "unknown" : "unknown",
      )
    }

    // Мастер работает в /employee (манифест приложения ограничен этой областью): страницы /admin
    // ему не показываем ни с «Недоступно», ни с прочерками, а ведём в кабинет или на его задание.
    if (
      session.role === "EMPLOYEE" &&
      method === "GET" &&
      (pathname === "/admin" || pathname.startsWith("/admin/")) &&
      getCapability("employeeCabinet", env).enabled
    ) {
      const taskId = /^\/admin\/requests\/([^/]+)$/.exec(pathname)?.[1]
      const target = taskId
        ? `/employee/tasks/${taskId}`
        : (pathname === "/admin/meters" || pathname.startsWith("/admin/meters/")) && getCapability("meters", env).enabled
          ? "/employee/meters"
          : "/employee"
      return withResetHeaders(pathname, NextResponse.redirect(new URL(target, getPublicOrigin(request, env))))
    }

    const requestHeaders = new Headers(request.headers)
    requestHeaders.set("x-user-id", session.userId)
    requestHeaders.set("x-user-role", session.role)
    return withResetHeaders(
      pathname,
      NextResponse.next({
        request: { headers: requestHeaders },
      }),
    )
  }
}

const proxy = createProxy({ readSession: readSessionFromRequest })
export default proxy
export { proxy }

export const config = {
  matcher: [
    "/dashboard/:path*",
    "/admin/:path*",
    "/employee/:path*",
    "/landlord/:path*",
    // /api/ingest/* — machine-поверхность: проверки в withMachine (lib/api/with-machine.ts), без обрезки тела.
    "/api/((?!ingest/|connector/).*)",
    "/register",
    "/register/:path*",
    "/rate-request",
    "/rate-request/:path*",
    "/overview-export",
    "/reset-password",
    "/forgot-password",
  ],
}
