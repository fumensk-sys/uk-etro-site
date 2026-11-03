"use client"

/**
 * Внутренняя лента уведомлений (ТЗ 3.3.1, 3.3.5) поверх `/api/notifications`.
 * Работает без push и почты; отметка «прочитано» отделена от доставки каналу.
 */
import { useEffect, useState } from "react"
import Link from "next/link"
import { Bell, Settings } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { EmptyState } from "@/components/EmptyState"
import { notifyUnreadCountChanged } from "./unread-count-events"
import { PushSettings } from "./push-settings"

type FeedItem = {
  id: string
  type: string
  title: string
  body: string
  link: string | null
  createdAt: string
  readAt: string | null
  read: boolean
}

type FeedResponse = {
  items: FeedItem[]
  total: number
  page: number
  pageSize: number
  unreadCount: number
}

type Filter = "all" | "unread"

const PAGE_SIZE = 20

const dateFormat = new Intl.DateTimeFormat("ru-RU", {
  timeZone: "Asia/Novosibirsk",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
})

async function readError(response: Response, fallback: string) {
  const data = (await response.json().catch(() => ({}))) as { error?: string }
  return typeof data.error === "string" && data.error !== "FEATURE_DISABLED" ? data.error : fallback
}

/** `rulesHref` — вход в редактор правил; страница передаёт его только администратору. */
export function NotificationFeed({ rulesHref }: { rulesHref?: string }) {
  const [filter, setFilter] = useState<Filter>("all")
  const [page, setPage] = useState(1)
  const [data, setData] = useState<FeedResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [errorMessage, setErrorMessage] = useState("")
  const [saving, setSaving] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    let active = true
    const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE), filter })
    async function load() {
      try {
        const response = await fetch(`/api/notifications?${params}`, { credentials: "include", cache: "no-store" })
        if (!active) return
        if (!response.ok) {
          setErrorMessage(await readError(response, "Не удалось загрузить уведомления."))
          return
        }
        const body = (await response.json()) as FeedResponse
        if (!active) return
        setData(body)
        notifyUnreadCountChanged(body.unreadCount)
      } catch {
        if (active) setErrorMessage("Нет связи с сервером. Повторите попытку позже.")
      } finally {
        if (active) setLoading(false)
      }
    }
    void load()
    return () => {
      active = false
    }
  }, [filter, page, reloadKey])

  /** Перезагрузка вызывается из обработчиков событий, а не из эффекта. */
  function reload(next: { filter?: Filter; page?: number } = {}) {
    setLoading(true)
    setErrorMessage("")
    if (next.filter !== undefined) setFilter(next.filter)
    if (next.page !== undefined) setPage(next.page)
    if (next.filter === undefined && next.page === undefined) setReloadKey((key) => key + 1)
  }

  async function markRead(target: { ids: string[] } | { all: true }) {
    setSaving(true)
    setErrorMessage("")
    try {
      const response = await fetch("/api/notifications/read", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(target),
      })
      if (!response.ok) {
        setErrorMessage(await readError(response, "Не удалось отметить уведомления."))
        return
      }
      reload()
    } catch {
      setErrorMessage("Нет связи с сервером. Повторите попытку позже.")
    } finally {
      setSaving(false)
    }
  }

  function changeFilter(next: Filter) {
    if (next !== filter || page !== 1) reload({ filter: next, page: 1 })
  }

  const items = data?.items ?? []
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1
  const unreadCount = data?.unreadCount ?? 0

  return (
    <section className="space-y-4" aria-labelledby="notifications-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 id="notifications-title" className="text-2xl font-semibold">
            Уведомления
          </h1>
          <p className="text-sm text-muted-foreground">
            {unreadCount > 0 ? `Непрочитанных: ${unreadCount}` : "Все уведомления прочитаны"}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant={filter === "all" ? "default" : "outline"} size="sm" onClick={() => changeFilter("all")}>
            Все
          </Button>
          <Button variant={filter === "unread" ? "default" : "outline"} size="sm" onClick={() => changeFilter("unread")}>
            Непрочитанные
          </Button>
          <Button variant="outline" size="sm" disabled={saving || unreadCount === 0} onClick={() => void markRead({ all: true })}>
            Отметить все прочитанными
          </Button>
          {rulesHref && (
            <Button asChild variant="ghost" size="sm">
              <Link href={rulesHref}>
                <Settings aria-hidden="true" />
                Правила уведомлений
              </Link>
            </Button>
          )}
        </div>
      </div>

      <PushSettings />

      {errorMessage && (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          {errorMessage}
        </p>
      )}

      {loading && !data ? (
        <p className="text-sm text-muted-foreground">Загрузка…</p>
      ) : items.length === 0 ? (
        <EmptyState
          icon={Bell}
          title={filter === "unread" ? "Непрочитанных уведомлений нет" : "Уведомлений пока нет"}
          description="Здесь появятся события по заявкам, документам и показаниям."
        />
      ) : (
        <ul className="divide-y rounded-xl border">
          {items.map((item) => (
            <li key={item.id} className={item.read ? "p-4" : "bg-primary/5 p-4"}>
              {/* На телефоне кнопки под текстом, иначе текст сжимается в узкую колонку. */}
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {!item.read && <Badge>Новое</Badge>}
                    <span className="font-medium">{item.title}</span>
                  </div>
                  <p className="whitespace-pre-line text-sm text-muted-foreground">{item.body}</p>
                  <p className="text-xs text-muted-foreground">
                    <time dateTime={item.createdAt}>{dateFormat.format(new Date(item.createdAt))}</time>
                  </p>
                </div>
                <div className="flex shrink-0 gap-2">
                  {item.link && (
                    <Button asChild size="sm" variant="outline">
                      <Link href={item.link} onClick={() => !item.read && void markRead({ ids: [item.id] })}>
                        Открыть
                      </Link>
                    </Button>
                  )}
                  {!item.read && (
                    <Button size="sm" variant="ghost" disabled={saving} onClick={() => void markRead({ ids: [item.id] })}>
                      Прочитано
                    </Button>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      {pages > 1 && (
        <nav className="flex items-center justify-center gap-3" aria-label="Страницы уведомлений">
          <Button size="sm" variant="outline" disabled={page <= 1 || loading} onClick={() => reload({ page: page - 1 })}>
            Назад
          </Button>
          <span className="text-sm text-muted-foreground">
            {page} из {pages}
          </span>
          <Button size="sm" variant="outline" disabled={page >= pages || loading} onClick={() => reload({ page: page + 1 })}>
            Вперёд
          </Button>
        </nav>
      )}
    </section>
  )
}
