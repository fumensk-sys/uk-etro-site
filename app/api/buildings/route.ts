import { NextResponse } from "next/server"
import { UserRole } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import { serializeBuilding } from "@/lib/building-serializers"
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

export async function GET(request: Request) {
  const disabled = requireCapability("adminProperties")
  if (disabled) return disabled

  const user = await requireCurrentUser(request)

  if (!user) return unauthorized()

  const where =
    user.role === "ADMIN" || user.role === "EMPLOYEE"
      ? {}
      : user.role === "LANDLORD"
        ? { landlordId: user.id }
        : { id: "__no_buildings__" }

  const buildings = await prisma.building.findMany({
    where,
    orderBy: {
      name: "asc",
    },
    include: {
      landlord: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          email: true,
        },
      },
      premises: {
        orderBy: { number: "asc" },
      },
    },
  })

  return NextResponse.json({
    buildings: buildings.map(serializeBuilding),
  })
}

export async function POST(request: Request) {
  const disabled = requireCapability("adminProperties")
  if (disabled) return disabled

  const user = await requireCurrentUser(request)

  if (!user) return unauthorized()
  if (user.role !== "ADMIN") return forbidden()

  try {
    const body = (await request.json()) as {
      name?: string
      address?: string
      totalArea?: number | string
      floors?: number | string
      landlordId?: string
    }

    const name = body.name?.trim() ?? ""
    const address = body.address?.trim() ?? ""
    const totalArea = getNumericValue(body.totalArea)
    const floors = getNumericValue(body.floors)

    if (!name || !address || !Number.isFinite(totalArea) || !Number.isFinite(floors)) {
      return NextResponse.json(
        { error: "Требуются name, address, totalArea и floors." },
        { status: 400 }
      )
    }

    let landlordId = body.landlordId?.trim() ?? ""

    if (!landlordId) {
      const defaultLandlord = await prisma.user.findFirst({
        where: {
          role: UserRole.LANDLORD,
          isActive: true,
        },
        orderBy: {
          createdAt: "asc",
        },
        select: {
          id: true,
        },
      })

      if (!defaultLandlord) {
        return NextResponse.json(
          { error: "Не найден активный арендодатель для привязки объекта." },
          { status: 400 }
        )
      }

      landlordId = defaultLandlord.id
    } else {
      const landlord = await prisma.user.findFirst({
        where: {
          id: landlordId,
          role: UserRole.LANDLORD,
        },
        select: {
          id: true,
        },
      })

      if (!landlord) {
        return NextResponse.json({ error: "Арендодатель не найден." }, { status: 404 })
      }
    }

    const building = await prisma.building.create({
      data: {
        name,
        address,
        totalArea,
        floors: Math.trunc(floors),
        landlordId,
      },
      include: {
        landlord: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
          },
        },
      },
    })

    return NextResponse.json(
      { building: serializeBuilding(building) },
      { status: 201 }
    )
  } catch (error) {
    console.error("[api/buildings][POST]", error)
    return NextResponse.json(
      { error: "Не удалось создать объект." },
      { status: 500 }
    )
  }
}
