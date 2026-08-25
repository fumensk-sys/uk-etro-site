import { NextResponse } from "next/server"
import { ContractStatus } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import { serializeContract } from "@/lib/contract-serializers"
import { requireCapability } from "@/lib/route-guards"

function unauthorized() {
  return NextResponse.json({ error: "Требуется авторизация." }, { status: 401 })
}

function forbidden() {
  return NextResponse.json({ error: "Доступ запрещен." }, { status: 403 })
}

const contractInclude = {
  premise: {
    include: {
      building: {
        select: {
          id: true,
          name: true,
          address: true,
        },
      },
    },
  },
  tenant: {
    select: {
      id: true,
      firstName: true,
      lastName: true,
      email: true,
      role: true,
    },
  },
  documents: {
    orderBy: {
      createdAt: "desc" as const,
    },
  },
}

function getNumericValue(value: unknown) {
  if (typeof value === "number") return value
  if (typeof value === "string" && value.trim()) return Number(value)
  return NaN
}

function buildContractNumber(year: number, sequence: number) {
  return `AR-${year}-${String(sequence).padStart(3, "0")}`
}

export async function GET(request: Request) {
  const disabled = requireCapability("documents")
  if (disabled) return disabled

  const user = await requireCurrentUser(request)

  if (!user) return unauthorized()

  const where =
    user.role === "ADMIN" || user.role === "EMPLOYEE"
      ? {}
      : user.role === "LANDLORD"
        ? {
            premise: {
              building: {
                landlordId: user.id,
              },
            },
          }
        : {
            tenantId: user.id,
          }

  const contracts = await prisma.contract.findMany({
    where,
    orderBy: {
      startDate: "desc",
    },
    include: contractInclude,
  })

  return NextResponse.json({
    contracts: contracts.map(serializeContract),
  })
}

export async function POST(request: Request) {
  const disabled = requireCapability("documents")
  if (disabled) return disabled

  const user = await requireCurrentUser(request)

  if (!user) return unauthorized()
  if (user.role !== "ADMIN") return forbidden()

  try {
    const body = (await request.json()) as {
      tenantId?: string
      premiseId?: string
      startDate?: string
      endDate?: string
      monthlyRent?: number | string
    }

    const tenantId = body.tenantId?.trim() ?? ""
    const premiseId = body.premiseId?.trim() ?? ""
    const startDate = body.startDate ? new Date(body.startDate) : null
    const endDate = body.endDate ? new Date(body.endDate) : null
    const monthlyRent = getNumericValue(body.monthlyRent)

    if (
      !tenantId ||
      !premiseId ||
      !startDate ||
      !endDate ||
      Number.isNaN(startDate.getTime()) ||
      Number.isNaN(endDate.getTime()) ||
      !Number.isFinite(monthlyRent)
    ) {
      return NextResponse.json(
        { error: "Требуются tenantId, premiseId, startDate, endDate и monthlyRent." },
        { status: 400 }
      )
    }

    if (monthlyRent <= 0) {
      return NextResponse.json(
        { error: "monthlyRent должен быть больше 0." },
        { status: 400 }
      )
    }

    if (endDate <= startDate) {
      return NextResponse.json(
        { error: "endDate должен быть позже startDate." },
        { status: 400 }
      )
    }

    const tenant = await prisma.user.findFirst({
      where: {
        id: tenantId,
        isActive: true,
      },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        email: true,
        role: true,
      },
    })

    if (!tenant) {
      return NextResponse.json({ error: "Арендатор не найден." }, { status: 404 })
    }

    const premise = await prisma.premise.findUnique({
      where: { id: premiseId },
      include: {
        building: {
          select: {
            id: true,
            name: true,
            address: true,
          },
        },
      },
    })

    if (!premise) {
      return NextResponse.json({ error: "Помещение не найдено." }, { status: 404 })
    }

    const activeContract = await prisma.contract.findFirst({
      where: {
        premiseId,
        status: ContractStatus.ACTIVE,
      },
      select: {
        id: true,
      },
    })

    if (activeContract) {
      return NextResponse.json(
        { error: "У помещения уже есть активный договор." },
        { status: 409 }
      )
    }

    const currentYear = startDate.getUTCFullYear()
    const latestContract = await prisma.contract.findFirst({
      where: {
        contractNumber: {
          startsWith: `AR-${currentYear}-`,
        },
      },
      orderBy: {
        contractNumber: "desc",
      },
      select: {
        contractNumber: true,
      },
    })

    const nextSequence = latestContract
      ? Number(latestContract.contractNumber.slice(-3)) + 1
      : 1
    const contractNumber = buildContractNumber(currentYear, nextSequence)

    const contract = await prisma.contract.create({
      data: {
        contractNumber,
        tenantId,
        premiseId,
        startDate,
        endDate,
        monthlyRent,
        status: ContractStatus.ACTIVE,
      },
      include: contractInclude,
    })

    console.log("[api/contracts][POST] created", {
      id: contract.id,
      contractNumber: contract.contractNumber,
      tenantId: contract.tenantId,
      premiseId: contract.premiseId,
    })

    return NextResponse.json(
      { contract: serializeContract(contract) },
      { status: 201 }
    )
  } catch (error) {
    console.error("[api/contracts][POST]", error)
    return NextResponse.json(
      { error: "Не удалось создать договор." },
      { status: 500 }
    )
  }
}
