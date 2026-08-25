"use client"

import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"

type Lead = {
  id: string
  name: string
  phone: string
  email: string
  premiseId: string
  comment: string
  status: "NEW" | "PROCESSED"
  createdAt: string
}

export default function AdminLeadsPage() {
  const [leads, setLeads] = useState<Lead[]>([])
  const [errorMessage, setErrorMessage] = useState("")

  async function load() {
    const response = await fetch("/api/leads", { credentials: "include", cache: "no-store" })
    const data = (await response.json().catch(() => ({}))) as { leads?: Lead[]; error?: string }
    if (!response.ok) {
      setErrorMessage(data.error || "Не удалось загрузить заявки.")
      return
    }
    setLeads(data.leads ?? [])
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch
    void load()
  }, [])

  async function mark(id: string) {
    const response = await fetch(`/api/leads/${id}`, {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "PROCESSED" }),
    })
    if (!response.ok) {
      setErrorMessage("Недостаточно прав или заявка не найдена.")
      return
    }
    await load()
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl">Входящие заявки</h1>
          <p className="text-muted-foreground">Публичные заявки на аренду.</p>
        </div>
        <Button type="button" variant="outline" onClick={() => {
          void (async () => {
            const response = await fetch("/api/leads?format=csv", { credentials: "include" })
            const blob = await response.blob()
            const url = URL.createObjectURL(blob)
            const link = document.createElement("a")
            link.href = url
            link.download = "leads.csv"
            link.click()
            URL.revokeObjectURL(url)
          })()
        }}>Экспорт CSV</Button>
      </div>
      {errorMessage ? <p className="text-sm text-destructive">{errorMessage}</p> : null}
      <ul className="space-y-3">
        {leads.map((lead) => (
          <li key={lead.id} className="rounded-xl border border-border px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-medium">{lead.name} · {lead.phone}</p>
                <p className="text-sm text-muted-foreground">
                  {lead.email || "—"} · {lead.premiseId || "без объекта"} · {new Date(lead.createdAt).toLocaleString("ru-RU")} · {lead.status === "PROCESSED" ? "Обработано" : "Новая"}
                </p>
                {lead.comment ? <p className="mt-1 text-sm">{lead.comment}</p> : null}
              </div>
              {lead.status !== "PROCESSED" ? (
                <Button type="button" variant="outline" onClick={() => void mark(lead.id)}>В обработку</Button>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}
