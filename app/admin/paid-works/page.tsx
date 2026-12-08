"use client"

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react"
import { RotateCw, Search, TriangleAlert, WalletCards, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Skeleton } from "@/components/ui/skeleton"
import { HeroSurface, InteractiveCard, SlidingTabs, StaggerList } from "@/components/ui/motion"
import { PaidWorkDetail } from "@/components/paid-works/paid-work-detail"
import { money, PaidWorkStatusPill, STATUS_STRIPE, type PaidWork } from "@/components/paid-works/paid-work"
import { StickyHeader } from "@/components/tenant/sticky-header"
import { formatRequestNumber, parseRequestNumber } from "@/lib/requests/number"
import { cn } from "@/lib/utils"

// Согласование платных работ ТЗ 3.4 для договорного отдела и администратора: очередь с фильтрами по статусу,
// карточка согласования (описание от мастера, КП, договор и счёт с предпросмотром, оплата или разрешение до оплаты).
// Исполнитель видит только решение и условия (lib/paid-works/status.ts), суммы и вложения ему не отдаются.

type Filter = "all" | "decision" | "payment" | "permitted" | "paid"

const matches: Record<Exclude<Filter, "all">, (item: PaidWork) => boolean> = {
  decision: (item) => item.status === "PENDING" || (item.status === "NOT_REQUIRED" && item.awaitingDecision),
  payment: (item) => item.status === "AWAITING_PAYMENT",
  permitted: (item) => item.status === "APPROVED_BEFORE_PAYMENT",
  paid: (item) => item.status === "APPROVED_PAID",
}

const notPaid = (item: PaidWork) => item.status !== "APPROVED_PAID"

const FILTER_LABELS: Record<Filter, string> = {
  all: "Все",
  decision: "Требуют решения",
  payment: "Ждут оплату",
  permitted: "Разрешено до оплаты",
  paid: "Оплаченные",
}

const wide = "(min-width: 1024px)"
function useIsWide(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia(wide)
      query.addEventListener("change", onChange)
      return () => query.removeEventListener("change", onChange)
    },
    () => window.matchMedia(wide).matches,
    () => true,
  )
}

