import { NextResponse } from "next/server"
import { MeterType } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import { requireCapability } from "@/lib/route-guards"

const validTypes = new Set<string>(Object.values(MeterType))

async function canAccessPremise(
  premiseId: string,
  user: { id: string; role: string },
): Promise<boolean> {
  if (user.role === "ADMIN" || user.role === "EMPLOYEE") return true

  const premise = await prisma.premise.findUnique({
    where: { id: premiseId },
    select: {
      building: { select: { landlordId: true } },
      contracts: { select: { tenantId: true } },
    },
  })

  if (!premise) return false
  if (user.role === "LANDLORD") return premise.building.landlordId === user.id
  return premise.contracts.some((contract) => contract.tenantId === user.id)
}

/** Список показаний помещения с рассчитанным потреблением (delta к предыдущему). */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const disabled = requireCapability("meters")
  if (disabled) return disabled

  const user = await requireCurrentUser(request)
  if (!user) return NextResponse.json({ error: "Требуется авторизация." }, { status: 401 })

  const { id } = await params
  if (!(await canAccessPremise(id, user))) {
    return NextResponse.json({ error: "Доступ запрещён." }, { status: 403 })
  }

  const readings = await prisma.legacyMeterReading.findMany({
    where: { premiseId: id },
    orderBy: { readingDate: "asc" },
    include: { recordedBy: { select: { firstName: true, lastName: true } } },
  })

  // Потребление = текущее показание − предыдущее того же типа
  const lastByType = new Map<string, number>()
  const serialized = readings.map((reading) => {
    const prev = lastByType.get(reading.type)
    const consumption = prev !== undefined ? Math.max(0, reading.value - prev) : null
    lastByType.set(reading.type, reading.value)
    return {
      id: reading.id,
      type: reading.type,
      value: reading.value,
      consumption,
      readingDate: reading.readingDate.toISOString(),
      note: reading.note,
      recordedBy: reading.recordedBy
        ? `${reading.recordedBy.firstName} ${reading.recordedBy.lastName}`.trim()
        : null,
    }
  })

  // Отдаём по убыванию даты (свежие сверху), потребление уже посчитано
  serialized.reverse()
  return NextResponse.json({ readings: serialized })
}

/** ТЗ-расширение: внесение показания администратором/сотрудником. */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const disabled = requireCapability("meters")
  if (disabled) return disabled

  const user = await requireCurrentUser(request)
  if (!user) return NextResponse.json({ error: "Требуется авторизация." }, { status: 401 })
  if (user.role !== "ADMIN" && user.role !== "EMPLOYEE") {
    return NextResponse.json({ error: "Доступ запрещён." }, { status: 403 })
  }

  const { id } = await params
  const premise = await prisma.premise.findUnique({ where: { id }, select: { id: true } })
  if (!premise) return NextResponse.json({ error: "Помещение не найдено." }, { status: 404 })

  const body = (await request.json().catch(() => null)) as {
    type?: string
    value?: number | string
    readingDate?: string
    note?: string
  } | null

  const type = body?.type?.toUpperCase() ?? ""
  const value = typeof body?.value === "string" ? Number(body.value) : body?.value

  if (!validTypes.has(type)) {
    return NextResponse.json({ error: "Неизвестный тип счётчика." }, { status: 400 })
  }
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return NextResponse.json({ error: "Показание должно быть числом ≥ 0." }, { status: 400 })
  }

  const readingDate = body?.readingDate ? new Date(body.readingDate) : new Date()
  if (Number.isNaN(readingDate.getTime())) {
    return NextResponse.json({ error: "Некорректная дата." }, { status: 400 })
  }

  // Защита от опечатки: новое показание не может быть меньше последнего того же типа
  const previous = await prisma.legacyMeterReading.findFirst({
    where: { premiseId: id, type: type as MeterType },
    orderBy: { readingDate: "desc" },
    select: { value: true },
  })
  if (previous && value < previous.value) {
    return NextResponse.json(
      { error: `Показание меньше предыдущего (${previous.value}). Проверьте значение.` },
      { status: 400 },
    )
  }

  const reading = await prisma.legacyMeterReading.create({
    data: {
      premiseId: id,
      type: type as MeterType,
      value,
      readingDate,
      note: body?.note?.trim() ?? "",
      recordedById: user.id,
    },
  })

  return NextResponse.json({ reading: { id: reading.id } }, { status: 201 })
}
