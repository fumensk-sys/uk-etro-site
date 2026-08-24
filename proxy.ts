import { NextResponse } from "next/server"
import type { NextRequest } from "next/server"
import { getPublicOrigin } from "@/lib/public-url"
import { getStage1Surface } from "@/lib/stage1-surface"
import {
  readSessionFromRequest,
  type SessionPrincipal,
} from "@/lib/auth/session-service"

function redirectToLogin(request: NextRequest) {
  const loginUrl = new URL("/login", getPublicOrigin(request))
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

export function createProxy(deps: {
  readSession: (request: Request) => Promise<SessionPrincipal | null>
}) {
  return async function proxy(request: NextRequest) {
    const decision = getStage1Surface(request.nextUrl.pathname, request.method)

    if (decision.kind === "notFound") {
      return featureDisabled("unknown")
    }

    const requiredRoles = decision.requiredRoles ?? []
    if (requiredRoles.length === 0) {
      return NextResponse.next()
    }

    const session = await deps.readSession(request)
    if (!session) {
      if (request.nextUrl.pathname.startsWith("/api/")) {
        return NextResponse.json(
          { error: "UNAUTHORIZED" },
          { status: 401, headers: { "Cache-Control": "no-store" } },
        )
      }
      return redirectToLogin(request)
    }

    if (!requiredRoles.includes(session.role)) {
      return featureDisabled(
        decision.kind === "placeholder" ? decision.capability ?? "unknown" : "unknown",
      )
    }

    const requestHeaders = new Headers(request.headers)
    requestHeaders.set("x-user-id", session.userId)
    requestHeaders.set("x-user-role", session.role)
    return NextResponse.next({
      request: { headers: requestHeaders },
    })
  }
}

const proxy = createProxy({ readSession: readSessionFromRequest })
export default proxy
export { proxy }

export const config = {
  matcher: [
    "/dashboard/:path*",
    "/admin/:path*",
    "/landlord/:path*",
    "/api/:path*",
    "/register",
    "/register/:path*",
    "/rate-request",
    "/rate-request/:path*",
    "/overview-export",
  ],
}
