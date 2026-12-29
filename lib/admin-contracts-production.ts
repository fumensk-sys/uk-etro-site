import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import { writeSecurityAudit } from "@/lib/security/audit-log"
import { createAdminContractHandlers, DuplicateContractNumberError } from "@/lib/admin-contracts-route"

function mapRow(row: {
  id: string
  tenantId: string
  premiseId: string
  contractNumber: string
  startDate: Date
  endDate: Date | null
  status: string
}) {
  return {
    id: row.id,
    tenantId: row.tenantId,
    premiseId: row.premiseId,
    number: row.contractNumber,
    dateStart: row.startDate,
    dateEnd: row.endDate,
    status: row.status === "ARCHIVED" ? "ARCHIVED" as const : "ACTIVE" as const,
  }
}

export const adminContractHandlers = createAdminContractHandlers({
  requireUser: (request) => requireCurrentUser(request),
  premiseExists: async (id) => Boolean(await prisma.premise.findFirst({ where: { id, isArchived: false }, select: { id: true } })),
  tenantExists: async (id) => Boolean(await prisma.user.findFirst({ where: { id, role: "TENANT" }, select: { id: true } })),
  listContracts: async () => {
    const rows = await prisma.contract.findMany({ orderBy: { startDate: "desc" } })
    return rows.map(mapRow)
  },
  async createContract(input) {
    try {
      const row = await prisma.contract.create({
        data: {
          contractNumber: input.number,
          tenantId: input.tenantId,
          premiseId: input.premiseId,
          startDate: input.dateStart,
          endDate: input.dateEnd,
          monthlyRent: 0,
          status: "ACTIVE",
        },
      })
      return mapRow(row)
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new DuplicateContractNumberError()
      }
      throw error
    }
  },
  async archiveContract(id) {
    const existing = await prisma.contract.findUnique({ where: { id } })
    if (!existing) return null
    const row = await prisma.contract.update({ where: { id }, data: { status: "ARCHIVED" } })
    return mapRow(row)
  },
  writeAudit: async (event) => {
    await writeSecurityAudit({
      type: event.type as "CONTRACT_CREATED" | "CONTRACT_ARCHIVED",
      success: event.success,
      userId: event.userId,
      metadata: event.metadata ?? null,
    })
  },
})
