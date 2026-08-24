import { NextResponse } from "next/server"
import { getSessionCookieOptions } from "@/lib/auth"
import { readSessionFromRequest, revokeSession } from "@/lib/auth/session-service"

export async function POST(request: Request) {
  const principal = await readSessionFromRequest(request)
  if (principal) {
    await revokeSession(principal.sessionId)
  }

  const response = NextResponse.json({ ok: true })
  response.cookies.set({
    ...getSessionCookieOptions(),
    value: "",
    maxAge: 0,
  })
  return response
}
