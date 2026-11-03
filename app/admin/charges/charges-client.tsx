"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { useCallback, useEffect, useState } from "react"
import { BillingTabs } from "@/components/meters/billing-tabs"
import { formatAmount, requestJson } from "@/components/meters/http"
import { MeterModal, selectClass } from "@/components/meters/modal"
import { defaultReadingPeriod } from "@/components/meters/reading-dialog"
import { StatusPill, dateTimeRu } from "@/components/meters/view"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import type { BillingRules } from "@/lib/billing/calc"
import type { MeterScreenAccess } from "@/lib/billing/page-access"
import { CUSTOMER_TIME_ZONE, todayIn } from "@/lib/billing/period"
import type { MeterOptions } from "../meters/meters-client"
import { MISSING_PERIOD_LABELS, TARIFF_SPLIT_LABELS, type ChargeRun } from "./types"

type Page<T> = { items: T[]; total: number; page: number; pageSize: number }

export function ChargesClient({ access }: { access: MeterScreenAccess }) {
  const [options, setOptions] = useState<MeterOptions | null>(null)
  const [buildingId, setBuildingId] = useState("")
  const [period, setPeriod] = useState("")
  const [page, setPage] = useState<Page<ChargeRun> | null>(null)
  const [error, setError] = useState("")
  const [creating, setCreating] = useState(false)

  const load = useCallback(
    async (pageNumber = 1) => {
      const params = new URLSearchParams({ page: String(pageNumber), pageSize: "50" })
      if (buildingId) params.set("buildingId", buildingId)
      if (period) params.set("period", period)
      const result = await requestJson<Page<ChargeRun>>(`/api/charges?${params}`)
      if (!result.ok) {
        setError(result.error)
        return
      }
      setError("")
      setPage((current) =>
        pageNumber > 1 && current ? { ...result.data, items: [...current.items, ...result.data.items] } : result.data,
      )
    },
    [buildingId, period],
  )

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

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <BillingTabs active="/admin/charges" showBilling />
        <h1 className="text-2xl font-semibold">Начисления</h1>
        <p className="text-sm text-muted-foreground">
          Расчёт по зданию за месяц: расход по подтверждённым показаниям, тарифы и доли общих приборов. Пересчёт создаёт
          новую версию, подтверждённая версия заменяет прежнюю, история сохраняется.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="charges-building">Здание</Label>
          <select id="charges-building" className={selectClass} value={buildingId} onChange={(event) => setBuildingId(event.target.value)}>
            <option value="">Все здания</option>
            {options?.buildings.map((building) => (
              <option key={building.id} value={building.id}>
                {building.name}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="charges-period">Период</Label>
          <Input id="charges-period" type="month" className="w-full min-w-0" value={period} onChange={(event) => setPeriod(event.target.value)} />
        </div>
      </div>

      {access.canManageBilling ? (
        <Button type="button" disabled={!options} onClick={() => setCreating(true)}>
          Рассчитать начисления
        </Button>
      ) : null}
      {error ? <p className="text-sm text-destructive">{error}</p> : null}

      <ul className="space-y-3">
        {page?.items.map((run) => (
          <li key={run.id} className="rounded-xl border border-border px-4 py-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 space-y-1 text-sm">
                <Link href={`/admin/charges/${encodeURIComponent(run.id)}`} className="text-base font-medium text-primary underline-offset-4 hover:underline">
                  {run.building.name}, {run.periodLabel}, версия {run.version}
                </Link>
                <p>
                  Итого <span className="font-medium">{formatAmount(run.totalAmount)} ₽</span> · строк {run.linesCount}
                  {run.issuesCount > 0 ? <span className="text-destructive"> · без начисления {run.issuesCount}</span> : null}
                </p>
                <p className="text-muted-foreground">
                  Рассчитал {run.createdBy.name ?? "—"} {dateTimeRu(run.createdAt)}
                  {run.confirmedBy ? ` · подтвердил ${run.confirmedBy.name ?? "—"} ${dateTimeRu(run.confirmedAt)}` : ""}
                </p>
              </div>
              <StatusPill status={run.status} label={run.statusLabel} />
            </div>
          </li>
        ))}
      </ul>
      {page && page.items.length === 0 ? <p className="text-sm text-muted-foreground">Расчётов пока нет.</p> : null}
      {page && page.items.length < page.total ? (
        <Button type="button" variant="outline" onClick={() => void load(page.page + 1)}>
          Показать ещё
        </Button>
      ) : null}

      {creating && options ? <CreateRunDialog options={options} initialBuildingId={buildingId} onClose={() => setCreating(false)} /> : null}
    </div>
  )
}

function CreateRunDialog({ options, initialBuildingId, onClose }: { options: MeterOptions; initialBuildingId: string; onClose: () => void }) {
  const router = useRouter()
  const today = todayIn(CUSTOMER_TIME_ZONE, new Date())
  const [buildingId, setBuildingId] = useState(initialBuildingId || options.buildings[0]?.id || "")
  const [period, setPeriod] = useState(defaultReadingPeriod(today))
  const [tariffSplit, setTariffSplit] = useState<BillingRules["tariffSplit"]>("PROPORTIONAL_DAYS")
  const [missingPeriod, setMissingPeriod] = useState<BillingRules["missingPeriod"]>("CARRY_OVER")
  const [note, setNote] = useState("")
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)

  async function submit() {
    setSaving(true)
    setError("")
    const result = await requestJson<{ run: ChargeRun }>("/api/charges", {
      method: "POST",
      body: { period, buildingId, rules: { tariffSplit, missingPeriod }, ...(note.trim() ? { note: note.trim() } : {}) },
    })
    if (!result.ok) {
      setSaving(false)
      setError(result.error)
      return
    }
    router.push(`/admin/charges/${encodeURIComponent(result.data.run.id)}`)
  }

  return (
    <MeterModal title="Расчёт начислений" error={error} saving={saving} submitLabel="Рассчитать" onClose={onClose} onSubmit={() => void submit()}>
      <div className="space-y-1.5">
        <Label htmlFor="run-building">Здание</Label>
        <select id="run-building" className={selectClass} value={buildingId} onChange={(event) => setBuildingId(event.target.value)}>
          {options.buildings.map((building) => (
            <option key={building.id} value={building.id}>
              {building.name}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="run-period">Период</Label>
        <Input id="run-period" type="month" required className="w-full min-w-0" value={period} onChange={(event) => setPeriod(event.target.value)} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="run-split">Смена тарифа внутри месяца</Label>
        <select
          id="run-split"
          className={selectClass}
          value={tariffSplit}
          onChange={(event) => setTariffSplit(event.target.value as BillingRules["tariffSplit"])}
        >
          {(Object.keys(TARIFF_SPLIT_LABELS) as Array<BillingRules["tariffSplit"]>).map((value) => (
            <option key={value} value={value}>
              {TARIFF_SPLIT_LABELS[value]}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="run-missing">Пропуск показаний</Label>
        <select
          id="run-missing"
          className={selectClass}
          value={missingPeriod}
          onChange={(event) => setMissingPeriod(event.target.value as BillingRules["missingPeriod"])}
        >
          {(Object.keys(MISSING_PERIOD_LABELS) as Array<BillingRules["missingPeriod"]>).map((value) => (
            <option key={value} value={value}>
              {MISSING_PERIOD_LABELS[value]}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="run-note">Комментарий</Label>
        <Textarea id="run-note" rows={2} value={note} onChange={(event) => setNote(event.target.value)} />
      </div>
      <p className="text-xs text-muted-foreground">
        Правила расчёта по умолчанию действуют до утверждения Заказчиком. Повторный расчёт за тот же месяц создаёт новую
        версию.
      </p>
    </MeterModal>
  )
}
