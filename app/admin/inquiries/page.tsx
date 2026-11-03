"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { INQUIRY_STATUSES, INQUIRY_STATUS_LABELS, LEAD_SOURCES, LEAD_SOURCE_LABELS } from "@/lib/inquiries/labels"

type InquiryItem = {
  id: string
  numberLabel: string
  status: string
  statusLabel: string
  sourceLabel: string
  serviceTitle: string
  name: string
  organization: string
  phone: string
  objectAddress: string
  assignee: { id: string; name: string } | null
  createdAt: string
}

const PAGE_SIZE = 25

const selectClass = "h-10 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm sm:w-auto"

/** Обращения ТЗ 3.1.3: список с фильтрами; сотрудник видит только назначенные ему. */
export default function AdminInquiriesPage() {
  const [items, setItems] = useState<InquiryItem[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [status, setStatus] = useState("")
  const [source, setSource] = useState("")
  const [q, setQ] = useState("")
  const [query, setQuery] = useState("")
  const [loading, setLoading] = useState(true)
  const [errorMessage, setErrorMessage] = useState("")

  const load = useCallback(async () => {
    setLoading(true)
    const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) })
    if (status) params.set("status", status)
    if (source) params.set("source", source)
    if (query) params.set("q", query)
    const response = await fetch(`/api/inquiries?${params}`, { credentials: "include", cache: "no-store" })
    const data = (await response.json().catch(() => ({}))) as { items?: InquiryItem[]; total?: number; error?: string }
    setLoading(false)
    if (!response.ok) {
      setErrorMessage(data.error || "Не удалось загрузить обращения.")
      return
    }
    setErrorMessage("")
    setItems(data.items ?? [])
    setTotal(data.total ?? 0)
  }, [page, status, source, query])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- список загружается при смене фильтров
    void load()
  }, [load])

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Обращения</h1>
          <p className="text-sm text-muted-foreground">Обращения с сайта, лиды аренды и формы контактов.</p>
        </div>
        <Link href="/admin/services" className="text-sm text-primary">
          Услуги витрины
        </Link>
      </div>

      <form
        className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center"
        onSubmit={(event) => {
          event.preventDefault()
          setPage(1)
          setQuery(q.trim())
        }}
      >
        <select
          aria-label="Статус"
          className={selectClass}
          value={status}
          onChange={(event) => {
            setPage(1)
            setStatus(event.target.value)
          }}
        >
          <option value="">Все статусы</option>
          {INQUIRY_STATUSES.map((value) => (
            <option key={value} value={value}>
              {INQUIRY_STATUS_LABELS[value]}
            </option>
          ))}
        </select>
        <select
          aria-label="Источник"
          className={selectClass}
          value={source}
          onChange={(event) => {
            setPage(1)
            setSource(event.target.value)
          }}
        >
          <option value="">Все источники</option>
          {LEAD_SOURCES.map((value) => (
            <option key={value} value={value}>
              {LEAD_SOURCE_LABELS[value]}
            </option>
          ))}
        </select>
        <Input
          aria-label="Поиск"
          placeholder="Номер, имя, телефон, адрес"
          className="w-full min-w-0 sm:w-72"
          value={q}
          onChange={(event) => setQ(event.target.value)}
        />
        <Button type="submit" variant="outline" className="w-full sm:w-auto">
          Найти
        </Button>
      </form>

      {errorMessage ? <p className="text-sm text-destructive">{errorMessage}</p> : null}
      {!loading && !errorMessage && items.length === 0 ? (
        <p className="text-sm text-muted-foreground">Обращений нет.</p>
      ) : null}

      <ul className="space-y-3">
        {items.map((item) => (
          <li key={item.id}>
            <Link
              href={`/admin/inquiries/${item.id}`}
              className="block rounded-xl border border-border px-4 py-3 transition-colors hover:bg-muted/50"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-medium">
                  {item.numberLabel} · {item.serviceTitle || item.sourceLabel}
                </p>
                <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs">{item.statusLabel}</span>
              </div>
              <p className="mt-1 text-sm text-muted-foreground">
                {[item.organization, item.name, item.phone].filter(Boolean).join(" · ")}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                {item.sourceLabel} · {new Date(item.createdAt).toLocaleString("ru-RU")} ·{" "}
                {item.assignee ? `ответственный: ${item.assignee.name}` : "без ответственного"}
              </p>
            </Link>
          </li>
        ))}
      </ul>

      {pages > 1 ? (
        <div className="flex items-center gap-3">
          <Button type="button" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            Назад
          </Button>
          <span className="text-sm text-muted-foreground">
            {page} из {pages}
          </span>
          <Button type="button" variant="outline" disabled={page >= pages} onClick={() => setPage(page + 1)}>
            Дальше
          </Button>
        </div>
      ) : null}
    </div>
  )
}
