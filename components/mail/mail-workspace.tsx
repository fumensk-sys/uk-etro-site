"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { ChevronLeft, ChevronRight, Inbox, Keyboard, Mail, Paperclip, RefreshCw, Search, SlidersHorizontal, X } from "lucide-react"
import { requestJson } from "@/components/meters/http"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { SlidingTabs, StaggerList } from "@/components/ui/motion"
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import { isEditableEventTarget } from "@/lib/mail/publish-guard"
import { cn } from "@/lib/utils"
import { ShortcutsHelpDialog } from "./mail-dialogs"
import { MessageCard, type MailHotkeyCommand } from "./message-card"
import { DirectionBadge, MailboxBadge, TriagePill, mailboxIconComponent } from "./mail-parts"
import {
  DEFAULT_MAILBOX_TAGS,
  formatBreakableText,
  formatDateTime,
  groupThreads,
  senderName,
  staffFullName,
  type MailboxTagConfig,
  type MailboxTagTone,
  type MailDirection,
  type MailListItem,
} from "./mail-shared"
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
  { id: "queue", label: "Все" },
  { id: "AMBIGUOUS", label: "Неоднозначные" },
  { id: "UNMATCHED", label: "Без привязки" },
  { id: "internal_staff", label: "Внутренние" },
]

const FILTER_CHIP_TONE_ACTIVE: Record<MailboxTagTone, string> = {
  payment: "border-[#7d4a28]/60 bg-[#f4e9df] text-[#7d4a28] shadow-xs",
  info: "border-[#2d4a66]/60 bg-[#e6ecf1] text-[#2d4a66] shadow-xs",
  progress: "border-[#2c4a33]/60 bg-[#e3ece5] text-[#2c4a33] shadow-xs",
  approval: "border-[#5f3f6b]/60 bg-[#efe8f2] text-[#5f3f6b] shadow-xs",
  neutral: "border-[#4d5348]/60 bg-[#e9e6dc] text-[#3f443b] shadow-xs",
  success: "border-[#2a6439]/60 bg-[#e0ede3] text-[#2a6439] shadow-xs",
  warning: "border-[#a0481f]/60 bg-[#f8e8df] text-[#a0481f] shadow-xs",
  external: "border-[#28595f]/60 bg-[#e2eff0] text-[#28595f] shadow-xs",
}