export default function AdminPaidWorksPage() {
  const [items, setItems] = useState<PaidWork[]>([])
  const [selected, setSelected] = useState<PaidWork | null>(null)
  const [filter, setFilter] = useState<Filter>("all")
  const [requestIdInput, setRequestIdInput] = useState("")
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState("")
  const [openError, setOpenError] = useState("")
  const wideScreen = useIsWide()

  const loadQueue = useCallback(async () => {
    try {
      setLoadError("")
      const response = await fetch("/api/paid-works?include=paid", { credentials: "include", cache: "no-store" })
      const data = (await response.json().catch(() => ({}))) as { items?: PaidWork[]; error?: string }
      if (!response.ok) {
        setLoadError(data.error || "Не удалось загрузить очередь.")
        return
      }
      setItems(data.items ?? [])
    } catch {
      setLoadError("Не удалось загрузить очередь. Проверьте соединение.")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- очередь загружается при открытии
    void loadQueue()
  }, [loadQueue])

  const syncUrl = (requestId: string | null) => {
    const url = new URL(window.location.href)
    if (requestId) url.searchParams.set("request", requestId)
    else url.searchParams.delete("request")
    window.history.replaceState(null, "", url)
  }

  function choose(item: PaidWork) {
    setSelected(item)
    setOpenError("")
    syncUrl(item.requestId)
  }

  function close() {
    setSelected(null)
    syncUrl(null)
  }

  const open = useCallback(async (requestId: string) => {
    setOpenError("")
    const parsedNumber = parseRequestNumber(requestId)
    const lookup = parsedNumber !== null ? String(parsedNumber) : requestId.trim()
    try {
      const response = await fetch(`/api/paid-works/${encodeURIComponent(lookup)}`, {
        credentials: "include",
        cache: "no-store",
      })
      const data = (await response.json().catch(() => ({}))) as { paidWork?: PaidWork; error?: string }
      if (!response.ok || !data.paidWork) {
        setOpenError(data.error || "Заявка не найдена.")
        return
      }
      setSelected(data.paidWork)
    } catch {
      setOpenError("Не удалось открыть заявку. Проверьте соединение.")
    }
  }, [])

  // Переход из карточки заявки: /admin/paid-works?request=<id> сразу открывает эту заявку.
  useEffect(() => {
    const requestId = new URLSearchParams(window.location.search).get("request")?.trim()
    if (!requestId) return
    // eslint-disable-next-line react-hooks/set-state-in-effect -- заявка из ссылки открывается один раз
    setRequestIdInput(requestId)
    void open(requestId)
  }, [open])

  function update(work: PaidWork) {
    setSelected(work)
    setItems((current) => current.map((item) => (item.requestId === work.requestId ? work : item)))
  }

  const counts = useMemo(
    () => ({
      all: items.filter(notPaid).length,
      decision: items.filter(matches.decision).length,
      payment: items.filter(matches.payment).length,
      permitted: items.filter(matches.permitted).length,
      paid: items.filter(matches.paid).length,
    }),
    [items],
  )
  const visible = useMemo(() => (filter === "all" ? items.filter(notPaid) : items.filter(matches[filter])), [items, filter])

  const detail = selected ? (
    <PaidWorkDetail key={selected.requestId} work={selected} onChange={update} onRefreshQueue={loadQueue} />
  ) : null

  return (
    <div className="space-y-6">
      <HeroSurface className="overflow-hidden rounded-2xl px-6 py-6 sm:px-8 sm:py-8">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary-foreground/70">Договорной отдел</p>
        <h1 className="mt-2 font-display text-2xl leading-tight tracking-tight sm:text-3xl">Платные работы</h1>
        <p className="mt-2 max-w-2xl text-sm text-primary-foreground/80">
          Согласование, сумма, оплата и разрешение до оплаты. Исполнитель видит только решение и условия.
        </p>
        <dl className="mt-5 grid grid-cols-3 gap-3 sm:max-w-xl">
          {(["decision", "payment", "permitted"] as const).map((key) => (
            <div key={key} className="rounded-xl bg-primary-foreground/10 px-3 py-2">
              <dt className="text-xs text-primary-foreground/75">{FILTER_LABELS[key]}</dt>
              <dd className="text-2xl font-semibold tabular-nums">{counts[key]}</dd>
            </div>
          ))}
        </dl>
      </HeroSurface>

      <StickyHeader first={false} className="py-2">
        <SlidingTabs
          items={(Object.keys(FILTER_LABELS) as Filter[]).map((key) => ({
            id: key,
            label: (
              <>
                {FILTER_LABELS[key]} <span className="ml-1.5 tabular-nums opacity-80">{counts[key]}</span>
              </>
            ),
          }))}
          activeId={filter}
          onSelect={(id) => setFilter(id as Filter)}
          className="-mx-1 px-1 pb-0.5"
        />
      </StickyHeader>

      {loadError ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          <span className="min-w-0 flex-1">{loadError}</span>
          <Button type="button" variant="outline" className="min-h-11" onClick={() => void loadQueue()}>
            <RotateCw /> Повторить
          </Button>
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)] [&>*]:min-w-0">
        <section aria-label="Очередь платных работ" className="space-y-4">
          <form
            className="space-y-1.5"
            onSubmit={(event) => {
              event.preventDefault()
              if (requestIdInput.trim()) void open(requestIdInput.trim())
            }}
          >
            <Label htmlFor="paid-open-id" className="text-sm">Открыть заявку по номеру или коду</Label>
            <div className="flex gap-2">
              <Input
                id="paid-open-id"
                placeholder="Номер заявки, например № 1024"
                className="h-12 min-w-0 flex-1 text-base md:text-base"
                value={requestIdInput}
                onChange={(event) => setRequestIdInput(event.target.value)}
              />
              <Button type="submit" variant="outline" size="lg">
                Открыть
              </Button>
            </div>
          </form>
          {openError ? (
            <p role="alert" className="text-sm text-destructive">{openError}</p>
          ) : null}

          {loading ? (
            <div className="space-y-3" role="status" aria-busy="true" aria-label="Загрузка очереди">
              {[0, 1, 2].map((key) => (
                <Skeleton key={key} variant="shimmer" className="h-24 rounded-xl" />
              ))}
            </div>
          ) : loadError ? null : visible.length === 0 ? (
            <Empty className="border">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <WalletCards />
                </EmptyMedia>
                <EmptyTitle>{filter === "all" ? "Очередь пуста" : "В этом статусе заявок нет"}</EmptyTitle>
                <EmptyDescription>
                  {filter === "all"
                    ? "Заявки появятся, когда мастер передаст работы на согласование или договорной отдел поставит признак «Требует согласования»."
                    : "Выберите другой статус или посмотрите всю очередь."}
                </EmptyDescription>
              </EmptyHeader>
              {filter !== "all" ? (
                <EmptyContent>
                  <Button type="button" variant="outline" size="lg" onClick={() => setFilter("all")}>
                    Показать все
                  </Button>
                </EmptyContent>
              ) : null}
            </Empty>
          ) : (
            <StaggerList as="ul" className="space-y-3" key={filter}>
              {visible.map((item) => (
                <li key={item.requestId}>
                  <InteractiveCard asChild>
                    <button
                      type="button"
                      data-testid="paid-work-item"
                      data-request-id={item.requestId}
                      aria-pressed={selected?.requestId === item.requestId}
                      onClick={() => choose(item)}
                      className={cn(
                        "block w-full rounded-xl border border-l-4 bg-card p-4 text-left shadow-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                        STATUS_STRIPE[item.status],
                        selected?.requestId === item.requestId && "border-primary ring-1 ring-primary",
                      )}
                    >
                      <span className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5">
                        <span className="min-w-0 flex-1 basis-48 break-words">
                          <span className="block font-mono text-xs tabular-nums text-muted-foreground">
                            {formatRequestNumber(item.requestNumber, item.requestId)}
                          </span>
                          <span className="font-medium">{item.subject}</span>
                        </span>
                        <PaidWorkStatusPill status={item.status} label={item.statusLabel} />
                      </span>
                      <span className="mt-1 block truncate text-sm text-muted-foreground">{item.object || "—"}</span>
                      <span className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm">
                        <span className="tabular-nums text-muted-foreground">
                          {item.amount ? <span className="font-medium text-foreground">{money(item.amount)}</span> : "Сумма не задана"}
                          {item.documents.length > 0 ? ` · документов: ${item.documents.length}` : ""}
                        </span>
                        {item.awaitingDecision ? (
                          <span className="flex items-center gap-1 font-medium text-warning">
                            <TriangleAlert className="size-4" aria-hidden="true" /> Исполнитель ждёт решения
                          </span>
                        ) : null}
                      </span>
                    </button>
                  </InteractiveCard>
                </li>
              ))}
            </StaggerList>
          )}
        </section>

        {wideScreen ? (
          selected ? (
            <section aria-label="Карточка согласования" className="h-fit rounded-2xl border bg-card p-5 shadow-sm">
              <div className="mb-4 flex justify-end">
                <Button type="button" variant="ghost" className="min-h-11" onClick={close}>
                  Закрыть карточку
                </Button>
              </div>
              {detail}
            </section>
          ) : (
            <Empty className="h-fit border">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Search />
                </EmptyMedia>
                <EmptyTitle>Выберите заявку</EmptyTitle>
                <EmptyDescription>Откройте заявку из очереди или найдите её по коду: здесь появятся КП, счёт и решение.</EmptyDescription>
              </EmptyHeader>
            </Empty>
          )
        ) : null}
      </div>

      {!wideScreen ? (
        <Dialog open={selected !== null} onOpenChange={(openState) => (openState ? undefined : close())}>
          <DialogContent
            showCloseButton={false}
            className="left-0 top-0 flex h-dvh max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-none border-0 p-0 sm:max-w-none"
          >
            <div className="flex shrink-0 items-center gap-3 border-b bg-background/90 px-4 py-2 backdrop-blur-md">
              <div className="min-w-0 flex-1">
                <DialogTitle className="text-base">Согласование платных работ</DialogTitle>
                <DialogDescription className="text-xs">Суммы и документы видны только договорному отделу.</DialogDescription>
              </div>
              <DialogClose asChild>
                <Button type="button" variant="outline" size="icon" className="min-h-11 min-w-11" aria-label="Закрыть карточку">
                  <X />
                </Button>
              </DialogClose>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-4">{detail}</div>
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  )
}
