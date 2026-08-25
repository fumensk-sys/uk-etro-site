import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import { createHelpdeskPremisesHandler } from "@/lib/helpdesk-premises-route"

export async function GET(request: Request) {
  const bound = createHelpdeskPremisesHandler({
    requireUser: () => requireCurrentUser(request),
    listPremises: async () =>
      prisma.premise.findMany({
        where: { isArchived: false },
        include: { building: { select: { name: true, address: true } } },
      }),
  })
  return bound()
}
