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

    const existingPremise = await prisma.premise.findUnique({
      where: {
        id,
      },
      select: {
        id: true,
        buildingId: true,
      },
    })

    if (!existingPremise) {
      return NextResponse.json({ error: "Помещение не найдено." }, { status: 404 })
    }

    const body = (await request.json()) as {
      number?: string
      title?: string
      floor?: number | string
      area?: number | string
      status?: string
      monthlyRent?: number | string
      description?: string
      isArchived?: boolean
    }

    const number = body.number?.trim() ?? ""
    const floor = getNumericValue(body.floor)
    const area = getNumericValue(body.area)
    const monthlyRent = getNumericValue(body.monthlyRent)

    if (!number || !Number.isFinite(floor) || !Number.isFinite(area) || !Number.isFinite(monthlyRent)) {
      return NextResponse.json(
        { error: "Требуются number, floor, area и monthlyRent." },
        { status: 400 }
      )
    }

    if (area <= 0 || monthlyRent <= 0) {
      return NextResponse.json(
        { error: "area и monthlyRent должны быть больше 0." },
        { status: 400 }
      )
    }

    const premise = await prisma.premise.update({
      where: {
        id,
      },
      data: {
        number,
        floor: Math.trunc(floor),
        area,
        status: mapStatus(body.status),
        monthlyRent,
        ...(body.title !== undefined ? { title: body.title.trim() } : {}),
        ...(body.description !== undefined ? { description: body.description.trim() } : {}),
        ...(typeof body.isArchived === "boolean" ? { isArchived: body.isArchived } : {}),
      },
    })

    return NextResponse.json({
      premise: serializePremise(premise),
    })
  } catch (error) {
    console.error("[api/premises][PUT]", error)
    return NextResponse.json(
      { error: "Не удалось обновить помещение." },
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

    const premise = await prisma.premise.findUnique({
      where: {
        id,
      },
      select: {
        id: true,
      },
    })

    if (!premise) {
      return NextResponse.json({ error: "Помещение не найдено." }, { status: 404 })
    }

    await prisma.$transaction(async (tx) => {
      const requests = await tx.request.findMany({
        where: {
          premiseId: id,
        },
        select: {
          id: true,
        },
      })

      const requestIds = requests.map((requestItem) => requestItem.id)

      const contracts = await tx.contract.findMany({
        where: {
          premiseId: id,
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
          premiseId: id,
        },
      })

      await tx.contract.deleteMany({
        where: {
          premiseId: id,
        },
      })

      await tx.premise.delete({
        where: {
          id,
        },
      })
    })

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("[api/premises][DELETE]", error)
    return NextResponse.json(
      { error: "Не удалось удалить помещение." },
      { status: 500 }
    )
  }
}
