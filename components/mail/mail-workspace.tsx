"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Building2, ChevronLeft, ChevronRight, Inbox, Keyboard, Mail, Paperclip, RefreshCw, Search, Wrench, X } from "lucide-react"
import { requestJson } from "@/components/meters/http"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { SlidingTabs, StaggerList } from "@/components/ui/motion"
import { Skeleton } from "@/components/ui/skeleton"
import { isEditableEventTarget } from "@/lib/mail/publish-guard"
import { cn } from "@/lib/utils"
import { ShortcutsHelpDialog } from "./mail-dialogs"
import { MessageCard, type MailHotkeyCommand } from "./message-card"
import { DirectionBadge, MailboxBadge, TriagePill } from "./mail-parts"
import { formatDateTime, groupThreads, senderName, staffFullName, type MailDirection, type MailListItem } from "./mail-shared"
import { notifyMailQueueChanged } from "./use-mail-queue-count"

const PAGE_SIZE = 20

type ListState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; items: MailListItem[]; total: number }

export type MailScope = { kind: "counterparty"; counterpartyId: string } | { kind: "queue" }

const DIRECTION_FILTERS: Array<{ id: "" | MailDirection; label: string }> = [
  { id: "", label: "Все" },
  { id: "INBOUND", label: "Входящие" },
  { id: "OUTBOUND", label: "Исходящие" },
  { id: "INTERNAL", label: "Внутри УК" },
]

const QUEUE_FILTERS = [
  { id: "queue", label: "Вся очередь" },
  { id: "AMBIGUOUS", label: "Неоднозначные" },
  { id: "UNMATCHED", label: "Без привязки" },
  { id: "internal_staff", label: "Внутренние УК" },
]

const MAILBOX_FILTERS = [
  { id: "", key: "all", label: "Все ящики", title: "Показать письма по всем ящикам УК" },
  { id: "arenda@uketro.ru", key: "arenda", label: "Аренда", title: "Отдел аренды УК (arenda@uketro.ru)" },
  { id: "uk_zayavka@uketro.ru", key: "zayavka", label: "Заявки", title: "Приём заявок УК (uk_zayavka@uketro.ru)" },
] as const

