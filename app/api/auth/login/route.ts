import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import {
  AUTH_COOKIE_NAME,
  comparePassword,
  generateAccessToken,
  getDefaultRouteForRole,
} from "@/lib/auth"

type LoginBody = {
  email?: string
  password?: string
}

function shouldUseSecureCookies(request: Request) {
  const forwardedProto = request.headers.get("x-forwarded-proto")
  if (forwardedProto) {
    return forwardedProto.split(",")[0]?.trim() === "https"
  }

  return new URL(request.url).protocol === "https:"
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as LoginBody
    const email = body.email?.trim().toLowerCase()
    const password = body.password?.trim()

    if (!email || !password) {
      return NextResponse.json(
        { error: "Требуются email и пароль." },
        { status: 400 }
      )
    }

    const user = await prisma.user.findUnique({
      where: { email },
    })

    if (!user || !user.isActive) {
      return NextResponse.json(
        { error: "Неверный email или пароль." },
        { status: 401 }
      )
    }

    const passwordIsValid = await comparePassword(password, user.password)

    if (!passwordIsValid) {
      return NextResponse.json(
        { error: "Неверный email или пароль." },
        { status: 401 }
      )
    }

    if (user.role === "LEAD") {
      return NextResponse.json(
        { error: "Заявка на доступ ожидает подтверждения администратора." },
        { status: 403 }
      )
    }

    const token = generateAccessToken({
      userId: user.id,
      role: user.role,
    })

    const response = NextResponse.json({
      token,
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
      name: AUTH_COOKIE_NAME,
      value: token,
      httpOnly: true,
      secure: shouldUseSecureCookies(request),
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 7,
    })

    return response
  } catch (error) {
    console.error("[auth/login]", error)

    return NextResponse.json(
      { error: "Не удалось выполнить вход." },
      { status: 500 }
    )
  }
}
