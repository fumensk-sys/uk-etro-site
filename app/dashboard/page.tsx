import { getCurrentUserFromCookies } from "@/lib/auth-server"
import { getCapability } from "@/lib/capabilities"
import { prisma } from "@/lib/prisma"
import { TenantDashboardView, buildTenantDashboardModel } from "@/lib/tenant-dashboard"

export default async function TenantDashboard() {
  const currentUser = await getCurrentUserFromCookies()
  const documentsEnabled = getCapability("documents").enabled
  const helpdeskEnabled = getCapability("helpdesk").enabled

  const contractRow =
    documentsEnabled && currentUser
      ? await prisma.contract.findFirst({
          where: { tenantId: currentUser.id, status: { not: "ARCHIVED" } },
          orderBy: { startDate: "desc" },
        })
      : null
  const activeContracts = contractRow ? 1 : 0
  const documentsCount =
    documentsEnabled && currentUser
      ? await prisma.document.count({
          where: { contract: { tenantId: currentUser.id } },
        })
      : 0
  const openRequests =
    helpdeskEnabled && currentUser
      ? await prisma.request.count({
          where: {
            authorId: currentUser.id,
            status: { in: ["NEW", "IN_PROGRESS", "CLARIFICATION"] },
          },
        })
      : 0

  return (
    <TenantDashboardView
      model={buildTenantDashboardModel({
        activeContracts,
        documentsCount,
        openRequests,
        documentsEnabled,
        helpdeskEnabled,
        contractNumber: contractRow?.contractNumber ?? null,
        contractDates: contractRow
          ? `${contractRow.startDate.toLocaleDateString("ru-RU")}${contractRow.endDate ? `–${contractRow.endDate.toLocaleDateString("ru-RU")}` : ""}`
          : null,
      })}
      firstName={currentUser?.firstName}
    />
  )
}
