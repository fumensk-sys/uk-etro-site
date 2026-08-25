import { NextResponse } from "next/server"
import { confirmPasswordReset as confirmProductionReset } from "@/lib/auth/password-reset-service"
import { SameOriginError, requireSameOrigin } from "@/lib/security/request-security"

const RESET_HEADERS = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
}

function json(body: unknown, status: number) {
  return NextResponse.json(body, { status, headers: RESET_HEADERS })
}

export function createPasswordResetConfirmHandler(deps: {
  confirmPasswordReset?: (token: string, password: string) => Promise<void>
  env?: NodeJS.ProcessEnv
}) {
  const confirm = deps.confirmPasswordReset ?? confirmProductionReset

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

    let token = ""
    let password = ""
    try {
      const body = (await request.json()) as { token?: unknown; password?: unknown }
      token = typeof body.token === "string" ? body.token : ""
      password = typeof body.password === "string" ? body.password : ""
    } catch {
      return json({ error: "RESET_INVALID" }, 400)
    }

    if (!token || password.length < 12) {
      return json({ error: "RESET_INVALID" }, 400)
    }

    try {
      await confirm(token, password)
      return json({ ok: true }, 200)
    } catch {
      return json({ error: "RESET_INVALID" }, 400)
    }
  }
}

export const POST = createPasswordResetConfirmHandler({})
