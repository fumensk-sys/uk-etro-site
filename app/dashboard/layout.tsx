import { redirect } from "next/navigation"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { TenantFeaturesProvider } from "@/components/tenant/tenant-features-context"
import { getCurrentUserFromCookies } from "@/lib/auth-server"
import { getCapability } from "@/lib/capabilities"

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const currentUser = await getCurrentUserFromCookies()

  if (!currentUser) {
    redirect("/login")
  }

  const edoSbisEnabled = getCapability("edoSbis").enabled

  return (
    <TenantFeaturesProvider value={{ edoSbis: edoSbisEnabled }}>
      <div className="min-h-dvh bg-background lg:flex">
        <DashboardSidebar
          role="tenant"
          navOptions={{ meters: getCapability("meters").enabled, notifications: getCapability("notifications").enabled }}
          userName={`${currentUser.firstName} ${currentUser.lastName}`.trim()}
          userEmail={currentUser.email}
        />
        <main className="@container min-w-0 flex-1">
          <div className="p-4 sm:p-6 lg:p-8">{children}</div>
        </main>
      </div>
    </TenantFeaturesProvider>
  )
}
