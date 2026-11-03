"use client"

import { useState } from "react"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import type { ReadingDto } from "@/lib/billing/meters-dto"
import { CUSTOMER_TIME_ZONE, formatPeriodRu, periodOf, previousPeriod, todayIn } from "@/lib/billing/period"
import { READING_GRACE_DAYS } from "@/lib/billing/readings"
import { normalizeDecimal, requestJson, uploadMeterPhoto } from "./http"
import { MeterModal, selectClass } from "./modal"

export type ReadingMeter = { id: string; serialNumber: string; resourceLabel: string; unit: string; place: string }

/** Показание за месяц снимают до 10-го числа следующего месяца: в начале месяца по умолчанию — прошлый период. */
export function defaultReadingPeriod(today: string) {
  const period = periodOf(today)
  return Number(today.slice(8, 10)) <= READING_GRACE_DAYS ? previousPeriod(period) : period
}

function newKey() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`
}

/**
 * Ввод показания с фото (ТЗ 3.5.1) или исправление действующего (новая версия с причиной).
 * Фото загружается до показания; повтор после ошибки не создаёт второй файл.
 */
export function ReadingDialog({
  meter,
  photoRequired,
  allowBoundary,
  correcting,
  onClose,
  onSaved,
}: {
  meter: ReadingMeter
  photoRequired: boolean
  /** Показание на дату смены тарифа вносит персонал УК. */
  allowBoundary: boolean
  correcting?: ReadingDto
  onClose: () => void
  onSaved: (message: string) => Promise<void> | void
}) {
  const today = todayIn(CUSTOMER_TIME_ZONE, new Date())
  const [kind, setKind] = useState<"REGULAR" | "BOUNDARY">(correcting?.kind ?? "REGULAR")
  const [period, setPeriod] = useState(correcting?.period ?? defaultReadingPeriod(today))
  const [readAt, setReadAt] = useState(correcting?.readAt ?? today)
  const [value, setValue] = useState(correcting?.value ?? "")
  const [note, setNote] = useState(correcting?.note ?? "")
  const [reason, setReason] = useState("")
  const [photo, setPhoto] = useState<File | null>(null)
  const [photoKey, setPhotoKey] = useState(newKey)
  const [uploaded, setUploaded] = useState<{ key: string; id: string } | null>(null)
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)

  const hasPhoto = Boolean(photo) || Boolean(correcting?.photoUrl)
  const title = correcting ? "Исправление показания" : "Новое показание"

  async function submit() {
    setError("")
    if (photoRequired && !hasPhoto) {
      setError("Приложите фотографию прибора с показанием.")
      return
    }
    setSaving(true)
    let photoFileId: string | undefined
    if (photo) {
      if (uploaded?.key === photoKey) {
        photoFileId = uploaded.id
      } else {
        const result = await uploadMeterPhoto(photo, photoKey)
        if (!result.ok) {
          setSaving(false)
          setError(result.error)
          return
        }
        photoFileId = result.data.file.id
        setUploaded({ key: photoKey, id: photoFileId })
      }
    }
    const fields = {
      kind,
      period: kind === "REGULAR" ? period : null,
      readAt,
      value: normalizeDecimal(value),
      ...(photoFileId ? { photoFileId } : {}),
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
      subtitle={`${meter.resourceLabel}, № ${meter.serialNumber} · ${meter.place}`}
      error={error}
      saving={saving}
      submitLabel={correcting ? "Сохранить исправление" : "Отправить показание"}
      onClose={onClose}
      onSubmit={() => void submit()}
    >
      {allowBoundary ? (
        <div className="space-y-1.5">
          <Label htmlFor="reading-kind">Вид показания</Label>
          <select
            id="reading-kind"
            className={selectClass}
            value={kind}
            onChange={(event) => setKind(event.target.value as "REGULAR" | "BOUNDARY")}
          >
            <option value="REGULAR">За расчётный период</option>
            <option value="BOUNDARY">На дату смены тарифа</option>
          </select>
        </div>
      ) : null}
      {kind === "REGULAR" ? (
        <div className="space-y-1.5">
          <Label htmlFor="reading-period">Период</Label>
          <Input
            id="reading-period"
            type="month"
            required
            className="w-full min-w-0"
            value={period}
            max={periodOf(today)}
            onChange={(event) => setPeriod(event.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            {period ? `Показание за ${formatPeriodRu(period)}. ` : ""}Снимается в последние дни месяца или до 10-го числа следующего.
          </p>
        </div>
      ) : null}
      <div className="space-y-1.5">
        <Label htmlFor="reading-date">Дата снятия</Label>
        <Input
          id="reading-date"
          type="date"
          required
          className="w-full min-w-0"
          value={readAt}
          max={today}
          onChange={(event) => setReadAt(event.target.value)}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="reading-value">Показание, {meter.unit}</Label>
        <Input
          id="reading-value"
          inputMode="decimal"
          autoComplete="off"
          required
          className="w-full min-w-0"
          placeholder="Например, 1257,5"
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="reading-photo">
          Фото прибора{photoRequired ? " (обязательно)" : ""}
          {correcting?.photoUrl ? " — новое фото заменит прежнее" : ""}
        </Label>
        <Input
          id="reading-photo"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          capture="environment"
          className="w-full min-w-0"
          onChange={(event) => {
            setPhoto(event.target.files?.[0] ?? null)
            setPhotoKey(newKey())
          }}
        />
        {correcting?.photoUrl ? (
          <a className="text-xs text-primary underline" href={correcting.photoUrl} target="_blank" rel="noreferrer">
            Прежнее фото
          </a>
        ) : null}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="reading-note">Комментарий</Label>
        <Textarea id="reading-note" rows={2} value={note} onChange={(event) => setNote(event.target.value)} />
      </div>
      {correcting ? (
        <div className="space-y-1.5">
          <Label htmlFor="reading-reason">Причина исправления</Label>
          <Textarea
            id="reading-reason"
            rows={2}
            required
            minLength={3}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            Прежняя версия сохранится в истории, исправление снова пройдёт проверку.
          </p>
        </div>
      ) : null}
    </MeterModal>
  )
}