/** Список писем и карточка письма: общий для вкладки «Переписка» контрагента и очереди ручного разбора. */
export function MailWorkspace({
  scope,
  initialMessageId = null,
  initialMailboxTags,
  canDelete = false,
  canCreateTenantAccount = false,
}: {
  scope: MailScope
  initialMessageId?: string | null
  /** Настроенные теги ящиков УК (из SiteSetting); при отсутствии догружаются с сервера. */
  initialMailboxTags?: MailboxTagConfig[]
  /** Полное удаление письма: только ADMIN (права проверяет сервер). */
  canDelete?: boolean
  /** Создание учётной записи арендатора из диалога публикации: только ADMIN. */
  canCreateTenantAccount?: boolean
}) {
  const queue = scope.kind === "queue"
  const [mailboxTags, setMailboxTags] = useState<MailboxTagConfig[]>(() =>
    initialMailboxTags && initialMailboxTags.length > 0
      ? initialMailboxTags
      : DEFAULT_MAILBOX_TAGS.map((tag) => ({ ...tag, aliases: [...tag.aliases] })),
  )
  const [draftQ, setDraftQ] = useState("")
  const [q, setQ] = useState("")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [direction, setDirection] = useState<"" | MailDirection>("")
  const [triage, setTriage] = useState("queue")
  const [mailboxTag, setMailboxTag] = useState("")
  const [page, setPage] = useState(1)
  const [nonce, setNonce] = useState(0)
  const [state, setState] = useState<ListState>({ status: "loading" })
  const [refreshing, setRefreshing] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(initialMessageId)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [filtersSheetOpen, setFiltersSheetOpen] = useState(false)
  const [hotkeyCommand, setHotkeyCommand] = useState<MailHotkeyCommand | null>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const mobileSearchInputRef = useRef<HTMLInputElement>(null)
  const seqRef = useRef(0)

  useEffect(() => {
    if (initialMailboxTags && initialMailboxTags.length > 0) return
    let cancelled = false
    void (async () => {
      const result = await requestJson<{ tags?: MailboxTagConfig[] }>("/api/mail/mailbox-tags")
      if (cancelled || !result.ok || !Array.isArray(result.data.tags) || result.data.tags.length === 0) return
      setMailboxTags(result.data.tags)
    })()
    return () => {
      cancelled = true
    }
  }, [initialMailboxTags])

  const query = useMemo(() => {
    const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) })
    if (scope.kind === "counterparty") params.set("counterpartyId", scope.counterpartyId)
    else params.set("triage", triage)
    if (q) params.set("q", q)
    if (from) params.set("from", from)
    if (to) params.set("to", to)
    if (direction) params.set("direction", direction)
    if (mailboxTag) params.set("mailboxTag", mailboxTag)
    return params.toString()
  }, [scope, page, q, from, to, direction, triage, mailboxTag])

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

  const filtersActive = Boolean(q || from || to || direction || mailboxTag)
  const searchFilterCount = [q, from, to].filter(Boolean).length
  const totalPages = state.status === "ready" ? Math.max(1, Math.ceil(state.total / PAGE_SIZE)) : 1

  function resetFilters() {
    setDraftQ("")
    setQ("")
    setFrom("")
    setTo("")
    setDirection("")
    setMailboxTag("")
    setPage(1)
  }

  const groups = useMemo(() => (state.status === "ready" && !queue ? groupThreads(state.items) : []), [state, queue])
  const orderedIds = useMemo(() => {
    if (state.status !== "ready") return []
    return queue ? state.items.map((item) => item.id) : groups.flatMap((group) => group.items.map((item) => item.id))
  }, [state, queue, groups])

  // Горячие клавиши очереди разбора: J/K, 1/2/3, /, D, M, P, ? — молчат в полях ввода и открытых диалогах.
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
        if (window.matchMedia("(max-width: 1023px)").matches) {
          setFiltersSheetOpen(true)
          window.setTimeout(() => {
            mobileSearchInputRef.current?.focus()
            mobileSearchInputRef.current?.select()
          }, 50)
        } else {
          searchInputRef.current?.focus()
          searchInputRef.current?.select()
        }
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
          | { kind: "dismiss" | "duplicate" | "publish" },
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
      else if (event.code === "KeyP") dispatch({ kind: "publish" })
    }

    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [orderedIds, selectedId, shortcutsOpen])

  return (
    <div className="lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:items-start lg:gap-6">
      <section aria-label={queue ? "Очередь разбора" : "Список писем"} className={cn("min-w-0 space-y-4", selectedId && "hidden lg:block")}>
        {queue ? (
          <div className="space-y-2">
            <SlidingTabs
              ariaCurrent="true"
              activeId={triage}
              items={QUEUE_FILTERS}
              className="scroll-fade-x snap-x snap-proximity pb-0.5"
              itemClassName="snap-start px-3.5"
              onSelect={(id) => {
                setTriage(id)
                setPage(1)
              }}
            />
            <div
              role="group"
              aria-label="Фильтр по ящику УК"
              className="scroll-fade-x flex snap-x snap-proximity items-center gap-1.5 pb-0.5"
            >
              <span className="sr-only">Ящик:</span>
              <button
                type="button"
                aria-pressed={mailboxTag === ""}
                title="Показать письма по всем ящикам УК"
                data-testid="mail-mailbox-filter-all"
                onClick={() => {
                  setMailboxTag("")
                  setPage(1)
                }}
                className={cn(
                  "inline-flex min-h-11 shrink-0 snap-start items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-sm font-medium outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50",
                  mailboxTag === ""
                    ? "border-primary/60 bg-accent text-accent-foreground shadow-xs"
                    : "border-border bg-card text-muted-foreground hover:bg-accent/50 hover:text-foreground",
                )}
              >
                <Mail className="size-4 shrink-0" aria-hidden="true" />
                <span>Все ящики</span>
              </button>
              {mailboxTags.map((tag) => {
                const active = mailboxTag === tag.id
                const Icon = mailboxIconComponent(tag.icon, "service")
                const activeClass = FILTER_CHIP_TONE_ACTIVE[tag.tone] ?? FILTER_CHIP_TONE_ACTIVE.info
                const aliasesTitle = `${tag.fullLabel || tag.label} (${tag.aliases.join(", ")})`
                return (
                  <button
                    key={tag.id}
                    type="button"
                    aria-pressed={active}
                    title={aliasesTitle}
                    data-testid={`mail-mailbox-filter-${tag.id}`}
                    onClick={() => {
                      setMailboxTag(tag.id)
                      setPage(1)
                    }}
                    className={cn(
                      "inline-flex min-h-11 shrink-0 snap-start items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-sm font-medium outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50",
                      active
                        ? activeClass
                        : "border-border bg-card text-muted-foreground hover:bg-accent/50 hover:text-foreground",
                    )}
                  >
                    <Icon className="size-4 shrink-0" aria-hidden="true" />
                    <span>{tag.label}</span>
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
            className="scroll-fade-x snap-x snap-proximity pb-0.5"
            itemClassName="snap-start px-3.5"
            onSelect={(id) => {
              setDirection(id as "" | MailDirection)
              setPage(1)
            }}
          />
        )}

        <form
          className="hidden space-y-2.5 rounded-xl border border-border bg-card p-3 lg:block"
          role="search"
          onSubmit={(event) => {
            event.preventDefault()
            setQ(draftQ.trim())
            setPage(1)
          }}
        >
          <div>
            <Label htmlFor="mail-search" className="sr-only">
              Поиск по теме, тексту, адресам и именам вложений
            </Label>
            <div className="flex gap-2">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <Input
                  ref={searchInputRef}
                  id="mail-search"
                  placeholder="Поиск по теме, тексту, адресам и вложениям…"
                  className="min-h-11 pl-9 text-base md:text-base"
                  value={draftQ}
                  maxLength={200}
                  onChange={(event) => setDraftQ(event.target.value)}
                />
              </div>
              <Button type="submit" className="min-h-11">
                Найти
              </Button>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <Label htmlFor="mail-from" className="text-sm text-muted-foreground">
                Письма с
              </Label>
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
            <div className="space-y-1">
              <Label htmlFor="mail-to" className="text-sm text-muted-foreground">
                Письма по
              </Label>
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
          <div className="flex items-center gap-2">
            <Sheet open={filtersSheetOpen} onOpenChange={setFiltersSheetOpen}>
              <SheetTrigger asChild>
                <Button
                  type="button"
                  variant={searchFilterCount > 0 ? "default" : "outline"}
                  className="min-h-11 gap-2 lg:hidden"
                  data-testid="mail-mobile-filters-trigger"
                >
                  <SlidersHorizontal className="size-4" aria-hidden="true" />
                  <span>Фильтры{searchFilterCount > 0 ? ` (${searchFilterCount})` : ""}</span>
                </Button>
              </SheetTrigger>
              <SheetContent side="bottom" className="max-h-[85dvh] gap-0 rounded-t-2xl p-0">
                <SheetHeader className="border-b border-border/70 px-5 pt-5 pr-12 pb-3.5 text-left">
                  <SheetTitle>Поиск и период</SheetTitle>
                  <SheetDescription>Поиск по теме, тексту, адресам, именам вложений и дате письма.</SheetDescription>
                </SheetHeader>
                <form
                  className="flex min-h-0 flex-1 flex-col overflow-hidden"
                  role="search"
                  onSubmit={(event) => {
                    event.preventDefault()
                    setQ(draftQ.trim())
                    setPage(1)
                    setFiltersSheetOpen(false)
                  }}
                >
                  <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-4">
                    <div className="space-y-1.5">
                      <Label htmlFor="mail-search-mobile">Поиск по письмам</Label>
                      <div className="relative">
                        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                        <Input
                          ref={mobileSearchInputRef}
                          id="mail-search-mobile"
                          placeholder="Тема, текст, адрес или файл…"
                          className="min-h-11 pl-9 text-base"
                          value={draftQ}
                          maxLength={200}
                          onChange={(event) => setDraftQ(event.target.value)}
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label htmlFor="mail-from-mobile">Письма с</Label>
                        <Input
                          id="mail-from-mobile"
                          type="date"
                          className="min-h-11 w-full min-w-0 text-base tabular-nums"
                          value={from}
                          max={to || undefined}
                          onChange={(event) => {
                            setFrom(event.target.value)
                            setPage(1)
                          }}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="mail-to-mobile">Письма по</Label>
                        <Input
                          id="mail-to-mobile"
                          type="date"
                          className="min-h-11 w-full min-w-0 text-base tabular-nums"
                          value={to}
                          min={from || undefined}
                          onChange={(event) => {
                            setTo(event.target.value)
                            setPage(1)
                          }}
                        />
                      </div>
                    </div>
                  </div>
                  <SheetFooter className="flex-row gap-2 border-t border-border bg-popover px-5 py-3.5">
                    {filtersActive ? (
                      <Button
                        type="button"
                        variant="outline"
                        className="min-h-11 flex-1"
                        onClick={() => {
                          resetFilters()
                          setFiltersSheetOpen(false)
                        }}
                      >
                        Сбросить
                      </Button>
                    ) : null}
                    <Button type="submit" className="min-h-11 flex-1">
                      Показать
                    </Button>
                  </SheetFooter>
                </form>
              </SheetContent>
            </Sheet>
            <p className="text-sm text-muted-foreground tabular-nums" aria-live="polite">
              {state.status === "ready" ? `Писем: ${state.total}` : "\u00a0"}
            </p>
          </div>
          <div className="flex items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              className="kbd-hint min-h-11 gap-1.5"
              data-testid="mail-shortcuts-trigger"
              onClick={() => setShortcutsOpen(true)}
            >
              <Keyboard className="size-4" aria-hidden="true" />
              Клавиши
              <kbd className="rounded border border-border bg-[var(--surface-sunken)] px-1.5 py-0.5 font-mono text-xs text-muted-foreground">?</kbd>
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
                    <MessageRow item={item} mailboxTags={mailboxTags} selected={selectedId === item.id} onSelect={() => setSelectedId(item.id)} showSubject showTriage />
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
                          <MessageRow item={item} mailboxTags={mailboxTags} selected={selectedId === item.id} onSelect={() => setSelectedId(item.id)} showSubject={group.items.length === 1} bare />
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
          "min-w-0 scroll-mt-20 lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto lg:rounded-2xl lg:border lg:border-border lg:bg-card lg:p-5",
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
  mailboxTags,
  selected,
  onSelect,
  showSubject,
  showTriage,
  bare,
}: {
  item: MailListItem
  mailboxTags: readonly MailboxTagConfig[]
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
        "relative flex min-h-11 w-full gap-3 px-3.5 py-3 text-left outline-none transition-colors hover:bg-accent/50 focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50",
        selected && "bg-accent/70",
        !bare && "rounded-xl border border-border bg-card",
        !bare && selected && "border-primary",
      )}
    >
      <DirectionBadge direction={item.direction} className="mt-0.5" />
      <span className="min-w-0 flex-1 space-y-1">
        {showSubject ? (
          <span
            className="line-clamp-2 break-words text-sm font-semibold leading-snug"
            title={item.subject || undefined}
          >
            {formatBreakableText(item.subject || "Без темы")}
          </span>
        ) : null}
        <span className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
          <span className="min-w-0 truncate">{senderName(item, mailboxTags)}</span>
          <span className="shrink-0 tabular-nums">{formatDateTime(item.sentAt ?? item.receivedAt)}</span>
        </span>
        {item.snippet ? <span className="line-clamp-2 break-words text-sm text-muted-foreground">{item.snippet}</span> : null}
        {showMetaRow ? (
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5 pt-0.5">
            {showTriage ? <TriagePill status={item.triageStatus} links={item.links} /> : null}
            <MailboxBadge direction={item.direction} serviceMailbox={item.serviceMailbox} recipientPreview={item.recipientPreview} mailboxTags={mailboxTags} />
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
