"use client"

import { CircleAlert, History } from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Rational } from "@/lib/billing/decimal"
import type { MeterDto, ReadingDto } from "@/lib/billing/meters-dto"
import { CUSTOMER_TIME_ZONE, formatDateRu, formatPeriodRu, isPeriod, periodOf, previousPeriod, todayIn, cycleStart } from "@/lib/billing/period"
import { READING_GRACE_DAYS } from "@/lib/billing/readings"
import { cycleRangeShort, readingDeadline, suggestReadingPeriod } from "./format"
import { formatQuantity, normalizeDecimal, requestJson } from "./http"
import { MeterModal, selectClass } from "./modal"
import { EMPTY_PHOTO, PhotoField, type PhotoValue } from "./photo"

export type ReadingMeter = {
  id: string
  serialNumber: string
  resourceLabel: string
  unit: string
  place: string
  /** День начала расчётного периода; если не передан, форма сама запросит карточку прибора. */
  periodStartDay?: number
}

/** Показание за месяц можно снять до 10-го числа следующего: в начале месяца по умолчанию - прошлый период. */
export function defaultReadingPeriod(today: string) {
  const period = periodOf(today)
  return Number(today.slice(8, 10)) <= READING_GRACE_DAYS ? previousPeriod(period) : period
}

type Context = { readings: ReadingDto[]; startDay: number }

/**
 * Ввод показания с фото (ТЗ 3.5.1) или исправление существующего (новая версия с причиной).
 * Крупное поле цифр, подсказка предыдущего показания и допустимого диапазона, фото загружается сразу
 * с понятной ошибкой и повтором. Сервер проверяет всё повторно: подсказки - удобство, не защита.
 */
