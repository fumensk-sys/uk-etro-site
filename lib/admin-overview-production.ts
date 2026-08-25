import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import { buildAdminOverview } from "@/lib/admin-overview"
import { createAdminOverviewHandler } from "@/lib/admin-overview-route"

export const GET = createAdminOverviewHandler({
  requireUser: (request) => requireCurrentUser(request),
  async loadOverview() {
    const now = new Date()
    const [newRequests, inProgress, overdue, closedRows, documents, freePremises, occupiedPremises, rated] =
      await Promise.all([
        prisma.request.count({ where: { status: "NEW" } }),
        prisma.request.count({ where: { status: "IN_PROGRESS" } }),
        prisma.request.count({
          where: { status: { in: ["NEW", "IN_PROGRESS"] }, slaDeadline: { lt: now } },
        }),
        prisma.request.findMany({
          where: { status: "DONE" },
          select: { completedAt: true, slaDeadline: true },
        }),
        prisma.tenantDocument.count(),
        prisma.premise.count({ where: { isArchived: false, tenantId: null } }),
        prisma.premise.count({ where: { isArchived: false, tenantId: { not: null } } }),
        prisma.request.aggregate({ _avg: { rating: true }, where: { rating: { not: null } } }),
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
