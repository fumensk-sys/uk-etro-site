"use client"

import { Building2, Camera, Gauge, RotateCcw, Search, SearchX } from "lucide-react"
import { useCallback, useEffect, useState } from "react"
import { ReadingCell, StatusCell } from "@/components/billing/cells"
import { useOnline } from "@/components/employee/use-online"
import { currentCycle } from "@/components/meters/format"
import { requestJson } from "@/components/meters/http"
import { ReadingDialog } from "@/components/meters/reading-dialog"
import { ListSkeleton, LoadError } from "@/components/meters/summary-hero"
import { dateRu, meterPlace } from "@/components/meters/view"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { StatusBadge } from "@/components/ui/status-badge"
import { formatReadingRu } from "@/lib/billing/format-cells"
import type { MeterDto } from "@/lib/billing/meters-dto"
import { CUSTOMER_TIME_ZONE, formatPeriodRu, todayIn } from "@/lib/billing/period"

type MeterOptions = {
  buildings: Array<{ id: string; name: string }>
  resources: Array<{ value: string; label: string; unit: string | null }>
}

type Page<T> = { items: T[]; total: number; page: number; pageSize: number }

function buildQuery(params: Record<string, string | number | undefined>) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") search.set(key, String(value))
  }
  return search.toString()
}

/**
 * Мобильный реестр активных приборов учёта для мастера (EMPLOYEE) и руководителя (DEPT_HEAD).
 * Только чтение активных приборов и ввод нового показания с обязательным фото (без тарифов,
 * начислений, редактирования реестра и проверки чужих показаний).
 */
