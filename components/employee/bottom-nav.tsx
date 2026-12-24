"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { ClipboardList, Gauge, UserRound, Users } from "lucide-react"
import { cn } from "@/lib/utils"
import { useKeyboardFlag } from "./use-keyboard-flag"

// В кабинете сотрудника только рабочие разделы: Задания, [Команда], [Счётчики], Профиль.
const ITEMS = [
  { href: "/employee", label: "Задания", icon: ClipboardList, match: (p: string) => p === "/employee" || p.startsWith("/employee/tasks") },
  { href: "/employee/team", label: "Команда", icon: Users, match: (p: string) => p.startsWith("/employee/team"), team: true },
  { href: "/employee/meters", label: "Счётчики", icon: Gauge, match: (p: string) => p.startsWith("/employee/meters"), meters: true },
  { href: "/employee/profile", label: "Профиль", icon: UserRound, match: (p: string) => p.startsWith("/employee/profile") },
] as const

// «Команда» — только руководителю подразделения и замещающему (ТЗ 3.2.3).
// «Счётчики» — при включённом модуле приборов учёта (3 вкладки у EMPLOYEE, 4 у DEPT_HEAD).
export function EmployeeBottomNav({ showTeam = false, showMeters = false }: { showTeam?: boolean; showMeters?: boolean }) {
  const pathname = usePathname() ?? ""
  const keyboardOpen = useKeyboardFlag()
  const items = ITEMS.filter(
    (item) => (!("team" in item) || showTeam) && (!("meters" in item) || showMeters),
  )
  if (keyboardOpen) return null
  return (
    <nav
      aria-label="Разделы кабинета"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card/90 pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] backdrop-blur-md"
    >
      <ul className="mx-auto flex max-w-2xl">
        {items.map((item) => {
          const Icon = item.icon
          const active = item.match(pathname)
          const base =
            "flex min-h-14 flex-col items-center justify-center gap-0.5 px-1 text-[13px] font-medium tracking-tight transition-colors focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50 focus-visible:outline-none"
          return (
            <li key={item.href} className="min-w-0 flex-1">
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(base, active ? "text-primary" : "text-muted-foreground hover:text-foreground")}
              >
                <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                <span className="whitespace-nowrap leading-none">{item.label}</span>
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
