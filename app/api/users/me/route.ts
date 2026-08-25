import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import { getDefaultRouteForRole } from "@/lib/auth"
import { requireCapability } from "@/lib/route-guards"

function splitName(name: string) {
  const trimmed = name.trim()
  if (!trimmed) {
    return { firstName: "User", lastName: "User" }
  }

  const parts = trimmed.split(/\s+/).filter(Boolean)
  if (parts.length === 1) {
    return { firstName: parts[0], lastName: "User" }
  }

  return {
    firstName: parts[0],
    lastName: parts.slice(1).join(" "),
  }
}

function unauthorized() {
  return NextResponse.json({ error: "Требуется авторизация." }, { status: 401 })
}

export async function GET(request: Request) {
  const user = await requireCurrentUser(request)

  if (!user) return unauthorized()

  const currentUser = await prisma.user.findUnique({
    where: { id: user.id },
    select: {
      id: true,
      email: true,
      firstName: true,
      lastName: true,
      phone: true,
      role: true,
    },
  })

  if (!currentUser) {
    return NextResponse.json({ error: "Пользователь не найден." }, { status: 404 })
  }

  return NextResponse.json({
    user: {
      id: currentUser.id,
      email: currentUser.email,
      name: `${currentUser.firstName} ${currentUser.lastName}`.trim(),
      phone: currentUser.phone,
      role: currentUser.role,
      firstName: currentUser.firstName,
      lastName: currentUser.lastName,
      redirectTo: getDefaultRouteForRole(currentUser.role),
    },
  })
}

export async function PUT(request: Request) {
  const disabled = requireCapability("tenantSettings")
  if (disabled) return disabled

  const user = await requireCurrentUser(request)

  if (!user) return unauthorized()

  try {
    const body = (await request.json()) as {
      name?: string
      email?: string
      phone?: string
    }

    const name = body.name?.trim() ?? ""
    const email = body.email?.trim().toLowerCase() ?? ""
    const phone = body.phone?.trim() ?? ""

    if (!name || !email || !phone) {
      return NextResponse.json(
        { error: "Требуются name, email и phone." },
        { status: 400 }
      )
    }

    const existingEmailUser = await prisma.user.findFirst({
      where: {
        email,
        NOT: {
          id: user.id,
        },
      },
      select: {
        id: true,
      },
    })

    if (existingEmailUser) {
      return NextResponse.json(
        { error: "Пользователь с таким email уже существует." },
        { status: 409 }
      )
    }

    const { firstName, lastName } = splitName(name)

    const updatedUser = await prisma.user.update({
      where: { id: user.id },
      data: {
        firstName,
        lastName,
        email,
        phone,
      },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        phone: true,
        role: true,
      },
    })

    return NextResponse.json({
      user: {
        id: updatedUser.id,
        email: updatedUser.email,
        name: `${updatedUser.firstName} ${updatedUser.lastName}`.trim(),
        phone: updatedUser.phone,
        role: updatedUser.role,
        firstName: updatedUser.firstName,
        lastName: updatedUser.lastName,
      },
    })
  } catch (error) {
    console.error("[api/users/me][PUT]", error)
    return NextResponse.json(
      { error: "Не удалось обновить профиль." },
      { status: 500 }
    )
  }
}
