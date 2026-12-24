"use client"

import { useCallback, useEffect, useId, useMemo, useState } from "react"
import Link from "next/link"
import {
  ArrowDownLeft,
  ArrowUpRight,
  Download,
  ExternalLink,
  Eye,
  FilePlus2,
  FileText,
  Link2,
  MoreHorizontal,
  RefreshCw,
  Search,
  X,
} from "lucide-react"
import { InlineDocumentViewerDialog, type InlineDocumentFile } from "@/components/documents/inline-document-viewer"
import { requestJson } from "@/components/meters/http"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { StatusBadge } from "@/components/ui/status-badge"
import { NumberedCode } from "@/components/ui/typography-helpers"
import { formatGuillemets } from "@/lib/format-ru"
import {
  EDO_DOCUMENT_STATUSES,
  EDO_DOCUMENT_TYPES,
  type EdoDirectionValue,
  type EdoDocumentStatusValue,
  type EdoDocumentTypeValue,
} from "@/lib/edo/sbis/types"
import { cn } from "@/lib/utils"
import { EdoLinkDialog } from "./edo-link-dialog"
import { EdoSendDraftDialog, type DraftCounterpartyPreset } from "./edo-send-draft-dialog"
import {
  EDO_DIRECTION_LABELS,
  EDO_DOC_TYPE_LABELS,
  EDO_STATUS_BADGE_KEY,
  EDO_STATUS_LABELS,
  edoDocToViewerFiles,
  formatEdoAmount,
  formatEdoDate,
  formatEdoDocTitle,
  type EdoDocumentItem,
} from "./edo-shared"

type EdoListResponse = {
  items: EdoDocumentItem[]
  total: number
  page: number
  pageSize: number
}

export type EdoDocumentsPanelProps = {
  scope: "admin" | "counterparty" | "tenant"
  counterpartyId?: string
  counterpartyPreset?: DraftCounterpartyPreset | null
  refreshNonce?: number
  onMutated?: () => void
  onRequestSync?: () => void
}

