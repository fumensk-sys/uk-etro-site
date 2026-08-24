import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import {
  authenticate,
  getDefaultRouteForRole,
  getSessionCookieOptions,
  type AuthLookupUser,
} from "@/lib/auth"
import { createUserSession } from "@/lib/auth/session-service"

type LoginBody = {
  email?: string
  password?: string
}

type LoginUser = AuthLookupUser & {
  email: string
  firstName: string
  lastName: string
}

const UNAUTHORIZED_BODY = { error: "Неверный email или пароль." }

export function createLoginHandler(deps: {
  findUserByEmail: (email: string) => Promise<LoginUser | null>
  createUserSession: typeof createUserSession
}) {
  return async function POST(request: Request) {
    let body: LoginBody
    try {
      body = (await request.json()) as LoginBody
    } catch {
      return NextResponse.json({ error: "Требуются email и пароль." }, { status: 400 })
    }

    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : ""
    const password = typeof body.password === "string" ? body.password : ""

    if (!email || password.length === 0) {
      return NextResponse.json({ error: "Требуются email и пароль." }, { status: 400 })
    }

    const user = await deps.findUserByEmail(email)
    const authenticated = await authenticate({ user }, password)

    if (!authenticated || !user) {
      return NextResponse.json(UNAUTHORIZED_BODY, { status: 401 })
    }

    const session = await deps.createUserSession({
      userId: user.id,
      role: authenticated.role as "TENANT" | "ADMIN" | "EMPLOYEE",
      sessionVersion: user.sessionVersion,
      ipAddress: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
      userAgent: request.headers.get("user-agent"),
    })

    const response = NextResponse.json({
      user: {
        id: user.id,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        role: user.role,
      },
      redirectTo: getDefaultRouteForRole(user.role),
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
