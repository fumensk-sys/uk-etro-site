import { redirect } from "next/navigation"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { getCurrentUserFromCookies } from "@/lib/auth-server"
import { getCapability } from "@/lib/capabilities"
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

  return (
    <div className="min-h-screen bg-muted/30">
      <DashboardSidebar
        role={currentUser.role.toLowerCase() as UserRole}
        navOptions={{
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
      <main className="lg:pl-64">
        <div className="p-4 sm:p-6 lg:p-8">{children}</div>
      </main>
    </div>
  )
}
