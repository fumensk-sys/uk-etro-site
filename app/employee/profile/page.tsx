import { redirect } from "next/navigation"
import { LogOut } from "lucide-react"
import { LogoutForm } from "@/components/auth/logout-form"
import { PwaGuide } from "@/components/employee/pwa-guide"
import { getCurrentUserFromCookies } from "@/lib/auth-server"

const ROLE_LABELS: Record<string, string> = {
  EMPLOYEE: "Сотрудник",
  DEPT_HEAD: "Руководитель подразделения",
}

export default async function EmployeeProfilePage() {
  const currentUser = await getCurrentUserFromCookies()
  if (!currentUser) redirect("/login?next=/employee/profile")

  return (
    <>
      <header className="sticky top-0 z-30 flex min-h-14 items-center gap-3 border-b border-border bg-background/90 px-4 py-2 backdrop-blur-md">
        <span className="flex size-9 flex-none items-center justify-center rounded-full bg-primary font-display text-primary-foreground" aria-hidden>
          Э
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="text-lg font-semibold leading-tight">Профиль</h1>
          <p className="text-sm leading-tight text-muted-foreground">Кабинет сотрудника</p>
        </div>
      </header>
      <main className="flex flex-col gap-4 px-4 py-4">
        <section className="rounded-2xl border border-border bg-card p-4">
          <p className="text-lg font-semibold">{`${currentUser.firstName} ${currentUser.lastName}`.trim()}</p>
          <p className="text-sm text-muted-foreground">{ROLE_LABELS[currentUser.role] ?? currentUser.role}</p>
          <p className="mt-2 break-all text-base text-muted-foreground">{currentUser.email}</p>
        </section>
        <PwaGuide />
        <LogoutForm>
          <button type="submit" className="flex h-12 w-full items-center justify-center gap-2 rounded-xl border border-border bg-card font-semibold text-destructive">
            <LogOut className="h-5 w-5" aria-hidden />
            Выйти
          </button>
        </LogoutForm>
      </main>
    </>
  )
}
