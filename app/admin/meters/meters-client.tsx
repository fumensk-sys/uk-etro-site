"use client"

import { Download, Gauge, Plus, SearchX } from "lucide-react"
import Link from "next/link"
import { useCallback, useEffect, useMemo, useState } from "react"
import { IdCell, PeriodCell, ReadingCell, StatusCell } from "@/components/billing/cells"
import { BillingTabs } from "@/components/meters/billing-tabs"
import { currentCycle, sharesProblem, type ShareRow } from "@/components/meters/format"
import { normalizeDecimal, requestJson } from "@/components/meters/http"
import { formatCoefficientRu, formatPercentRu, formatReadingRu } from "@/lib/billing/format-cells"
import { MeterModal, selectClass } from "@/components/meters/modal"
import { PhotoThumb } from "@/components/meters/photo"
import { ReadingDialog, defaultReadingPeriod } from "@/components/meters/reading-dialog"
import { ReturnDialog } from "@/components/meters/return-dialog"
import { SharesEditor } from "@/components/meters/shares-editor"
import { ListSkeleton, LoadError, MetersHero } from "@/components/meters/summary-hero"
import { dateRu, dateTimeRu, meterPlace } from "@/components/meters/view"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Reveal, SlidingTabs, StaggerList } from "@/components/ui/motion"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Textarea } from "@/components/ui/textarea"
import type { MeterDto, QueueReadingDto } from "@/lib/billing/meters-dto"
import type { MeterScreenAccess } from "@/lib/billing/page-access"
import { CUSTOMER_TIME_ZONE, defaultPeriodStartDay, formatPeriodRu, todayIn } from "@/lib/billing/period"
import { formatGuillemets } from "@/lib/format-ru"
import { cn } from "@/lib/utils"

export type MeterOptions = {
  buildings: Array<{ id: string; name: string; premises: Array<{ id: string; number: string }> }>
  responsibles: Array<{ id: string; name: string; role: string }>
  resources: Array<{ value: string; label: string; unit: string | null }>
}

type Page<T> = { items: T[]; total: number; page: number; pageSize: number }

type Tab = "registry" | "queue"

const QUEUE_STATUSES = [
  { value: "SUBMITTED", label: "На проверке" },
  { value: "RETURNED", label: "Возвращены" },
  { value: "CONFIRMED", label: "Подтверждены" },
  { value: "ALL", label: "Все" },
] as const

function query(params: Record<string, string | number | boolean | undefined>) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "" && value !== false) search.set(key, String(value))
  }
  return search.toString()
}

export function MetersClient({ access, initialTab }: { access: MeterScreenAccess; initialTab: Tab }) {
  const [tab, setTab] = useState<Tab>(initialTab)
  const [options, setOptions] = useState<MeterOptions | null>(null)
  const [optionsError, setOptionsError] = useState("")
  const [optionsAttempt, setOptionsAttempt] = useState(0)
  const [notice, setNotice] = useState("")
  const [stats, setStats] = useState<{ meters: number; submitted: number; returned: number } | null>(null)
  const [statsKey, setStatsKey] = useState(0)

  // Без справочников фильтры пусты, а «Добавить прибор» недоступна: ошибка видна и её можно повторить.
  useEffect(() => {
    let cancelled = false
    void requestJson<MeterOptions>("/api/meters/options").then((result) => {
      if (cancelled) return
      if (result.ok) {
        setOptions(result.data)
        setOptionsError("")
      } else {
        setOptionsError(result.error)
      }
    })
    return () => {
      cancelled = true
    }
  }, [optionsAttempt])

  useEffect(() => {
    let cancelled = false
    void Promise.all([
      requestJson<Page<MeterDto>>("/api/meters?pageSize=1"),
      access.canViewBilling
        ? requestJson<Page<QueueReadingDto>>("/api/meters/readings?status=SUBMITTED&pageSize=1")
        : Promise.resolve(null),
      access.canViewBilling
        ? requestJson<Page<QueueReadingDto>>("/api/meters/readings?status=RETURNED&pageSize=1")
        : Promise.resolve(null),
    ]).then(([meters, submitted, returned]) => {
      if (cancelled) return
      if (!meters.ok) {
        setStats(null)
        return
      }
      if (!access.canViewBilling) {
        setStats({ meters: meters.data.total, submitted: 0, returned: 0 })
        return
      }
      setStats(
        submitted?.ok && returned?.ok
          ? { meters: meters.data.total, submitted: submitted.data.total, returned: returned.data.total }
          : null,
      )
    })
    return () => {
      cancelled = true
    }
  }, [access.canViewBilling, statsKey])

  function switchTab(next: string) {
    const value = next === "queue" ? "queue" : "registry"
    setTab(value)
    setNotice("")
    window.history.replaceState(null, "", value === "queue" ? "/admin/meters?tab=queue" : "/admin/meters")
  }

  function announce(message: string) {
    setNotice(message)
    setStatsKey((key) => key + 1)
  }

  return (
    <div className="space-y-3">
      <BillingTabs active="/admin/meters" showBilling={access.canViewBilling} />
      <MetersHero
        title={<h1 className="font-display text-2xl leading-[1.15] tracking-tight sm:text-[1.75rem]">Приборы учёта</h1>}
        description="Реестр приборов, показания с фото и проверка перед расчётом начислений."
        loading={stats === null}
        stats={
          access.canViewBilling
            ? [
                { label: "Приборов в учёте", value: stats?.meters ?? "—" },
                { label: "Показаний на проверке", value: stats?.submitted ?? "—", onClick: () => switchTab("queue") },
                { label: "Возвращено на исправление", value: stats?.returned ?? "—" },
              ]
            : [{ label: "Приборов в учёте", value: stats?.meters ?? "—" }]
        }
      />

      {access.canViewBilling ? (
        <SlidingTabs
          items={[
            { id: "registry", label: "Реестр" },
            { id: "queue", label: "Показания" },
          ]}
          activeId={tab}
          onSelect={switchTab}
          ariaCurrent="page"
          className="-mx-1 px-1 pb-0.5"
        />
      ) : null}

      {notice ? (
        <p className="rounded-lg border border-success/30 bg-success/5 px-4 py-3 text-sm" role="status">
          {notice}
        </p>
      ) : null}
      {optionsError ? (
        <LoadError
          message={`Не удалось загрузить здания и ресурсы для фильтров и форм. ${optionsError}`}
          onRetry={() => {
            setOptionsError("")
            setOptionsAttempt((attempt) => attempt + 1)
          }}
        />
      ) : null}
      {tab === "registry" ? (
        <Registry access={access} options={options} onNotice={announce} />
      ) : (
        <Queue access={access} options={options} onNotice={announce} />
      )}
    </div>
  )
}

