import { redirect } from "next/navigation"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { getCurrentUserFromCookies } from "@/lib/auth-server"
import { getCapability } from "@/lib/capabilities"
import { countMailQueue } from "@/lib/mail/read/queue-count"
import { countNewInquiries } from "@/lib/inquiries/queue-count"
import { canHandleAvailability } from "@/lib/premises/access"
import { isStaffRole } from "@/lib/role-policy"
import type { UserRole } from "@/lib/types"

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const currentUser = await getCurrentUserFromCookies()

  if (!currentUser || !isStaffRole(currentUser.role)) {
    redirect("/login")
  }

  // Мастеру /admin не рабочий экран: серверный редирект в кабинет сотрудника (запасной путь к proxy.ts).
  if (currentUser.role === "EMPLOYEE" && getCapability("employeeCabinet").enabled) {
    redirect("/employee")
  }
  const mailDesk = currentUser.role === "ADMIN" || currentUser.role === "CONTRACT_OFFICER"
  const mailEnabled = mailDesk && getCapability("mail").enabled
  const mailQueueCount = mailEnabled ? await countMailQueue() : 0
  const inquiriesEnabled = getCapability("inquiries").enabled
  const inquiryCount = inquiriesEnabled ? await countNewInquiries(currentUser) : 0

  return (
    <div className="min-h-dvh bg-background lg:flex">
      <DashboardSidebar
        role={currentUser.role.toLowerCase() as UserRole}
        mailQueueCount={mailQueueCount}
        inquiryCount={inquiryCount}
        navOptions={{
          mail: mailEnabled,
          counterparties: mailDesk && (getCapability("mail").enabled || getCapability("migration").enabled),
          edo: mailDesk && getCapability("edoSbis").enabled,
          connector: currentUser.role === "ADMIN" && getCapability("ingest").enabled,
          departments: getCapability("departments").enabled,
          audit: getCapability("audit").enabled,
          employeeCabinet: getCapability("employeeCabinet").enabled,
          inquiries: getCapability("inquiries").enabled,
          services: getCapability("services").enabled,
          paidWorks: getCapability("paidWorks").enabled,
          premiseAvailability: getCapability("premiseAvailability").enabled && (await canHandleAvailability(currentUser)),
          meters: getCapability("meters").enabled,
          notifications: getCapability("notifications").enabled,
        }}
        userName={`${currentUser.firstName} ${currentUser.lastName}`.trim()}
        userEmail={currentUser.email}
      />
      <main className="@container min-w-0 flex-1">
        <div className="p-4 sm:p-6 lg:p-8">{children}</div>
      </main>
    </div>
  )
}
