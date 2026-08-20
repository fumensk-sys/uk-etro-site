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

export async function GET(request: Request) {
  const currentUser = await requireCurrentUser(request)

  if (!currentUser) return unauthorized()
  if (currentUser.role !== "ADMIN") return forbidden()

  const leads = await prisma.user.findMany({
    where: { role: "LEAD", isActive: true },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      email: true,
      firstName: true,
      lastName: true,
      phone: true,
      companyName: true,
      inn: true,
      kpp: true,
      legalAddress: true,
      role: true,
      isActive: true,
      createdAt: true,
    },
  })

  return NextResponse.json({
    leads: leads.map(serializeUser),
  })
}
