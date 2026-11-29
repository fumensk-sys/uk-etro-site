"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { DeleteEntityButton } from "@/components/admin/delete-entity-button"
import { notifyInquiriesChanged } from "@/components/inquiries/use-inquiry-count"
import { INQUIRY_STATUSES, INQUIRY_STATUS_LABELS, LEAD_SOURCES, LEAD_SOURCE_LABELS } from "@/lib/inquiries/labels"
import { cn } from "@/lib/utils"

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
  const [role, setRole] = useState("")
  const [newCount, setNewCount] = useState(0)
  const [unassignedCount, setUnassignedCount] = useState(0)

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

  /** Сводка неразобранного: новые обращения и из них без ответственного. */
  const loadSummary = useCallback(async () => {
    try {
      const [all, unassigned] = await Promise.all([
        fetch("/api/inquiries?status=NEW&pageSize=1", { credentials: "include", cache: "no-store" }),
        fetch("/api/inquiries?status=NEW&assignee=none&pageSize=1", { credentials: "include", cache: "no-store" }),
      ])
      const total = (await all.json().catch(() => ({}))) as { total?: number }
      const withoutOwner = (await unassigned.json().catch(() => ({}))) as { total?: number }
      if (all.ok) setNewCount(total.total ?? 0)
      if (unassigned.ok) setUnassignedCount(withoutOwner.total ?? 0)
    } catch {
      // Сводка — вспомогательная: список остаётся рабочим.
    }
  }, [])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- список загружается при смене фильтров
    void load()
  }, [load])

  useEffect(() => {
    let active = true
    void (async () => {
      try {
        const response = await fetch("/api/users/me", { credentials: "include", cache: "no-store" })
        if (!response.ok) return
        const data = (await response.json()) as { user?: { role?: string }; role?: string }
        const current = data.user?.role ?? data.role ?? ""
        if (active) setRole(current)
      } catch {
        // роль не критична: кнопка удаления просто не показывается
      }
    })()
    // eslint-disable-next-line react-hooks/set-state-in-effect -- сводка загружается при открытии
    void loadSummary()
    return () => {
      active = false
    }
  }, [loadSummary])

  function reloadAfterDelete(deletedId: string) {
    setItems((current) => current.filter((item) => item.id !== deletedId))
    setTotal((current) => Math.max(0, current - 1))
    void load()
    void loadSummary()
    notifyInquiriesChanged()
  }

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Обращения</h1>
          <p className="text-sm text-muted-foreground">Обращения с сайта, заявки на аренду и формы контактов.</p>
        </div>
        <Link href="/admin/services" className="text-sm text-primary">
          Услуги витрины
        </Link>
      </div>

      <section
        aria-label="Неразобранные обращения"
        className={cn(
          "flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3",
          newCount > 0 ? "border-warning/30 bg-warning/5" : "border-border bg-card",
        )}
      >
        <p className="min-w-0 text-sm">
          Необработанных обращений:{" "}
          <span className="font-semibold tabular-nums" data-testid="new-inquiries-count">
            {newCount}
          </span>
          <span className="text-muted-foreground">
            {" "}
            (из них без ответственного: <span className="tabular-nums">{unassignedCount}</span>)
          </span>
        </p>
        <Button
          type="button"
          variant={status === "NEW" ? "default" : "outline"}
          aria-pressed={status === "NEW"}
          onClick={() => {
            setPage(1)
            setStatus((current) => (current === "NEW" ? "" : "NEW"))
          }}
        >
          Только новые
        </Button>
      </section>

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
        {items.map((item) => {
          const isNew = item.status === "NEW"
          return (
            <li
              key={item.id}
              className={cn(
                "overflow-hidden rounded-xl border border-border",
                isNew && "border-l-4 border-l-warning bg-warning/5",
              )}
              data-testid={isNew ? "inquiry-card-new" : undefined}
            >
              <Link
                href={`/admin/inquiries/${item.id}`}
                className="block px-4 py-3 transition-colors hover:bg-muted/50"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-medium">
                    {item.numberLabel} · {item.serviceTitle || item.sourceLabel}
                  </p>
                  {isNew ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-warning px-2.5 py-0.5 text-xs font-medium text-white">
                      <span aria-hidden="true" className="size-1.5 rounded-full bg-white/80" />
                      {item.statusLabel}
                    </span>
                  ) : (
                    <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs">{item.statusLabel}</span>
                  )}
                </div>
                <p className="mt-1 text-sm text-muted-foreground">
                  {[item.organization, item.name, item.phone].filter(Boolean).join(" · ")}
                </p>
                <p className="mt-1 text-sm text-muted-foreground">
                  {item.sourceLabel} · {new Date(item.createdAt).toLocaleString("ru-RU")} ·{" "}
                  {item.assignee ? (
                    `ответственный: ${item.assignee.name}`
                  ) : (
                    <span className="font-medium text-warning">Без ответственного</span>
                  )}
                </p>
              </Link>
              {role === "ADMIN" ? (
                <div className="flex justify-end border-t border-border/60 px-4 py-2">
                  <DeleteEntityButton
                    endpoint={`/api/inquiries/${item.id}`}
                    entityLabel={`Обращение ${item.numberLabel}`}
                    triggerLabel="Удалить"
                    data-testid={`inquiry-delete-${item.id}`}
                    onDeleted={() => reloadAfterDelete(item.id)}
                  />
                </div>
              ) : null}
            </li>
          )
        })}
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
