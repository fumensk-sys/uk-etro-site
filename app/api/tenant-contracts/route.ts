import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import { createTenantContractHandler } from "@/lib/tenant-contracts-route"

export const GET = createTenantContractHandler({
  requireUser: (request) => requireCurrentUser(request),
  async listMine(tenantId) {
    const rows = await prisma.contract.findMany({
      where: { tenantId, status: { not: "ARCHIVED" } },
      orderBy: { startDate: "desc" },
    })
    return rows.map((row) => ({
      number: row.contractNumber,
      dateStart: row.startDate,
      dateEnd: row.endDate,
      status: row.status,
      premiseId: row.premiseId,
    }))
  },
})
