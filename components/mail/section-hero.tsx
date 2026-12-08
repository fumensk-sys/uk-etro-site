import type { ReactNode } from "react"
import { HeroSurface, Reveal } from "@/components/ui/motion"
import { cn } from "@/lib/utils"

/** Тёмная шапка раздела админки (DESIGN.md п. 9): eyebrow, единственный h1, пояснение, справа действия, ниже свободный слот. */
export function SectionHero({
  eyebrow,
  title,
  description,
  actions,
  children,
  className,
}: {
  eyebrow: string
  title: string
  description?: ReactNode
  actions?: ReactNode
  children?: ReactNode
  className?: string
}) {
  return (
    <Reveal trigger="mount">
      <HeroSurface className={cn("overflow-hidden rounded-2xl border border-primary-foreground/10 px-5 py-6 shadow-sm sm:px-8 sm:py-8", className)}>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-[0.22em] text-primary-foreground/70">{eyebrow}</p>
            <h1 className="mt-2 font-display text-2xl leading-tight tracking-tight sm:text-3xl">{title}</h1>
            {description ? <p className="mt-2 text-sm leading-relaxed text-primary-foreground/80">{description}</p> : null}
          </div>
          {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
        {children ? <div className="mt-5">{children}</div> : null}
      </HeroSurface>
    </Reveal>
  )
}

/** Показатель в тёмной шапке: подпись и число (tabular-nums). */
export function HeroStat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="rounded-xl border border-primary-foreground/15 bg-primary-foreground/10 px-4 py-3">
      <dt className="text-xs text-primary-foreground/75">{label}</dt>
      <dd className="mt-0.5 text-2xl font-semibold tabular-nums">{value}</dd>
      {hint ? <dd className="mt-0.5 text-xs text-primary-foreground/70">{hint}</dd> : null}
    </div>
  )
}