function Registry({
  access,
  options,
  onNotice,
}: {
  access: MeterScreenAccess
  options: MeterOptions | null
  onNotice: (message: string) => void
}) {
  const [buildingId, setBuildingId] = useState("")
  // ТЗ 3.5.5: приборы помещения — индивидуальные и общие с его долей; история — в карточке прибора.
  const [premiseId, setPremiseId] = useState("")
  const [resource, setResource] = useState("")
  const [search, setSearch] = useState("")
  const [archived, setArchived] = useState(false)
  const [page, setPage] = useState<Page<MeterDto> | null>(null)
  const [error, setError] = useState("")
  const [creating, setCreating] = useState(false)
  const [reading, setReading] = useState<MeterDto | null>(null)
  const today = todayIn(CUSTOMER_TIME_ZONE, new Date())

  const load = useCallback(
    async (pageNumber = 1) => {
      const result = await requestJson<Page<MeterDto>>(
        `/api/meters?${query({ buildingId, premiseId, resource, q: search.trim(), archived, page: pageNumber, pageSize: 50 })}`,
      )
      if (!result.ok) {
        setError(result.error)
        return
      }
      setError("")
      setPage((current) =>
        pageNumber > 1 && current ? { ...result.data, items: [...current.items, ...result.data.items] } : result.data,
      )
    },
    [buildingId, premiseId, resource, search, archived],
  )

  useEffect(() => {
    const timer = setTimeout(() => void load(), 250)
    return () => clearTimeout(timer)
  }, [load])

  const premises = options?.buildings.find((building) => building.id === buildingId)?.premises ?? []
  const filtered = Boolean(buildingId || premiseId || resource || search.trim() || archived)

  return (
    <section className="space-y-3" aria-label="Реестр приборов">
      <div className="space-y-2.5 rounded-xl border bg-card p-3 shadow-xs">
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 @[820px]:grid-cols-4">
          <div>
            <Label htmlFor="meters-building" className="sr-only">Здание</Label>
            <select
              id="meters-building"
              aria-label="Здание"
              className={selectClass}
              value={buildingId}
              onChange={(event) => {
                setBuildingId(event.target.value)
                setPremiseId("")
              }}
            >
              <option value="">Все здания</option>
              {options?.buildings.map((building) => (
                <option key={building.id} value={building.id}>
                  {building.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <Label htmlFor="meters-premise" className="sr-only">Помещение</Label>
            <select
              id="meters-premise"
              aria-label="Помещение"
              className={selectClass}
              value={premiseId}
              disabled={!buildingId}
              title={!buildingId ? "Сначала выберите здание" : undefined}
              onChange={(event) => setPremiseId(event.target.value)}
            >
              <option value="">{buildingId ? "Все помещения" : "Все помещения"}</option>
              {premises.map((premise) => (
                <option key={premise.id} value={premise.id}>
                  Помещение {premise.number}
                </option>
              ))}
            </select>
          </div>
          <div>
            <Label htmlFor="meters-resource" className="sr-only">Ресурс</Label>
            <select id="meters-resource" aria-label="Ресурс" className={selectClass} value={resource} onChange={(event) => setResource(event.target.value)}>
              <option value="">Все ресурсы</option>
              {options?.resources.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <Label htmlFor="meters-search" className="sr-only">Номер прибора или группа</Label>
            <Input
              id="meters-search"
              placeholder="Номер прибора или группа…"
              className="w-full min-w-0"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <p className="text-sm text-muted-foreground" role="status">
              {page ? (
                <>
                  Найдено приборов: <span className="font-semibold tabular-nums text-foreground">{page.total}</span>
                </>
              ) : (
                "Загружаем реестр…"
              )}
            </p>
            <label className="inline-flex min-h-11 items-center gap-2 text-sm text-foreground">
              <input type="checkbox" className="size-4 accent-primary" checked={archived} onChange={(event) => setArchived(event.target.checked)} />
              Выведенные из учёта
            </label>
          </div>
          {access.canManage ? (
            <Button type="button" onClick={() => setCreating(true)} disabled={!options}>
              <Plus aria-hidden="true" />
              Добавить прибор
            </Button>
          ) : null}
        </div>
      </div>

      {error ? <LoadError message={error} onRetry={() => void load()} /> : null}
      {!page && !error ? <ListSkeleton /> : null}

      {page && page.items.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">{filtered ? <SearchX aria-hidden="true" /> : <Gauge aria-hidden="true" />}</EmptyMedia>
            <EmptyTitle>{filtered ? "Приборов по выбранным условиям нет" : "В реестре пока нет приборов"}</EmptyTitle>
            <EmptyDescription>
              {filtered
                ? "Измените фильтры или сбросьте поиск."
                : access.canManage
                  ? "Добавьте первый прибор: после показаний он появится в расчёте начислений."
                  : "Приборы добавляет администратор."}
            </EmptyDescription>
          </EmptyHeader>
          {filtered ? (
            <Button
              type="button"
              variant="outline"
              size="lg"
              onClick={() => {
                setBuildingId("")
                setPremiseId("")
                setResource("")
                setSearch("")
                setArchived(false)
              }}
            >
              Сбросить фильтры
            </Button>
          ) : access.canManage ? (
            <Button type="button" size="lg" disabled={!options} onClick={() => setCreating(true)}>
              Добавить прибор
            </Button>
          ) : null}
        </Empty>
      ) : null}

      {page && page.items.length > 0 ? (
        <>
          {/* Режим 1 (контейнер ≥960px — 1366/1440px): полная таблица с липкой шапкой */}
          <div className="hidden @[960px]:block">
            <div className="overflow-hidden rounded-xl border bg-card shadow-xs">
              <Table
                aria-label="Реестр приборов учёта"
                containerClassName="relative max-h-[calc(100dvh-16rem)] w-full overflow-auto"
              >
                <TableHeader className="bg-[var(--surface-sunken)]">
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="sticky top-0 z-10 bg-[var(--surface-sunken)]">Прибор</TableHead>
                    <TableHead className="sticky top-0 z-10 bg-[var(--surface-sunken)]">Помещение</TableHead>
                    <TableHead className="sticky top-0 z-10 bg-[var(--surface-sunken)] text-right">Коэфф.</TableHead>
                    <TableHead className="sticky top-0 z-10 bg-[var(--surface-sunken)]">Доли</TableHead>
                    <TableHead className="sticky top-0 z-10 bg-[var(--surface-sunken)]">Расчётный период</TableHead>
                    <TableHead className="sticky top-0 z-10 bg-[var(--surface-sunken)] text-right">Последнее показание</TableHead>
                    <TableHead className="sticky top-0 z-10 bg-[var(--surface-sunken)]">
                      <span className="sr-only">Действия</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {page.items.map((meter) => (
                    <RegistryRow key={meter.id} meter={meter} today={today} canSubmit={access.canSubmit} onReading={setReading} />
                  ))}
                </TableBody>
              </Table>
            </div>
          </div>

          {/* Режим 2 (md..959px контейнера — планшет и 1093×614 с боковым меню): компактная таблица со sticky шапкой и 1-й колонкой */}
          <div className="hidden md:block @[960px]:hidden">
            <div className="overflow-hidden rounded-xl border bg-card shadow-xs">
              <Table
                aria-label="Компактный реестр приборов учёта"
                containerClassName="relative max-h-[calc(100dvh-16rem)] w-full overflow-auto"
              >
                <TableHeader className="bg-[var(--surface-sunken)]">
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="sticky top-0 left-0 z-20 min-w-[10rem] max-w-[14rem] bg-[var(--surface-sunken)] px-2.5 shadow-[2px_0_6px_-2px_rgb(52_44_30_/_0.1)]">
                      Прибор
                    </TableHead>
                    <TableHead className="sticky top-0 z-10 bg-[var(--surface-sunken)] px-2">Период</TableHead>
                    <TableHead className="sticky top-0 z-10 bg-[var(--surface-sunken)] px-2 text-right">Показание</TableHead>
                    <TableHead className="sticky top-0 z-10 w-[5rem] bg-[var(--surface-sunken)] px-2 text-right">
                      <span className="sr-only">Действия</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {page.items.map((meter) => (
                    <RegistryTabletRow key={meter.id} meter={meter} today={today} canSubmit={access.canSubmit} onReading={setReading} />
                  ))}
                </TableBody>
              </Table>
            </div>
          </div>

          {/* Режим 3 (<768px): карточки приборов */}
          <StaggerList as="ul" className="grid grid-cols-1 gap-3 md:hidden">
            {page.items.map((meter) => (
              <RegistryCard key={meter.id} meter={meter} today={today} canSubmit={access.canSubmit} onReading={setReading} />
            ))}
          </StaggerList>
        </>
      ) : null}
      {page && page.items.length < page.total ? (
        <Button type="button" variant="outline" size="lg" onClick={() => void load(page.page + 1)}>
          Показать ещё
        </Button>
      ) : null}

      {creating && options ? (
        <CreateMeterDialog
          options={options}
          onClose={() => setCreating(false)}
          onSaved={async (message) => {
            setCreating(false)
            onNotice(message)
            await load()
          }}
        />
      ) : null}
      {reading ? (
        <ReadingDialog
          meter={{ ...reading, place: meterPlace(reading) }}
          photoRequired={access.photoRequired}
          allowBoundary
          onClose={() => setReading(null)}
          onSaved={(message) => {
            setReading(null)
            onNotice(message)
            // Реестр перечитывает последнее показание вместе со списком (без дозапросов на строку).
            void load()
          }}
        />
      ) : null}
    </section>
  )
}

function SharesText({ meter }: { meter: MeterDto }) {
  if (!meter.isShared) return <span className="text-muted-foreground">—</span>
  if (meter.shares.length === 0) return <span className="text-muted-foreground">Не заданы</span>
  return (
    <span className="tabular-nums">
      {meter.shares.map((share) => `${share.premiseNumber}: ${formatPercentRu(share.percent) ?? "—"}`).join(", ")}
    </span>
  )
}

function PeriodText({ meter, today }: { meter: MeterDto; today: string }) {
  const cycle = currentCycle(today, meter.periodStartDay)
  return (
    <PeriodCell
      range={cycle.label}
      hint={meter.periodStartDay === 1 ? "С 1 числа (месяц)" : `С ${meter.periodStartDay} числа`}
    />
  )
}

function LastReading({ meter, align = "right" }: { meter: MeterDto; align?: "right" | "left" }) {
  // Последнее показание приходит в строке списка (GET /api/meters), отдельный запрос не нужен.
  const reading = meter.lastReading
  if (!reading) {
    return (
      <span
        className="text-sm text-muted-foreground tabular-nums"
        aria-label="Показаний нет"
        title="Показаний пока нет"
      >
        —
      </span>
    )
  }
  return (
    <div className={cn("inline-flex flex-col gap-1", align === "right" ? "items-end" : "items-start")}>
      <ReadingCell
        value={reading.value}
        unit={meter.unit}
        align={align}
        emphasize
        hint={`${reading.kind === "REGULAR" ? formatPeriodRu(reading.period) : "на дату смены тарифа"}, снято ${dateRu(reading.readingDate)}`}
      />
      <StatusCell status={reading.status} label={reading.statusLabel} />
    </div>
  )
}

function RegistryRow({
  meter,
  today,
  canSubmit,
  onReading,
}: {
  meter: MeterDto
  today: string
  canSubmit: boolean
  onReading: (meter: MeterDto) => void
}) {
  const tenantDisplay = meter.tenant?.name ? formatGuillemets(meter.tenant.name) : null
  return (
    <TableRow className={cn(meter.isArchived && "opacity-70")}>
      <TableCell className="align-top whitespace-normal">
        <div className="space-y-1">
          <IdCell
            href={`/admin/meters/${encodeURIComponent(meter.id)}`}
            title={meter.resourceLabel}
            prefix="№"
            value={meter.serialNumber}
          />
          {meter.isArchived ? <StatusCell status="ARCHIVED" label="Выведен из учёта" /> : null}
        </div>
      </TableCell>
      <TableCell className="max-w-52 align-top whitespace-normal text-sm">
        <span className="block text-foreground">{meterPlace(meter)}</span>
        {tenantDisplay ? (
          <span className="mt-0.5 block truncate text-sm text-muted-foreground" title={tenantDisplay}>
            {tenantDisplay}
          </span>
        ) : null}
      </TableCell>
      <TableCell className="align-top text-right font-mono tabular-nums">{formatCoefficientRu(meter.coefficient) ?? "—"}</TableCell>
      <TableCell className="max-w-40 align-top whitespace-normal text-sm">
        <SharesText meter={meter} />
      </TableCell>
      <TableCell className="align-top whitespace-normal">
        <PeriodText meter={meter} today={today} />
      </TableCell>
      <TableCell className="align-top text-right whitespace-normal">
        <LastReading meter={meter} align="right" />
      </TableCell>
      <TableCell className="align-top text-right">
        {canSubmit && !meter.isArchived ? (
          <Button type="button" variant="outline" onClick={() => onReading(meter)}>
            Внести показание
          </Button>
        ) : null}
      </TableCell>
    </TableRow>
  )
}

function RegistryTabletRow({
  meter,
  today,
  canSubmit,
  onReading,
}: {
  meter: MeterDto
  today: string
  canSubmit: boolean
  onReading: (meter: MeterDto) => void
}) {
  return (
    <TableRow className={cn(meter.isArchived && "opacity-70")}>
      <TableCell className="sticky left-0 z-10 max-w-[14rem] bg-card px-2.5 align-top whitespace-normal shadow-[2px_0_6px_-2px_rgb(52_44_30_/_0.08)]">
        <div className="space-y-1">
          <IdCell
            href={`/admin/meters/${encodeURIComponent(meter.id)}`}
            title={meter.resourceLabel}
            prefix="№"
            value={meter.serialNumber}
            subtitle={meterPlace(meter)}
          />
          {meter.isArchived ? <StatusCell status="ARCHIVED" label="Выведен из учёта" /> : null}
        </div>
      </TableCell>
      <TableCell className="px-2 align-top whitespace-normal">
        <PeriodText meter={meter} today={today} />
      </TableCell>
      <TableCell className="px-2 align-top text-right whitespace-normal">
        <LastReading meter={meter} align="right" />
      </TableCell>
      <TableCell className="px-2 align-top text-right">
        {canSubmit && !meter.isArchived ? (
          <Button type="button" variant="outline" size="sm" className="min-h-11 px-3" onClick={() => onReading(meter)}>
            Внести
          </Button>
        ) : null}
      </TableCell>
    </TableRow>
  )
}

function RegistryCard({
  meter,
  today,
  canSubmit,
  onReading,
}: {
  meter: MeterDto
  today: string
  canSubmit: boolean
  onReading: (meter: MeterDto) => void
}) {
  const tenantDisplay = meter.tenant?.name ? formatGuillemets(meter.tenant.name) : null
  return (
    <li className={cn("rounded-xl border bg-card p-4 shadow-xs", meter.isArchived && "opacity-70")}>
      <div className="space-y-3">
        <div className="space-y-1">
          <IdCell
            href={`/admin/meters/${encodeURIComponent(meter.id)}`}
            title={meter.resourceLabel}
            prefix="№"
            value={meter.serialNumber}
          />
          <p className="text-sm">{meterPlace(meter)}</p>
          {tenantDisplay ? <p className="text-sm text-muted-foreground">{tenantDisplay}</p> : null}
          {meter.isArchived ? <StatusCell status="ARCHIVED" label="Выведен из учёта" /> : null}
        </div>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
          <div>
            <dt className="text-sm text-muted-foreground">Коэффициент</dt>
            <dd className="font-mono font-medium tabular-nums">{formatCoefficientRu(meter.coefficient) ?? "—"}</dd>
          </div>
          <div>
            <dt className="text-sm text-muted-foreground">Доли</dt>
            <dd>
              <SharesText meter={meter} />
            </dd>
          </div>
          <div>
            <dt className="text-sm text-muted-foreground">Начало расчётного периода</dt>
            <dd>
              <PeriodText meter={meter} today={today} />
            </dd>
          </div>
          <div>
            <dt className="text-sm text-muted-foreground">Последнее показание</dt>
            <dd>
              <LastReading meter={meter} align="left" />
            </dd>
          </div>
        </dl>
        {canSubmit && !meter.isArchived ? (
          <Button type="button" variant="outline" className="w-full sm:w-auto" onClick={() => onReading(meter)}>
            Внести показание
          </Button>
        ) : null}
      </div>
    </li>
  )
}

type Placement = "PREMISE" | "SHARED" | "BUILDING"

function CreateMeterDialog({
  options,
  onClose,
  onSaved,
}: {
  options: MeterOptions
  onClose: () => void
  onSaved: (message: string) => Promise<void>
}) {
  const today = todayIn(CUSTOMER_TIME_ZONE, new Date())
  const [resource, setResource] = useState(options.resources[0]?.value ?? "")
  const [serialNumber, setSerialNumber] = useState("")
  const [buildingId, setBuildingId] = useState(options.buildings[0]?.id ?? "")
  const [placement, setPlacement] = useState<Placement>("PREMISE")
  const [premiseId, setPremiseId] = useState("")
  const [groupName, setGroupName] = useState("")
  const [shares, setShares] = useState<ShareRow[]>([{ premiseId: "", percent: "" }])
  const [responsibleId, setResponsibleId] = useState("")
  const [installedAt, setInstalledAt] = useState(today)
  const [initialValue, setInitialValue] = useState("0")
  const [coefficient, setCoefficient] = useState("1")
  const [startDayInput, setStartDayInput] = useState<string | null>(null)
  const [note, setNote] = useState("")
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)

  const building = options.buildings.find((item) => item.id === buildingId)
  const unit = options.resources.find((item) => item.value === resource)?.unit ?? ""
  const startDayText = startDayInput ?? String(defaultPeriodStartDay(resource))
  const startDay = Number(startDayText)
  const startDayValid = Number.isInteger(startDay) && startDay >= 1 && startDay <= 28
  const sharesError = placement === "SHARED" ? sharesProblem(shares) : null
  const sharesFilled = shares.some((row) => row.premiseId || row.percent.trim())

  async function submit() {
    if (!startDayValid) {
      setError("Начало расчётного периода - число месяца от 1 до 28.")
      return
    }
    if (sharesError) {
      setError(sharesError)
      return
    }
    setSaving(true)
    setError("")
    const result = await requestJson<{ meter: MeterDto }>("/api/meters", {
      method: "POST",
      body: {
        serialNumber: serialNumber.trim(),
        resource,
        buildingId,
        premiseId: placement === "PREMISE" ? premiseId || null : null,
        isShared: placement === "SHARED",
        ...(placement === "SHARED" && groupName.trim() ? { groupName: groupName.trim() } : {}),
        responsibleId: responsibleId || null,
        installedAt,
        initialValue: normalizeDecimal(initialValue),
        coefficient: normalizeDecimal(coefficient) || "1",
        periodStartDay: startDay,
        ...(note.trim() ? { note: note.trim() } : {}),
      },
    })
    if (!result.ok) {
      setSaving(false)
      setError(result.error)
      return
    }
    let message = `Прибор № ${result.data.meter.serialNumber} добавлен в реестр.`
    if (placement === "SHARED" && sharesFilled) {
      const saved = await requestJson(`/api/meters/${encodeURIComponent(result.data.meter.id)}/shares`, {
        method: "PUT",
        body: { shares: shares.filter((row) => row.premiseId || row.percent).map((row) => ({ premiseId: row.premiseId, percent: normalizeDecimal(row.percent) })) },
      })
      if (!saved.ok) message += ` Доли не сохранены (${saved.error}): задайте их в карточке прибора.`
    }
    setSaving(false)
    await onSaved(message)
  }

  const cyclePreview = startDayValid ? currentCycle(today, startDay).label : null

  return (
    <MeterModal
      title="Новый прибор учёта"
      error={error}
      saving={saving}
      submitLabel="Добавить"
      submitDisabled={Boolean(sharesError)}
      onClose={onClose}
      onSubmit={() => void submit()}
    >
      <div className="space-y-1.5">
        <Label htmlFor="meter-resource">Ресурс</Label>
        <select id="meter-resource" className={selectClass} value={resource} onChange={(event) => setResource(event.target.value)}>
          {options.resources.map((item) => (
            <option key={item.value} value={item.value}>
              {item.label}
              {item.unit ? `, ${item.unit}` : ""}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="meter-serial">Заводской номер</Label>
        <Input id="meter-serial" required className="h-11 w-full min-w-0" value={serialNumber} onChange={(event) => setSerialNumber(event.target.value)} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="meter-building">Здание</Label>
        <select
          id="meter-building"
          className={selectClass}
          value={buildingId}
          onChange={(event) => {
            setBuildingId(event.target.value)
            setPremiseId("")
            setShares([{ premiseId: "", percent: "" }])
          }}
        >
          {options.buildings.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
      </div>
      <fieldset className="space-y-1">
        <legend className="text-sm font-medium">Что учитывает прибор</legend>
        {(
          [
            ["PREMISE", "Одно помещение"],
            ["SHARED", "Несколько помещений (общий прибор с долями)"],
            ["BUILDING", "Здание целиком, без начисления арендаторам"],
          ] as const
        ).map(([value, label]) => (
          <label key={value} className="flex min-h-11 items-center gap-3 text-sm">
            <input type="radio" name="meter-placement" className="size-5" checked={placement === value} onChange={() => setPlacement(value)} />
            {label}
          </label>
        ))}
      </fieldset>
      {placement === "PREMISE" ? (
        <div className="space-y-1.5">
          <Label htmlFor="meter-premise">Помещение</Label>
          <select id="meter-premise" required className={selectClass} value={premiseId} onChange={(event) => setPremiseId(event.target.value)}>
            <option value="">Выберите помещение</option>
            {building?.premises.map((item) => (
              <option key={item.id} value={item.id}>
                {item.number}
              </option>
            ))}
          </select>
        </div>
      ) : null}
      {placement === "SHARED" ? (
        <>
          <div className="space-y-1.5">
            <Label htmlFor="meter-group">Группа помещений</Label>
            <Input id="meter-group" className="h-11 w-full min-w-0" value={groupName} onChange={(event) => setGroupName(event.target.value)} />
          </div>
          <div className="space-y-2 rounded-lg border p-3">
            <p className="text-sm font-medium">Доли распределения</p>
            <p className="text-xs text-muted-foreground">Расход делится по долям, сумма должна быть 100%. Можно задать позже в карточке прибора.</p>
            <SharesEditor idPrefix="create-share" premises={building?.premises ?? []} rows={shares} onChange={setShares} />
          </div>
        </>
      ) : null}
      <div className="space-y-1.5">
        <Label htmlFor="meter-responsible">Ответственный за показания</Label>
        <select id="meter-responsible" className={selectClass} value={responsibleId} onChange={(event) => setResponsibleId(event.target.value)}>
          <option value="">Не назначен</option>
          {options.responsibles.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="meter-installed">Дата установки</Label>
          <Input id="meter-installed" type="date" required max={today} className="h-11 w-full min-w-0 tabular-nums" value={installedAt} onChange={(event) => setInstalledAt(event.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="meter-initial">Начальное показание{unit ? `, ${unit}` : ""}</Label>
          <Input id="meter-initial" inputMode="decimal" required className="h-11 w-full min-w-0 tabular-nums" value={initialValue} onChange={(event) => setInitialValue(event.target.value)} />
        </div>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="meter-coefficient">Коэффициент трансформации</Label>
          <Input id="meter-coefficient" inputMode="decimal" className="h-11 w-full min-w-0 tabular-nums" value={coefficient} onChange={(event) => setCoefficient(event.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="meter-period-start">Начало расчётного периода, число (1-28)</Label>
          <Input
            id="meter-period-start"
            type="number"
            inputMode="numeric"
            min={1}
            max={28}
            step={1}
            required
            aria-invalid={!startDayValid || undefined}
            className="h-11 w-full min-w-0 tabular-nums"
            value={startDayText}
            onChange={(event) => setStartDayInput(event.target.value)}
          />
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        Расход умножается на коэффициент; для обычных приборов - 1. По умолчанию: тепло - 26, холодная и горячая вода - 22, остальное - 1.
        {cyclePreview ? (
          <>
            {" "}Сейчас расчётный период: <span className="font-medium tabular-nums text-foreground">{cyclePreview}</span>. Меняется до первого показания.
          </>
        ) : null}
      </p>
      <div className="space-y-1.5">
        <Label htmlFor="meter-note">Заметка для персонала</Label>
        <Textarea id="meter-note" rows={2} value={note} onChange={(event) => setNote(event.target.value)} />
      </div>
    </MeterModal>
  )
}

function Queue({
  access,
  options,
  onNotice,
}: {
  access: MeterScreenAccess
  options: MeterOptions | null
  onNotice: (message: string) => void
}) {
  const [status, setStatus] = useState<(typeof QUEUE_STATUSES)[number]["value"]>("SUBMITTED")
  const [period, setPeriod] = useState("")
  const [buildingId, setBuildingId] = useState("")
  const [page, setPage] = useState<Page<QueueReadingDto> | null>(null)
  const [error, setError] = useState("")
  const [itemErrors, setItemErrors] = useState<Record<string, string>>({})
  const [returning, setReturning] = useState<QueueReadingDto | null>(null)
  const [busy, setBusy] = useState("")
  const [exportPeriod, setExportPeriod] = useState(() => defaultReadingPeriod(todayIn(CUSTOMER_TIME_ZONE, new Date())))

  const load = useCallback(
    async (pageNumber = 1) => {
      const result = await requestJson<Page<QueueReadingDto>>(
        `/api/meters/readings?${query({ status, period, buildingId, page: pageNumber, pageSize: 50 })}`,
      )
      if (!result.ok) {
        setError(result.error)
        return
      }
      setError("")
      setPage((current) =>
        pageNumber > 1 && current ? { ...result.data, items: [...current.items, ...result.data.items] } : result.data,
      )
    },
    [status, period, buildingId],
  )

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- очередь загружается при смене фильтров
    void load()
  }, [load])

  async function confirm(item: QueueReadingDto) {
    setBusy(item.id)
    const result = await requestJson(
      `/api/meters/${encodeURIComponent(item.meterId)}/readings/${encodeURIComponent(item.id)}`,
      { method: "PATCH", body: { action: "CONFIRM" } },
    )
    setBusy("")
    if (!result.ok) {
      setItemErrors((current) => ({ ...current, [item.id]: result.error }))
      return
    }
    setItemErrors((current) => ({ ...current, [item.id]: "" }))
    onNotice(`Показание № ${item.meter.serialNumber} за ${formatPeriodRu(item.period)} подтверждено.`)
    await load()
  }

  const exportQuery = (format: "xlsx" | "csv") => `/api/meters/export?${query({ period: exportPeriod, buildingId, format })}`
  const statusItems = useMemo(() => QUEUE_STATUSES.map((item) => ({ id: item.value, label: item.label })), [])

  return (
    <section className="space-y-4" aria-label="Показания">
      <div className="space-y-3 rounded-xl border bg-background/90 p-3 shadow-sm backdrop-blur-md xl:sticky xl:top-4 xl:z-20">
        <div role="group" aria-label="Состояние показаний">
          <SlidingTabs items={statusItems} activeId={status} onSelect={(id) => setStatus(id as typeof status)} className="-mx-1 px-1 pb-1" />
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="queue-period">Период</Label>
            <Input id="queue-period" type="month" className="h-11 w-full min-w-0 tabular-nums" value={period} onChange={(event) => setPeriod(event.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="queue-building">Здание</Label>
            <select id="queue-building" className={selectClass} value={buildingId} onChange={(event) => setBuildingId(event.target.value)}>
              <option value="">Все здания</option>
              {options?.buildings.map((building) => (
                <option key={building.id} value={building.id}>
                  {building.name}
                </option>
              ))}
            </select>
          </div>
        </div>
        <p className="text-sm text-muted-foreground" role="status">
          {page ? (
            <>
              Показаний: <span className="font-semibold tabular-nums text-foreground">{page.total}</span>
            </>
          ) : (
            "Загружаем показания..."
          )}
        </p>
      </div>

      {error ? <LoadError message={error} onRetry={() => void load()} /> : null}
      {!page && !error ? <ListSkeleton /> : null}

      {page && page.items.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <SearchX aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>Показаний по выбранным условиям нет</EmptyTitle>
            <EmptyDescription>
              {status === "SUBMITTED" ? "Все внесённые показания проверены." : "Выберите другое состояние или период."}
            </EmptyDescription>
          </EmptyHeader>
          {status !== "ALL" ? (
            <Button type="button" variant="outline" size="lg" onClick={() => setStatus("ALL")}>
              Показать все показания
            </Button>
          ) : null}
        </Empty>
      ) : null}

      <StaggerList as="ul" className="grid grid-cols-1 gap-3 xl:grid-cols-2">
        {page?.items.map((item) => (
          <li key={item.id} className="rounded-xl border bg-card p-4 shadow-xs">
            <div className="flex gap-3">
              <PhotoThumb
                url={item.photoUrl}
                alt={`Фото показаний: ${item.meter.resourceLabel}, № ${item.meter.serialNumber}`}
                className="size-20 sm:size-24"
              />
              <div className="min-w-0 flex-1 space-y-1">
                <IdCell
                  href={`/admin/meters/${encodeURIComponent(item.meterId)}`}
                  title={item.meter.resourceLabel}
                  prefix="№"
                  value={item.meter.serialNumber}
                  subtitle={meterPlace(item.meter)}
                />
                <p className="text-2xl font-semibold tabular-nums">
                  {formatReadingRu(item.value) ?? "—"}{" "}
                  <span className="text-base font-normal text-muted-foreground">{item.meter.unit}</span>
                </p>
                <p className="text-sm tabular-nums text-muted-foreground">
                  {item.kind === "REGULAR" ? `за ${formatPeriodRu(item.period)}` : item.kindLabel} · снято {dateRu(item.readAt)}
                </p>
              </div>
            </div>
            <div className="mt-3 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <StatusCell status={item.status} label={item.statusLabel} />
                {item.version > 1 ? <span className="text-xs tabular-nums text-muted-foreground">версия {item.version}</span> : null}
                {!item.photoUrl ? <span className="text-xs text-muted-foreground">без фото</span> : null}
              </div>
              <p className="text-sm text-muted-foreground">
                Внёс {item.submittedBy?.name ?? "—"} <span className="tabular-nums">{dateTimeRu(item.submittedAt)}</span>
                {item.source === "TENANT" ? " (арендатор)" : ""}
                {item.version > 1 ? ` · исправление: ${item.correctionReason ?? ""}` : ""}
              </p>
              {item.returnReason ? (
                <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
                  Причина возврата: {item.returnReason}
                </p>
              ) : null}
              {itemErrors[item.id] ? (
                <p className="text-sm text-destructive" role="alert">
                  {itemErrors[item.id]}
                </p>
              ) : null}
              {access.canManage && item.status === "SUBMITTED" && item.isCurrent ? (
                <div className="grid grid-cols-2 gap-2 pt-1 sm:flex">
                  <Button type="button" size="lg" disabled={busy === item.id} onClick={() => void confirm(item)}>
                    Подтвердить
                  </Button>
                  <Button type="button" size="lg" variant="outline" onClick={() => setReturning(item)}>
                    Вернуть
                  </Button>
                </div>
              ) : null}
            </div>
          </li>
        ))}
      </StaggerList>
      {page && page.items.length < page.total ? (
        <Button type="button" variant="outline" size="lg" onClick={() => void load(page.page + 1)}>
          Показать ещё
        </Button>
      ) : null}

      {access.canViewBilling ? (
        <Reveal as="section" className="space-y-3 rounded-xl border bg-card p-4 shadow-sm" aria-labelledby="readings-export-title">
          <h2 id="readings-export-title" className="font-medium">
            Выгрузка показаний
          </h2>
          <p className="text-sm text-muted-foreground">
            Показания за период{buildingId ? " по выбранному зданию" : " по всем зданиям"} вместе с историей исправлений:
            прибор, помещение, показание, проверка, кто внёс и основание исправления.
          </p>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="space-y-1.5">
              <Label htmlFor="export-period">Период</Label>
              <Input
                id="export-period"
                type="month"
                className="h-11 w-full min-w-0 tabular-nums"
                value={exportPeriod}
                onChange={(event) => setExportPeriod(event.target.value)}
              />
            </div>
            {(["xlsx", "csv"] as const).map((format) => (
              <Button key={format} asChild variant="outline" size="lg" className={cn(!exportPeriod && "pointer-events-none opacity-50")}>
                <a href={exportQuery(format)} aria-disabled={!exportPeriod || undefined}>
                  <Download aria-hidden="true" />
                  Скачать {format.toUpperCase()}
                </a>
              </Button>
            ))}
          </div>
        </Reveal>
      ) : null}

      {returning ? (
        <ReturnDialog
          item={returning}
          unit={returning.meter.unit}
          onClose={() => setReturning(null)}
          onSaved={async () => {
            onNotice(`Показание № ${returning.meter.serialNumber} возвращено на исправление.`)
            setReturning(null)
            await load()
          }}
        />
      ) : null}
    </section>
  )
}