/** Список писем и карточка письма: общий для вкладки «Переписка» контрагента и очереди ручного разбора. */
export function MailWorkspace({
  scope,
  initialMessageId = null,
  canDelete = false,
  canCreateTenantAccount = false,
}: {
  scope: MailScope
  initialMessageId?: string | null
  /** Полное удаление письма: только ADMIN (права проверяет сервер). */
  canDelete?: boolean
  /** Создание учётной записи арендатора из диалога публикации: только ADMIN. */
  canCreateTenantAccount?: boolean
}) {
  const queue = scope.kind === "queue"
  const [draftQ, setDraftQ] = useState("")
  const [q, setQ] = useState("")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [direction, setDirection] = useState<"" | MailDirection>("")
  const [triage, setTriage] = useState("queue")
  const [mailbox, setMailbox] = useState("")
  const [page, setPage] = useState(1)
  const [nonce, setNonce] = useState(0)
  const [state, setState] = useState<ListState>({ status: "loading" })
  const [refreshing, setRefreshing] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(initialMessageId)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [hotkeyCommand, setHotkeyCommand] = useState<MailHotkeyCommand | null>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const seqRef = useRef(0)

  const query = useMemo(() => {
    const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) })
    if (scope.kind === "counterparty") params.set("counterpartyId", scope.counterpartyId)
    else params.set("triage", triage)
    if (q) params.set("q", q)
    if (from) params.set("from", from)
    if (to) params.set("to", to)
    if (direction) params.set("direction", direction)
    if (mailbox) params.set("mailbox", mailbox)
    return params.toString()
  }, [scope, page, q, from, to, direction, triage, mailbox])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const result = await requestJson<{ items?: MailListItem[]; total?: number }>(`/api/mail/messages?${query}`)
      if (cancelled) return
      setRefreshing(false)
      setState(
        result.ok
          ? { status: "ready", items: result.data.items ?? [], total: result.data.total ?? 0 }
          : { status: "error", message: result.error },
      )
    })()
    return () => {
      cancelled = true
    }
  }, [query, nonce])

  useEffect(() => {
    // На телефоне карточка заменяет список: показываем её с начала, а не с места, где нажали строку.
    if (selectedId && window.matchMedia("(max-width: 1023px)").matches) {
      document.getElementById("mail-detail")?.scrollIntoView({ block: "start" })
    }
  }, [selectedId])

  const reload = useCallback(() => {
    setRefreshing(true)
    setNonce((value) => value + 1)
  }, [])

  const filtersActive = Boolean(q || from || to || direction || mailbox)
  const totalPages = state.status === "ready" ? Math.max(1, Math.ceil(state.total / PAGE_SIZE)) : 1

  function resetFilters() {
    setDraftQ("")
    setQ("")
    setFrom("")
    setTo("")
    setDirection("")
    setMailbox("")
    setPage(1)
  }

  const groups = useMemo(() => (state.status === "ready" && !queue ? groupThreads(state.items) : []), [state, queue])
  const orderedIds = useMemo(() => {
    if (state.status !== "ready") return []
    return queue ? state.items.map((item) => item.id) : groups.flatMap((group) => group.items.map((item) => item.id))
  }, [state, queue, groups])

  // Горячие клавиши очереди разбора: J/K, 1/2/3, /, D, M, N, P, ? — молчат в полях ввода и открытых диалогах.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.ctrlKey || event.metaKey || event.altKey) return
      if (isEditableEventTarget(event.target)) return

      const dialogOpen = Boolean(document.querySelector('[role="dialog"]'))
      const isHelpKey = event.key === "?" || (event.code === "Slash" && event.shiftKey)
      if (isHelpKey) {
        if (dialogOpen && !shortcutsOpen) return
        event.preventDefault()
        setShortcutsOpen((value) => !value)
        return
      }
      if (dialogOpen) return

      if (event.code === "Slash" && !event.shiftKey) {
        event.preventDefault()
        searchInputRef.current?.focus()
        searchInputRef.current?.select()
        return
      }

      if (event.code === "KeyJ" || event.code === "KeyK") {
        if (orderedIds.length === 0) return
        event.preventDefault()
        const currentIndex = selectedId ? orderedIds.indexOf(selectedId) : -1
        const nextIndex =
          event.code === "KeyJ"
            ? currentIndex < 0
              ? 0
              : Math.min(orderedIds.length - 1, currentIndex + 1)
            : currentIndex <= 0
              ? 0
              : currentIndex - 1
        const nextId = orderedIds[nextIndex]
        if (nextId) setSelectedId(nextId)
        return
      }

      if (!selectedId) return
      const dispatch = (
        payload:
          | { kind: "link-candidate"; candidateIndex: number }
          | { kind: "dismiss" | "duplicate" | "note" | "publish" },
      ) => {
        event.preventDefault()
        seqRef.current += 1
        setHotkeyCommand({ ...payload, seq: seqRef.current })
      }

      if (event.code === "Digit1" && !event.shiftKey) dispatch({ kind: "link-candidate", candidateIndex: 0 })
      else if (event.code === "Digit2" && !event.shiftKey) dispatch({ kind: "link-candidate", candidateIndex: 1 })
      else if (event.code === "Digit3" && !event.shiftKey) dispatch({ kind: "link-candidate", candidateIndex: 2 })
      else if (event.code === "KeyD") dispatch({ kind: "dismiss" })
      else if (event.code === "KeyM") dispatch({ kind: "duplicate" })
      else if (event.code === "KeyN") dispatch({ kind: "note" })
      else if (event.code === "KeyP") dispatch({ kind: "publish" })
    }

    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [orderedIds, selectedId, shortcutsOpen])

  return (
    <div className="lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:items-start lg:gap-6">
      <section aria-label={queue ? "Очередь разбора" : "Список писем"} className={cn("min-w-0 space-y-4", selectedId && "hidden lg:block")}>
        {queue ? (
          <div className="space-y-2.5">
            <SlidingTabs
              ariaCurrent="true"
              activeId={triage}
              items={QUEUE_FILTERS}
              onSelect={(id) => {
                setTriage(id)
                setPage(1)
              }}
            />
            <div role="group" aria-label="Фильтр по ящику УК" className="flex flex-wrap items-center gap-2">
              <span className="w-full text-xs font-medium text-muted-foreground xl:w-auto xl:text-sm">Ящик:</span>
              {MAILBOX_FILTERS.map((option) => {
                const active = mailbox === option.id
                const Icon =
                  option.id === "arenda@uketro.ru"
                    ? Building2
                    : option.id === "uk_zayavka@uketro.ru"
                      ? Wrench
                      : Mail
                const activeClass =
                  option.id === "arenda@uketro.ru"
                    ? "border-[#7d4a28]/60 bg-[#f4e9df] text-[#7d4a28] shadow-xs"
                    : option.id === "uk_zayavka@uketro.ru"
                      ? "border-[#2d4a66]/60 bg-[#e6ecf1] text-[#2d4a66] shadow-xs"
                      : "border-primary/60 bg-accent text-accent-foreground shadow-xs"
                return (
                  <button
                    key={option.key}
                    type="button"
                    aria-pressed={active}
                    title={option.title}
                    data-testid={`mail-mailbox-filter-${option.key}`}
                    onClick={() => {
                      setMailbox(option.id)
                      setPage(1)
                    }}
                    className={cn(
                      "inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3 text-sm font-medium outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50",
                      active
                        ? activeClass
                        : "border-border bg-card text-muted-foreground hover:bg-accent/50 hover:text-foreground",
                    )}
                  >
                    <Icon className="size-4 shrink-0" aria-hidden="true" />
                    <span>{option.label}</span>
                  </button>
                )
              })}
            </div>
          </div>
        ) : (
          <SlidingTabs
            ariaCurrent="true"
            activeId={direction}
            items={DIRECTION_FILTERS}
            onSelect={(id) => {
              setDirection(id as "" | MailDirection)
              setPage(1)
            }}
          />
        )}

        <form
          className="space-y-3 rounded-xl border border-border bg-card p-3"
          role="search"
          onSubmit={(event) => {
            event.preventDefault()
            setQ(draftQ.trim())
            setPage(1)
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="mail-search">Поиск по теме, тексту, адресам и именам вложений</Label>
            <div className="flex gap-2">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <Input ref={searchInputRef} id="mail-search" className="min-h-11 pl-9 text-base md:text-base" value={draftQ} maxLength={200} onChange={(event) => setDraftQ(event.target.value)} />
              </div>
              <Button type="submit" className="min-h-11">
                Найти
              </Button>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="mail-from">Письма с</Label>
              <Input
                id="mail-from"
                type="date"
                className="min-h-11 w-full min-w-0 text-base tabular-nums md:text-base"
                value={from}
                max={to || undefined}
                onChange={(event) => {
                  setFrom(event.target.value)
                  setPage(1)
                }}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="mail-to">Письма по</Label>
              <Input
                id="mail-to"
                type="date"
                className="min-h-11 w-full min-w-0 text-base tabular-nums md:text-base"
                value={to}
                min={from || undefined}
                onChange={(event) => {
                  setTo(event.target.value)
                  setPage(1)
                }}
              />
            </div>
          </div>
          {filtersActive ? (
            <Button type="button" variant="ghost" className="min-h-11" onClick={resetFilters}>
              <X aria-hidden="true" />
              Сбросить фильтры
            </Button>
          ) : null}
        </form>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground tabular-nums" aria-live="polite">
            {state.status === "ready" ? `Найдено писем: ${state.total}` : "\u00a0"}
          </p>
          <div className="flex items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              className="hidden min-h-11 gap-1.5 sm:inline-flex"
              data-testid="mail-shortcuts-trigger"
              onClick={() => setShortcutsOpen(true)}
            >
              <Keyboard className="size-4" aria-hidden="true" />
              Клавиши
              <kbd className="rounded border border-border bg-[var(--surface-sunken)] px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">?</kbd>
            </Button>
            <Button type="button" variant="ghost" className="min-h-11" onClick={reload} disabled={refreshing}>
              <RefreshCw className={cn(refreshing && "animate-spin")} aria-hidden="true" />
              Обновить
            </Button>
          </div>
        </div>

        {state.status === "loading" ? <ListSkeleton /> : null}
        {state.status === "error" ? (
          <div className="space-y-3 rounded-xl border border-destructive/30 bg-card p-4" role="alert">
            <p className="text-sm text-destructive">{state.message}</p>
            <Button type="button" variant="outline" className="min-h-11" onClick={reload}>
              <RefreshCw aria-hidden="true" />
              Повторить
            </Button>
          </div>
        ) : null}
        {state.status === "ready" && state.items.length === 0 ? (
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Inbox aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>
                {queue && !filtersActive
                  ? triage === "internal_staff"
                    ? "Внутренних писем с привязкой в УК пока нет"
                    : "Очередь разбора пуста"
                  : "Писем не найдено"}
              </EmptyTitle>
              <EmptyDescription>
                {filtersActive
                  ? "По этим условиям писем нет. Измените запрос или сбросьте фильтры."
                  : queue
                    ? triage === "internal_staff"
                      ? "Здесь появятся письма, привязанные к сотрудникам или подразделениям УК."
                      : "Все письма разобраны: переписка с арендаторами открывается в карточке контрагента, а внутренние письма — на вкладке «Внутренние УК»."
                    : "С этим контрагентом пока не связано ни одного письма."}
              </EmptyDescription>
            </EmptyHeader>
            {filtersActive ? (
              <Button type="button" variant="outline" className="min-h-11" onClick={resetFilters}>
                Сбросить фильтры
              </Button>
            ) : null}
          </Empty>
        ) : null}

        {state.status === "ready" && state.items.length > 0 ? (
          <div className={cn("space-y-4 transition-opacity", refreshing && "opacity-70")}>
            {queue ? (
              <StaggerList as="ul" trigger="mount" className="space-y-2">
                {state.items.map((item) => (
                  <li key={item.id}>
                    <MessageRow item={item} selected={selectedId === item.id} onSelect={() => setSelectedId(item.id)} showSubject showTriage />
                  </li>
                ))}
              </StaggerList>
            ) : (
              <StaggerList as="ul" trigger="mount" className="space-y-3">
                {groups.map((group) => (
                  <li key={group.key} className="overflow-hidden rounded-xl border border-border bg-card">
                    {group.items.length > 1 ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-secondary/50 px-4 py-2.5">
                        <p className="min-w-0 break-words text-sm font-semibold">{group.subject}</p>
                        <p className="flex shrink-0 items-center gap-3 text-xs text-muted-foreground tabular-nums">
                          <span>{group.items.length} писем</span>
                          {group.attachments > 0 ? (
                            <span className="inline-flex items-center gap-1">
                              <Paperclip className="size-3.5" aria-hidden="true" />
                              <span className="sr-only">Вложений: </span>
                              {group.attachments}
                            </span>
                          ) : null}
                        </p>
                      </div>
                    ) : null}
                    <ul className="divide-y divide-border/70">
                      {group.items.map((item) => (
                        <li key={item.id}>
                          <MessageRow item={item} selected={selectedId === item.id} onSelect={() => setSelectedId(item.id)} showSubject={group.items.length === 1} bare />
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </StaggerList>
            )}

            {totalPages > 1 ? (
              <nav className="flex items-center justify-between gap-2" aria-label="Страницы писем">
                <Button type="button" variant="outline" className="min-h-11" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                  <ChevronLeft aria-hidden="true" />
                  Назад
                </Button>
                <span className="text-sm text-muted-foreground tabular-nums">
                  Страница {page} из {totalPages}
                </span>
                <Button type="button" variant="outline" className="min-h-11" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>
                  Далее
                  <ChevronRight aria-hidden="true" />
                </Button>
              </nav>
            ) : null}
          </div>
        ) : null}
      </section>

      <section
        id="mail-detail"
        aria-label="Выбранное письмо"
        className={cn(
          "min-w-0 scroll-mt-20 lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto lg:rounded-2xl lg:border lg:border-border lg:bg-background lg:p-5",
          !selectedId && "hidden lg:block",
        )}
      >
        {selectedId ? (
          <MessageCard
            key={selectedId}
            messageId={selectedId}
            canDelete={canDelete}
            canCreateTenantAccount={canCreateTenantAccount}
            hotkeyCommand={hotkeyCommand}
            onBack={() => setSelectedId(null)}
            onOpenMessage={setSelectedId}
            onChanged={() => {
              reload()
              notifyMailQueueChanged()
            }}
            onDeleted={() => {
              setSelectedId(null)
              reload()
              notifyMailQueueChanged()
            }}
          />
        ) : (
          <div className="flex min-h-[16rem] flex-col items-center justify-center gap-2 text-center text-sm text-muted-foreground">
            <Inbox className="size-8" aria-hidden="true" />
            <p className="font-medium text-foreground">Выберите письмо</p>
            <p className="max-w-xs">Здесь появятся участники, текст, вложения и связи выбранного письма. Нажмите J или K для навигации, ? — для списка клавиш.</p>
          </div>
        )}
      </section>
      <ShortcutsHelpDialog open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
    </div>
  )
}

function ListSkeleton() {
  return (
    <div className="space-y-2" aria-hidden="true">
      {Array.from({ length: 4 }, (_, index) => (
        <Skeleton key={index} variant="shimmer" className="h-24 w-full rounded-xl" />
      ))}
    </div>
  )
}

function MessageRow({
  item,
  selected,
  onSelect,
  showSubject,
  showTriage,
  bare,
}: {
  item: MailListItem
  selected: boolean
  onSelect: () => void
  showSubject?: boolean
  showTriage?: boolean
  bare?: boolean
}) {
  const visibleLinks = (showTriage ? item.links : [])
    .map((link) => {
      if (link.counterparty) return { id: link.id, label: link.counterparty.name }
      if (link.staffUser) return { id: link.id, label: staffFullName(link.staffUser) }
      if (link.department) return { id: link.id, label: link.department.name }
      return null
    })
    .filter((chip): chip is { id: string; label: string } => Boolean(chip))
    .slice(0, 3)
  const hasMailbox = Boolean(item.serviceMailbox || item.recipientPreview)
  const showMetaRow = Boolean(showTriage || hasMailbox || item.attachmentsCount > 0 || visibleLinks.length > 0)

  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={selected ? "true" : undefined}
      className={cn(
        "relative flex min-h-11 w-full gap-3 py-3 pl-5 pr-3 text-left outline-none transition-colors hover:bg-accent/50 focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50",
        "before:absolute before:inset-y-0 before:left-0 before:w-1.5",
        selected && "bg-accent/70",
        !bare && "rounded-xl border border-border bg-card before:rounded-l-xl",
        !bare && selected && "border-primary",
        TRIAGE_STRIPE_CLASS[item.triageStatus],
      )}
    >
      <DirectionBadge direction={item.direction} className="mt-0.5" />
      <span className="min-w-0 flex-1 space-y-1">
        {showSubject ? <span className="block break-words text-sm font-semibold leading-snug">{item.subject || "Без темы"}</span> : null}
        <span className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
          <span className="min-w-0 truncate">{senderName(item)}</span>
          <span className="shrink-0 tabular-nums">{formatDateTime(item.sentAt ?? item.receivedAt)}</span>
        </span>
        {item.snippet ? <span className="line-clamp-2 block break-words text-sm text-muted-foreground">{item.snippet}</span> : null}
        {showMetaRow ? (
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5 pt-0.5">
            {showTriage ? <TriagePill status={item.triageStatus} links={item.links} /> : null}
            <MailboxBadge direction={item.direction} serviceMailbox={item.serviceMailbox} recipientPreview={item.recipientPreview} />
            {item.attachmentsCount > 0 ? (
              <span className="inline-flex items-center gap-1 text-xs text-muted-foreground tabular-nums">
                <Paperclip className="size-3.5" aria-hidden="true" />
                <span className="sr-only">Вложений: </span>
                {item.attachmentsCount}
              </span>
            ) : null}
            {visibleLinks.map((chip) => (
              <span key={chip.id} className="max-w-[12rem] truncate rounded-full bg-secondary px-2 py-0.5 text-xs text-secondary-foreground">
                {chip.label}
              </span>
            ))}
          </span>
        ) : null}
      </span>
    </button>
  )
}

/** Цвет полосы слева — по статусу разбора (before: у кнопки строки). */
const TRIAGE_STRIPE_CLASS: Record<MailListItem["triageStatus"], string> = {
  PENDING: "before:bg-info",
  MATCHED: "before:bg-success",
  AMBIGUOUS: "before:bg-warning",
  UNMATCHED: "before:bg-[#4d5348]",
  DISMISSED: "before:bg-border",
}
