import { type Prisma, RequestStatus } from "@prisma/client"
import { NextResponse } from "next/server"
import { requireCurrentUser } from "@/lib/auth-server"
import {
  buildReportDatasets,
  buildReportMetrics,
  buildReportSelectOptions,
  getReportDayRange,
  isReportResultTooLarge,
  parseReportFilters,
  REPORT_MAX_ROWS,
  type ReportRow,
} from "@/lib/admin-reporting"
import { prisma } from "@/lib/prisma"
import { requireCapability } from "@/lib/route-guards"

function unauthorized() {
  return NextResponse.json({ error: "Требуется авторизация." }, { status: 401 })
}

function forbidden() {
  return NextResponse.json({ error: "Доступ запрещен." }, { status: 403 })
}

export async function GET(request: Request) {
  const disabled = requireCapability("reports")
  if (disabled) return disabled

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

  // Подзадачи (depth = 1) не искажают KPI и SLA корневых заявок.
  const where: Prisma.RequestWhereInput = { parentId: null }
  if (filters.dateFrom || filters.dateTo) {
    const dateFrom = filters.dateFrom ? getReportDayRange(filters.dateFrom) : null
    const dateTo = filters.dateTo ? getReportDayRange(filters.dateTo) : null
    where.createdAt = {
      ...(dateFrom ? { gte: dateFrom.start } : {}),
      ...(dateTo ? { lte: dateTo.end } : {}),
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
      take: REPORT_MAX_ROWS + 1,
      select: {
        id: true,
        number: true,
        subject: true,
        type: true,
        status: true,
        createdAt: true,
        completedAt: true,
        slaDeadline: true,
        rating: true,
        externalAddress: true,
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

    if (isReportResultTooLarge(requests.length)) {
      return NextResponse.json(
        {
          error: `Отчёт содержит более ${REPORT_MAX_ROWS} заявок. Сузьте период или другие фильтры и повторите попытку.`,
          code: "REPORT_TOO_LARGE",
          maxRows: REPORT_MAX_ROWS,
        },
        { status: 413 },
      )
    }

    const rows: ReportRow[] = requests.map((item) => ({
      id: item.id,
      number: item.number,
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
      // Внешняя заявка (ТЗ 3.4) идёт без помещения — по адресу объекта заказчика
      property: item.premise
        ? { id: item.premise.id, label: `${item.premise.building.name}, помещение ${item.premise.number}` }
        : { id: "external", label: item.externalAddress || "Объект заказчика" },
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
