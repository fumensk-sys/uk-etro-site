"use client"

import Link from "next/link"
import type { ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"

export type HeroStat = { label: string; value: ReactNode; hint?: ReactNode; href?: string; onClick?: () => void }

/** Компактная фирменная шапка разделов учёта ресурсов и начислений (surface-forest) с плашками KPI. */
export function MetersHero({
  eyebrow,
  title,
  description,
  stats,
  loading,
  aside,
}: {
  eyebrow?: string
  title: ReactNode
  description?: ReactNode
  stats: HeroStat[]
  loading?: boolean
  aside?: ReactNode
}) {
  const hasAnyHint = stats.some((stat) => Boolean(stat.hint))

  return (
    <header
      className="surface-forest cabinet-forest-header overflow-hidden rounded-2xl px-5 py-3.5 lg:px-6 lg:py-3.5"
      aria-label={eyebrow ? `Сводка: ${eyebrow}` : undefined}
    >
      <div className="space-y-2.5">
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 max-w-3xl space-y-0.5">
            <div className="text-[#f3f1e9]">{title}</div>
            {description ? (
              <p className="max-w-[70ch] text-sm leading-snug text-[#dce2d6]">{description}</p>
            ) : null}
          </div>
          {aside ? <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">{aside}</div> : null}
        </div>
        {stats.length > 0 ? (
          <ul
            className={
              hasAnyHint
                ? "grid grid-cols-1 gap-2 sm:grid-cols-3"
                : "flex flex-wrap items-stretch gap-2"
            }
          >
            {stats.map((stat) => {
              const compact = !hasAnyHint
              const body = compact ? (
                <span className="flex items-baseline justify-between gap-2.5">
                  <span className="text-[13px] leading-snug text-[#dce2d6]">{stat.label}</span>
                  <span className="shrink-0 text-base font-semibold leading-snug tabular-nums text-[#f3f1e9] sm:text-lg">
                    {loading ? <Skeleton className="h-5 w-10 bg-foreground/20" /> : stat.value}
                  </span>
                </span>
              ) : (
                <>
                  <span className="block truncate text-[13px] leading-tight text-[#dce2d6]">{stat.label}</span>
                  <span className="mt-0.5 block text-lg font-semibold leading-tight tabular-nums text-[#f3f1e9] sm:text-xl">
                    {loading ? <Skeleton className="mt-0.5 h-5 w-14 bg-foreground/20" /> : stat.value}
                  </span>
                  {stat.hint ? <span className="mt-0.5 block truncate text-xs leading-tight text-[#dce2d6]">{stat.hint}</span> : null}
                </>
              )
              const chipClass = compact
                ? "rounded-xl border border-foreground/15 bg-foreground/10 px-3.5 py-1.5"
                : "h-full rounded-xl border border-foreground/15 bg-foreground/10 px-3.5 py-2"
              return (
                <li key={stat.label} className={compact ? "min-w-0" : "min-w-0"}>
                  {stat.onClick ? (
                    <button
                      type="button"
                      onClick={stat.onClick}
                      className={`inline-flex min-h-10 [@media(pointer:coarse)]:min-h-11 items-center ${chipClass} w-full text-left transition-colors hover:bg-foreground/16 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50`}
                    >
                      {body}
                    </button>
                  ) : stat.href ? (
                    <Link
                      href={stat.href}
                      className={`inline-flex min-h-10 [@media(pointer:coarse)]:min-h-11 items-center ${chipClass} w-full transition-colors hover:bg-foreground/16 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50`}
                    >
                      {body}
                    </Link>
                  ) : (
                    <div className={compact ? `inline-flex min-h-9 items-center ${chipClass}` : chipClass}>
                      {body}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        ) : null}
      </div>
    </header>
  )
}

/** Ошибка загрузки: причина текстом и «Повторить». */
export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-col gap-3 rounded-xl border border-destructive/30 bg-destructive/5 p-4 sm:flex-row sm:items-center sm:justify-between">
      <p className="text-sm text-destructive">{message}</p>
      <Button type="button" variant="outline" size="lg" onClick={onRetry}>
        Повторить
      </Button>
    </div>
  )
}

export function ListSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-3" aria-hidden="true">
      {Array.from({ length: rows }).map((_, index) => (
        <Skeleton key={index} variant="shimmer" className="h-24 rounded-xl" />
      ))}
    </div>
  )
}
