import { NextResponse } from "next/server"
import { PremiseStatus } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import { serializePremise } from "@/lib/building-serializers"
import { requireCapability } from "@/lib/route-guards"

function unauthorized() {
  return NextResponse.json({ error: "Требуется авторизация." }, { status: 401 })
}

function forbidden() {
  return NextResponse.json({ error: "Доступ запрещен." }, { status: 403 })
}

function getNumericValue(value: unknown) {
  if (typeof value === "number") return value
  if (typeof value === "string" && value.trim()) return Number(value)
  return NaN
}

function mapStatus(status?: string) {
  if (status === "occupied") return PremiseStatus.OCCUPIED
  if (status === "maintenance") return PremiseStatus.MAINTENANCE
  return PremiseStatus.FREE
}

export async function POST(request: Request) {
  const disabled = requireCapability("adminProperties")
  if (disabled) return disabled

  const user = await requireCurrentUser(request)

  if (!user) return unauthorized()
  if (user.role !== "ADMIN") return forbidden()

  try {
    const body = (await request.json()) as {
      buildingId?: string
      number?: string
      title?: string
      floor?: number | string
      area?: number | string
      status?: string
      monthlyRent?: number | string
      description?: string
    }

    const buildingId = body.buildingId?.trim() ?? ""
    const number = body.number?.trim() ?? ""
    const floor = getNumericValue(body.floor)
    const area = getNumericValue(body.area)
    const monthlyRent = getNumericValue(body.monthlyRent)

    if (!buildingId || !number || !Number.isFinite(floor) || !Number.isFinite(area) || !Number.isFinite(monthlyRent)) {
      return NextResponse.json(
        { error: "Требуются buildingId, number, floor, area и monthlyRent." },
        { status: 400 }
      )
    }

    if (area <= 0 || monthlyRent <= 0) {
      return NextResponse.json(
        { error: "area и monthlyRent должны быть больше 0." },
        { status: 400 }
      )
    }

    const building = await prisma.building.findUnique({
      where: {
        id: buildingId,
      },
      select: {
        id: true,
      },
    })

    if (!building) {
      return NextResponse.json({ error: "Объект не найден." }, { status: 404 })
    }

    const premise = await prisma.premise.create({
      data: {
        buildingId,
        number,
        title: body.title?.trim() ?? "",
        floor: Math.trunc(floor),
        area,
        status: mapStatus(body.status),
        monthlyRent,
        description: body.description?.trim() ?? "",
      },
    })

    return NextResponse.json(
      { premise: serializePremise(premise) },
      { status: 201 }
    )
  } catch (error) {
    console.error("[api/premises][POST]", error)
    return NextResponse.json(
      { error: "Не удалось создать помещение." },
      { status: 500 }
    )
  }
}
