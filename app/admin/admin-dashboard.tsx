"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import {
  AlarmClock,
  AlertTriangle,
  ArrowUpRight,
  DoorOpen,
  FileText,
  Gauge,
  Inbox,
  Lock,
  RefreshCw,
  Star,
  Wrench,
  type LucideIcon,
} from "lucide-react"
import type { AdminOverview } from "@/lib/admin-overview"
import { apiErrorText } from "@/lib/api-error-text"
import { Button } from "@/components/ui/button"
import { PageHeader } from "@/components/ui/page-header"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"
import { ADMIN_TILES } from "./admin-tiles"

// Склад и документы УК видит только администратор: остальным показываются цифры по их заявкам.
const COMPANY_ONLY = new Set<string>(["documents", "freePremises", "occupiedPremises"])

const TILE_META: Record<
  keyof AdminOverview,
  { icon: LucideIcon; iconClass: string; suffix?: string }
> = {
  newRequests: { icon: Inbox, iconClass: "bg-[#e6eef3] text-info" },
  inProgress: { icon: Wrench, iconClass: "bg-accent text-primary" },
  overdue: { icon: AlarmClock, iconClass: "bg-[#f8e8df] text-warning" },
  slaPercent: { icon: Gauge, iconClass: "bg-accent text-primary", suffix: "%" },
  documents: { icon: FileText, iconClass: "bg-secondary text-foreground" },
  freePremises: { icon: DoorOpen, iconClass: "bg-accent text-success" },
  occupiedPremises: { icon: Lock, iconClass: "bg-secondary text-muted-foreground" },
  averageRating: { icon: Star, iconClass: "bg-[#f4e9df] text-brass" },
}

export function AdminDashboard({ linkHrefs }: { linkHrefs: readonly string[] }) {
  const [overview, setOverview] = useState<AdminOverview | null>(null)
  const [errorMessage, setErrorMessage] = useState("")
  const [isLoading, setIsLoading] = useState(true)
  const [ownScope, setOwnScope] = useState(false)

  const loadOverview = useCallback(async () => {
    setIsLoading(true)
    setErrorMessage("")
    try {
      const response = await fetch("/api/admin/overview", {
        credentials: "include",
        cache: "no-store",
      })
      const data = (await response.json().catch(() => ({}))) as {
        overview?: AdminOverview
        scope?: string
        error?: string
      }
      if (!response.ok) {
        setErrorMessage(apiErrorText(data.error, "Не удалось загрузить сводку."))
        return
      }
      setOverview(data.overview ?? null)
      setOwnScope(data.scope === "own")
    } catch {
      setErrorMessage("Не удалось связаться с сервером. Проверьте соединение и повторите.")
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    const run = async () => {
      if (cancelled) return
      await loadOverview()
    }
    void run()
    return () => {
      cancelled = true
    }
  }, [loadOverview])

  return (
    <div className="space-y-6">
      <PageHeader
        title="Сводка"
        description={
          ownScope ? "Показатели по вашим заявкам на сегодня" : "Основные показатели на сегодня"
        }
      />

      {errorMessage ? (
        <div
          role="alert"
          className="surface-1 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-destructive/30 bg-[#f8e3e0]/60 px-5 py-4"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-destructive" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-foreground">Не удалось загрузить сводку</p>
              <p className="mt-0.5 text-sm text-muted-foreground">{errorMessage}</p>
            </div>
          </div>
          <Button
            type="button"
            variant="outline"
            onClick={() => void loadOverview()}
            disabled={isLoading}
            className="min-h-11 rounded-full"
          >
            <RefreshCw className={cn("h-4 w-4", isLoading && "animate-spin")} aria-hidden="true" />
            Повторить
          </Button>
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 @[740px]:grid-cols-4">
        {ADMIN_TILES.filter((tile) => !ownScope || !COMPANY_ONLY.has(tile.key)).map((tile) => {
          const meta = TILE_META[tile.key]
          const Icon = meta.icon
          const rawValue = overview ? overview[tile.key] : null
          const isOverdueAlert = tile.key === "overdue" && rawValue !== null && rawValue > 0
          const isLink = linkHrefs.includes(tile.href)

          const cardClass = cn(
            "surface-1 group flex min-h-[104px] flex-col justify-between rounded-xl border px-4 py-3.5 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
            isOverdueAlert
              ? "border-warning/45 bg-[#f8e8df]/75"
              : "border-border",
            isLink &&
              "transition-[transform,box-shadow,border-color] duration-150 hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md",
          )

          const body = (
            <>
              <div className="flex items-start justify-between gap-2">
                <span
                  className={cn(
                    "inline-flex size-8 shrink-0 items-center justify-center rounded-lg",
                    isOverdueAlert ? "bg-warning/15 text-warning" : meta.iconClass,
                  )}
                  aria-hidden="true"
                >
                  <Icon className="h-4 w-4" />
                </span>
                {isLink ? (
                  <ArrowUpRight
                    className="h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-primary"
                    aria-hidden="true"
                  />
                ) : null}
              </div>

              <div className="mt-2.5">
                <p
                  className={cn(
                    "text-sm font-medium leading-snug",
                    isOverdueAlert ? "text-warning" : "text-muted-foreground",
                  )}
                >
                  {tile.label}
                </p>
                {overview ? (
                  <div className="mt-1 flex items-baseline justify-between gap-2">
                    <p
                      className={cn(
                        "font-sans text-2xl font-semibold leading-none tracking-tight tabular-nums sm:text-[1.75rem]",
                        isOverdueAlert ? "text-warning" : "text-foreground",
                      )}
                    >
                      {overview[tile.key]}
                      {meta.suffix ? (
                        <span className="ml-0.5 text-base font-medium text-muted-foreground">
                          {meta.suffix}
                        </span>
                      ) : null}
                    </p>
                    {tile.key === "overdue" ? (
                      <span
                        className={cn(
                          "text-sm font-medium",
                          isOverdueAlert ? "text-warning" : "text-success",
                        )}
                      >
                        {isOverdueAlert ? "Требуют внимания" : "В срок"}
                      </span>
                    ) : null}
                  </div>
                ) : errorMessage ? (
                  <p className="font-sans text-2xl font-semibold leading-none text-muted-foreground">
                    —
                  </p>
                ) : (
                  <Skeleton variant="shimmer" className="skeleton-delayed mt-1 h-7 w-20" />
                )}
              </div>
            </>
          )

          // Раздел, который роль открыть не может, — плитка без ссылки (иначе 404).
          return isLink ? (
            <Link key={tile.key} href={tile.href} className={cardClass}>
              {body}
            </Link>
          ) : (
            <div key={tile.key} className={cardClass}>
              {body}
            </div>
          )
        })}
      </div>
    </div>
  )
}