export function EmployeeMetersClient({ photoRequired }: { photoRequired: boolean }) {
  const online = useOnline()
  const today = todayIn(CUSTOMER_TIME_ZONE, new Date())
  const [options, setOptions] = useState<MeterOptions | null>(null)
  const [optionsError, setOptionsError] = useState("")
  const [optionsAttempt, setOptionsAttempt] = useState(0)

  const [buildingId, setBuildingId] = useState("")
  const [resource, setResource] = useState("")
  const [search, setSearch] = useState("")
  const [page, setPage] = useState<Page<MeterDto> | null>(null)
  const [error, setError] = useState("")
  const [loadingMore, setLoadingMore] = useState(false)
  const [notice, setNotice] = useState("")
  const [selectedMeter, setSelectedMeter] = useState<MeterDto | null>(null)
  const [reloadTick, setReloadTick] = useState(0)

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
    const timer = setTimeout(() => {
      void requestJson<Page<MeterDto>>(
        `/api/meters?${buildQuery({
          buildingId,
          resource,
          q: search.trim(),
          page: 1,
          pageSize: 30,
        })}`,
      ).then((result) => {
        if (cancelled) return
        if (!result.ok) {
          setError(result.error)
          return
        }
        setError("")
        setPage(result.data)
      })
    }, 220)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [buildingId, resource, search, reloadTick])

  const loadMore = useCallback(async () => {
    if (!page || loadingMore) return
    setLoadingMore(true)
    const nextPage = page.page + 1
    const result = await requestJson<Page<MeterDto>>(
      `/api/meters?${buildQuery({
        buildingId,
        resource,
        q: search.trim(),
        page: nextPage,
        pageSize: 30,
      })}`,
    )
    setLoadingMore(false)
    if (!result.ok) {
      setError(result.error)
      return
    }
    setError("")
    setPage((current) =>
      current ? { ...result.data, items: [...current.items, ...result.data.items] } : result.data,
    )
  }, [buildingId, loadingMore, page, resource, search])

  const filtered = Boolean(buildingId || resource || search.trim())

  function resetFilters() {
    setBuildingId("")
    setResource("")
    setSearch("")
  }

  return (
    <>
      <header className="sticky top-0 z-30 flex min-h-14 items-center gap-3 border-b border-border bg-background/90 px-4 py-2 backdrop-blur-md">
        <span
          className="flex size-9 flex-none items-center justify-center rounded-full bg-primary font-display text-primary-foreground"
          aria-hidden="true"
        >
          Э
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="text-lg font-semibold leading-tight">Счётчики</h1>
          <p className="text-sm leading-tight text-muted-foreground tabular-nums">
            {page ? `Активных приборов: ${page.total}` : "Ввод показаний с фото"}
          </p>
        </div>
      </header>

      <main className="flex flex-col gap-3 px-4 py-3">
        <search
          aria-label="Поиск и фильтры приборов учёта"
          className="space-y-2.5 rounded-2xl border border-border bg-card p-3 shadow-xs"
        >
          <div className="relative">
            <Label htmlFor="employee-meters-search" className="sr-only">
              Поиск по заводскому номеру или помещению
            </Label>
            <Search
              className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              id="employee-meters-search"
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Заводской № или помещение…"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              enterKeyHint="search"
              className="min-h-11 w-full min-w-0 pl-10 text-base"
            />
          </div>

          <div className="grid grid-cols-1 gap-2 min-[380px]:grid-cols-2">
            <div className="min-w-0">
              <Label htmlFor="employee-meters-building" className="sr-only">
                Здание
              </Label>
              <select
                id="employee-meters-building"
                aria-label="Здание"
                className="select-native w-full min-w-0 text-base"
                value={buildingId}
                onChange={(event) => setBuildingId(event.target.value)}
              >
                <option value="">Все здания</option>
                {options?.buildings.map((building) => (
                  <option key={building.id} value={building.id}>
                    {building.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="min-w-0">
              <Label htmlFor="employee-meters-resource" className="sr-only">
                Ресурс
              </Label>
              <select
                id="employee-meters-resource"
                aria-label="Ресурс"
                className="select-native w-full min-w-0 text-base"
                value={resource}
                onChange={(event) => setResource(event.target.value)}
              >
                <option value="">Все ресурсы</option>
                {options?.resources.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {filtered ? (
            <div className="flex items-center justify-between gap-2 pt-0.5">
              <p className="text-sm text-muted-foreground tabular-nums" role="status">
                {page ? `Найдено: ${page.total}` : "Ищем…"}
              </p>
              <Button type="button" variant="ghost" size="sm" className="min-h-11 px-3 text-sm" onClick={resetFilters}>
                <RotateCcw className="size-4" aria-hidden="true" />
                Сбросить
              </Button>
            </div>
          ) : null}
        </search>

        {notice ? (
          <p className="rounded-xl border border-success/30 bg-success/5 px-3.5 py-2.5 text-sm text-foreground" role="status">
            {notice}
          </p>
        ) : null}

        {optionsError ? (
          <LoadError
            message={`Не удалось загрузить список зданий и ресурсов. ${optionsError}`}
            onRetry={() => {
              setOptionsError("")
              setOptionsAttempt((attempt) => attempt + 1)
            }}
          />
        ) : null}

        {error ? (
          <LoadError
            message={error}
            onRetry={() => {
              setError("")
              setReloadTick((tick) => tick + 1)
            }}
          />
        ) : null}

        {!page && !error ? <ListSkeleton rows={4} /> : null}

        {page && page.items.length === 0 ? (
          <Empty className="border bg-card">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                {filtered ? <SearchX aria-hidden="true" /> : <Gauge aria-hidden="true" />}
              </EmptyMedia>
              <EmptyTitle>{filtered ? "Приборов по фильтру нет" : "Активных приборов нет"}</EmptyTitle>
              <EmptyDescription>
                {filtered
                  ? "Измените поисковый запрос или сбросьте фильтры."
                  : "Когда администратор добавит приборы учёта, они появятся здесь."}
              </EmptyDescription>
            </EmptyHeader>
            {filtered ? (
              <Button type="button" variant="outline" size="lg" onClick={resetFilters}>
                Сбросить фильтры
              </Button>
            ) : null}
          </Empty>
        ) : null}

        {page && page.items.length > 0 ? (
          <ul className="flex flex-col gap-3">
            {page.items.map((meter) => {
              const cycle = currentCycle(today, meter.periodStartDay)
              const currentPeriodReading =
                meter.lastReading &&
                meter.lastReading.kind === "REGULAR" &&
                meter.lastReading.period === cycle.period
                  ? meter.lastReading
                  : null
              const confirmed = meter.lastConfirmedReading ?? null

              return (
                <li
                  key={meter.id}
                  data-testid="employee-meter-card"
                  className="space-y-3 rounded-2xl border border-border bg-card p-4 shadow-xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-base font-semibold leading-snug text-foreground">{meter.resourceLabel}</p>
                      <p className="font-mono text-sm tabular-nums text-muted-foreground">№ {meter.serialNumber}</p>
                    </div>
                    {currentPeriodReading ? (
                      <StatusCell status={currentPeriodReading.status} label={currentPeriodReading.statusLabel} />
                    ) : (
                      <StatusBadge status="reading_missing" label="Нет за период" />
                    )}
                  </div>

                  <p className="flex items-start gap-2 text-sm text-foreground">
                    <Building2 className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <span className="min-w-0 break-words">{meterPlace(meter)}</span>
                  </p>

                  <div className="space-y-1.5 rounded-xl border border-border/70 bg-muted/40 px-3 py-2.5 text-sm">
                    <div className="space-y-0.5">
                      <p className="text-xs text-muted-foreground">Последнее подтверждённое показание</p>
                      {confirmed ? (
                        <ReadingCell
                          value={confirmed.value}
                          unit={meter.unit}
                          align="left"
                          emphasize
                          hint={`${formatPeriodRu(confirmed.period)} · ${dateRu(confirmed.readingDate)}`}
                        />
                      ) : (
                        <div>
                          <p className="font-medium text-foreground">Нет подтверждённых</p>
                          <p className="text-xs text-muted-foreground tabular-nums">
                            Начальное: {formatReadingRu(meter.initialValue) ?? meter.initialValue} {meter.unit}
                          </p>
                        </div>
                      )}
                    </div>

                    <p className="border-t border-border/60 pt-1.5 text-xs text-muted-foreground">
                      Текущий период:{" "}
                      <span className="font-medium text-foreground tabular-nums">
                        {formatPeriodRu(cycle.period)} ({cycle.label})
                      </span>
                    </p>

                    {currentPeriodReading && currentPeriodReading.status !== "CONFIRMED" ? (
                      <p className="text-xs text-muted-foreground tabular-nums">
                        Отправлено за период:{" "}
                        <span className="font-medium text-foreground">
                          {formatReadingRu(currentPeriodReading.value) ?? currentPeriodReading.value} {meter.unit}
                        </span>{" "}
                        ({dateRu(currentPeriodReading.readingDate)})
                      </p>
                    ) : null}
                  </div>

                  <Button
                    type="button"
                    size="lg"
                    className="min-h-12 w-full rounded-xl text-base"
                    disabled={!online}
                    onClick={() => {
                      setNotice("")
                      setSelectedMeter(meter)
                    }}
                  >
                    <Camera className="size-5" aria-hidden="true" />
                    Внести показание
                  </Button>
                </li>
              )
            })}
          </ul>
        ) : null}

        {page && page.items.length < page.total ? (
          <Button
            type="button"
            variant="outline"
            size="lg"
            className="min-h-12 w-full rounded-xl text-base"
            disabled={loadingMore}
            onClick={() => void loadMore()}
          >
            {loadingMore ? "Загружаем…" : "Показать ещё"}
          </Button>
        ) : null}
      </main>

      {selectedMeter ? (
        <ReadingDialog
          meter={{ ...selectedMeter, place: meterPlace(selectedMeter) }}
          photoRequired={photoRequired}
          allowBoundary={false}
          onClose={() => setSelectedMeter(null)}
          onSaved={(message) => {
            setSelectedMeter(null)
            setNotice(message)
            setReloadTick((tick) => tick + 1)
          }}
        />
      ) : null}
    </>
  )
}
