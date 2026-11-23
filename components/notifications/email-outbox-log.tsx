"use client"

import { useCallback, useEffect, useState } from "react"
import { Mail, RotateCw, SearchX } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { cn } from "@/lib/utils"

/** Статусы EmailOutbox (prisma/schema.prisma, enum EmailOutboxStatus). */
const STATUSES = [
  { value: "", label: "Все статусы" },
  { value: "FAILED", label: "Ошибка отправки" },
  { value: "PENDING", label: "В очереди" },
  { value: "SENDING", label: "Отправляется" },
  { value: "SENT", label: "Отправлено" },
  { value: "SKIPPED", label: "Пропущено" },
  { value: "EXPIRED", label: "Просрочено" },
] as const

const STATUS_LABELS: Record<string, string> = Object.fromEntries(STATUSES.filter((item) => item.value).map((item) => [item.value, item.label]))

const STATUS_CLASSES: Record<string, string> = {
  FAILED: "border-destructive/30 bg-destructive/10 text-destructive",
  PENDING: "border-info/30 bg-info/10 text-info",
  SENDING: "border-info/30 bg-info/10 text-info",
  SENT: "border-success/30 bg-success/10 text-success",
  SKIPPED: "border-border bg-muted text-muted-foreground",
  EXPIRED: "border-border bg-muted text-muted-foreground",
}

const PAGE_SIZE = 20

type OutboxItem = {
  id: string
  to: string
  subject: string
  status: string
  attempts: number
  lastError: string | null
  createdAt: string
  sentAt: string | null
  nextAttemptAt: string
}

type Page = { items: OutboxItem[]; total: number; page: number; pageSize: number }

const dateTime = new Intl.DateTimeFormat("ru-RU", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Asia/Novosibirsk",
})

function formatDateTime(value: string | null) {
  if (!value) return "—"
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? "—" : dateTime.format(date)
}

function StatusBadge({ status }: { status: string }) {
  return (
    <span className={cn("inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold", STATUS_CLASSES[status] ?? "border-border bg-muted text-muted-foreground")}>
      {STATUS_LABELS[status] ?? status}
    </span>
  )
}

async function readError(response: Response): Promise<string> {
  const data = (await response.json().catch(() => ({}))) as { error?: string }
  if (response.status === 404) return "Журнал недоступен для вашей учётной записи."
  if (response.status === 429) return "Слишком много запросов. Подождите минуту."
  return typeof data.error === "string" ? data.error : "Не удалось загрузить журнал почтовой очереди."
}

/**
 * Журнал ошибок почтовой очереди `EmailOutbox` (ТЗ 3.3.6, п. 5.2 handoff): таблица с фильтром по
 * статусу, причиной отказа и повторной постановкой письма в очередь. Тело письма не показывается.
 */
