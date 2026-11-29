"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { ChevronLeft, ChevronRight, Contact, FileText, Mail, RefreshCw, Search, X } from "lucide-react"
import { requestJson } from "@/components/meters/http"
import { COUNTERPARTY_KIND_LABELS, EXTERNAL_SYSTEM_LABELS } from "@/components/mail/counterparty-labels"
import { SectionHero } from "@/components/mail/section-hero"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { InteractiveCard, SlidingTabs, StaggerList } from "@/components/ui/motion"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

const PAGE_SIZE = 20

type Row = {
  id: string
  name: string
  inn: string | null
  kpp: string | null
  kind: string | null
  externalSystem: string
  contractsCount: number
  mailCount: number
}

type State = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; items: Row[]; total: number }

export function CounterpartiesClient() {
  const [view, setView] = useState<"active" | "archive">("active")
  const [draftQ, setDraftQ] = useState("")
  const [q, setQ] = useState("")
  const [page, setPage] = useState(1)
  const [nonce, setNonce] = useState(0)
  const [state, setState] = useState<State>({ status: "loading" })
  const [refreshing, setRefreshing] = useState(false)

  const query = useMemo(() => {
    const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE), archived: String(view === "archive") })
    if (q) params.set("q", q)
    return params.toString()
  }, [page, q, view])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const result = await requestJson<{ items?: Row[]; total?: number }>(`/api/counterparties?${query}`)
      if (cancelled) return
      setRefreshing(false)
      setState(result.ok ? { status: "ready", items: result.data.items ?? [], total: result.data.total ?? 0 } : { status: "error", message: result.error })
    })()
    return () => {
      cancelled = true
    }
  }, [query, nonce])

  const totalPages = state.status === "ready" ? Math.max(1, Math.ceil(state.total / PAGE_SIZE)) : 1

  return (
    <div className="space-y-6">
      <SectionHero
        eyebrow="Договорной отдел"
        title="Контрагенты"
        description="Реестр контрагентов и договоров аренды из 1С. Данные только для чтения: реквизиты, договоры, помещения и переписка."
      />

      <div className="space-y-4">
        <SlidingTabs
          ariaCurrent="true"
          activeId={view}
          items={[
            { id: "active", label: "Действующие" },
            { id: "archive", label: "Архив" },
          ]}
          onSelect={(id) => {
            setView(id as "active" | "archive")
            setPage(1)
          }}
        />

        <form
          role="search"
          className="flex flex-col gap-2 sm:flex-row sm:items-end"
          onSubmit={(event) => {
            event.preventDefault()
            setQ(draftQ.trim())
            setPage(1)
          }}
        >
          <div className="min-w-0 flex-1 space-y-1.5">
            <Label htmlFor="counterparty-search">Поиск по названию, ИНН или контакту</Label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input id="counterparty-search" className="min-h-11 pl-9" value={draftQ} maxLength={200} onChange={(event) => setDraftQ(event.target.value)} />
            </div>
          </div>
          <div className="flex gap-2">
            <Button type="submit" className="min-h-11 flex-1 sm:flex-none">
              Найти
            </Button>
            {q ? (
              <Button
                type="button"
                variant="outline"
                className="min-h-11"
                onClick={() => {
                  setDraftQ("")
                  setQ("")
                  setPage(1)
                }}
              >
                <X aria-hidden="true" />
                Сбросить
              </Button>
            ) : null}
          </div>
        </form>

        <p className="text-sm text-muted-foreground tabular-nums" aria-live="polite">
          {state.status === "ready" ? `Найдено контрагентов: ${state.total}` : "\u00a0"}
        </p>

        {state.status === "loading" ? (
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2" aria-hidden="true">
            {Array.from({ length: 4 }, (_, index) => (
              <Skeleton key={index} variant="shimmer" className="h-32 rounded-xl" />
            ))}
          </div>
        ) : null}

        {state.status === "error" ? (
          <div className="space-y-3 rounded-xl border border-destructive/30 bg-card p-4" role="alert">
            <p className="text-sm text-destructive">{state.message}</p>
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              onClick={() => {
                setRefreshing(true)
                setNonce((value) => value + 1)
              }}
              disabled={refreshing}
            >
              <RefreshCw aria-hidden="true" />
              Повторить
            </Button>
          </div>
        ) : null}

        {state.status === "ready" && state.items.length === 0 ? (
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Contact aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>{q ? "Ничего не найдено" : view === "archive" ? "Архив пуст" : "Контрагентов пока нет"}</EmptyTitle>
              <EmptyDescription>
                {q
                  ? "Проверьте написание или поищите по ИНН."
                  : "Реестр заполняется выгрузкой из 1С. Когда импорт будет выполнен, контрагенты появятся здесь."}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : null}

        {state.status === "ready" && state.items.length > 0 ? (
          <>
            <StaggerList as="ul" trigger="mount" className="grid grid-cols-1 gap-3 lg:grid-cols-2">
              {state.items.map((row) => (
                <li key={row.id} className="min-w-0">
                  <InteractiveCard asChild>
                    <Link
                      href={`/admin/counterparties/${row.id}`}
                      className={cn(
                        "relative flex h-full flex-col gap-3 overflow-hidden rounded-xl border border-border bg-card py-4 pl-6 pr-4 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                        "before:absolute before:inset-y-0 before:left-0 before:w-1.5",
                        view === "archive" ? "before:bg-[#4d5348]" : "before:bg-success",
                      )}
                    >
                      <span className="min-w-0">
                        <span className="block break-words font-semibold leading-snug">{row.name}</span>
                        <span className="mt-0.5 block text-xs text-muted-foreground tabular-nums">
                          {row.kind ? (COUNTERPARTY_KIND_LABELS[row.kind] ?? row.kind) : "Тип не указан"}
                          {row.inn ? ` · ИНН ${row.inn}` : ""}
                          {row.kpp ? ` · КПП ${row.kpp}` : ""}
                        </span>
                      </span>
                      <span className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground tabular-nums">
                        <span className="inline-flex items-center gap-1.5">
                          <FileText className="size-4" aria-hidden="true" />
                          Договоров: {row.contractsCount}
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <Mail className="size-4" aria-hidden="true" />
                          Писем: {row.mailCount}
                        </span>
                        <span className="text-xs">{EXTERNAL_SYSTEM_LABELS[row.externalSystem] ?? row.externalSystem}</span>
                      </span>
                    </Link>
                  </InteractiveCard>
                </li>
              ))}
            </StaggerList>

            {totalPages > 1 ? (
              <nav className="flex items-center justify-between gap-2" aria-label="Страницы реестра">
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
          </>
        ) : null}
      </div>
    </div>
  )
}
