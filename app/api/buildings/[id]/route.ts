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

async function findAccessibleBuilding(id: string, userId: string, role: string) {
  return prisma.building.findFirst({
    where: {
      id,
      ...(role === "ADMIN" || role === "EMPLOYEE"
        ? {}
        : role === "LANDLORD"
          ? {
              landlordId: userId,
            }
          : {
              id: "__no_building__",
            }),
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
        orderBy: [
          { floor: "asc" },
          { number: "asc" },
        ],
      },
    },
  })
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const disabled = requireCapability("adminProperties")
  if (disabled) return disabled

  const user = await requireCurrentUser(request)

  if (!user) return unauthorized()

  const { id } = await context.params
  const building = await findAccessibleBuilding(id, user.id, user.role)

  if (!building) {
    return NextResponse.json({ error: "Объект не найден." }, { status: 404 })
  }

  return NextResponse.json({
    building: serializeBuilding(building),
  })
}

export async function PUT(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const disabled = requireCapability("adminProperties")
  if (disabled) return disabled

  const user = await requireCurrentUser(request)

  if (!user) return unauthorized()
  if (user.role !== "ADMIN") return forbidden()

  try {
    const { id } = await context.params

    const existingBuilding = await prisma.building.findUnique({
      where: { id },
      select: { id: true, landlordId: true },
    })

    if (!existingBuilding) {
      return NextResponse.json({ error: "Объект не найден." }, { status: 404 })
    }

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
    const nextLandlordId = body.landlordId?.trim() || existingBuilding.landlordId

    if (!name || !address || !Number.isFinite(totalArea) || !Number.isFinite(floors)) {
      return NextResponse.json(
        { error: "Требуются name, address, totalArea и floors." },
        { status: 400 }
      )
    }

    if (!nextLandlordId) {
      return NextResponse.json({ error: "Арендодатель не найден." }, { status: 404 })
    }

    const landlord = await prisma.user.findFirst({
      where: {
        id: nextLandlordId,
        role: UserRole.LANDLORD,
      },
      select: {
        id: true,
      },
    })

    if (!landlord) {
      return NextResponse.json({ error: "Арендодатель не найден." }, { status: 404 })
    }

    const building = await prisma.building.update({
      where: { id },
      data: {
        name,
        address,
        totalArea,
        floors: Math.trunc(floors),
        landlordId: nextLandlordId,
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
          orderBy: [
            { floor: "asc" },
            { number: "asc" },
          ],
        },
      },
    })

    return NextResponse.json({
      building: serializeBuilding(building),
    })
  } catch (error) {
    console.error("[api/buildings][PUT]", error)
    return NextResponse.json(
      { error: "Не удалось обновить объект." },
      { status: 500 }
    )
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const disabled = requireCapability("adminProperties")
  if (disabled) return disabled

  const user = await requireCurrentUser(request)

  if (!user) return unauthorized()
  if (user.role !== "ADMIN") return forbidden()

  try {
    const { id } = await context.params

    const building = await prisma.building.findUnique({
      where: { id },
      include: {
        premises: {
          select: {
            id: true,
          },
        },
      },
    })

    if (!building) {
      return NextResponse.json({ error: "Объект не найден." }, { status: 404 })
    }

    const premiseIds = building.premises.map((premise) => premise.id)

    await prisma.$transaction(async (tx) => {
      if (premiseIds.length > 0) {
        const requests = await tx.request.findMany({
          where: {
            premiseId: {
              in: premiseIds,
            },
          },
          select: {
            id: true,
          },
        })

        const requestIds = requests.map((requestItem) => requestItem.id)

        const contracts = await tx.contract.findMany({
          where: {
            premiseId: {
              in: premiseIds,
            },
          },
          select: {
            id: true,
          },
        })

        const contractIds = contracts.map((contract) => contract.id)

        if (requestIds.length > 0) {
          await tx.requestComment.deleteMany({
            where: {
              requestId: {
                in: requestIds,
              },
            },
          })
        }

        if (contractIds.length > 0) {
          await tx.document.deleteMany({
            where: {
              contractId: {
                in: contractIds,
              },
            },
          })
        }

        await tx.request.deleteMany({
          where: {
            premiseId: {
              in: premiseIds,
            },
          },
        })

        await tx.contract.deleteMany({
          where: {
            premiseId: {
              in: premiseIds,
            },
          },
        })

        await tx.premise.deleteMany({
          where: {
            id: {
              in: premiseIds,
            },
          },
        })
      }

      await tx.building.delete({
        where: {
          id,
        },
      })
    })

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("[api/buildings][DELETE]", error)
    return NextResponse.json(
      { error: "Не удалось удалить объект." },
      { status: 500 }
    )
  }
}