export function EmailOutboxLog() {
  const [status, setStatus] = useState("")
  const [query, setQuery] = useState("")
  const [page, setPage] = useState(1)
  const [data, setData] = useState<Page | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [retrying, setRetrying] = useState("")
  const [attempt, setAttempt] = useState(0)

  const load = useCallback(
    async (nextPage = page) => {
      setLoading(true)
      const params = new URLSearchParams({ page: String(nextPage), pageSize: String(PAGE_SIZE) })
      if (status) params.set("status", status)
      if (query.trim()) params.set("q", query.trim())
      try {
        const response = await fetch(`/api/admin/email-outbox?${params}`, { credentials: "include", cache: "no-store" })
        if (!response.ok) {
          setError(await readError(response))
          return
        }
        const body = (await response.json()) as Page
        setError("")
        setData(body)
        setPage(body.page)
      } catch {
        setError("Нет связи с сервером. Повторите попытку позже.")
      } finally {
        setLoading(false)
      }
    },
    [page, status, query],
  )

  useEffect(() => {
    const timer = window.setTimeout(() => void load(1), 250)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- первая страница загружается при смене фильтров
  }, [status, query, attempt])

  async function retry(item: OutboxItem) {
    setRetrying(item.id)
    setNotice("")
    try {
      const response = await fetch(`/api/admin/email-outbox/${encodeURIComponent(item.id)}/retry`, {
        method: "POST",
        credentials: "include",
      })
      if (!response.ok) {
        setError(await readError(response))
        return
      }
      setError("")
      setNotice(`Письмо для ${item.to} возвращено в очередь: повторная отправка начнётся в ближайшем цикле.`)
      await load()
    } catch {
      setError("Нет связи с сервером. Повторите попытку позже.")
    } finally {
      setRetrying("")
    }
  }

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1

  return (
    <section aria-labelledby="email-log-title" className="space-y-4">
      <div className="space-y-1">
        <h2 id="email-log-title" className="flex items-center gap-2 text-lg font-semibold">
          <Mail className="size-5 text-primary" aria-hidden="true" />
          Журнал почтовой очереди
        </h2>
        <p className="text-sm text-muted-foreground">
          Получатель, тема, статус, число попыток, время и причина отказа каждого письма уведомлений. Тело письма здесь не
          показывается.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3 rounded-xl border bg-background/90 p-3 shadow-sm sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)_auto] sm:items-end">
        <div className="space-y-1.5">
          <Label htmlFor="email-log-status">Статус</Label>
          <select
            id="email-log-status"
            className="h-11 w-full rounded-lg border border-input bg-card px-3 text-base outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
            value={status}
            onChange={(event) => {
              setStatus(event.target.value)
              setPage(1)
            }}
          >
            {STATUSES.map((item) => (
              <option key={item.value || "all"} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="email-log-query">Получатель или тема</Label>
          <Input
            id="email-log-query"
            className="h-11"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setPage(1)
            }}
            placeholder="Например, домен или тема письма"
          />
        </div>
        <Button type="button" variant="outline" size="lg" disabled={loading} onClick={() => setAttempt((value) => value + 1)}>
          <RotateCw className={cn(loading && "animate-spin")} aria-hidden="true" />
          Обновить
        </Button>
      </div>

      {notice ? (
        <p className="rounded-lg border border-success/30 bg-success/5 px-4 py-3 text-sm" role="status">
          {notice}
        </p>
      ) : null}
      {error ? (
        <div className="flex flex-col gap-3 rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm sm:flex-row sm:items-center sm:justify-between" role="alert">
          <p className="text-destructive">{error}</p>
          <Button type="button" variant="outline" className="min-h-11" onClick={() => setAttempt((value) => value + 1)}>
            <RotateCw aria-hidden="true" />
            Повторить
          </Button>
        </div>
      ) : null}

      {data && data.items.length === 0 && !loading ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <SearchX aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>Писем по выбранным условиям нет</EmptyTitle>
            <EmptyDescription>Измените статус или строку поиска.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : null}

      {data && data.items.length > 0 ? (
        <>
          <p className="text-sm text-muted-foreground" role="status">
            Писем: <span className="font-semibold tabular-nums text-foreground">{data.total}</span>
          </p>
          <div className="hidden overflow-hidden rounded-xl border bg-card shadow-sm xl:block">
            <Table aria-label="Журнал почтовой очереди">
              <TableHeader>
                <TableRow>
                  <TableHead>Письмо</TableHead>
                  <TableHead>Статус</TableHead>
                  <TableHead className="text-right">Попытки</TableHead>
                  <TableHead>Последняя ошибка</TableHead>
                  <TableHead>Создано</TableHead>
                  <TableHead>Отправлено</TableHead>
                  <TableHead>
                    <span className="sr-only">Действия</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell className="max-w-72 whitespace-normal">
                      <span className="block break-words font-medium">{item.subject || "Без темы"}</span>
                      <span className="block break-all text-xs text-muted-foreground">{item.to}</span>
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={item.status} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{item.attempts}</TableCell>
                    <TableCell className="max-w-96 whitespace-normal text-sm text-muted-foreground">
                      {item.lastError ? item.lastError : "—"}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-sm tabular-nums text-muted-foreground">{formatDateTime(item.createdAt)}</TableCell>
                    <TableCell className="whitespace-nowrap text-sm tabular-nums text-muted-foreground">{formatDateTime(item.sentAt)}</TableCell>
                    <TableCell className="text-right">
                      {item.status === "FAILED" ? (
                        <Button type="button" variant="outline" className="min-h-11" disabled={retrying === item.id} onClick={() => void retry(item)}>
                          <RotateCw aria-hidden="true" />
                          {retrying === item.id ? "Возвращаю…" : "Повторить"}
                        </Button>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          <ul className="grid grid-cols-1 gap-3 xl:hidden">
            {data.items.map((item) => (
              <li key={item.id} className="space-y-2 rounded-xl border bg-card p-4 shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <p className="min-w-0 break-words font-medium">{item.subject || "Без темы"}</p>
                  <StatusBadge status={item.status} />
                </div>
                <p className="break-all text-sm text-muted-foreground">{item.to}</p>
                <p className="text-sm tabular-nums text-muted-foreground">
                  попыток: {item.attempts} · создано {formatDateTime(item.createdAt)}
                  {item.sentAt ? ` · отправлено ${formatDateTime(item.sentAt)}` : ""}
                </p>
                {item.lastError ? (
                  <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">{item.lastError}</p>
                ) : null}
                {item.status === "FAILED" ? (
                  <Button type="button" variant="outline" className="min-h-11 w-full" disabled={retrying === item.id} onClick={() => void retry(item)}>
                    <RotateCw aria-hidden="true" />
                    {retrying === item.id ? "Возвращаю…" : "Повторить"}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </>
      ) : null}

      {loading && !data ? <p className="text-sm text-muted-foreground">Загружаем журнал…</p> : null}

      {pages > 1 ? (
        <nav className="flex items-center justify-center gap-3" aria-label="Страницы журнала">
          <Button type="button" variant="outline" size="lg" disabled={page <= 1 || loading} onClick={() => void load(page - 1)}>
            Назад
          </Button>
          <span className="text-sm tabular-nums text-muted-foreground">
            {page} из {pages}
          </span>
          <Button type="button" variant="outline" size="lg" disabled={page >= pages || loading} onClick={() => void load(page + 1)}>
            Вперёд
          </Button>
        </nav>
      ) : null}
    </section>
  )
}
