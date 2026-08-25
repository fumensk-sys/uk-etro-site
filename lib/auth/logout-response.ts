import { NextResponse } from "next/server"
import { getSessionCookieOptions } from "@/lib/auth"
import { getPublicOrigin } from "@/lib/public-url"
import { readSessionFromRequest, revokeSession } from "@/lib/auth/session-service"
import { writeSecurityAudit } from "@/lib/security/audit-log"

async function recordLogoutAudit(userId: string) {
  try {
    await writeSecurityAudit({ type: "LOGOUT", success: true, userId })
    await writeSecurityAudit({ type: "SESSION_REVOKED", success: true, userId })
  } catch {
    console.error("[security-audit] persist failed")
  }
}

function clearSessionCookie(response: NextResponse) {
  response.cookies.set({
    ...getSessionCookieOptions(),
    value: "",
    maxAge: 0,
  })
  return response
}

export async function revokeCurrentSession(request: Request) {
  const principal = await readSessionFromRequest(request)
  if (principal) {
    await revokeSession(principal.sessionId)
    await recordLogoutAudit(principal.userId)
  }
}

export function logoutRedirect(request: Request) {
  return clearSessionCookie(NextResponse.redirect(new URL("/login", getPublicOrigin(request))))
}

export function logoutJson() {
  return clearSessionCookie(NextResponse.json({ ok: true }))
}

export function wantsBrowserLogout(request: Request) {
  const accept = request.headers.get("accept") ?? ""
  const contentType = request.headers.get("content-type") ?? ""
  return contentType.includes("application/x-www-form-urlencoded") || accept.includes("text/html")
}
