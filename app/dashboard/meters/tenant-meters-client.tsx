"use client"

import { Camera, Gauge } from "lucide-react"
import { useCallback, useEffect, useMemo, useState } from "react"
import { IdCell, PeriodCell, ReadingCell, StatusCell } from "@/components/billing/cells"
import { currentCycle, readingDeadline, suggestReadingPeriod } from "@/components/meters/format"
import { requestJson } from "@/components/meters/http"
import { PhotoThumb } from "@/components/meters/photo"
import { ReadingDialog } from "@/components/meters/reading-dialog"
import { ListSkeleton, LoadError, MetersHero } from "@/components/meters/summary-hero"
import { dateRu, meterPlace, statusBar } from "@/components/meters/view"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { StaggerList } from "@/components/ui/motion"
import { formatPercentRu } from "@/lib/billing/format-cells"
import type { MeterDto, ReadingDto } from "@/lib/billing/meters-dto"
import { CUSTOMER_TIME_ZONE, formatPeriodRu, todayIn } from "@/lib/billing/period"
import { cn } from "@/lib/utils"

type MeterWithReadings = MeterDto & { readings: ReadingDto[] }

type Dialog = { meter: MeterDto; correcting?: ReadingDto }

/**
 * Приборы помещений арендатора: свои индивидуальные — с передачей показаний, общие — с долей
 * помещения. Арендатор видит только свои показания и не видит сотрудников УК (meters-dto.ts).
 */
