"use client"

import Link from "next/link"
import type { ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { HeroSurface, Reveal } from "@/components/ui/motion"

export type HeroStat = { label: string; value: ReactNode; hint?: ReactNode; href?: string; onClick?: () => void }

/** Тёмная сводка экрана: крупные итоги с tabular-nums. Единственная тёмная секция страницы. */
export function MetersHero({
  eyebrow,
  title,
  description,
  stats,
  loading,
  aside,
}: {
  eyebrow: string
  title: ReactNode
  description?: ReactNode
  stats: HeroStat[]
  loading?: boolean
  aside?: ReactNode
}) {
  return (
    <Reveal trigger="mount">
      <HeroSurface className="overflow-hidden rounded-xl p-5 shadow-sm sm:p-6" aria-label={`Сводка: ${eyebrow}`}>
        <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0 space-y-2">
            <p className="text-xs font-semibold uppercase tracking-[0.22em] text-primary-foreground/70">{eyebrow}</p>
            <div className="text-xl font-semibold leading-tight sm:text-2xl">{title}</div>
            {description ? <p className="max-w-prose text-sm text-primary-foreground/75">{description}</p> : null}
          </div>
          {aside ? <div className="shrink-0">{aside}</div> : null}
        </div>
        <ul className="mt-5 grid grid-cols-2 gap-3 border-t border-primary-foreground/15 pt-4 lg:flex lg:flex-wrap lg:gap-x-10">
          {stats.map((stat) => {
            const body = (
              <>
                <span className="block text-xs text-primary-foreground/70">{stat.label}</span>
                <span className="block text-xl font-semibold tabular-nums sm:text-2xl lg:text-3xl">
                  {loading ? <Skeleton className="mt-1 h-8 w-20 bg-primary-foreground/15" /> : stat.value}
                </span>
                {stat.hint ? <span className="block text-xs text-primary-foreground/70">{stat.hint}</span> : null}
              </>
            )
            return (
              <li key={stat.label} className="min-h-11">
                {stat.onClick ? (
                  <button
                    type="button"
                    onClick={stat.onClick}
                    className="block min-h-11 w-full rounded-lg text-left outline-none focus-visible:ring-[3px] focus-visible:ring-primary-foreground/60"
                  >
                    {body}
                  </button>
                ) : stat.href ? (
                  <Link href={stat.href} className="block min-h-11 rounded-lg outline-none focus-visible:ring-[3px] focus-visible:ring-primary-foreground/60">
                    {body}
                  </Link>
                ) : (
                  body
                )}
              </li>
            )
          })}
        </ul>
      </HeroSurface>
    </Reveal>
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
