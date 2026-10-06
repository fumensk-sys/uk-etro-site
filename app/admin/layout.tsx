import { redirect } from "next/navigation"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { getCurrentUserFromCookies } from "@/lib/auth-server"
import { getCapability } from "@/lib/capabilities"

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const currentUser = await getCurrentUserFromCookies()

  if (!currentUser || (currentUser.role !== "ADMIN" && currentUser.role !== "EMPLOYEE")) {
    redirect("/login")
  }

  return (
    <div className="min-h-screen bg-muted/30">
      <DashboardSidebar
        role={currentUser.role === "EMPLOYEE" ? "employee" : "admin"}
        userName={`${currentUser.firstName} ${currentUser.lastName}`.trim()}
        userEmail={currentUser.email}
        employeeCabinet={getCapability("employeeCabinet").enabled}
      />
      <main className="lg:pl-64">
        <div className="p-4 sm:p-6 lg:p-8">{children}</div>
      </main>
    </div>
  )
}
