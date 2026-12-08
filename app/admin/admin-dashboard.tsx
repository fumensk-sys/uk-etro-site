"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import type { AdminOverview } from "@/lib/admin-overview"
import { apiErrorText } from "@/lib/api-error-text"
import { PageHeader } from "@/components/ui/page-header"
import { Skeleton } from "@/components/ui/skeleton"
import { ADMIN_TILES } from "./admin-tiles"

// Склад и документы УК видит только администратор: остальным показываются цифры по их заявкам.
const COMPANY_ONLY = new Set<string>(["documents", "freePremises", "occupiedPremises"])

export function AdminDashboard({ linkHrefs }: { linkHrefs: readonly string[] }) {
  const [overview, setOverview] = useState<AdminOverview | null>(null)
  const [errorMessage, setErrorMessage] = useState("")
  const [ownScope, setOwnScope] = useState(false)

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch
    void (async () => {
      const response = await fetch("/api/admin/overview", { credentials: "include", cache: "no-store" })
      const data = (await response.json().catch(() => ({}))) as { overview?: AdminOverview; scope?: string; error?: string }
      if (!response.ok) {
        setErrorMessage(apiErrorText(data.error, "Не удалось загрузить сводку."))
        return
      }
      setOverview(data.overview ?? null)
      setOwnScope(data.scope === "own")
    })()
  }, [])

  return (
    <div className="space-y-8">
      <PageHeader
        title="Сводка"
        description={ownScope ? "Показатели по вашим заявкам на сегодня" : "Основные показатели на сегодня"}
      />
      {errorMessage ? <p className="text-sm text-destructive">{errorMessage}</p> : null}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {ADMIN_TILES.filter((tile) => !ownScope || !COMPANY_ONLY.has(tile.key)).map((tile) => {
          const body = (
            <>
              <p className="text-sm text-muted-foreground">{tile.label}</p>
              {overview ? (
                <p className="mt-2 font-display text-3xl tabular-nums text-foreground">{overview[tile.key]}</p>
              ) : errorMessage ? (
                <p className="mt-2 font-display text-3xl text-muted-foreground">—</p>
              ) : (
                <Skeleton variant="shimmer" className="skeleton-delayed mt-2 h-9 w-16" />
              )}
            </>
          )
          // Раздел, который роль открыть не может, — плитка без ссылки (иначе 404).
          return linkHrefs.includes(tile.href) ? (
            <Link key={tile.key} href={tile.href} className="rounded-2xl border border-border p-5 hover:bg-muted/40">
              {body}
            </Link>
          ) : (
            <div key={tile.key} className="rounded-2xl border border-border p-5">
              {body}
            </div>
          )
        })}
      </div>
    </div>
  )
}
