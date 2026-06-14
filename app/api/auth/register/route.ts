import { NextResponse } from "next/server"
import { UserRole } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { hashPassword } from "@/lib/auth"
import { isValidInn } from "@/lib/user-serializers"

type RegisterBody = {
  email?: string
  password?: string
  phone?: string
  name?: string
  firstName?: string
  lastName?: string
  company?: string
  inn?: string
}

function splitName(name?: string) {
  const trimmed = name?.trim() || ""
  const parts = trimmed.split(/\s+/).filter(Boolean)

  if (parts.length === 0) {
    return { firstName: "New", lastName: "User" }
  }

  if (parts.length === 1) {
    return { firstName: parts[0], lastName: "User" }
  }

  return {
    firstName: parts[0],
    lastName: parts.slice(1).join(" "),
  }
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as RegisterBody
    const email = body.email?.trim().toLowerCase()
    const password = body.password?.trim()
    const phone = body.phone?.trim()

    if (!email || !password || !phone) {
      return NextResponse.json(
        { error: "Требуются email, пароль и телефон." },
        { status: 400 }
      )
    }

    if (password.length < 8) {
      return NextResponse.json(
        { error: "Пароль должен содержать не менее 8 символов." },
        { status: 400 }
      )
    }

    const inn = body.inn?.trim() ?? ""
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

    const derivedName = splitName(body.name)
    const firstName = body.firstName?.trim() || derivedName.firstName
    const lastName = body.lastName?.trim() || derivedName.lastName
    const passwordHash = await hashPassword(password)

    const user = await prisma.user.create({
      data: {
        email,
        password: passwordHash,
        firstName,
        lastName,
        phone,
        companyName: body.company?.trim() ?? "",
        inn,
        role: UserRole.LEAD,
        isActive: true,
      },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        role: true,
      },
    })

    return NextResponse.json(
      {
        user,
        message: "Заявка отправлена.",
      },
      { status: 201 }
    )
  } catch (error) {
    console.error("[auth/register]", error)

    return NextResponse.json(
      { error: "Не удалось зарегистрировать пользователя." },
      { status: 500 }
    )
  }
}
