import type { ReactNode } from "react"
import { cn } from "@/lib/utils"

/**
 * Компактная фирменная шапка раздела кабинета (surface-forest): единственный h1,
 * краткое пояснение, справа контрастные действия, ниже — компактные плашки KPI.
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
    <header
      className={cn(
        "surface-forest cabinet-forest-header overflow-hidden rounded-2xl px-5 py-3.5 lg:px-6 lg:py-3.5",
        className,
      )}
    >
      <div className="space-y-2.5">
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 max-w-3xl space-y-0.5">
            <h1 className="font-display text-2xl leading-[1.15] tracking-tight text-[#f3f1e9] sm:text-[1.75rem]">
              {title}
            </h1>
            {description ? (
              <p className="max-w-[70ch] text-sm leading-snug text-[#dce2d6]">{description}</p>
            ) : null}
          </div>
          {actions ? <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
        {children ? <div>{children}</div> : null}
      </div>
    </header>
  )
}

/** Компактная плашка KPI внутри шапки surface-forest (высокий контраст ≥ 4.5:1, tabular-nums). */
export function HeroStat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  if (!hint) {
    return (
      <div className="flex min-w-0 items-baseline justify-between gap-2.5 rounded-xl border border-foreground/15 bg-foreground/10 px-3.5 py-1.5">
        <dt className="truncate text-[13px] leading-snug text-[#dce2d6]">{label}</dt>
        <dd className="shrink-0 text-base font-semibold leading-snug tabular-nums text-[#f3f1e9] sm:text-lg">
          {value}
        </dd>
      </div>
    )
  }
  return (
    <div className="min-w-0 rounded-xl border border-foreground/15 bg-foreground/10 px-3.5 py-2">
      <dt className="truncate text-[13px] leading-tight text-[#dce2d6]">{label}</dt>
      <dd className="mt-0.5 text-lg font-semibold leading-tight tabular-nums text-[#f3f1e9] sm:text-xl">{value}</dd>
      <dd className="mt-0.5 truncate text-xs leading-tight text-[#dce2d6]">{hint}</dd>
    </div>
  )
}
