import { NextResponse } from "next/server"
import { getSessionCookieOptions } from "@/lib/auth"
import { readSessionFromRequest, revokeSession } from "@/lib/auth/session-service"
import { writeSecurityAudit } from "@/lib/security/audit-log"
import { SameOriginError, requireSameOrigin } from "@/lib/security/request-security"

async function recordLogoutAudit(userId: string) {
  try {
    await writeSecurityAudit({ type: "LOGOUT", success: true, userId })
    await writeSecurityAudit({ type: "SESSION_REVOKED", success: true, userId })
  } catch {
    console.error("[security-audit] persist failed")
  }
}

export async function POST(request: Request) {
  try {
    requireSameOrigin(request)
  } catch (error) {
    if (error instanceof SameOriginError) {
      return NextResponse.json({ error: "ORIGIN_DENIED" }, { status: 403 })
    }
    throw error
  }

  const principal = await readSessionFromRequest(request)
  if (principal) {
    await revokeSession(principal.sessionId)
    await recordLogoutAudit(principal.userId)
  }

  const response = NextResponse.json({ ok: true })
  response.cookies.set({
    ...getSessionCookieOptions(),
    value: "",
    maxAge: 0,
  })
  return response
}
