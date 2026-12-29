import { getCurrentUserFromCookies } from "@/lib/auth-server"
import { getCapability } from "@/lib/capabilities"
import { PublishedMailPanel } from "@/components/mail/published-mail-panel"
import { prisma } from "@/lib/prisma"
import { CLOSED_REQUEST_STATUSES } from "@/lib/requests/status-view"
import { TenantDashboardView, buildTenantDashboardModel } from "@/lib/tenant-dashboard"
import { siteConfig } from "@/lib/site-config"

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
  const lastSeenAt = currentUser ? ((await prisma.user.findUnique({ where: { id: currentUser.id }, select: { lastSeenAt: true } }))?.lastSeenAt ?? null) : null
  const newDocumentsCount =
    documentsEnabled && currentUser
      ? await prisma.tenantDocument.count({
          where: { tenantId: currentUser.id, createdAt: lastSeenAt ? { gt: lastSeenAt } : undefined },
        })
      : 0
  if (currentUser) {
    await prisma.user.update({ where: { id: currentUser.id }, data: { lastSeenAt: new Date() } })
  }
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
            parentId: null,
            // Открытые — все статусы машины состояний, кроме закрытых (назначена, принята, пауза…).
            status: { notIn: [...CLOSED_REQUEST_STATUSES] },
          },
        })
      : 0
  const recentRequests =
    helpdeskEnabled && currentUser
      ? (
          await prisma.request.findMany({
            where: { authorId: currentUser.id, isPlanned: false, parentId: null },
            orderBy: { createdAt: "desc" },
            take: 3,
            select: { id: true, subject: true, status: true, createdAt: true },
          })
        ).map((request) => ({
          id: request.id,
          subject: request.subject,
          status: request.status.toLowerCase(),
          createdAt: request.createdAt.toLocaleDateString("ru-RU"),
        }))
      : []
  const boundPremise = currentUser
    ? await prisma.premise.findFirst({ where: { tenantId: currentUser.id }, select: { id: true } })
    : null
  const unboundMessage = currentUser && !boundPremise
    ? `Помещение не привязано — обратитесь к администратору: ${siteConfig.phone}`
    : null

  const mailEnabled = getCapability("mail").enabled

  return (
    <>
    <TenantDashboardView
      model={buildTenantDashboardModel({
        activeContracts,
        documentsCount,
        openRequests,
        documentsEnabled,
        helpdeskEnabled,
        newDocumentsCount,
        unboundMessage,
        recentRequests,
        contractNumber: contractRow?.contractNumber ?? null,
        contractDates: contractRow
          ? `${contractRow.startDate.toLocaleDateString("ru-RU")}${contractRow.endDate ? `–${contractRow.endDate.toLocaleDateString("ru-RU")}` : ""}`
          : null,
      })}
      firstName={currentUser?.firstName}
    />
    {mailEnabled && currentUser ? <PublishedMailPanel /> : null}
    </>
  )
}