export function ReadingDialog({
  meter,
  photoRequired,
  allowBoundary,
  correcting,
  initialKind,
  initialReadAt,
  onClose,
  onSaved,
}: {
  meter: ReadingMeter
  photoRequired: boolean
  /** Показание на дату смены тарифа: для персонала УК. */
  allowBoundary: boolean
  correcting?: ReadingDto
  initialKind?: "REGULAR" | "BOUNDARY"
  initialReadAt?: string | null
  onClose: () => void
  onSaved: (message: string) => Promise<void> | void
}) {
  const today = todayIn(CUSTOMER_TIME_ZONE, new Date())
  const [kind, setKind] = useState<"REGULAR" | "BOUNDARY">(correcting?.kind ?? initialKind ?? "REGULAR")
  const [periodInput, setPeriodInput] = useState<string | null>(correcting?.period ?? null)
  const [readAt, setReadAt] = useState(correcting?.readAt ?? initialReadAt ?? today)
  const [value, setValue] = useState(correcting?.value ?? "")
  const [note, setNote] = useState(correcting?.note ?? "")
  const [reason, setReason] = useState("")
  const [photo, setPhoto] = useState<PhotoValue>(EMPTY_PHOTO)
  const [context, setContext] = useState<Context | null>(null)
  const [contextFailed, setContextFailed] = useState(false)
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let cancelled = false
    const needCard = meter.periodStartDay === undefined
    void Promise.all([
      requestJson<{ items: ReadingDto[] }>(`/api/meters/${encodeURIComponent(meter.id)}/readings`),
      needCard ? requestJson<{ meter: MeterDto }>(`/api/meters/${encodeURIComponent(meter.id)}`) : Promise.resolve(null),
    ]).then(([readings, card]) => {
      if (cancelled) return
      if (!readings.ok) {
        setContextFailed(true)
        return
      }
      setContext({ readings: readings.data.items, startDay: meter.periodStartDay ?? (card && card.ok ? card.data.meter.periodStartDay : 1) })
    })
    return () => {
      cancelled = true
    }
  }, [meter.id, meter.periodStartDay])

  const startDay = context?.startDay ?? meter.periodStartDay ?? 1
  const suggested = context ? suggestReadingPeriod(today, startDay, context.readings) : defaultReadingPeriod(today)
  const period = periodInput ?? suggested

  const previous = useMemo(() => {
    if (!context) return null
    const candidates = context.readings.filter(
      (item) => item.id !== correcting?.id && item.status !== "RETURNED" && (!readAt || item.readAt <= readAt),
    )
    candidates.sort((a, b) => (a.readAt === b.readAt ? b.version - a.version : a.readAt < b.readAt ? 1 : -1))
    return candidates[0] ?? null
  }, [context, correcting?.id, readAt])

  const parsed = Rational.tryParse(normalizeDecimal(value))
  const belowPrevious = Boolean(previous && parsed && parsed.lt(previous.value))
  const windowFrom = kind === "REGULAR" && isPeriod(period) ? cycleStart(period, startDay) : null
  const windowTo = kind === "REGULAR" && isPeriod(period) ? readingDeadline(period, startDay) : null
  const outsideWindow = Boolean(windowFrom && windowTo && readAt && (readAt < windowFrom || readAt > windowTo))

  const title = correcting ? "Исправление показания" : "Новое показание"
  const photoBlocking = photo.status === "uploading"

  async function submit() {
    setError("")
    if (photo.status === "failed") {
      setError("Фото не отправлено: повторите отправку или уберите его.")
      return
    }
    if (photoRequired && !photo.fileId && !correcting?.photoUrl) {
      setError("Приложите фото прибора с показанием.")
      return
    }
    setSaving(true)
    const fields = {
      kind,
      period: kind === "REGULAR" ? period : null,
      readAt,
      value: normalizeDecimal(value),
      ...(photo.fileId ? { photoFileId: photo.fileId } : {}),
      note: note.trim(),
    }
    const result = correcting
      ? await requestJson(`/api/meters/${encodeURIComponent(meter.id)}/readings/${encodeURIComponent(correcting.id)}`, {
          method: "PATCH",
          body: { action: "CORRECT", reason: reason.trim(), ...fields },
        })
      : await requestJson(`/api/meters/${encodeURIComponent(meter.id)}/readings`, { method: "POST", body: fields })
    setSaving(false)
    if (!result.ok) {
      setError(result.error)
      return
    }
    await onSaved(correcting ? "Исправление сохранено и отправлено на проверку." : "Показание отправлено на проверку.")
  }

  return (
    <MeterModal
      title={title}
      subtitle={`${meter.resourceLabel}, № ${meter.serialNumber}${meter.place ? ` · ${meter.place}` : ""}`}
      error={error}
      saving={saving}
      submitDisabled={photoBlocking}
      submitLabel={correcting ? "Сохранить исправление" : "Отправить показание"}
      onClose={onClose}
      onSubmit={() => void submit()}
    >
      <div className="space-y-1.5 rounded-lg border bg-muted/40 p-3 text-sm" aria-label="Подсказка по показанию">
        {previous ? (
          <p className="flex items-start gap-2">
            <History className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span>
              Предыдущее показание:{" "}
              <span className="font-semibold tabular-nums">
                {formatQuantity(previous.value)} {meter.unit}
              </span>{" "}
              от <span className="tabular-nums">{formatDateRu(previous.readAt)}</span> ({previous.statusLabel}). Новое не может быть меньше.
            </span>
          </p>
        ) : context ? (
          <p className="text-muted-foreground">Предыдущих показаний нет: нужно показание не меньше начального значения прибора.</p>
        ) : contextFailed ? (
          <p className="text-muted-foreground">Предыдущее показание не удалось загрузить: сервер проверит значение при отправке.</p>
        ) : (
          <p className="text-muted-foreground">Загружаем предыдущее показание...</p>
        )}
        {kind === "REGULAR" && windowFrom && windowTo ? (
          <p className="text-muted-foreground">
            Период {formatPeriodRu(period)}, <span className="tabular-nums">{cycleRangeShort(period, startDay)}</span>: показание принимается с{" "}
            <span className="tabular-nums">{formatDateRu(windowFrom)}</span> по <span className="tabular-nums">{formatDateRu(windowTo)}</span>.
          </p>
        ) : null}
        {kind === "BOUNDARY" ? (
          <p className="text-muted-foreground">Показание на дату смены тарифа: укажите дату смены и значение на начало этого дня.</p>
        ) : null}
      </div>

      {allowBoundary ? (
        <div className="space-y-1.5">
          <Label htmlFor="reading-kind">Вид показания</Label>
          <select id="reading-kind" className={selectClass} value={kind} onChange={(event) => setKind(event.target.value as "REGULAR" | "BOUNDARY")}>
            <option value="REGULAR">За расчётный период</option>
            <option value="BOUNDARY">На дату смены тарифа</option>
          </select>
        </div>
      ) : null}

      <div className="space-y-1.5">
        <Label htmlFor="reading-value" className="text-base">
          Показание, {meter.unit}
        </Label>
        <Input
          id="reading-value"
          inputMode="decimal"
          autoComplete="off"
          required
          aria-invalid={belowPrevious || undefined}
          aria-describedby={belowPrevious ? "reading-value-error" : undefined}
          className="h-14 w-full min-w-0 text-2xl font-semibold tabular-nums md:text-2xl"
          placeholder="Например, 1257,5"
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
        {belowPrevious && previous ? (
          <p id="reading-value-error" className="flex items-start gap-2 text-sm text-destructive">
            <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            Меньше предыдущего показания ({formatQuantity(previous.value)}). Если прибор заменён или обнулён, сначала оформите замену.
          </p>
        ) : null}
      </div>

      <PhotoField
        label="Фото прибора"
        required={photoRequired}
        existingUrl={correcting?.photoUrl}
        onChange={setPhoto}
      />

      {kind === "REGULAR" ? (
        <div className="space-y-1.5">
          <Label htmlFor="reading-period">Период</Label>
          <Input
            id="reading-period"
            type="month"
            required
            className="h-12 w-full min-w-0 tabular-nums"
            value={period}
            max={periodOf(today)}
            onChange={(event) => setPeriodInput(event.target.value)}
          />
        </div>
      ) : null}
      <div className="space-y-1.5">
        <Label htmlFor="reading-date">Дата снятия</Label>
        <Input
          id="reading-date"
          type="date"
          required
          className="h-12 w-full min-w-0 tabular-nums"
          value={readAt}
          max={today}
          onChange={(event) => setReadAt(event.target.value)}
        />
        {outsideWindow && windowFrom && windowTo ? (
          <p className="flex items-start gap-2 text-sm text-warning">
            <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            Дата вне периода: показание за {formatPeriodRu(period)} снимается с {formatDateRu(windowFrom)} по {formatDateRu(windowTo)}.
          </p>
        ) : null}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="reading-note">Комментарий</Label>
        <Textarea id="reading-note" rows={2} value={note} onChange={(event) => setNote(event.target.value)} />
      </div>
      {correcting ? (
        <div className="space-y-1.5">
          <Label htmlFor="reading-reason">Причина исправления</Label>
          <Textarea id="reading-reason" rows={2} required minLength={3} value={reason} onChange={(event) => setReason(event.target.value)} />
          <p className="text-xs text-muted-foreground">Прежняя версия сохранится в истории, исправление снова пройдёт проверку.</p>
        </div>
      ) : null}
    </MeterModal>
  )
}
