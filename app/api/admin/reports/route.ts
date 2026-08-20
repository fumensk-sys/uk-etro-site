import { type Prisma, RequestStatus } from "@prisma/client"
import { NextResponse } from "next/server"
import { requireCurrentUser } from "@/lib/auth-server"
import {
  buildReportDatasets,
  buildReportMetrics,
  buildReportSelectOptions,
  parseReportFilters,
  type ReportRow,
} from "@/lib/admin-reporting"
import { prisma } from "@/lib/prisma"

function unauthorized() {
  return NextResponse.json({ error: "Требуется авторизация." }, { status: 401 })
}

function forbidden() {
  return NextResponse.json({ error: "Доступ запрещен." }, { status: 403 })
}

function startOfUtcDay(value: string) {
  return new Date(`${value}T00:00:00.000Z`)
}

function endOfUtcDay(value: string) {
  return new Date(`${value}T23:59:59.999Z`)
}

export async function GET(request: Request) {
  const user = await requireCurrentUser(request)

  if (!user) return unauthorized()
  if (user.role !== "ADMIN") return forbidden()

  let filters
  try {
    filters = parseReportFilters(new URL(request.url).searchParams)
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Некорректные параметры отчёта." },
      { status: 400 },
    )
  }

  const where: Prisma.RequestWhereInput = {}
  if (filters.dateFrom || filters.dateTo) {
    where.createdAt = {
      ...(filters.dateFrom ? { gte: startOfUtcDay(filters.dateFrom) } : {}),
      ...(filters.dateTo ? { lte: endOfUtcDay(filters.dateTo) } : {}),
    }
  }
  if (filters.category) where.type = filters.category
  if (filters.status) where.status = filters.status as RequestStatus
  if (filters.assigneeId) where.assignedToId = filters.assigneeId
  if (filters.tenantId) where.authorId = filters.tenantId
  if (filters.rating === "rated") where.rating = { not: null }
  if (filters.rating === "unrated") where.rating = null

  const orderBy = {
    [filters.sortBy]: filters.sortOrder,
  } as Prisma.RequestOrderByWithRelationInput

  try {
    const requests = await prisma.request.findMany({
      where,
      orderBy,
      select: {
        id: true,
        subject: true,
        type: true,
        status: true,
        createdAt: true,
        completedAt: true,
        slaDeadline: true,
        rating: true,
        author: {
          select: { id: true, firstName: true, lastName: true },
        },
        assignedTo: {
          select: { id: true, firstName: true, lastName: true },
        },
        premise: {
          select: {
            id: true,
            number: true,
            building: { select: { name: true } },
          },
        },
      },
    })

    const rows: ReportRow[] = requests.map((item) => ({
      id: item.id,
      subject: item.subject,
      category: item.type,
      status: item.status,
      createdAt: item.createdAt.toISOString(),
      completedAt: item.completedAt?.toISOString() ?? null,
      slaDeadline: item.slaDeadline.toISOString(),
      rating: item.rating,
      author: {
        id: item.author.id,
        name: `${item.author.firstName} ${item.author.lastName}`.trim(),
      },
      assignee: item.assignedTo
        ? {
            id: item.assignedTo.id,
            name: `${item.assignedTo.firstName} ${item.assignedTo.lastName}`.trim(),
          }
        : null,
      property: {
        id: item.premise.id,
        label: `${item.premise.building.name}, помещение ${item.premise.number}`,
      },
    }))

    return NextResponse.json({
      filters,
      metrics: buildReportMetrics(requests, new Date()),
      rows,
      datasets: buildReportDatasets(rows),
      selectOptions: buildReportSelectOptions(rows),
    })
  } catch (error) {
    console.error("[api/admin/reports][GET]", error)
    return NextResponse.json({ error: "Не удалось сформировать отчёт." }, { status: 500 })
  }
}
