import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import { serializeTemplate, type TemplateField } from "@/lib/request-templates"
import { requireCapability } from "@/lib/route-guards"

function guardAdmin(user: { role: string } | null) {
  if (!user) {
    return NextResponse.json({ error: "Требуется авторизация." }, { status: 401 })
  }
  if (user.role !== "ADMIN") {
    return NextResponse.json({ error: "Доступ запрещен." }, { status: 403 })
  }
  return null
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const disabled = requireCapability("helpdesk")
  if (disabled) return disabled

  const user = await requireCurrentUser(request)
  const guard = guardAdmin(user)
  if (guard) return guard

  const { id } = await params
  const existing = await prisma.requestTemplate.findUnique({ where: { id } })

  if (!existing) {
    return NextResponse.json({ error: "Шаблон не найден." }, { status: 404 })
  }

  const body = (await request.json().catch(() => null)) as {
    name?: string
    category?: string
    fields?: TemplateField[]
    isActive?: boolean
  } | null

  if (!body) {
    return NextResponse.json({ error: "Некорректный запрос." }, { status: 400 })
  }

  const template = await prisma.requestTemplate.update({
    where: { id },
    data: {
      name: body.name?.trim() || existing.name,
      category: body.category?.trim().toUpperCase() || existing.category,
      fields: body.fields !== undefined ? JSON.stringify(body.fields) : existing.fields,
      isActive: body.isActive ?? existing.isActive,
    },
  })

  return NextResponse.json({ template: serializeTemplate(template) })
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const disabled = requireCapability("helpdesk")
  if (disabled) return disabled

  const user = await requireCurrentUser(request)
  const guard = guardAdmin(user)
  if (guard) return guard

  const { id } = await params
  const existing = await prisma.requestTemplate.findUnique({
    where: { id },
    select: { id: true },
  })

  if (!existing) {
    return NextResponse.json({ error: "Шаблон не найден." }, { status: 404 })
  }

  await prisma.requestTemplate.delete({ where: { id } })

  return NextResponse.json({ success: true })
}
