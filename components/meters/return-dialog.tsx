"use client"

import { useState } from "react"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import type { ReadingDto } from "@/lib/billing/meters-dto"
import { formatPeriodRu } from "@/lib/billing/period"
import { formatQuantity, requestJson } from "./http"
import { MeterModal } from "./modal"
import { dateRu } from "./view"

/** Возврат показания на исправление с причиной: её увидит тот, кто вносил показание. */
export function ReturnDialog({
  item,
  onClose,
  onSaved,
}: {
  item: Pick<ReadingDto, "id" | "meterId" | "value" | "period" | "kind" | "readAt">
  onClose: () => void
  onSaved: () => Promise<void>
}) {
  const [reason, setReason] = useState("")
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)

  async function submit() {
    setSaving(true)
    setError("")
    const result = await requestJson(`/api/meters/${encodeURIComponent(item.meterId)}/readings/${encodeURIComponent(item.id)}`, {
      method: "PATCH",
      body: { action: "RETURN", reason: reason.trim() },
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
      subtitle={`${formatQuantity(item.value)} · ${item.kind === "REGULAR" ? formatPeriodRu(item.period) : dateRu(item.readAt)}`}
      error={error}
      saving={saving}
      submitLabel="Вернуть"
      onClose={onClose}
      onSubmit={() => void submit()}
    >
      <div className="space-y-1.5">
        <Label htmlFor="return-reason">Что исправить</Label>
        <Textarea
          id="return-reason"
          rows={3}
          required
          minLength={3}
          placeholder="Например: на фото не видно последние цифры"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
        <p className="text-xs text-muted-foreground">Причину увидит тот, кто внёс показание.</p>
      </div>
    </MeterModal>
  )
}