export function TenantMetersClient() {
  const [meters, setMeters] = useState<MeterWithReadings[] | null>(null)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const today = todayIn(CUSTOMER_TIME_ZONE, new Date())

  const load = useCallback(async () => {
    const list = await requestJson<{ items: MeterDto[] }>("/api/meters?pageSize=100")
    if (!list.ok) {
      setError(list.error)
      return
    }
    const withReadings = await Promise.all(
      list.data.items.map(async (meter) => {
        const readings = await requestJson<{ items: ReadingDto[] }>(`/api/meters/${encodeURIComponent(meter.id)}/readings`)
        return { ...meter, readings: readings.ok ? readings.data.items.filter((item) => item.kind === "REGULAR") : [] }
      }),
    )
    setError("")
    setMeters(withReadings)
  }, [])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- приборы загружаются при открытии
    void load()
  }, [load])

  const summary = useMemo(() => {
    if (!meters) return null
    let due = 0
    let returned = 0
    for (const meter of meters) {
      if (meter.isShared || meter.isArchived) continue
      const period = suggestReadingPeriod(today, meter.periodStartDay, meter.readings)
      if (!meter.readings.some((reading) => reading.period === period)) due += 1
      if (meter.readings.some((reading) => reading.status === "RETURNED")) returned += 1
    }
    return { total: meters.length, due, returned }
  }, [meters, today])

  return (
    <div className="space-y-6">
      <MetersHero
        eyebrow="Кабинет арендатора"
        title={<h1 className="font-display text-2xl leading-tight tracking-tight sm:text-3xl">Счётчики</h1>}
        description="Передавайте показания за расчётный период и до 10-го числа после его конца. Приложите фото прибора: так показание проверят быстрее."
        loading={summary === null && !error}
        stats={[
          { label: "Приборов в ваших помещениях", value: summary?.total ?? "—" },
          { label: "Ждём ваше показание", value: summary?.due ?? "—" },
          { label: "Нужно исправить", value: summary?.returned ?? "—" },
        ]}
      />
      {notice ? (
        <p className="rounded-lg border border-success/30 bg-success/5 px-4 py-3 text-sm" role="status">
          {notice}
        </p>
      ) : null}
      {error ? <LoadError message={error} onRetry={() => void load()} /> : null}
      {!meters && !error ? <ListSkeleton /> : null}
      {meters && meters.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Gauge aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>Приборов пока нет</EmptyTitle>
            <EmptyDescription>К вашим помещениям пока не привязаны приборы учёта. Их добавляет управляющая компания.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : null}

      <StaggerList as="ul" className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {meters?.map((meter) => {
          const share = meter.isShared
            ? meter.shares.map((item) => `${item.premiseNumber}: ${formatPercentRu(item.percent) ?? "—"}`).join(", ")
            : ""
          const period = suggestReadingPeriod(today, meter.periodStartDay, meter.readings)
          const due = !meter.isShared && !meter.isArchived && !meter.readings.some((reading) => reading.period === period)
          const cycle = currentCycle(today, meter.periodStartDay)
          const newest = [...meter.readings].sort((a, b) => (a.readAt < b.readAt ? 1 : -1))[0]
          return (
            <li key={meter.id} className={cn("space-y-4 rounded-xl border bg-card p-4 shadow-sm", due ? "border-l-4 border-l-warning" : statusBar(newest?.status))}>
              <div className="space-y-2">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <IdCell
                    title={meter.resourceLabel}
                    prefix="№"
                    value={meter.serialNumber}
                    subtitle={meterPlace(meter)}
                  />
                  {due ? <StatusCell status="MISSING" label="Ждём показание" /> : null}
                </div>
                <PeriodCell
                  range={`Период ${cycle.label}`}
                  hint={`За ${formatPeriodRu(period)} принимаем до ${dateRu(readingDeadline(period, meter.periodStartDay))}`}
                />
                {meter.isShared ? (
                  <p className="text-sm text-muted-foreground">
                    Общий прибор: показания снимает управляющая компания, расход делится по долям{share ? ` (${share})` : ""}.
                  </p>
                ) : null}
              </div>
              {!meter.isShared && !meter.isArchived ? (
                <Button type="button" size="lg" variant={due ? "default" : "outline"} className="w-full sm:w-auto" onClick={() => setDialog({ meter })}>
                  <Camera aria-hidden="true" />
                  Передать показание
                </Button>
              ) : null}
              {meter.readings.length > 0 ? (
                <ul className="space-y-3 border-t pt-3 text-sm">
                  {meter.readings.slice(0, 6).map((reading) => (
                    <li key={reading.id} className={cn("space-y-2 rounded-lg border bg-[var(--surface-sunken)]/45 p-3", statusBar(reading.status))}>
                      <div className="flex gap-3">
                        <PhotoThumb
                          url={reading.photoUrl}
                          alt={`Фото показаний за ${formatPeriodRu(reading.period)}`}
                          className="size-16"
                          emptyLabel="Без фото"
                        />
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <ReadingCell
                            value={reading.value}
                            unit={meter.unit}
                            coefficient={meter.coefficient}
                            align="left"
                            emphasize
                            className="text-xl"
                            hint={`${formatPeriodRu(reading.period)} · снято ${dateRu(reading.readAt)}`}
                          />
                          <StatusCell status={reading.status} label={reading.statusLabel} />
                        </div>
                      </div>
                      {reading.returnReason ? (
                        <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-destructive">
                          Что исправить: {reading.returnReason}
                        </p>
                      ) : null}
                      {reading.submittedBy && reading.status !== "CONFIRMED" && !meter.isArchived ? (
                        <Button
                          type="button"
                          size="lg"
                          variant={reading.status === "RETURNED" ? "default" : "outline"}
                          className="w-full sm:w-auto"
                          onClick={() => setDialog({ meter, correcting: reading })}
                        >
                          {reading.status === "RETURNED" ? "Исправить и отправить снова" : "Исправить"}
                        </Button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="border-t pt-3 text-sm text-muted-foreground">
                  Показаний пока нет. Передайте первое кнопкой выше — после проверки оно появится здесь.
                </p>
              )}
            </li>
          )
        })}
      </StaggerList>

      {dialog ? (
        <ReadingDialog
          meter={{ ...dialog.meter, place: meterPlace(dialog.meter) }}
          photoRequired={false}
          allowBoundary={false}
          correcting={dialog.correcting}
          onClose={() => setDialog(null)}
          onSaved={async (message) => {
            setDialog(null)
            setNotice(message)
            await load()
          }}
        />
      ) : null}
    </div>
  )
}
