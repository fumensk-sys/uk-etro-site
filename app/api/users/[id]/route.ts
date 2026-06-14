import { NextResponse } from "next/server"
import { UserRole } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import { hashPassword } from "@/lib/auth"
import { serializeUser, splitFullName, isValidInn, userRequisiteSelect } from "@/lib/user-serializers"

function unauthorized() {
  return NextResponse.json({ error: "Требуется авторизация." }, { status: 401 })
}

function forbidden() {
  return NextResponse.json({ error: "Доступ запрещен." }, { status: 403 })
}

function isValidRole(role?: string): role is UserRole {
  return role === "ADMIN" || role === "TENANT" || role === "LANDLORD" || role === "EMPLOYEE" || role === "LEAD"
}

export async function PUT(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const currentUser = await requireCurrentUser(request)

  if (!currentUser) return unauthorized()
  if (currentUser.role !== "ADMIN") return forbidden()

  try {
    const { id } = await context.params
    const body = (await request.json()) as {
      name?: string
      email?: string
      phone?: string
      role?: string
      password?: string
      isActive?: boolean
      companyName?: string
      company?: string
      inn?: string
      kpp?: string
      legalAddress?: string
    }

    const existingUser = await prisma.user.findUnique({
      where: { id },
      select: userRequisiteSelect,
    })

    if (!existingUser) {
      return NextResponse.json({ error: "Пользователь не найден." }, { status: 404 })
    }

    const nextName = body.name?.trim() ?? `${existingUser.firstName} ${existingUser.lastName}`.trim()
    const nextEmail = body.email?.trim().toLowerCase() ?? existingUser.email
    const nextPhone = body.phone?.trim() ?? existingUser.phone
    const nextRole = body.role?.trim()
    const nextIsActive = body.isActive ?? existingUser.isActive

    if (!nextName || !nextEmail || !nextPhone) {
      return NextResponse.json(
        { error: "Требуются name, email и phone." },
        { status: 400 }
      )
    }

    if (nextRole && !isValidRole(nextRole)) {
      return NextResponse.json({ error: "Недопустимая роль." }, { status: 400 })
    }

    const resolvedRole = (nextRole as UserRole | undefined) ?? existingUser.role

    const nextInn = body.inn !== undefined ? body.inn.trim() : existingUser.inn
    if (!isValidInn(nextInn)) {
      return NextResponse.json(
        { error: "ИНН должен содержать 10 или 12 цифр." },
        { status: 400 }
      )
    }
    const nextCompanyName =
      body.companyName !== undefined
        ? body.companyName.trim()
        : body.company !== undefined
          ? body.company.trim()
          : existingUser.companyName
    const nextKpp = body.kpp !== undefined ? body.kpp.trim() : existingUser.kpp
    const nextLegalAddress =
      body.legalAddress !== undefined ? body.legalAddress.trim() : existingUser.legalAddress

    const emailConflict = await prisma.user.findFirst({
      where: {
        email: nextEmail,
        NOT: {
          id,
        },
      },
      select: {
        id: true,
      },
    })

    if (emailConflict) {
      return NextResponse.json(
        { error: "Пользователь с таким email уже существует." },
        { status: 409 }
      )
    }

    const { firstName, lastName } = splitFullName(nextName)
    const passwordHash = body.password?.trim()

    const updatedUser = await prisma.user.update({
      where: { id },
      data: {
        firstName,
        lastName,
        email: nextEmail,
        phone: nextPhone,
        role: resolvedRole,
        isActive: nextIsActive,
        companyName: nextCompanyName,
        inn: nextInn,
        kpp: nextKpp,
        legalAddress: nextLegalAddress,
        ...(passwordHash ? { password: await hashPassword(passwordHash) } : {}),
      },
      select: userRequisiteSelect,
    })

    return NextResponse.json({
      user: serializeUser(updatedUser),
    })
  } catch (error) {
    console.error("[api/users][PUT]", error)
    return NextResponse.json(
      { error: "Не удалось обновить пользователя." },
      { status: 500 }
    )
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const currentUser = await requireCurrentUser(request)

  if (!currentUser) return unauthorized()
  if (currentUser.role !== "ADMIN") return forbidden()

  try {
    const { id } = await context.params

    if (id === currentUser.id) {
      return NextResponse.json(
        { error: "Вы не можете удалить свой аккаунт." },
        { status: 400 }
      )
    }

    const existingUser = await prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        isActive: true,
      },
    })

    if (!existingUser) {
      return NextResponse.json({ error: "Пользователь не найден." }, { status: 404 })
    }

    await prisma.user.update({
      where: { id },
      data: {
        isActive: false,
      },
    })

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("[api/users][DELETE]", error)
    return NextResponse.json(
      { error: "Не удалось удалить пользователя." },
      { status: 500 }
    )
  }
}
