"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { BillingTabs } from "@/components/meters/billing-tabs"
import { formatAmount, normalizeDecimal, requestJson } from "@/components/meters/http"
import { MeterModal, selectClass } from "@/components/meters/modal"
import { dateRu, dateTimeRu } from "@/components/meters/view"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import type { MeterScreenAccess } from "@/lib/billing/page-access"
import { CUSTOMER_TIME_ZONE, addDays, formatDateRu, todayIn } from "@/lib/billing/period"
import { cn } from "@/lib/utils"
import type { MeterOptions } from "../meters/meters-client"

type Tariff = {
  id: string
  name: string
  resource: string
  resourceLabel: string
  unit: string
  price: string | null
  validFrom: string
  validTo: string | null
  building: { id: string; name: string } | null
  version: number
  previousId: string | null
  isCurrent: boolean
  note: string
  createdBy: { id: string; name: string | null }
  createdAt: string
}

type Dialog = { kind: "create" } | { kind: "correct"; tariff: Tariff }

function validity(tariff: Pick<Tariff, "validFrom" | "validTo">) {
  return tariff.validTo ? `с ${dateRu(tariff.validFrom)} по ${dateRu(tariff.validTo)}` : `с ${dateRu(tariff.validFrom)}, без срока`
}

export function TariffsClient({ access }: { access: MeterScreenAccess }) {
  const [items, setItems] = useState<Tariff[]>([])
  const [options, setOptions] = useState<MeterOptions | null>(null)
  const [resource, setResource] = useState("")
  const [buildingId, setBuildingId] = useState("")
  const [history, setHistory] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [dialog, setDialog] = useState<Dialog | null>(null)

  const load = useCallback(async () => {
    const params = new URLSearchParams()
    if (resource) params.set("resource", resource)
    if (buildingId) params.set("buildingId", buildingId)
    if (history) params.set("history", "true")
    const result = await requestJson<{ items: Tariff[] }>(`/api/tariffs?${params}`)
    if (!result.ok) {
      setError(result.error)
      return
    }
    setError("")
    setItems(result.data.items)
  }, [resource, buildingId, history])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- список загружается при смене фильтров
    void load()
  }, [load])

  useEffect(() => {
    let cancelled = false
    void requestJson<MeterOptions>("/api/meters/options").then((result) => {
      if (!cancelled && result.ok) setOptions(result.data)
    })
    return () => {
      cancelled = true
    }
  }, [])

  const groups = useMemo(() => {
    const map = new Map<string, Tariff[]>()
    for (const tariff of items) map.set(tariff.resourceLabel, [...(map.get(tariff.resourceLabel) ?? []), tariff])
    return [...map.entries()]
  }, [items])

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <BillingTabs active="/admin/tariffs" showBilling />
        <h1 className="text-2xl font-semibold">Тарифы</h1>
        <p className="text-sm text-muted-foreground">
          Цена за единицу ресурса и сроки действия. Тариф здания применяется вместо общего. Исправление создаёт новую
          версию: подтверждённые расчёты остаются с той версией, по которой считались.
        </p>
      </div>
      {notice ? (
        <p className="text-sm text-muted-foreground" role="status">
          {notice}
        </p>
      ) : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <div className="space-y-1.5">
          <Label htmlFor="tariffs-resource">Ресурс</Label>
          <select id="tariffs-resource" className={selectClass} value={resource} onChange={(event) => setResource(event.target.value)}>
            <option value="">Все ресурсы</option>
            {options?.resources.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="tariffs-building">Здание</Label>
          <select id="tariffs-building" className={selectClass} value={buildingId} onChange={(event) => setBuildingId(event.target.value)}>
            <option value="">Все здания</option>
            {options?.buildings.map((building) => (
              <option key={building.id} value={building.id}>
                {building.name}
              </option>
            ))}
          </select>
        </div>
        <label className="flex h-10 items-center gap-2 text-sm">
          <input type="checkbox" checked={history} onChange={(event) => setHistory(event.target.checked)} />
          Прежние версии
        </label>
      </div>

      {access.canManageBilling ? (
        <Button type="button" disabled={!options} onClick={() => setDialog({ kind: "create" })}>
          Новый тариф
        </Button>
      ) : null}
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      {items.length === 0 && !error ? <p className="text-sm text-muted-foreground">Тарифов пока нет.</p> : null}

      {groups.map(([label, tariffs]) => (
        <section key={label} className="space-y-3" aria-label={label}>
          <h2 className="text-lg font-medium">{label}</h2>
          <ul className="space-y-3">
            {tariffs.map((tariff) => (
              <li key={tariff.id} className={cn("rounded-xl border border-border px-4 py-3", !tariff.isCurrent && "opacity-70")}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1 text-sm">
                    <p className="text-base font-medium">
                      {tariff.name}: {formatAmount(tariff.price)} ₽ за {tariff.unit}
                    </p>
                    <p>
                      {validity(tariff)} · {tariff.building ? tariff.building.name : "все здания"}
                    </p>
                    <p className="text-muted-foreground">
                      Версия {tariff.version}
                      {tariff.isCurrent ? "" : " (заменена исправлением)"} · {tariff.createdBy.name ?? "—"} {dateTimeRu(tariff.createdAt)}
                    </p>
                    {tariff.note ? <p className="text-muted-foreground">{tariff.note}</p> : null}
                  </div>
                  {access.canManageBilling && tariff.isCurrent ? (
                    <Button type="button" variant="outline" className="w-full sm:w-auto" onClick={() => setDialog({ kind: "correct", tariff })}>
                      Исправить
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}

      {dialog && options ? (
        <TariffDialog
          dialog={dialog}
          options={options}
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

function TariffDialog({
  dialog,
  options,
  onClose,
  onSaved,
}: {
  dialog: Dialog
  options: MeterOptions
  onClose: () => void
  onSaved: (message: string) => Promise<void>
}) {
  const today = todayIn(CUSTOMER_TIME_ZONE, new Date())
  const source = dialog.kind === "correct" ? dialog.tariff : null
  const [name, setName] = useState(source?.name ?? "")
  const [resource, setResource] = useState(source?.resource ?? options.resources[0]?.value ?? "")
  const [buildingId, setBuildingId] = useState(source?.building?.id ?? "")
  const [price, setPrice] = useState(source?.price ?? "")
  const [validFrom, setValidFrom] = useState(source?.validFrom ?? today)
  const [validTo, setValidTo] = useState(source?.validTo ?? "")
  const [note, setNote] = useState(source?.note ?? "")
  const [reason, setReason] = useState("")
  const [error, setError] = useState("")
  const [clash, setClash] = useState<Tariff | null>(null)
  const [saving, setSaving] = useState(false)

  const unit = options.resources.find((item) => item.value === resource)?.unit ?? ""

  async function create() {
    return requestJson<{ tariff: Tariff }>("/api/tariffs", {
      method: "POST",
      body: {
        name: name.trim(),
        resource,
        price: normalizeDecimal(price),
        validFrom,
        validTo: validTo || null,
        buildingId: buildingId || null,
        ...(note.trim() ? { note: note.trim() } : {}),
      },
    })
  }

  async function submit() {
    setSaving(true)
    setError("")
    setClash(null)
    if (source) {
      const body: Record<string, unknown> = { reason: reason.trim() }
      if (name.trim() !== source.name) body.name = name.trim()
      if (normalizeDecimal(price) !== source.price) body.price = normalizeDecimal(price)
      if (validFrom !== source.validFrom) body.validFrom = validFrom
      if ((validTo || null) !== source.validTo) body.validTo = validTo || null
      if (note.trim() !== source.note) body.note = note.trim()
      const result = await requestJson(`/api/tariffs/${encodeURIComponent(source.id)}`, { method: "PATCH", body })
      setSaving(false)
      if (!result.ok) {
        setError(result.error)
        return
      }
      await onSaved(`Тариф исправлен: создана версия ${source.version + 1}.`)
      return
    }
    const result = await create()
    setSaving(false)
    if (!result.ok) {
      setError(result.error)
      const details = result.details as { tariffId?: string } | undefined
      if (result.code === "TARIFF_OVERLAP" && details?.tariffId) {
        const scope = await requestJson<{ items: Tariff[] }>(`/api/tariffs?resource=${encodeURIComponent(resource)}`)
        const found = scope.ok ? scope.data.items.find((tariff) => tariff.id === details.tariffId) : undefined
        if (found && found.validFrom < validFrom) setClash(found)
      }
      return
    }
    await onSaved(`Тариф «${result.data.tariff.name}» добавлен.`)
  }

  /** Смена тарифа: прежний закрывается днём раньше (новая версия с причиной), затем добавляется новый. */
  async function closeAndCreate(previous: Tariff) {
    setSaving(true)
    setError("")
    const closeTo = addDays(validFrom, -1)
    const closed = await requestJson(`/api/tariffs/${encodeURIComponent(previous.id)}`, {
      method: "PATCH",
      body: { reason: `Смена тарифа с ${formatDateRu(validFrom)}`, validTo: closeTo },
    })
    if (!closed.ok) {
      setSaving(false)
      setError(closed.error)
      return
    }
    const result = await create()
    setSaving(false)
    if (!result.ok) {
      setClash(null)
      setError(`Прежний тариф закрыт по ${formatDateRu(closeTo)}, но новый не добавлен: ${result.error}`)
      return
    }
    await onSaved(`Тариф «${previous.name}» закрыт по ${formatDateRu(closeTo)}, новый тариф действует с ${formatDateRu(validFrom)}.`)
  }

  return (
    <MeterModal
      title={source ? "Исправление тарифа" : "Новый тариф"}
      subtitle={source ? `${source.resourceLabel}, версия ${source.version}` : undefined}
      error={error}
      saving={saving}
      onClose={onClose}
      onSubmit={() => void submit()}
    >
      {clash ? (
        <div className="space-y-2 rounded-lg border border-border p-3 text-sm">
          <p>
            Действующий тариф «{clash.name}» ({validity(clash)}) можно закрыть по {formatDateRu(addDays(validFrom, -1))} и сразу
            добавить новый.
          </p>
          <Button type="button" variant="outline" disabled={saving} onClick={() => void closeAndCreate(clash)}>
            Закрыть прежний и добавить новый
          </Button>
        </div>
      ) : null}
      <div className="space-y-1.5">
        <Label htmlFor="tariff-name">Название</Label>
        <Input id="tariff-name" required className="w-full min-w-0" value={name} onChange={(event) => setName(event.target.value)} />
      </div>
      {source ? null : (
        <>
          <div className="space-y-1.5">
            <Label htmlFor="tariff-resource">Ресурс</Label>
            <select id="tariff-resource" className={selectClass} value={resource} onChange={(event) => setResource(event.target.value)}>
              {options.resources.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="tariff-building">Здание</Label>
            <select id="tariff-building" className={selectClass} value={buildingId} onChange={(event) => setBuildingId(event.target.value)}>
              <option value="">Все здания без своего тарифа</option>
              {options.buildings.map((building) => (
                <option key={building.id} value={building.id}>
                  {building.name}
                </option>
              ))}
            </select>
          </div>
        </>
      )}
      <div className="space-y-1.5">
        <Label htmlFor="tariff-price">Цена, ₽ за {source?.unit ?? (unit || "единицу")}</Label>
        <Input
          id="tariff-price"
          inputMode="decimal"
          required
          className="w-full min-w-0"
          value={price}
          onChange={(event) => setPrice(event.target.value)}
        />
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="tariff-from">Действует с</Label>
          <Input
            id="tariff-from"
            type="date"
            required
            className="w-full min-w-0"
            value={validFrom}
            onChange={(event) => setValidFrom(event.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="tariff-to">по (пусто — без срока)</Label>
          <Input id="tariff-to" type="date" className="w-full min-w-0" value={validTo} onChange={(event) => setValidTo(event.target.value)} />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="tariff-note">Основание (решение, письмо поставщика)</Label>
        <Textarea id="tariff-note" rows={2} value={note} onChange={(event) => setNote(event.target.value)} />
      </div>
      {source ? (
        <div className="space-y-1.5">
          <Label htmlFor="tariff-reason">Причина исправления</Label>
          <Textarea
            id="tariff-reason"
            rows={2}
            required
            minLength={3}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </div>
      ) : null}
    </MeterModal>
  )
}
