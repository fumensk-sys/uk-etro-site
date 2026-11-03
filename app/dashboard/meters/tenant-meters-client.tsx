"use client"

import { useCallback, useEffect, useState } from "react"
import { formatQuantity, requestJson } from "@/components/meters/http"
import { ReadingDialog } from "@/components/meters/reading-dialog"
import { StatusPill, dateRu, meterPlace } from "@/components/meters/view"
import { Button } from "@/components/ui/button"
import type { MeterDto, ReadingDto } from "@/lib/billing/meters-dto"
import { formatPeriodRu } from "@/lib/billing/period"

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

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Счётчики</h1>
        <p className="text-sm text-muted-foreground">
          Показания за месяц передавайте с последних дней месяца до 10-го числа следующего. Приложите фото прибора — так
          показание проверят быстрее.
        </p>
      </div>
      {notice ? (
        <p className="text-sm text-muted-foreground" role="status">
          {notice}
        </p>
      ) : null}
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      {meters && meters.length === 0 ? (
        <p className="text-sm text-muted-foreground">К вашим помещениям пока не привязаны приборы учёта.</p>
      ) : null}

      <ul className="space-y-3">
        {meters?.map((meter) => {
          const share = meter.isShared ? meter.shares.map((item) => `${item.premiseNumber}: ${item.percent}%`).join(", ") : ""
          return (
            <li key={meter.id} className="space-y-3 rounded-xl border border-border px-4 py-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <p className="font-medium">
                    {meter.resourceLabel}, № {meter.serialNumber}
                  </p>
                  <p className="text-sm text-muted-foreground">{meterPlace(meter)}</p>
                  {meter.isShared ? (
                    <p className="text-sm text-muted-foreground">
                      Общий прибор: показания снимает управляющая компания, расход делится по долям{share ? ` (${share})` : ""}.
                    </p>
                  ) : null}
                </div>
                {!meter.isShared && !meter.isArchived ? (
                  <Button type="button" className="w-full sm:w-auto" onClick={() => setDialog({ meter })}>
                    Передать показание
                  </Button>
                ) : null}
              </div>
              {meter.readings.length > 0 ? (
                <ul className="space-y-2 border-t border-border pt-3 text-sm">
                  {meter.readings.slice(0, 6).map((reading) => (
                    <li key={reading.id} className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0 space-y-0.5">
                        <p>
                          {formatPeriodRu(reading.period)}:{" "}
                          <span className="font-medium">
                            {formatQuantity(reading.value)} {meter.unit}
                          </span>{" "}
                          <span className="text-muted-foreground">· снято {dateRu(reading.readAt)}</span>
                        </p>
                        <StatusPill status={reading.status} label={reading.statusLabel} />
                        {reading.returnReason ? <p className="text-destructive">Что исправить: {reading.returnReason}</p> : null}
                      </div>
                      {reading.submittedBy && reading.status !== "CONFIRMED" && !meter.isArchived ? (
                        <Button type="button" variant="outline" className="w-full sm:w-auto" onClick={() => setDialog({ meter, correcting: reading })}>
                          Исправить
                        </Button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="border-t border-border pt-3 text-sm text-muted-foreground">Показаний пока нет.</p>
              )}
            </li>
          )
        })}
      </ul>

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
