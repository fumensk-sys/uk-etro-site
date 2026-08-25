import Link from "next/link"
import { redirect } from "next/navigation"
import { FeaturePlaceholder } from "@/components/stage1/feature-placeholder"
import { getCurrentUserFromCookies } from "@/lib/auth-server"
import { getRoleAccess } from "@/lib/role-policy"

export default async function AdminDashboardPage() {
  const currentUser = await getCurrentUserFromCookies()
  if (!currentUser || (currentUser.role !== "ADMIN" && currentUser.role !== "EMPLOYEE")) {
    redirect("/login")
  }

  const access = getRoleAccess(currentUser.role)
  if (access.helpdeskPlaceholder) {
    return (
      <FeaturePlaceholder
        title="Helpdesk"
        description="Раздел следующего этапа. Заявки в этой поставке недоступны."
      />
    )
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-3xl text-foreground">Кабинет администратора</h1>
        <p className="mt-1 text-muted-foreground">Первый этап: управление учётными записями.</p>
      </div>
      <Link
        href="/admin/users"
        className="inline-flex rounded-xl bg-primary px-4 py-3 text-sm font-medium text-primary-foreground"
      >
        Пользователи
      </Link>
    </div>
  )
}
