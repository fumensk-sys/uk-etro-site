import Link from "next/link"
import { cn } from "@/lib/utils"

const TABS = [
  { href: "/admin/meters", label: "Приборы и показания", billing: false },
  { href: "/admin/tariffs", label: "Тарифы", billing: true },
  { href: "/admin/charges", label: "Начисления", billing: true },
] as const

/** Переход между разделами учёта ресурсов. Тарифы и начисления — тем, кому видны денежные данные. */
export function BillingTabs({ active, showBilling }: { active: (typeof TABS)[number]["href"]; showBilling: boolean }) {
  const tabs = TABS.filter((tab) => showBilling || !tab.billing)
  if (tabs.length < 2) return null
  return (
    <nav aria-label="Учёт ресурсов" className="flex flex-wrap gap-2">
      {tabs.map((tab) => (
        <Link
          key={tab.href}
          href={tab.href}
          aria-current={tab.href === active ? "page" : undefined}
          className={cn(
            "rounded-full border px-3 py-1.5 text-sm",
            tab.href === active ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-muted",
          )}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  )
}
