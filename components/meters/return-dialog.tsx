"use client"

import { useState } from "react"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import type { ReadingDto } from "@/lib/billing/meters-dto"
import { formatPeriodRu } from "@/lib/billing/period"
import { formatQuantity, requestJson } from "./http"
import { MeterModal } from "./modal"
import { PhotoThumb } from "./photo"
import { dateRu } from "./view"

const MIN_REASON = 3

/**
 * Вернуть показание на исправление: причина обязательна, её увидит тот, кто вносил показание.
 * Фото показаний - рядом с цифрами, чтобы проверяющий сверил их, не выходя из формы.
 */
export function ReturnDialog({
  item,
  unit,
  onClose,
  onSaved,
}: {
  item: Pick<ReadingDto, "id" | "meterId" | "value" | "period" | "kind" | "readAt"> & { photoUrl?: string | null }
  unit?: string
  onClose: () => void
  onSaved: () => Promise<void>
}) {
  const [reason, setReason] = useState("")
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)
  const trimmed = reason.trim()
  const short = trimmed.length < MIN_REASON

  async function submit() {
    if (short) {
      setError("Укажите причину возврата: не короче 3 символов.")
      return
    }
    setSaving(true)
    setError("")
    const result = await requestJson(`/api/meters/${encodeURIComponent(item.meterId)}/readings/${encodeURIComponent(item.id)}`, {
      method: "PATCH",
      body: { action: "RETURN", reason: trimmed },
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
      title="Вернуть показание на исправление"
      subtitle={`${item.kind === "REGULAR" ? formatPeriodRu(item.period) : `на дату смены тарифа ${dateRu(item.readAt)}`}`}
      error={error}
      saving={saving}
      submitLabel="Вернуть"
      submitDisabled={short}
      onClose={onClose}
      onSubmit={() => void submit()}
    >
      <div className="flex items-center gap-3 rounded-lg border bg-muted/40 p-3">
        <PhotoThumb url={item.photoUrl} alt="Фото показаний прибора" />
        <p className="min-w-0 text-sm">
          <span className="block text-muted-foreground">Внесено</span>
          <span className="text-2xl font-semibold tabular-nums">
            {formatQuantity(item.value)}
            {unit ? ` ${unit}` : ""}
          </span>
          <span className="block tabular-nums text-muted-foreground">снято {dateRu(item.readAt)}</span>
        </p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="return-reason">Что исправить (обязательно)</Label>
        <Textarea
          id="return-reason"
          rows={3}
          required
          minLength={MIN_REASON}
          aria-describedby="return-reason-hint"
          placeholder="Например: на фото 4358, а внесено 4338"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
        <p id="return-reason-hint" className="text-xs text-muted-foreground">
          Причину увидит тот, кто внёс показание. Без причины вернуть нельзя{short ? ` - не короче ${MIN_REASON} символов` : ""}.
        </p>
      </div>
    </MeterModal>
  )
}
