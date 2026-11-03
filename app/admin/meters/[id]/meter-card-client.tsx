"use client"

import Link from "next/link"
import { useCallback, useEffect, useMemo, useState } from "react"
import { BillingTabs } from "@/components/meters/billing-tabs"
import { formatQuantity, normalizeDecimal, requestJson } from "@/components/meters/http"
import { MeterModal, selectClass } from "@/components/meters/modal"
import { ReadingDialog, defaultReadingPeriod } from "@/components/meters/reading-dialog"
import { ReturnDialog } from "@/components/meters/return-dialog"
import { StatusPill, dateRu, dateTimeRu, meterPlace } from "@/components/meters/view"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import type { MeterConsumptionResult, PointRef } from "@/lib/billing/calc"
import type { EventDto, MeterDto, ReadingDto } from "@/lib/billing/meters-dto"
import type { MeterScreenAccess } from "@/lib/billing/page-access"
import { CUSTOMER_TIME_ZONE, formatPeriodRu, todayIn } from "@/lib/billing/period"
import { cn } from "@/lib/utils"
import type { MeterOptions } from "../meters-client"

type Card = { meter: MeterDto; events: EventDto[] }

type Dialog =
  | { kind: "reading"; correcting?: ReadingDto }
  | { kind: "return"; reading: ReadingDto }
  | { kind: "edit" }
  | { kind: "event" }
  | { kind: "cancelEvent"; event: EventDto }
  | { kind: "shares" }

/** Действующие версии с цепочкой прежних: исправление не стирает историю (ТЗ 3.5.2). */
function groupVersions(items: ReadingDto[]) {
  const byId = new Map(items.map((item) => [item.id, item]))
  return items
    .filter((item) => item.isCurrent)
    .sort((a, b) => (a.readAt === b.readAt ? b.version - a.version : a.readAt < b.readAt ? 1 : -1))
    .map((current) => {
      const previous: ReadingDto[] = []
      let cursor = current.previousId ? byId.get(current.previousId) : undefined
      while (cursor) {
        previous.push(cursor)
        cursor = cursor.previousId ? byId.get(cursor.previousId) : undefined
      }
      return { current, previous }
    })
}

/** Точка начала отрезка расхода: установка, показание или замена (новый прибор с начального). */
function segmentStart(point: PointRef) {
  if (point.type === "INSTALLATION") return `${dateRu(point.date)} установка, ${formatQuantity(point.value)}`
  if (point.type === "EVENT") {
    return `${dateRu(point.date)} ${point.kind === "REPLACEMENT" ? "замена" : "обнуление"}, новое начальное ${formatQuantity(point.initialValue)}`
  }
  return `${dateRu(point.date)} показание ${formatQuantity(point.value)}`
}

/** Точка конца отрезка: показание или замена (старый прибор до конечного). */
function segmentEnd(point: PointRef) {
  if (point.type === "EVENT") {
    return `${dateRu(point.date)} ${point.kind === "REPLACEMENT" ? "замена" : "обнуление"}, конечное ${formatQuantity(point.finalValue)}`
  }
  if (point.type === "INSTALLATION") return `${dateRu(point.date)} установка, ${formatQuantity(point.value)}`
  return `${dateRu(point.date)} показание ${formatQuantity(point.value)}`
}

