import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import { serializeTemplate, type TemplateField } from "@/lib/request-templates"
import { requireCapability } from "@/lib/route-guards"
import { isStaffRole } from "@/lib/role-policy"
import { LEASE_LEAD_TEMPLATE } from "@/lib/lead-task"

const LEASE_LEAD_CATEGORY = "RENT_LEAD"

// Служебные поля шаблонов («SLA, часов») арендатору не показываются.
const isServiceField = (label: string) => /\bSLA\b/i.test(label)

/** Список шаблонов заявок: арендатору — только активные, админу — все. */
export async function GET(request: Request) {
  const disabled = requireCapability("helpdesk")
  if (disabled) return disabled

  const user = await requireCurrentUser(request)

  if (!user) {
    return NextResponse.json({ error: "Требуется авторизация." }, { status: 401 })
  }

  const isStaff = isStaffRole(user.role)
  const templates = await prisma.requestTemplate.findMany({
    // Арендатору — только действующие шаблоны обращений: служебный шаблон обработки заявки на аренду скрыт.
    where: isStaff ? {} : { isActive: true, category: { not: LEASE_LEAD_CATEGORY }, name: { not: LEASE_LEAD_TEMPLATE } },
    orderBy: { createdAt: "asc" },
  })

  return NextResponse.json({
    templates: templates.map(serializeTemplate).map((template) =>
      isStaff ? template : { ...template, fields: template.fields.filter((field) => !isServiceField(field.label)) },
    ),
  })
}

/** ТЗ 4.3: создание шаблона заявки из панели администратора. */
export async function POST(request: Request) {
  const disabled = requireCapability("helpdesk")
  if (disabled) return disabled

  const user = await requireCurrentUser(request)

  if (!user) {
    return NextResponse.json({ error: "Требуется авторизация." }, { status: 401 })
  }
  if (user.role !== "ADMIN") {
    return NextResponse.json({ error: "Доступ запрещен." }, { status: 403 })
  }

  const body = (await request.json().catch(() => null)) as {
    name?: string
    category?: string
    fields?: TemplateField[]
    isActive?: boolean
  } | null

  if (!body?.name?.trim() || !body.category?.trim()) {
    return NextResponse.json({ error: "Укажите название и категорию." }, { status: 400 })
  }

  const template = await prisma.requestTemplate.create({
    data: {
      name: body.name.trim(),
      category: body.category.trim().toUpperCase(),
      fields: JSON.stringify(body.fields ?? []),
      isActive: body.isActive ?? true,
    },
  })

  return NextResponse.json({ template: serializeTemplate(template) }, { status: 201 })
}
