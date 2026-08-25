import { NextResponse } from "next/server"
import { SameOriginError, requireSameOrigin } from "@/lib/security/request-security"
import {
  logoutJson,
  logoutRedirect,
  revokeCurrentSession,
  wantsBrowserLogout,
} from "@/lib/auth/logout-response"

export async function GET(request: Request) {
  await revokeCurrentSession(request)
  return logoutRedirect(request)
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

  await revokeCurrentSession(request)
  if (wantsBrowserLogout(request)) {
    return logoutRedirect(request)
  }
  return logoutJson()
}