export function MeterCardClient({ access, meterId }: { access: MeterScreenAccess; meterId: string }) {
  const [card, setCard] = useState<Card | null>(null)
  const [readings, setReadings] = useState<ReadingDto[]>([])
  const [loadError, setLoadError] = useState("")
  const [notice, setNotice] = useState("")
  const [actionErrors, setActionErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState("")
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [options, setOptions] = useState<MeterOptions | null>(null)
  const [period, setPeriod] = useState(() => defaultReadingPeriod(todayIn(CUSTOMER_TIME_ZONE, new Date())))
  const [consumption, setConsumption] = useState<{ unit: string; result: MeterConsumptionResult } | null>(null)
  const [consumptionError, setConsumptionError] = useState("")

  const base = `/api/meters/${encodeURIComponent(meterId)}`

  const load = useCallback(async () => {
    const [cardResult, readingsResult] = await Promise.all([
      requestJson<Card>(base),
      requestJson<{ items: ReadingDto[] }>(`${base}/readings?history=true`),
    ])
    if (!cardResult.ok) {
      setLoadError(cardResult.error)
      return
    }
    setLoadError("")
    setCard(cardResult.data)
    setReadings(readingsResult.ok ? readingsResult.data.items : [])
  }, [base])

  const loadConsumption = useCallback(async () => {
    if (!period) return
    const result = await requestJson<{ unit: string; result: MeterConsumptionResult }>(
      `${base}/consumption?period=${encodeURIComponent(period)}`,
    )
    if (!result.ok) {
      setConsumption(null)
      setConsumptionError(result.error)
      return
    }
    setConsumptionError("")
    setConsumption(result.data)
  }, [base, period])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- карточка загружается при открытии
    void load()
  }, [load])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- расход пересчитывается при смене периода
    void loadConsumption()
  }, [loadConsumption])

  useEffect(() => {
    if (!access.canManage) return
    let cancelled = false
    void requestJson<MeterOptions>("/api/meters/options").then((result) => {
      if (!cancelled && result.ok) setOptions(result.data)
    })
    return () => {
      cancelled = true
    }
  }, [access.canManage])

  const groups = useMemo(() => groupVersions(readings), [readings])

  async function refresh(message: string) {
    setDialog(null)
    setNotice(message)
    await Promise.all([load(), loadConsumption()])
  }

  async function confirmReading(reading: ReadingDto) {
    setBusy(reading.id)
    const result = await requestJson(`${base}/readings/${encodeURIComponent(reading.id)}`, { method: "PATCH", body: { action: "CONFIRM" } })
    setBusy("")
    if (!result.ok) {
      setActionErrors((current) => ({ ...current, [reading.id]: result.error }))
      return
    }
    setActionErrors((current) => ({ ...current, [reading.id]: "" }))
    await refresh("Показание подтверждено.")
  }

  async function setArchived(isArchived: boolean) {
    setBusy("archive")
    const result = await requestJson(base, { method: "PATCH", body: { isArchived } })
    setBusy("")
    if (!result.ok) {
      setActionErrors((current) => ({ ...current, archive: result.error }))
      return
    }
    await refresh(isArchived ? "Прибор выведен из учёта." : "Прибор возвращён в учёт.")
  }

  if (loadError) {
    return (
      <div className="space-y-3">
        <Link href="/admin/meters" className="text-sm text-primary underline">
          ← К реестру приборов
        </Link>
        <p className="text-sm text-destructive">{loadError}</p>
      </div>
    )
  }
  if (!card) return <p className="text-sm text-muted-foreground">Загрузка…</p>

  const { meter, events } = card
  const activeEvents = events.filter((event) => !event.isCancelled)
  const latestEvent = activeEvents.at(-1)
  const place = meterPlace(meter)
  const canCorrect = (reading: ReadingDto) =>
    access.canManage || (reading.submittedBy?.id === access.userId && reading.status !== "CONFIRMED")
  const shareTotal = meter.shares.reduce((sum, share) => sum + Number(share.percent), 0)

  return (
    <div className="space-y-6">
      <BillingTabs active="/admin/meters" showBilling={access.canViewBilling} />
      <div className="space-y-2">
        <Link href="/admin/meters" className="text-sm text-primary underline">
          ← К реестру приборов
        </Link>
        <h1 className="text-2xl font-semibold">
          {meter.resourceLabel}, № {meter.serialNumber}
        </h1>
        <p className="text-sm">{place}</p>
        <dl className="grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
          <div>
            <dt className="inline text-muted-foreground">Единица: </dt>
            <dd className="inline">{meter.unit}</dd>
          </div>
          <div>
            <dt className="inline text-muted-foreground">Коэффициент: </dt>
            <dd className="inline">{meter.coefficient}</dd>
          </div>
          <div>
            <dt className="inline text-muted-foreground">Установлен: </dt>
            <dd className="inline">
              {dateRu(meter.installedAt)}, начальное показание {formatQuantity(meter.initialValue)}
            </dd>
          </div>
          <div>
            <dt className="inline text-muted-foreground">Ответственный: </dt>
            <dd className="inline">{meter.responsible?.name ?? "не назначен"}</dd>
          </div>
          {meter.note ? (
            <div className="sm:col-span-2">
              <dt className="inline text-muted-foreground">Заметка: </dt>
              <dd className="inline">{meter.note}</dd>
            </div>
          ) : null}
        </dl>
        {meter.isArchived ? <StatusPill status="SUPERSEDED" label="выведен из учёта" /> : null}
      </div>

      {notice ? (
        <p className="text-sm text-muted-foreground" role="status">
          {notice}
        </p>
      ) : null}

      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        {access.canSubmit && !meter.isArchived ? (
          <Button type="button" onClick={() => setDialog({ kind: "reading" })}>
            Внести показание
          </Button>
        ) : null}
        {access.canManage && !meter.isArchived ? (
          <Button type="button" variant="outline" onClick={() => setDialog({ kind: "event" })}>
            Оформить замену или обнуление
          </Button>
        ) : null}
        {access.canManage ? (
          <Button type="button" variant="outline" disabled={!options} onClick={() => setDialog({ kind: "edit" })}>
            Изменить данные прибора
          </Button>
        ) : null}
        {access.canManage ? (
          <Button type="button" variant="outline" disabled={busy === "archive"} onClick={() => void setArchived(!meter.isArchived)}>
            {meter.isArchived ? "Вернуть в учёт" : "Вывести из учёта"}
          </Button>
        ) : null}
      </div>
      {actionErrors.archive ? (
        <p className="text-sm text-destructive" role="alert">
          {actionErrors.archive}
        </p>
      ) : null}

      <section className="space-y-3 rounded-xl border border-border p-4" aria-labelledby="consumption-title">
        <h2 id="consumption-title" className="font-medium">
          Расход за период
        </h2>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="space-y-1.5">
            <Label htmlFor="consumption-period">Период</Label>
            <Input
              id="consumption-period"
              type="month"
              className="w-full min-w-0"
              value={period}
              onChange={(event) => setPeriod(event.target.value)}
            />
          </div>
        </div>
        {consumptionError ? <p className="text-sm text-destructive">{consumptionError}</p> : null}
        {consumption?.result.ok ? (
          <div className="space-y-2 text-sm">
            <p>
              Расход за {formatPeriodRu(consumption.result.period)}:{" "}
              <span className="text-lg font-semibold">
                {formatQuantity(consumption.result.consumption)} {consumption.unit}
              </span>
            </p>
            {consumption.result.carriedOverPeriods.length > 0 ? (
              <p className="text-muted-foreground">
                Включает периоды без показаний: {consumption.result.carriedOverPeriods.map(formatPeriodRu).join(", ")}.
              </p>
            ) : null}
            <ul className="space-y-1 text-muted-foreground">
              {consumption.result.segments.map((segment, index) => (
                <li key={index}>
                  {segmentStart(segment.from)} → {segmentEnd(segment.to)}: разность {formatQuantity(segment.difference)} × коэффициент{" "}
                  {segment.coefficient} = {formatQuantity(segment.consumption)}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {consumption && !consumption.result.ok ? (
          <p className="text-sm text-destructive">{consumption.result.issue.message}</p>
        ) : null}
        <p className="text-xs text-muted-foreground">
          Считается по подтверждённым показаниям с учётом замен и коэффициента. Сумма к оплате — в разделе «Начисления».
        </p>
      </section>

      <section className="space-y-3" aria-labelledby="readings-title">
        <h2 id="readings-title" className="text-lg font-medium">
          Показания
        </h2>
        {groups.length === 0 ? <p className="text-sm text-muted-foreground">Показаний пока нет.</p> : null}
        <ul className="space-y-3">
          {groups.map(({ current, previous }) => (
            <li key={current.id} className="rounded-xl border border-border px-4 py-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <p className="font-medium">
                    {formatQuantity(current.value)} {meter.unit}{" "}
                    <span className="font-normal text-muted-foreground">
                      · {current.kind === "REGULAR" ? `за ${formatPeriodRu(current.period)}` : current.kindLabel} · снято{" "}
                      {dateRu(current.readAt)}
                    </span>
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusPill status={current.status} label={current.statusLabel} />
                    {current.version > 1 ? <span className="text-xs text-muted-foreground">версия {current.version}</span> : null}
                    {current.photoUrl ? (
                      <a className="text-sm text-primary underline" href={current.photoUrl} target="_blank" rel="noreferrer">
                        Фото
                      </a>
                    ) : (
                      <span className="text-sm text-muted-foreground">без фото</span>
                    )}
                  </div>
                  <p className="text-sm text-muted-foreground">
                    Внёс {current.submittedBy?.name ?? "—"} {dateTimeRu(current.submittedAt)}
                    {current.source === "TENANT" ? " (арендатор)" : ""}
                    {current.reviewedBy ? ` · проверил ${current.reviewedBy.name} ${dateTimeRu(current.reviewedAt)}` : ""}
                  </p>
                  {current.correctionReason ? (
                    <p className="text-sm text-muted-foreground">Причина исправления: {current.correctionReason}</p>
                  ) : null}
                  {current.note ? <p className="text-sm text-muted-foreground">Комментарий: {current.note}</p> : null}
                  {current.returnReason ? <p className="text-sm text-destructive">Причина возврата: {current.returnReason}</p> : null}
                  {actionErrors[current.id] ? (
                    <p className="text-sm text-destructive" role="alert">
                      {actionErrors[current.id]}
                    </p>
                  ) : null}
                </div>
                <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
                  {access.canManage && current.status === "SUBMITTED" ? (
                    <>
                      <Button type="button" disabled={busy === current.id} onClick={() => void confirmReading(current)}>
                        Подтвердить
                      </Button>
                      <Button type="button" variant="outline" onClick={() => setDialog({ kind: "return", reading: current })}>
                        Вернуть
                      </Button>
                    </>
                  ) : null}
                  {canCorrect(current) && !meter.isArchived ? (
                    <Button type="button" variant="outline" onClick={() => setDialog({ kind: "reading", correcting: current })}>
                      Исправить
                    </Button>
                  ) : null}
                </div>
              </div>
              {previous.length > 0 ? (
                <details className="mt-2 text-sm">
                  <summary className="cursor-pointer text-muted-foreground">История исправлений ({previous.length})</summary>
                  <ul className="mt-2 space-y-1 border-l border-border pl-3">
                    {previous.map((version) => (
                      <li key={version.id} className="text-muted-foreground">
                        Версия {version.version}: {formatQuantity(version.value)} {meter.unit}, снято {dateRu(version.readAt)}
                        {version.kind === "REGULAR" ? ` за ${formatPeriodRu(version.period)}` : ""} · {version.statusLabel} · внёс{" "}
                        {version.submittedBy?.name ?? "—"} {dateTimeRu(version.submittedAt)}
                        {version.photoUrl ? (
                          <>
                            {" · "}
                            <a className="text-primary underline" href={version.photoUrl} target="_blank" rel="noreferrer">
                              фото
                            </a>
                          </>
                        ) : null}
                        {version.returnReason ? ` · возвращено: ${version.returnReason}` : ""}
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-3" aria-labelledby="events-title">
        <h2 id="events-title" className="text-lg font-medium">
          Замены и обнуления
        </h2>
        {events.length === 0 ? <p className="text-sm text-muted-foreground">Замен не было.</p> : null}
        <ul className="space-y-3">
          {events.map((event) => (
            <li key={event.id} className={cn("rounded-xl border border-border px-4 py-3 text-sm", event.isCancelled && "opacity-70")}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <p className={cn("font-medium", event.isCancelled && "line-through")}>
                    {event.kindLabel[0]?.toUpperCase()}
                    {event.kindLabel.slice(1)} {dateRu(event.occurredAt)}
                  </p>
                  <p>
                    Конечное показание {formatQuantity(event.finalValue)}, начальное {formatQuantity(event.initialValue)} {meter.unit}
                    {event.newSerial ? ` · номер ${event.previousSerial} → ${event.newSerial}` : ""}
                    {event.coefficientAfter ? ` · коэффициент ${event.coefficientBefore} → ${event.coefficientAfter}` : ""}
                  </p>
                  <p className="text-muted-foreground">
                    Оформил {event.createdBy.name} {dateTimeRu(event.createdAt)}
                    {event.reason ? ` · ${event.reason}` : ""}
                  </p>
                  {event.isCancelled ? (
                    <p className="text-destructive">
                      Отменена {dateTimeRu(event.cancelledAt)}
                      {event.cancelledBy ? `, ${event.cancelledBy.name}` : ""}: {event.cancelReason}
                    </p>
                  ) : null}
                </div>
                {access.canManage && !event.isCancelled && event.id === latestEvent?.id ? (
                  <Button type="button" variant="outline" className="w-full sm:w-auto" onClick={() => setDialog({ kind: "cancelEvent", event })}>
                    Отменить
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      </section>

      {meter.isShared ? (
        <section className="space-y-3" aria-labelledby="shares-title">
          <h2 id="shares-title" className="text-lg font-medium">
            Доли помещений
          </h2>
          {meter.shares.length === 0 ? (
            <p className="text-sm text-destructive">Доли не заданы: расход общего прибора не распределится по помещениям.</p>
          ) : (
            <ul className="space-y-1 text-sm">
              {meter.shares.map((share) => (
                <li key={share.premiseId}>
                  Помещение {share.premiseNumber}: {share.percent}%
                </li>
              ))}
              <li className={cn("text-muted-foreground", Math.abs(shareTotal - 100) > 0.0001 && "text-destructive")}>
                Итого: {Number(shareTotal.toFixed(4))}%
              </li>
            </ul>
          )}
          {access.canManage ? (
            <Button type="button" variant="outline" disabled={!options} onClick={() => setDialog({ kind: "shares" })}>
              Изменить доли
            </Button>
          ) : null}
        </section>
      ) : null}

      {dialog?.kind === "reading" ? (
        <ReadingDialog
          meter={{ ...meter, place }}
          photoRequired={access.photoRequired}
          allowBoundary
          correcting={dialog.correcting}
          onClose={() => setDialog(null)}
          onSaved={(message) => refresh(message)}
        />
      ) : null}
      {dialog?.kind === "return" ? (
        <ReturnDialog item={dialog.reading} onClose={() => setDialog(null)} onSaved={() => refresh("Показание возвращено на исправление.")} />
      ) : null}
      {dialog?.kind === "event" ? (
        <EventDialog meter={meter} onClose={() => setDialog(null)} onSaved={() => refresh("Замена оформлена.")} />
      ) : null}
      {dialog?.kind === "cancelEvent" ? (
        <CancelEventDialog
          meterId={meter.id}
          event={dialog.event}
          onClose={() => setDialog(null)}
          onSaved={() => refresh("Замена отменена.")}
        />
      ) : null}
      {dialog?.kind === "edit" && options ? (
        <EditMeterDialog meter={meter} options={options} onClose={() => setDialog(null)} onSaved={() => refresh("Данные прибора сохранены.")} />
      ) : null}
      {dialog?.kind === "shares" && options ? (
        <SharesDialog meter={meter} options={options} onClose={() => setDialog(null)} onSaved={() => refresh("Доли сохранены.")} />
      ) : null}
    </div>
  )
}

function EventDialog({ meter, onClose, onSaved }: { meter: MeterDto; onClose: () => void; onSaved: () => Promise<void> }) {
  const today = todayIn(CUSTOMER_TIME_ZONE, new Date())
  const [kind, setKind] = useState<"REPLACEMENT" | "RESET">("REPLACEMENT")
  const [occurredAt, setOccurredAt] = useState(today)
  const [finalValue, setFinalValue] = useState("")
  const [initialValue, setInitialValue] = useState("0")
  const [newSerial, setNewSerial] = useState("")
  const [coefficientAfter, setCoefficientAfter] = useState("")
  const [reason, setReason] = useState("")
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)

  async function submit() {
    setSaving(true)
    setError("")
    const result = await requestJson(`/api/meters/${encodeURIComponent(meter.id)}/events`, {
      method: "POST",
      body: {
        kind,
        occurredAt,
        finalValue: normalizeDecimal(finalValue),
        initialValue: normalizeDecimal(initialValue),
        ...(kind === "REPLACEMENT" && newSerial.trim() ? { newSerial: newSerial.trim() } : {}),
        ...(kind === "REPLACEMENT" && coefficientAfter.trim() ? { coefficientAfter: normalizeDecimal(coefficientAfter) } : {}),
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      },
    })
    setSaving(false)
    if (!result.ok) {
      setError(result.error)
      return
    }
    await onSaved()
  }

  return (
    <MeterModal
      title="Замена или обнуление прибора"
      subtitle={`${meter.resourceLabel}, № ${meter.serialNumber}`}
      error={error}
      saving={saving}
      submitLabel="Оформить"
      onClose={onClose}
      onSubmit={() => void submit()}
    >
      <div className="space-y-1.5">
        <Label htmlFor="event-kind">Что произошло</Label>
        <select id="event-kind" className={selectClass} value={kind} onChange={(event) => setKind(event.target.value as typeof kind)}>
          <option value="REPLACEMENT">Замена прибора</option>
          <option value="RESET">Обнуление счётчика (переход через ноль)</option>
        </select>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="event-date">Дата</Label>
        <Input
          id="event-date"
          type="date"
          required
          max={today}
          className="w-full min-w-0"
          value={occurredAt}
          onChange={(event) => setOccurredAt(event.target.value)}
        />
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="event-final">Конечное показание старого, {meter.unit}</Label>
          <Input
            id="event-final"
            inputMode="decimal"
            required
            className="w-full min-w-0"
            value={finalValue}
            onChange={(event) => setFinalValue(event.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="event-initial">Начальное показание {kind === "REPLACEMENT" ? "нового" : "после обнуления"}</Label>
          <Input
            id="event-initial"
            inputMode="decimal"
            required
            className="w-full min-w-0"
            value={initialValue}
            onChange={(event) => setInitialValue(event.target.value)}
          />
        </div>
      </div>
      {kind === "REPLACEMENT" ? (
        <>
          <div className="space-y-1.5">
            <Label htmlFor="event-serial">Номер нового прибора</Label>
            <Input id="event-serial" className="w-full min-w-0" value={newSerial} onChange={(event) => setNewSerial(event.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="event-coefficient">Коэффициент нового прибора, если меняется</Label>
            <Input
              id="event-coefficient"
              inputMode="decimal"
              className="w-full min-w-0"
              placeholder={`сейчас ${meter.coefficient}`}
              value={coefficientAfter}
              onChange={(event) => setCoefficientAfter(event.target.value)}
            />
          </div>
        </>
      ) : null}
      <div className="space-y-1.5">
        <Label htmlFor="event-reason">Основание (акт, причина)</Label>
        <Textarea id="event-reason" rows={2} value={reason} onChange={(event) => setReason(event.target.value)} />
      </div>
      <p className="text-xs text-muted-foreground">
        Расход до замены считается по старому прибору до конечного показания, после — по новому от начального.
      </p>
    </MeterModal>
  )
}

function CancelEventDialog({
  meterId,
  event,
  onClose,
  onSaved,
}: {
  meterId: string
  event: EventDto
  onClose: () => void
  onSaved: () => Promise<void>
}) {
  const [reason, setReason] = useState("")
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)

  async function submit() {
    setSaving(true)
    setError("")
    const result = await requestJson(`/api/meters/${encodeURIComponent(meterId)}/events/${encodeURIComponent(event.id)}`, {
      method: "PATCH",
      body: { action: "CANCEL", reason: reason.trim() },
    })
    setSaving(false)
    if (!result.ok) {
      setError(result.error)
      return
    }
    await onSaved()
  }

  return (
    <MeterModal
      title="Отмена замены"
      subtitle={`${event.kindLabel} от ${dateRu(event.occurredAt)}`}
      error={error}
      saving={saving}
      submitLabel="Отменить замену"
      onClose={onClose}
      onSubmit={() => void submit()}
    >
      <div className="space-y-1.5">
        <Label htmlFor="cancel-reason">Причина отмены</Label>
        <Textarea id="cancel-reason" rows={3} required minLength={3} value={reason} onChange={(item) => setReason(item.target.value)} />
        <p className="text-xs text-muted-foreground">Номер и коэффициент вернутся к прежним; запись останется в истории.</p>
      </div>
    </MeterModal>
  )
}

function EditMeterDialog({
  meter,
  options,
  onClose,
  onSaved,
}: {
  meter: MeterDto
  options: MeterOptions
  onClose: () => void
  onSaved: () => Promise<void>
}) {
  const building = options.buildings.find((item) => item.id === meter.building.id)
  const [serialNumber, setSerialNumber] = useState(meter.serialNumber)
  const [premiseId, setPremiseId] = useState(meter.premise?.id ?? "")
  const [groupName, setGroupName] = useState(meter.groupName)
  const [responsibleId, setResponsibleId] = useState(meter.responsible?.id ?? "")
  const [coefficient, setCoefficient] = useState(meter.coefficient)
  const [note, setNote] = useState(meter.note)
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)

  async function submit() {
    const patch: Record<string, unknown> = {}
    if (serialNumber.trim() !== meter.serialNumber) patch.serialNumber = serialNumber.trim()
    if (!meter.isShared && (premiseId || null) !== (meter.premise?.id ?? null)) patch.premiseId = premiseId || null
    if (meter.isShared && groupName.trim() !== meter.groupName) patch.groupName = groupName.trim()
    if ((responsibleId || null) !== (meter.responsible?.id ?? null)) patch.responsibleId = responsibleId || null
    if (normalizeDecimal(coefficient) !== meter.coefficient) patch.coefficient = normalizeDecimal(coefficient)
    if (note.trim() !== meter.note) patch.note = note.trim()
    if (Object.keys(patch).length === 0) {
      onClose()
      return
    }
    setSaving(true)
    setError("")
    const result = await requestJson(`/api/meters/${encodeURIComponent(meter.id)}`, { method: "PATCH", body: patch })
    setSaving(false)
    if (!result.ok) {
      setError(result.error)
      return
    }
    await onSaved()
  }

  return (
    <MeterModal title="Данные прибора" subtitle={meterPlace(meter)} error={error} saving={saving} onClose={onClose} onSubmit={() => void submit()}>
      <div className="space-y-1.5">
        <Label htmlFor="edit-serial">Заводской номер</Label>
        <Input id="edit-serial" required className="w-full min-w-0" value={serialNumber} onChange={(event) => setSerialNumber(event.target.value)} />
      </div>
      {meter.isShared ? (
        <div className="space-y-1.5">
          <Label htmlFor="edit-group">Группа помещений</Label>
          <Input id="edit-group" className="w-full min-w-0" value={groupName} onChange={(event) => setGroupName(event.target.value)} />
        </div>
      ) : (
        <div className="space-y-1.5">
          <Label htmlFor="edit-premise">Помещение</Label>
          <select id="edit-premise" className={selectClass} value={premiseId} onChange={(event) => setPremiseId(event.target.value)}>
            <option value="">Без помещения (прибор здания)</option>
            {building?.premises.map((item) => (
              <option key={item.id} value={item.id}>
                {item.number}
              </option>
            ))}
          </select>
        </div>
      )}
      <div className="space-y-1.5">
        <Label htmlFor="edit-responsible">Ответственный за показания</Label>
        <select id="edit-responsible" className={selectClass} value={responsibleId} onChange={(event) => setResponsibleId(event.target.value)}>
          <option value="">Не назначен</option>
          {options.responsibles.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="edit-coefficient">Коэффициент</Label>
        <Input
          id="edit-coefficient"
          inputMode="decimal"
          className="w-full min-w-0"
          value={coefficient}
          onChange={(event) => setCoefficient(event.target.value)}
        />
        <p className="text-xs text-muted-foreground">
          После первого показания номер и коэффициент меняются только заменой прибора — так расход прошлых периодов не
          пересчитается задним числом.
        </p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="edit-note">Заметка для персонала</Label>
        <Textarea id="edit-note" rows={2} value={note} onChange={(event) => setNote(event.target.value)} />
      </div>
    </MeterModal>
  )
}

function SharesDialog({
  meter,
  options,
  onClose,
  onSaved,
}: {
  meter: MeterDto
  options: MeterOptions
  onClose: () => void
  onSaved: () => Promise<void>
}) {
  const premises = options.buildings.find((item) => item.id === meter.building.id)?.premises ?? []
  const [rows, setRows] = useState(
    meter.shares.length > 0
      ? meter.shares.map((share) => ({ premiseId: share.premiseId, percent: share.percent }))
      : [{ premiseId: "", percent: "" }],
  )
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)
  const total = rows.reduce((sum, row) => sum + (Number(normalizeDecimal(row.percent)) || 0), 0)

  function update(index: number, patch: Partial<{ premiseId: string; percent: string }>) {
    setRows((current) => current.map((row, position) => (position === index ? { ...row, ...patch } : row)))
  }

  async function submit() {
    setSaving(true)
    setError("")
    const result = await requestJson(`/api/meters/${encodeURIComponent(meter.id)}/shares`, {
      method: "PUT",
      body: {
        shares: rows
          .filter((row) => row.premiseId || row.percent)
          .map((row) => ({ premiseId: row.premiseId, percent: normalizeDecimal(row.percent) })),
      },
    })
    setSaving(false)
    if (!result.ok) {
      setError(result.error)
      return
    }
    await onSaved()
  }

  return (
    <MeterModal title="Доли помещений" subtitle={meterPlace(meter)} error={error} saving={saving} onClose={onClose} onSubmit={() => void submit()}>
      <p className="text-sm text-muted-foreground">Расход общего прибора делится по долям; сумма долей — 100%.</p>
      <ul className="space-y-2">
        {rows.map((row, index) => (
          <li key={index} className="grid grid-cols-[1fr_6rem_auto] items-end gap-2">
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor={`share-premise-${index}`}>Помещение</Label>
              <select
                id={`share-premise-${index}`}
                className={selectClass}
                value={row.premiseId}
                onChange={(event) => update(index, { premiseId: event.target.value })}
              >
                <option value="">—</option>
                {premises.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.number}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`share-percent-${index}`}>%</Label>
              <Input
                id={`share-percent-${index}`}
                inputMode="decimal"
                className="w-full min-w-0"
                value={row.percent}
                onChange={(event) => update(index, { percent: event.target.value })}
              />
            </div>
            <Button
              type="button"
              variant="outline"
              aria-label="Убрать строку"
              onClick={() => setRows((current) => current.filter((_, position) => position !== index))}
            >
              ×
            </Button>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button type="button" variant="outline" onClick={() => setRows((current) => [...current, { premiseId: "", percent: "" }])}>
          Добавить помещение
        </Button>
        <span className={cn("text-sm", Math.abs(total - 100) > 0.0001 ? "text-destructive" : "text-muted-foreground")}>
          Итого: {Number(total.toFixed(4))}%
        </span>
      </div>
    </MeterModal>
  )
}
