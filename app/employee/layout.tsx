import type { Metadata, Viewport } from "next"
import { redirect } from "next/navigation"
import { FeaturePlaceholder } from "@/components/stage1/feature-placeholder"
import { EmployeeBottomNav } from "@/components/employee/bottom-nav"
import { ServiceWorkerRegister } from "@/components/employee/sw-register"
import { OfflineBanner } from "@/components/employee/offline-banner"
import { getCurrentUserFromCookies } from "@/lib/auth-server"
import { getCapability } from "@/lib/capabilities"
import { canUseEmployeeCabinet } from "@/lib/employee/tasks"
import { managedDepartmentsFor } from "@/lib/employee/team"

export const metadata: Metadata = {
  title: "Мои задания",
  manifest: "/manifest.webmanifest",
  robots: { index: false, follow: false },
  appleWebApp: { capable: true, title: "ЭТРО Задания", statusBarStyle: "default" },
  icons: { icon: "/icon-light-32x32.png", apple: "/icons/employee-180.png" },
}

export const viewport: Viewport = {
  themeColor: "#2c4a33",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
}

export default async function EmployeeLayout({ children }: { children: React.ReactNode }) {
  const currentUser = await getCurrentUserFromCookies()
  if (!currentUser || !canUseEmployeeCabinet(currentUser.role)) {
    redirect("/login?next=/employee")
  }

  if (!getCapability("employeeCabinet").enabled) {
    return (
      <FeaturePlaceholder
        title="Кабинет сотрудника"
        description="Кабинет сотрудника пока не включён. Задания доступны в разделе «Заявки»."
      />
    )
  }

  const managesTeam = (await managedDepartmentsFor({ id: currentUser.id, role: currentUser.role })).length > 0
  const showMeters = getCapability("meters").enabled

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <OfflineBanner />
      <div className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col pb-[calc(4.5rem+env(safe-area-inset-bottom))]">
        {children}
      </div>
      <EmployeeBottomNav showTeam={managesTeam} showMeters={showMeters} />
      <ServiceWorkerRegister />
    </div>
  )
}
