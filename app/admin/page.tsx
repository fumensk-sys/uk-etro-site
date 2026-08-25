"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import type { AdminOverview } from "@/lib/admin-overview"

const tiles: Array<{ key: keyof AdminOverview; label: string; href: string }> = [
  { key: "newRequests", label: "Новые заявки", href: "/admin/requests" },
  { key: "inProgress", label: "В работе", href: "/admin/requests" },
  { key: "overdue", label: "Просроченные", href: "/admin/requests" },
  { key: "slaPercent", label: "SLA, %", href: "/admin/reports" },
  { key: "documents", label: "Документы", href: "/admin/contracts" },
  { key: "freePremises", label: "Свободно", href: "/admin/properties" },
  { key: "occupiedPremises", label: "Занято", href: "/admin/properties" },
  { key: "averageRating", label: "Средняя оценка", href: "/admin/reports" },
]

export default function AdminDashboardPage() {
  const [overview, setOverview] = useState<AdminOverview | null>(null)
  const [errorMessage, setErrorMessage] = useState("")

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch
    void (async () => {
      const response = await fetch("/api/admin/overview", { credentials: "include", cache: "no-store" })
      const data = (await response.json().catch(() => ({}))) as { overview?: AdminOverview; error?: string }
      if (!response.ok) {
        setErrorMessage(data.error || "Не удалось загрузить сводку.")
        return
      }
      setOverview(data.overview ?? null)
    })()
  }, [])

  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-display text-3xl text-foreground">Сводка</h1>
        <p className="mt-1 text-muted-foreground">Живые агрегаты базы. Ноль — это ноль.</p>
      </div>
      {errorMessage ? <p className="text-sm text-destructive">{errorMessage}</p> : null}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {tiles.map((tile) => (
          <Link key={tile.key} href={tile.href} className="rounded-2xl border border-border p-5 hover:bg-muted/40">
            <p className="text-sm text-muted-foreground">{tile.label}</p>
            <p className="mt-2 font-display text-3xl text-foreground">
              {overview ? overview[tile.key] : "—"}
            </p>
          </Link>
        ))}
      </div>
    </div>
  )
}
