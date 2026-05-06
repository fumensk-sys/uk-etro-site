import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import { serializeUser } from "@/lib/user-serializers"

function unauthorized() {
  return NextResponse.json({ error: "Требуется авторизация." }, { status: 401 })
}

function forbidden() {
  return NextResponse.json({ error: "Доступ запрещен." }, { status: 403 })
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const currentUser = await requireCurrentUser(request)

  if (!currentUser) return unauthorized()
  if (currentUser.role !== "ADMIN") return forbidden()

  const { id } = await context.params

  const lead = await prisma.user.findUnique({
    where: { id },
    select: {
      id: true,
      email: true,
      firstName: true,
      lastName: true,
      phone: true,
      role: true,
      isActive: true,
      createdAt: true,
    },
  })

  if (!lead) {
    return NextResponse.json({ error: "Лид не найден." }, { status: 404 })
  }

  if (lead.role !== "LEAD") {
    return NextResponse.json({ error: "Пользователь не является лидом." }, { status: 400 })
  }

  const approvedUser = await prisma.user.update({
    where: { id },
    data: {
      role: "TENANT",
    },
    select: {
      id: true,
      email: true,
      firstName: true,
      lastName: true,
      phone: true,
      role: true,
      isActive: true,
      createdAt: true,
    },
  })

  return NextResponse.json({
    user: serializeUser(approvedUser),
  })
}
