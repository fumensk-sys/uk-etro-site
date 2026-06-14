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

export async function GET(request: Request) {
  const user = await requireCurrentUser(request)

  if (!user) return unauthorized()
  if (user.role !== "ADMIN") return forbidden()

  const users = await prisma.user.findMany({
    orderBy: { createdAt: "desc" },
    select: userRequisiteSelect,
  })

  return NextResponse.json({
    users: users.map(serializeUser),
  })
}

export async function POST(request: Request) {
  const user = await requireCurrentUser(request)

  if (!user) return unauthorized()
  if (user.role !== "ADMIN") return forbidden()

  try {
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

    const name = body.name?.trim() ?? ""
    const email = body.email?.trim().toLowerCase() ?? ""
    const phone = body.phone?.trim() ?? ""
    const password = body.password?.trim() ?? ""
    const role = body.role?.trim()
    const inn = (body.inn ?? "").trim()

    if (!name || !email || !phone || !password || !isValidRole(role)) {
      return NextResponse.json(
        { error: "Требуются name, email, phone, role и password." },
        { status: 400 }
      )
    }

    if (!isValidInn(inn)) {
      return NextResponse.json(
        { error: "ИНН должен содержать 10 или 12 цифр." },
        { status: 400 }
      )
    }

    const existingUser = await prisma.user.findUnique({
      where: { email },
      select: { id: true },
    })

    if (existingUser) {
      return NextResponse.json(
        { error: "Пользователь с таким email уже существует." },
        { status: 409 }
      )
    }

    const { firstName, lastName } = splitFullName(name)
    const passwordHash = await hashPassword(password)

    const createdUser = await prisma.user.create({
      data: {
        firstName,
        lastName,
        email,
        phone,
        role,
        password: passwordHash,
        isActive: body.isActive ?? true,
        companyName: (body.companyName ?? body.company ?? "").trim(),
        inn,
        kpp: (body.kpp ?? "").trim(),
        legalAddress: (body.legalAddress ?? "").trim(),
      },
      select: userRequisiteSelect,
    })

    return NextResponse.json(
      { user: serializeUser(createdUser) },
      { status: 201 }
    )
  } catch (error) {
    console.error("[api/users][POST]", error)
    return NextResponse.json(
      { error: "Не удалось создать пользователя." },
      { status: 500 }
    )
  }
}
