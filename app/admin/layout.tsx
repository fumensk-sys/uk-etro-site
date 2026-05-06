import { redirect } from "next/navigation"
import { prisma } from "@/lib/prisma"
import { DashboardSidebar } from "@/components/dashboard/sidebar"
import { getCurrentUserFromCookies } from "@/lib/auth-server"

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const currentUser = await getCurrentUserFromCookies()
  const leadCount = currentUser
    ? await prisma.user.count({ where: { role: "LEAD", isActive: true } })
    : 0

  if (!currentUser || currentUser.role !== "ADMIN") {
    redirect("/login")
  }

  return (
    <div className="min-h-screen bg-muted/30">
      <DashboardSidebar
        role="admin"
        userName={`${currentUser.firstName} ${currentUser.lastName}`.trim()}
        userEmail={currentUser.email}
        leadCount={leadCount}
      />
      <main className="lg:pl-64">
        <div className="p-4 sm:p-6 lg:p-8">{children}</div>
      </main>
    </div>
  )
}
