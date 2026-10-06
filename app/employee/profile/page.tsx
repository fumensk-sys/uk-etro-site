import { redirect } from "next/navigation"
import { LogOut } from "lucide-react"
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
      <header className="sticky top-0 z-30 border-b border-border bg-background/95 px-4 py-3 backdrop-blur">
        <h1 className="text-lg font-semibold">Профиль</h1>
      </header>
      <main className="flex flex-col gap-4 px-4 py-4">
        <section className="rounded-2xl border border-border bg-card p-4">
          <p className="text-lg font-semibold">{`${currentUser.firstName} ${currentUser.lastName}`.trim()}</p>
          <p className="text-sm text-muted-foreground">{ROLE_LABELS[currentUser.role] ?? currentUser.role}</p>
          <p className="mt-2 break-all text-sm">{currentUser.email}</p>
        </section>
        <section className="rounded-2xl border border-border bg-card p-4 text-sm">
          <h2 className="font-semibold">Установка на главный экран</h2>
          <p className="mt-1.5 text-muted-foreground">
            Android, Chrome: меню «⋮» → «Установить приложение». iPhone, Safari: «Поделиться» → «На экран „Домой“».
          </p>
        </section>
        <form action="/logout" method="get">
          <button type="submit" className="flex h-12 w-full items-center justify-center gap-2 rounded-xl border border-border bg-card font-semibold text-destructive">
            <LogOut className="h-5 w-5" aria-hidden />
            Выйти
          </button>
        </form>
      </main>
    </>
  )
}
