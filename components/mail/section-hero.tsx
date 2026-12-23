import type { ReactNode } from "react"
import { cn } from "@/lib/utils"

/**
 * Плоская архитектурная шапка раздела кабинета (DESIGN.md): единственный h1, краткое пояснение,
 * справа действия, ниже — компактная строка KPI без тёмно-зелёной плашки и капслока.
 */
export function SectionHero({
  title,
  description,
  actions,
  children,
  className,
}: {
  eyebrow?: string
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
  children?: ReactNode
  className?: string
}) {
  return (
    <header className={cn("space-y-3 border-b border-border/70 pb-4", className)}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0 max-w-3xl space-y-1">
          <h1 className="font-display text-2xl leading-tight tracking-tight text-foreground sm:text-3xl">{title}</h1>
          {description ? (
            <p className="max-w-[65ch] text-sm leading-relaxed text-muted-foreground sm:text-[15px]">{description}</p>
          ) : null}
        </div>
        {actions ? <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      {children ? <div className="border-t border-border/60 pt-3">{children}</div> : null}
    </header>
  )
}

/** Показатель в плоской шапке раздела: подпись и число (tabular-nums) в одной горизонтальной полосе. */
export function HeroStat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="min-w-0 sm:border-r sm:border-border/70 sm:pr-4 sm:last:border-r-0 sm:last:pr-0">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-xl font-semibold tabular-nums text-foreground sm:text-2xl">{value}</dd>
      {hint ? <dd className="mt-0.5 text-sm text-muted-foreground">{hint}</dd> : null}
    </div>
  )
}
