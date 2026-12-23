"use client"

import Link from "next/link"
import type { ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"

export type HeroStat = { label: string; value: ReactNode; hint?: ReactNode; href?: string; onClick?: () => void }

/** Плоская шапка разделов учёта ресурсов и начислений: заголовок, краткое описание и компактная строка KPI. */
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
  return (
    <header className="space-y-3 border-b border-border/70 pb-4" aria-label={eyebrow ? `Сводка: ${eyebrow}` : undefined}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0 max-w-3xl space-y-1">
          <div className="text-foreground">{title}</div>
          {description ? (
            <p className="max-w-[65ch] text-sm leading-relaxed text-muted-foreground sm:text-[15px]">{description}</p>
          ) : null}
        </div>
        {aside ? <div className="flex shrink-0 flex-wrap items-center gap-2">{aside}</div> : null}
      </div>
      {stats.length > 0 ? (
        <ul className="grid grid-cols-2 gap-x-5 gap-y-2 border-t border-border/60 pt-3 sm:flex sm:flex-wrap sm:items-baseline sm:gap-y-2">
          {stats.map((stat) => {
            const body = (
              <>
                <span className="block text-sm text-muted-foreground">{stat.label}</span>
                <span className="mt-0.5 block text-xl font-semibold tabular-nums text-foreground sm:text-2xl">
                  {loading ? <Skeleton className="mt-1 h-7 w-16" /> : stat.value}
                </span>
                {stat.hint ? <span className="block text-sm text-muted-foreground">{stat.hint}</span> : null}
              </>
            )
            return (
              <li
                key={stat.label}
                className="min-w-0 sm:border-r sm:border-border/70 sm:pr-5 sm:last:border-r-0 sm:last:pr-0"
              >
                {stat.onClick ? (
                  <button
                    type="button"
                    onClick={stat.onClick}
                    className="block min-h-11 w-full rounded-lg text-left transition-colors hover:text-primary outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  >
                    {body}
                  </button>
                ) : stat.href ? (
                  <Link
                    href={stat.href}
                    className="block min-h-11 rounded-lg transition-colors hover:text-primary outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  >
                    {body}
                  </Link>
                ) : (
                  body
                )}
              </li>
            )
          })}
        </ul>
      ) : null}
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