export function EdoDocumentsPanel({
  scope,
  counterpartyId,
  counterpartyPreset,
  refreshNonce = 0,
  onMutated,
  onRequestSync,
}: EdoDocumentsPanelProps) {
  const isStaff = scope !== "tenant"
  const searchInputId = useId()
  const statusSelectId = useId()
  const typeSelectId = useId()
  const fromDateId = useId()
  const toDateId = useId()

  const [direction, setDirection] = useState<"" | EdoDirectionValue>("")
  const [status, setStatus] = useState<"" | EdoDocumentStatusValue>("")
  const [docType, setDocType] = useState<"" | EdoDocumentTypeValue>("")
  const [onlyUnlinked, setOnlyUnlinked] = useState(false)
  const [searchInput, setSearchInput] = useState("")
  const [searchQuery, setSearchQuery] = useState("")
  const [fromDate, setFromDate] = useState("")
  const [toDate, setToDate] = useState("")
  const [page, setPage] = useState(1)
  const [reloadKey, setReloadKey] = useState(0)

  const [items, setItems] = useState<EdoDocumentItem[]>([])
  const [total, setTotal] = useState(0)
  const [pageSize, setPageSize] = useState(20)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")

  const [viewerFiles, setViewerFiles] = useState<InlineDocumentFile[]>([])
  const [viewerIndex, setViewerIndex] = useState<number | null>(null)
  const [linkingDoc, setLinkingDoc] = useState<EdoDocumentItem | null>(null)
  const [draftOpen, setDraftOpen] = useState(false)

  useEffect(() => {
    const timer = setTimeout(() => {
      setSearchQuery(searchInput.trim())
      setPage(1)
    }, 220)
    return () => clearTimeout(timer)
  }, [searchInput])

  const queryString = useMemo(() => {
    const params = new URLSearchParams({ page: String(page), pageSize: "20" })
    if (counterpartyId) params.set("counterpartyId", counterpartyId)
    if (direction) params.set("direction", direction)
    if (status) params.set("status", status)
    if (docType) params.set("docType", docType)
    if (isStaff && onlyUnlinked) params.set("unlinked", "true")
    if (searchQuery) params.set("q", searchQuery)
    if (fromDate) params.set("from", fromDate)
    if (toDate) params.set("to", toDate)
    return params.toString()
  }, [counterpartyId, direction, status, docType, isStaff, onlyUnlinked, searchQuery, fromDate, toDate, page])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      setLoading(true)
      setError("")
      const res = await requestJson<EdoListResponse>(`/api/edo/documents?${queryString}`)
      if (cancelled) return
      setLoading(false)
      if (!res.ok) {
        setError(res.error || "Не удалось загрузить реестр документов ЭДО.")
        return
      }
      setItems(res.data.items)
      setTotal(res.data.total)
      setPageSize(res.data.pageSize)
    })()
    return () => {
      cancelled = true
    }
  }, [queryString, refreshNonce, reloadKey])

  const openDocumentPreview = useCallback((doc: EdoDocumentItem, attachmentIndex = 0) => {
    const files = edoDocToViewerFiles(doc)
    if (files.length === 0) return
    setViewerFiles(files)
    setViewerIndex(Math.min(attachmentIndex, files.length - 1))
  }, [])

  const hasActiveFilters = Boolean(direction || status || docType || onlyUnlinked || searchQuery || fromDate || toDate)

  function resetFilters() {
    setDirection("")
    setStatus("")
    setDocType("")
    setOnlyUnlinked(false)
    setSearchInput("")
    setSearchQuery("")
    setFromDate("")
    setToDate("")
    setPage(1)
  }

  const totalPages = Math.max(1, Math.ceil(total / pageSize))

  return (
    <div className="space-y-3">
      <search aria-label="Фильтры реестра документов ЭДО">
        <div className="space-y-2.5 rounded-xl border border-border bg-card p-3 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div role="group" aria-label="Направление документов" className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { value: "", label: "Все" },
                  { value: "INBOUND", label: "Входящие" },
                  { value: "OUTBOUND", label: "Исходящие" },
                ] as const
              ).map((tab) => {
                const active = direction === tab.value
                return (
                  <button
                    key={tab.value || "all"}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setDirection(tab.value)
                      setPage(1)
                    }}
                    className={cn(
                      "inline-flex min-h-11 items-center rounded-full border px-4 text-sm font-medium transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                      active
                        ? "border-primary bg-primary text-primary-foreground shadow-xs"
                        : "border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground",
                    )}
                  >
                    {tab.label}
                  </button>
                )
              })}
              {scope === "admin" ? (
                <button
                  type="button"
                  aria-pressed={onlyUnlinked}
                  onClick={() => {
                    setOnlyUnlinked((prev) => !prev)
                    setPage(1)
                  }}
                  className={cn(
                    "inline-flex min-h-11 items-center rounded-full border px-4 text-sm font-medium transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                    onlyUnlinked
                      ? "border-warning bg-warning/15 text-warning"
                      : "border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground",
                  )}
                >
                  Без контрагента
                </button>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-muted-foreground tabular-nums">
                {loading ? "Загружаем…" : `Показано: ${items.length} из ${total}`}
              </span>
              {hasActiveFilters ? (
                <Button type="button" variant="ghost" size="sm" className="min-h-11 gap-1.5" onClick={resetFilters}>
                  <X className="size-4" aria-hidden="true" />
                  Сбросить
                </Button>
              ) : null}
              {scope === "counterparty" && counterpartyPreset ? (
                <Button type="button" className="gap-2" onClick={() => setDraftOpen(true)}>
                  <FilePlus2 className="size-4" aria-hidden="true" />
                  Отправить черновик в СБИС
                </Button>
              ) : null}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 @[720px]:grid-cols-6 @[1040px]:grid-cols-12">
            <div className="sm:col-span-2 @[720px]:col-span-2 @[1040px]:col-span-4">
              <Label htmlFor={searchInputId} className="sr-only">
                Поиск по номеру, ИНН или контрагенту
              </Label>
              <div className="relative">
                <Search
                  className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  id={searchInputId}
                  type="search"
                  value={searchInput}
                  onChange={(event) => setSearchInput(event.target.value)}
                  placeholder="Номер, ИНН, контрагент…"
                  className="pl-9"
                  autoComplete="off"
                  spellCheck={false}
                />
              </div>
            </div>

            <div className="@[720px]:col-span-2 @[1040px]:col-span-2">
              <Label htmlFor={typeSelectId} className="sr-only">
                Тип документа
              </Label>
              <select
                id={typeSelectId}
                aria-label="Тип документа"
                value={docType}
                onChange={(event) => {
                  setDocType(event.target.value as "" | EdoDocumentTypeValue)
                  setPage(1)
                }}
                className="select-native w-full"
              >
                <option value="">Все типы</option>
                {EDO_DOCUMENT_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {EDO_DOC_TYPE_LABELS[t]}
                  </option>
                ))}
              </select>
            </div>

            <div className="@[720px]:col-span-2 @[1040px]:col-span-2">
              <Label htmlFor={statusSelectId} className="sr-only">
                Статус подписания
              </Label>
              <select
                id={statusSelectId}
                aria-label="Статус подписания"
                value={status}
                onChange={(event) => {
                  setStatus(event.target.value as "" | EdoDocumentStatusValue)
                  setPage(1)
                }}
                className="select-native w-full"
              >
                <option value="">Все статусы</option>
                {EDO_DOCUMENT_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {EDO_STATUS_LABELS[s]}
                  </option>
                ))}
              </select>
            </div>

            <div className="@[720px]:col-span-3 @[1040px]:col-span-2">
              <Label htmlFor={fromDateId} className="sr-only">
                Дата с
              </Label>
              <Input
                id={fromDateId}
                type="date"
                aria-label="Дата с"
                value={fromDate}
                onChange={(event) => {
                  setFromDate(event.target.value)
                  setPage(1)
                }}
                className="tabular-nums"
              />
            </div>

            <div className="@[720px]:col-span-3 @[1040px]:col-span-2">
              <Label htmlFor={toDateId} className="sr-only">
                Дата по
              </Label>
              <Input
                id={toDateId}
                type="date"
                aria-label="Дата по"
                value={toDate}
                onChange={(event) => {
                  setToDate(event.target.value)
                  setPage(1)
                }}
                className="tabular-nums"
              />
            </div>
          </div>
        </div>
      </search>

      {error ? (
        <div className="space-y-3 rounded-2xl border border-destructive/30 bg-card p-5" role="alert">
          <p className="text-sm font-medium text-destructive">{error}</p>
          <Button type="button" variant="outline" className="min-h-11 gap-2" onClick={() => setReloadKey((k) => k + 1)}>
            <RefreshCw className="size-4" aria-hidden="true" />
            Повторить
          </Button>
        </div>
      ) : null}

      {loading && items.length === 0 ? (
        <div className="space-y-3" role="status" aria-busy="true" aria-label="Загрузка реестра документов ЭДО">
          {Array.from({ length: 4 }).map((_, index) => (
            <Skeleton key={index} variant="shimmer" className="h-20 w-full rounded-xl" />
          ))}
        </div>
      ) : null}

      {!loading && !error && items.length === 0 ? (
        <Empty className="border bg-card">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FileText aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>
              {hasActiveFilters ? "Документы по выбранным фильтрам не найдены" : "Документов ЭДО пока нет"}
            </EmptyTitle>
            <EmptyDescription>
              {hasActiveFilters
                ? "Измените условия поиска или сбросьте фильтры."
                : scope === "tenant"
                  ? "Электронные акты, УПД и счета из СБИС появятся здесь после синхронизации."
                  : "Запустите синхронизацию со СБИС или отправьте первый черновик документа."}
            </EmptyDescription>
          </EmptyHeader>
          <div className="mt-2 flex flex-wrap justify-center gap-2">
            {hasActiveFilters ? (
              <Button type="button" variant="outline" className="min-h-11" onClick={resetFilters}>
                Сбросить фильтры
              </Button>
            ) : onRequestSync ? (
              <Button type="button" className="min-h-11 gap-2" onClick={onRequestSync}>
                <RefreshCw className="size-4" aria-hidden="true" />
                Синхронизировать со СБИС
              </Button>
            ) : null}
          </div>
        </Empty>
      ) : null}

      {items.length > 0 ? (
        <>
          {/* Мобильный режим (< md): карточки без горизонтального переполнения */}
          <ul className="space-y-3 md:hidden" aria-label="Список документов ЭДО">
            {items.map((doc) => {
              const firstFile = doc.attachments[0] ?? null
              const DirectionIcon = doc.direction === "INBOUND" ? ArrowDownLeft : ArrowUpRight
              return (
                <li key={doc.id} className="space-y-3 rounded-2xl border border-border bg-card p-4 shadow-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <p className="text-base font-semibold text-foreground">{formatEdoDocTitle(doc)}</p>
                      <p className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
                        <DirectionIcon className="size-4 shrink-0" aria-hidden="true" />
                        <span>{EDO_DIRECTION_LABELS[doc.direction]}</span>
                      </p>
                    </div>
                    <StatusBadge status={EDO_STATUS_BADGE_KEY[doc.status]}>{EDO_STATUS_LABELS[doc.status]}</StatusBadge>
                  </div>

                  <dl className="grid grid-cols-1 gap-1.5 text-sm">
                    {scope !== "tenant" ? (
                      <div className="flex flex-wrap justify-between gap-2">
                        <dt className="text-muted-foreground">Контрагент</dt>
                        <dd className="text-right font-medium text-foreground">
                          {doc.counterparty ? (
                            <Link href={`/admin/counterparties/${doc.counterparty.id}`} className="text-primary underline-offset-4 hover:underline">
                              {formatGuillemets(doc.counterparty.name)}
                            </Link>
                          ) : (
                            formatGuillemets(doc.counterpartyName || "Не указан")
                          )}
                        </dd>
                      </div>
                    ) : null}
                    {doc.counterpartyInn ? (
                      <div className="flex justify-between gap-2">
                        <dt className="text-muted-foreground">ИНН</dt>
                        <dd className="font-mono tabular-nums text-foreground">{doc.counterpartyInn}</dd>
                      </div>
                    ) : null}
                    <div className="flex justify-between gap-2">
                      <dt className="text-muted-foreground">Сумма</dt>
                      <dd className="font-semibold tabular-nums text-foreground">{formatEdoAmount(doc.totalAmount, doc.currency)}</dd>
                    </div>
                    {doc.leaseContract ? (
                      <div className="flex justify-between gap-2">
                        <dt className="text-muted-foreground">Договор</dt>
                        <dd className="tabular-nums text-foreground">№ {doc.leaseContract.number}</dd>
                      </div>
                    ) : null}
                  </dl>

                  <div className="flex flex-wrap gap-2 pt-1">
                    {firstFile ? (
                      <>
                        <Button
                          type="button"
                          variant="default"
                          className="min-h-11 flex-1 gap-2"
                          onClick={() => openDocumentPreview(doc, 0)}
                        >
                          <Eye className="size-4" aria-hidden="true" />
                          Открыть
                        </Button>
                        <Button asChild variant="outline" className="min-h-11 gap-2">
                          <a href={firstFile.downloadUrl} download={firstFile.fileName}>
                            <Download className="size-4" aria-hidden="true" />
                            Скачать
                          </a>
                        </Button>
                      </>
                    ) : (
                      <span className="text-sm text-muted-foreground">Вложения отсутствуют</span>
                    )}
                    {isStaff ? (
                      <Button
                        type="button"
                        variant="outline"
                        className="min-h-11 gap-2"
                        onClick={() => setLinkingDoc(doc)}
                      >
                        <Link2 className="size-4" aria-hidden="true" />
                        {doc.counterpartyId ? "Связь" : "Привязать"}
                      </Button>
                    ) : null}
                  </div>
                </li>
              )
            })}
          </ul>

          {/* Десктоп и планшет (≥ md): контейнерная таблица с липкой шапкой и меню действий */}
          <div
            tabIndex={0}
            role="region"
            aria-label="Таблица документов ЭДО"
            className="hidden max-h-[calc(100dvh-16rem)] overflow-auto rounded-2xl border border-border bg-card shadow-xs md:block"
          >
            <table className="w-full border-separate border-spacing-0 text-sm">
              <thead>
                <tr className="bg-[var(--surface-sunken)] text-left text-sm font-medium text-muted-foreground">
                  <th scope="col" className="sticky top-0 z-10 border-b border-border bg-[var(--surface-sunken)] px-3 py-2.5 @[960px]:px-4">
                    Документ
                  </th>
                  <th scope="col" className="sticky top-0 z-10 hidden border-b border-border bg-[var(--surface-sunken)] px-3 py-2.5 @[960px]:table-cell">
                    Дата
                  </th>
                  {scope !== "tenant" ? (
                    <th scope="col" className="sticky top-0 z-10 border-b border-border bg-[var(--surface-sunken)] px-3 py-2.5">
                      Контрагент и договор
                    </th>
                  ) : null}
                  <th scope="col" className="sticky top-0 z-10 border-b border-border bg-[var(--surface-sunken)] px-3 py-2.5 text-right">
                    Сумма
                  </th>
                  <th scope="col" className="sticky top-0 z-10 border-b border-border bg-[var(--surface-sunken)] px-3 py-2.5">
                    Статус
                  </th>
                  <th scope="col" className="sticky top-0 z-10 w-14 border-b border-border bg-[var(--surface-sunken)] px-2 py-2.5 text-right @[960px]:px-3">
                    <span className="sr-only">Действия</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((doc) => {
                  const firstFile = doc.attachments[0] ?? null
                  const DirectionIcon = doc.direction === "INBOUND" ? ArrowDownLeft : ArrowUpRight
                  const cpDisplay = doc.counterparty
                    ? formatGuillemets(doc.counterparty.name)
                    : formatGuillemets(doc.counterpartyName || "Не привязан")
                  return (
                    <tr
                      key={doc.id}
                      className="border-b border-border/60 transition-colors hover:bg-[var(--surface-sunken)]/45"
                    >
                      <th scope="row" className="border-b border-border/60 px-3 py-2.5 text-left font-normal align-top @[960px]:px-4">
                        <div className="space-y-0.5">
                          {firstFile ? (
                            <button
                              type="button"
                              onClick={() => openDocumentPreview(doc, 0)}
                              className="inline-flex min-h-11 items-center gap-2 text-left font-medium text-foreground underline-offset-4 transition-colors hover:text-primary hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
                            >
                              <FileText className="size-4 shrink-0 text-brass" aria-hidden="true" />
                              <span>
                                {EDO_DOC_TYPE_LABELS[doc.docType]}
                                {doc.docNumber ? (
                                  <>
                                    {" "}
                                    <NumberedCode value={`№ ${doc.docNumber}`} />
                                  </>
                                ) : null}
                              </span>
                            </button>
                          ) : (
                            <span className="inline-flex min-h-11 items-center gap-2 font-medium text-foreground">
                              <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                              <span>
                                {EDO_DOC_TYPE_LABELS[doc.docType]}
                                {doc.docNumber ? (
                                  <>
                                    {" "}
                                    <NumberedCode value={`№ ${doc.docNumber}`} />
                                  </>
                                ) : null}
                              </span>
                            </span>
                          )}
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm text-muted-foreground tabular-nums">
                            <span className="inline-flex items-center gap-1">
                              <DirectionIcon className="size-3.5" aria-hidden="true" />
                              {EDO_DIRECTION_LABELS[doc.direction]}
                            </span>
                            <span className="@[960px]:hidden">· {formatEdoDate(doc.docDate)}</span>
                            {doc.attachments.length > 0 ? (
                              <span>· файлов: {doc.attachments.length}</span>
                            ) : null}
                          </div>
                        </div>
                      </th>

                      <td className="hidden border-b border-border/60 px-3 py-2.5 align-top whitespace-nowrap tabular-nums text-foreground @[960px]:table-cell">
                        {formatEdoDate(doc.docDate)}
                      </td>

                      {scope !== "tenant" ? (
                        <td className="border-b border-border/60 px-3 py-2.5 align-top">
                          <div className="min-w-0 max-w-[16rem] space-y-0.5 @[960px]:max-w-xs">
                            {doc.counterparty ? (
                              <Link
                                href={`/admin/counterparties/${doc.counterparty.id}`}
                                title={cpDisplay}
                                className="line-clamp-2 font-medium text-primary underline-offset-4 hover:underline"
                              >
                                {cpDisplay}
                              </Link>
                            ) : (
                              <p title={cpDisplay} className="line-clamp-2 font-medium text-foreground">
                                {cpDisplay}
                              </p>
                            )}
                            <p className="text-sm text-muted-foreground tabular-nums">
                              {doc.counterpartyInn ? (
                                <span className="font-mono">ИНН {doc.counterpartyInn}</span>
                              ) : (
                                "ИНН не указан"
                              )}
                              {doc.leaseContract ? (
                                <>
                                  {" · дог. "}
                                  <NumberedCode value={`№ ${doc.leaseContract.number}`} />
                                </>
                              ) : null}
                              {!doc.counterpartyId ? " · требует привязки" : ""}
                            </p>
                          </div>
                        </td>
                      ) : null}

                      <td className="border-b border-border/60 px-3 py-2.5 align-top text-right whitespace-nowrap font-semibold tabular-nums text-foreground">
                        {formatEdoAmount(doc.totalAmount, doc.currency)}
                      </td>

                      <td className="border-b border-border/60 px-3 py-2.5 align-top whitespace-nowrap">
                        <StatusBadge status={EDO_STATUS_BADGE_KEY[doc.status]}>
                          {EDO_STATUS_LABELS[doc.status]}
                        </StatusBadge>
                      </td>

                      <td className="border-b border-border/60 px-2 py-2.5 align-top text-right @[960px]:px-3">
                        {firstFile || isStaff ? (
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                aria-label={`Действия для документа ${formatEdoDocTitle(doc)}`}
                              >
                                <MoreHorizontal className="size-4" aria-hidden="true" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              {firstFile ? (
                                <>
                                  <DropdownMenuItem onSelect={() => openDocumentPreview(doc, 0)}>
                                    <Eye className="size-4" aria-hidden="true" />
                                    Открыть просмотр
                                  </DropdownMenuItem>
                                  <DropdownMenuItem asChild>
                                    <a href={firstFile.downloadUrl} download={firstFile.fileName}>
                                      <Download className="size-4" aria-hidden="true" />
                                      Скачать файл
                                    </a>
                                  </DropdownMenuItem>
                                </>
                              ) : null}
                              {firstFile && isStaff ? <DropdownMenuSeparator /> : null}
                              {isStaff ? (
                                <DropdownMenuItem onSelect={() => setLinkingDoc(doc)}>
                                  <Link2 className="size-4" aria-hidden="true" />
                                  {doc.counterpartyId ? "Изменить связь" : "Привязать контрагента"}
                                </DropdownMenuItem>
                              ) : null}
                              {isStaff && doc.sbisUrl ? (
                                <DropdownMenuItem asChild>
                                  <a href={doc.sbisUrl} target="_blank" rel="noopener noreferrer">
                                    <ExternalLink className="size-4" aria-hidden="true" />
                                    Открыть в СБИС
                                  </a>
                                </DropdownMenuItem>
                              ) : null}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        ) : null}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          {totalPages > 1 ? (
            <nav aria-label="Страницы реестра ЭДО" className="flex items-center justify-between gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                className="min-h-11"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                Назад
              </Button>
              <span className="text-sm text-muted-foreground tabular-nums">
                Страница {page} из {totalPages}
              </span>
              <Button
                type="button"
                variant="outline"
                className="min-h-11"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                Вперёд
              </Button>
            </nav>
          ) : null}
        </>
      ) : null}

      <InlineDocumentViewerDialog
        files={viewerFiles}
        index={viewerIndex}
        onIndexChange={setViewerIndex}
      />

      {isStaff ? (
        <EdoLinkDialog
          open={Boolean(linkingDoc)}
          onOpenChange={(open) => {
            if (!open) setLinkingDoc(null)
          }}
          document={linkingDoc}
          onSaved={(updated) => {
            setItems((prev) => prev.map((row) => (row.id === updated.id ? updated : row)))
            onMutated?.()
          }}
        />
      ) : null}

      {scope === "counterparty" && counterpartyPreset ? (
        <EdoSendDraftDialog
          open={draftOpen}
          onOpenChange={setDraftOpen}
          presetCounterparty={counterpartyPreset}
          onCreated={() => {
            setReloadKey((k) => k + 1)
            onMutated?.()
          }}
        />
      ) : null}
    </div>
  )
}
