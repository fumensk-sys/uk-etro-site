"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { Bell, ClipboardList, Gauge, UserRound, Users } from "lucide-react"
import { cn } from "@/lib/utils"

// Показания — раздел чата 5 (app/employee/meters), уведомления — чата 4 (components/notifications).
// Пока разделов нет, пункты видны, но неактивны.
const ITEMS = [
  { href: "/employee", label: "Задания", icon: ClipboardList, match: (p: string) => p === "/employee" || p.startsWith("/employee/tasks") },
  { href: "/employee/team", label: "Команда", icon: Users, match: (p: string) => p.startsWith("/employee/team"), team: true },
  { href: null, label: "Показания", icon: Gauge, match: () => false },
  { href: null, label: "Уведомления", icon: Bell, match: () => false },
  { href: "/employee/profile", label: "Профиль", icon: UserRound, match: (p: string) => p.startsWith("/employee/profile") },
] as const

// «Команда» — только руководителю подразделения и замещающему (ТЗ 3.2.3).
export function EmployeeBottomNav({ showTeam = false }: { showTeam?: boolean }) {
  const pathname = usePathname() ?? ""
  const items = ITEMS.filter((item) => !("team" in item) || showTeam)
  return (
    <nav
      aria-label="Разделы кабинета"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-md"
    >
      <ul className="mx-auto flex max-w-2xl">
        {items.map((item) => {
          const Icon = item.icon
          const active = item.match(pathname)
          const body = (
            <>
              <Icon className="h-5 w-5" aria-hidden />
              <span>{item.label}</span>
            </>
          )
          const base = "flex min-h-14 flex-col items-center justify-center gap-0.5 px-0.5 text-[13px] font-medium tracking-tight"
          return (
            <li key={item.label} className="min-w-0 flex-1">
              {item.href ? (
                <Link
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={cn(base, active ? "text-primary" : "text-muted-foreground hover:text-foreground")}
                >
                  {body}
                </Link>
              ) : (
                <span aria-disabled="true" title="Раздел скоро появится" className={cn(base, "text-muted-foreground")}>
                  {body}
                </span>
              )}
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
