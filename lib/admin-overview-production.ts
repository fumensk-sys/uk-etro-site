import type { Prisma } from "@prisma/client"
import { requestAccessWhere } from "@/lib/access/requests"
import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import { buildAdminOverview } from "@/lib/admin-overview"
import { createAdminOverviewHandler } from "@/lib/admin-overview-route"

export const GET = createAdminOverviewHandler({
  requireUser: (request) => requireCurrentUser(request),
  async loadOverview(user) {
    const now = new Date()
    // Руководитель и договорной отдел видят только заявки своей зоны (lib/access/requests.ts).
    const own: Prisma.RequestWhereInput = user.role === "ADMIN" ? {} : await requestAccessWhere(user)
    const companyWide = user.role === "ADMIN"
    const [newRequests, inProgress, overdue, closedRows, documents, freePremises, occupiedPremises, rated] =
      await Promise.all([
        prisma.request.count({ where: { AND: [own, { status: "NEW" }] } }),
        prisma.request.count({ where: { AND: [own, { status: "IN_PROGRESS" }] } }),
        prisma.request.count({
          where: { AND: [own, { status: { in: ["NEW", "IN_PROGRESS"] }, slaDeadline: { lt: now } }] },
        }),
        prisma.request.findMany({
          where: { AND: [own, { status: "DONE" }] },
          select: { completedAt: true, slaDeadline: true },
        }),
        companyWide ? prisma.tenantDocument.count() : Promise.resolve(0),
        companyWide ? prisma.premise.count({ where: { isArchived: false, tenantId: null } }) : Promise.resolve(0),
        companyWide ? prisma.premise.count({ where: { isArchived: false, tenantId: { not: null } } }) : Promise.resolve(0),
        prisma.request.aggregate({ _avg: { rating: true }, where: { AND: [own, { rating: { not: null } }] } }),
      ])
    const closedOnTime = closedRows.filter(
      (row) => row.completedAt !== null && row.completedAt <= row.slaDeadline,
    ).length
    return buildAdminOverview({
      newRequests,
      inProgress,
      overdue,
      closedOnTime,
      closed: closedRows.length,
      documents,
      freePremises,
      occupiedPremises,
      averageRating: rated._avg.rating,
    })
  },
})
