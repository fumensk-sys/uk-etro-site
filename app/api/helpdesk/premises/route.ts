import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import { createHelpdeskPremisesHandler } from "@/lib/helpdesk-premises-route"

export async function GET(request: Request) {
  const bound = createHelpdeskPremisesHandler({
    requireUser: () => requireCurrentUser(request),
    listPremises: async () => {
      const rows = await prisma.premise.findMany({
        where: { isArchived: false },
        include: {
          building: { select: { name: true, address: true } },
          contracts: { where: { status: "ACTIVE" }, select: { tenantId: true } },
          leaseLinks: {
            where: {
              leaseContract: {
                isArchived: false,
                status: "ACTIVE",
                counterparty: { isArchived: false, portalUserId: { not: null } },
              },
            },
            select: {
              leaseContract: { select: { counterparty: { select: { portalUserId: true } } } },
            },
          },
        },
      })
      return rows.map((row) => {
        const linked = new Set<string>()
        if (row.tenantId) linked.add(row.tenantId)
        for (const c of row.contracts) linked.add(c.tenantId)
        for (const l of row.leaseLinks) {
          const portalUserId = l.leaseContract.counterparty.portalUserId
          if (portalUserId) linked.add(portalUserId)
        }
        return {
          id: row.id,
          number: row.number,
          title: row.title,
          floor: row.floor,
          area: row.area,
          status: row.status,
          tenantId: row.tenantId,
          linkedTenantIds: [...linked],
          building: row.building,
        }
      })
    },
  })
  return bound()
}
