"use client"

/**
 * Внутренняя лента уведомлений (ТЗ 3.3.1, 3.3.5) поверх `/api/notifications`.
 * Работает без push и почты; отметка «прочитано» отделена от доставки каналу.
 */
import { useEffect, useState } from "react"
import Link from "next/link"
import {
  Bell,
  CheckCheck,
  ChevronRight,
  ClipboardList,
  FileText,
  Gauge,
  Inbox,
  MailWarning,
  MapPin,
  MessageSquareText,
  RotateCw,
  Settings,
  TriangleAlert,
  Wrench,
  type LucideIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { SlidingTabs, StaggerList } from "@/components/ui/motion"
import { cn } from "@/lib/utils"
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

type Filter = "all" | "unread" | "read"

const PAGE_SIZE = 20
/** API не умеет фильтр «прочитанные»: берём максимальную страницу и отбираем на клиенте. */
const READ_PAGE_SIZE = 100
const TIME_ZONE = "Asia/Novosibirsk"

const FILTER_TABS = [
  { id: "all", label: "Все" },
  { id: "unread", label: "Непрочитанные" },
  { id: "read", label: "Прочитанные" },
]

const timeFormat = new Intl.DateTimeFormat("ru-RU", { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit" })
const dayKeyFormat = new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" })
const dayTitleFormat = new Intl.DateTimeFormat("ru-RU", { timeZone: TIME_ZONE, day: "numeric", month: "long", weekday: "long" })
const dayTitleYearFormat = new Intl.DateTimeFormat("ru-RU", { timeZone: TIME_ZONE, day: "numeric", month: "long", year: "numeric" })

type Kind = { label: string; action: string; icon: LucideIcon }

const KINDS = {
  request: { label: "Заявка", action: "Открыть заявку", icon: Wrench },
  task: { label: "Задание", action: "Открыть задание", icon: ClipboardList },
  deadline: { label: "Срок исполнения", action: "Открыть заявку", icon: TriangleAlert },
  document: { label: "Документ", action: "Открыть документы", icon: FileText },
  meters: { label: "Показания", action: "Открыть показания", icon: Gauge },
  lead: { label: "Обращение", action: "Открыть обращение", icon: MessageSquareText },
  premise: { label: "Помещение", action: "Открыть помещение", icon: MapPin },
  system: { label: "Почта", action: "Открыть переписку", icon: MailWarning },
  other: { label: "Уведомление", action: "Открыть", icon: Bell },
} satisfies Record<string, Kind>

/** Объект, к которому относится уведомление, по типу события и ссылке из API. */
function kindOf(item: FeedItem): Kind {
  if (item.link?.startsWith("/employee")) return KINDS.task
  if (/^request\.(deadlineApproaching|overdue|unaccepted)$/.test(item.type)) return KINDS.deadline
  const group = item.type.split(".")[0]
  switch (group) {
    case "request":
      return KINDS.request
    case "document":
      return KINDS.document
    case "meters":
      return KINDS.meters
    case "lead":
      return KINDS.lead
    case "premise":
      return KINDS.premise
    case "connector":
      return KINDS.system
    default:
      return KINDS.other
  }
}

function dayTitle(key: string, sample: Date, todayKey: string, yesterdayKey: string) {
  if (key === todayKey) return "Сегодня"
  if (key === yesterdayKey) return "Вчера"
  const sameYear = key.slice(0, 4) === todayKey.slice(0, 4)
  return (sameYear ? dayTitleFormat : dayTitleYearFormat).format(sample)
}

function groupByDay(items: FeedItem[]) {
  const now = new Date()
  const todayKey = dayKeyFormat.format(now)
  const yesterdayKey = dayKeyFormat.format(new Date(now.getTime() - 24 * 3_600_000))
  const groups: { key: string; title: string; items: FeedItem[] }[] = []
  for (const item of items) {
    const created = new Date(item.createdAt)
    const key = dayKeyFormat.format(created)
    const last = groups[groups.length - 1]
    if (last && last.key === key) last.items.push(item)
    else groups.push({ key, title: dayTitle(key, created, todayKey, yesterdayKey), items: [item] })
  }
  return groups
}

async function readError(response: Response, fallback: string) {
  const data = (await response.json().catch(() => ({}))) as { error?: string }
  return typeof data.error === "string" && data.error !== "FEATURE_DISABLED" ? data.error : fallback
}

function FeedSkeleton() {
  return (
    <div className="space-y-3" role="status" aria-busy="true" aria-label="Загружаем уведомления">
      <Skeleton variant="shimmer" className="h-5 w-24" />
      {[0, 1, 2].map((row) => (
        <Skeleton key={row} variant="shimmer" className="h-32 w-full rounded-xl" />
      ))}
    </div>
  )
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
    const pageSize = filter === "read" ? READ_PAGE_SIZE : PAGE_SIZE
    const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize), filter: filter === "unread" ? "unread" : "all" })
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

  function changeFilter(next: string) {
    if (next !== filter || page !== 1) reload({ filter: next as Filter, page: 1 })
  }

  const pageSize = filter === "read" ? READ_PAGE_SIZE : PAGE_SIZE
  const items = (data?.items ?? []).filter((item) => (filter === "read" ? item.read : true))
  const groups = groupByDay(items)
  const pages = data ? Math.max(1, Math.ceil(data.total / (data.pageSize || pageSize))) : 1
  const unreadCount = data?.unreadCount ?? 0
  const failedWithoutData = Boolean(errorMessage) && !data

  return (
    <section className="mx-auto max-w-3xl space-y-6" aria-labelledby="notifications-title">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <p className="eyebrow">Лента событий</p>
          <h1 id="notifications-title" className="text-2xl font-semibold tracking-tight">
            Уведомления
          </h1>
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {!data ? (
              "\u00a0"
            ) : unreadCount > 0 ? (
              <>
                Непрочитанных: <span className="font-semibold tabular-nums text-foreground">{unreadCount}</span>
              </>
            ) : (
              "Все уведомления прочитаны"
            )}
          </p>
        </div>
        {rulesHref && (
          <Button asChild variant="outline" className="min-h-11">
            <Link href={rulesHref}>
              <Settings aria-hidden="true" />
              Правила уведомлений
            </Link>
          </Button>
        )}
      </div>

      <PushSettings />

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <SlidingTabs
          items={FILTER_TABS}
          activeId={filter}
          onSelect={changeFilter}
          className="-mx-1 px-1 pb-1"
        />
        <Button
          variant="outline"
          size="lg"
          className="w-full sm:w-auto"
          disabled={saving || unreadCount === 0}
          onClick={() => void markRead({ all: true })}
        >
          <CheckCheck aria-hidden="true" />
          Прочитать все
        </Button>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-xl border border-destructive/40 border-l-4 border-l-destructive bg-destructive/5 p-4 text-sm sm:flex-row sm:items-center sm:justify-between"
        >
          <p className="flex items-start gap-2 text-destructive">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>{errorMessage}</span>
          </p>
          <Button variant="outline" size="lg" className="w-full sm:w-auto" onClick={() => reload()}>
            <RotateCw aria-hidden="true" />
            Повторить
          </Button>
        </div>
      )}

      {loading && !data ? (
        <FeedSkeleton />
      ) : failedWithoutData ? null : items.length === 0 ? (
        <Empty className="border bg-card">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Inbox aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>
              {filter === "unread" ? "Непрочитанных уведомлений нет" : filter === "read" ? "Прочитанных уведомлений нет" : "Уведомлений пока нет"}
            </EmptyTitle>
            <EmptyDescription>
              {filter === "all"
                ? "Здесь появятся события по заявкам, документам и показаниям счётчиков."
                : "Переключитесь на все уведомления, чтобы увидеть полную ленту."}
            </EmptyDescription>
          </EmptyHeader>
          {filter !== "all" && (
            <EmptyContent>
              <Button variant="outline" size="lg" onClick={() => changeFilter("all")}>
                Показать все уведомления
              </Button>
            </EmptyContent>
          )}
        </Empty>
      ) : (
        <div className="space-y-6">
          {groups.map((group) => (
            <div key={group.key} className="space-y-3">
              <h2 className="text-sm font-semibold text-muted-foreground tabular-nums first-letter:uppercase">{group.title}</h2>
              <StaggerList as="ul" className="space-y-3">
                {group.items.map((item) => {
                  const kind = kindOf(item)
                  const KindIcon = kind.icon
                  return (
                    <li
                      key={item.id}
                      data-read={item.read ? "true" : "false"}
                      className={cn(
                        "rounded-xl border border-l-4 p-4 shadow-sm",
                        item.read ? "border-l-border bg-card/70" : "border-l-info bg-card",
                      )}
                    >
                      <div className="flex flex-col gap-3">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          {!item.read && (
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#e6eef3] px-2.5 py-0.5 font-semibold text-[#2f5a75] before:size-1.5 before:rounded-full before:bg-current">
                              Новое
                            </span>
                          )}
                          <span className="inline-flex items-center gap-1.5 rounded-full border bg-background px-2.5 py-0.5 font-medium text-muted-foreground">
                            <KindIcon className="size-3.5" aria-hidden="true" />
                            {kind.label}
                          </span>
                          <time dateTime={item.createdAt} className="ml-auto tabular-nums text-muted-foreground">
                            {timeFormat.format(new Date(item.createdAt))}
                          </time>
                        </div>
                        <div className="min-w-0 space-y-1">
                          <p className={cn("break-words text-base", item.read ? "font-medium" : "font-semibold")}>{item.title}</p>
                          <p className="whitespace-pre-line break-words text-sm text-muted-foreground">{item.body}</p>
                        </div>
                        {(item.link || !item.read) && (
                          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                            {item.link && (
                              <Button asChild variant={item.read ? "outline" : "default"} className="min-h-11">
                                <Link href={item.link} onClick={() => !item.read && void markRead({ ids: [item.id] })}>
                                  {kind.action}
                                  <ChevronRight aria-hidden="true" />
                                </Link>
                              </Button>
                            )}
                            {!item.read && (
                              <Button variant="outline" className="min-h-11" disabled={saving} onClick={() => void markRead({ ids: [item.id] })}>
                                Отметить прочитанным
                              </Button>
                            )}
                          </div>
                        )}
                      </div>
                    </li>
                  )
                })}
              </StaggerList>
            </div>
          ))}
        </div>
      )}

      {filter === "read" && data && data.total > READ_PAGE_SIZE && (
        <p className="text-xs text-muted-foreground">Прочитанные отбираются из каждых {READ_PAGE_SIZE} уведомлений; листайте страницы, чтобы увидеть остальные.</p>
      )}

      {pages > 1 && (
        <nav className="flex items-center justify-center gap-3" aria-label="Страницы уведомлений">
          <Button variant="outline" size="lg" disabled={page <= 1 || loading} onClick={() => reload({ page: page - 1 })}>
            Назад
          </Button>
          <span className="text-sm tabular-nums text-muted-foreground">
            {page} из {pages}
          </span>
          <Button variant="outline" size="lg" disabled={page >= pages || loading} onClick={() => reload({ page: page + 1 })}>
            Вперёд
          </Button>
        </nav>
      )}
    </section>
  )
}
