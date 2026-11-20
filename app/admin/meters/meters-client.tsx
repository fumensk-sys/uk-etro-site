"use client"

import Link from "next/link"
import { useCallback, useEffect, useState } from "react"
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
import type { MeterDto, QueueReadingDto } from "@/lib/billing/meters-dto"
import type { MeterScreenAccess } from "@/lib/billing/page-access"
import { CUSTOMER_TIME_ZONE, formatPeriodRu, todayIn } from "@/lib/billing/period"
import { cn } from "@/lib/utils"

export type MeterOptions = {
  buildings: Array<{ id: string; name: string; premises: Array<{ id: string; number: string }> }>
  responsibles: Array<{ id: string; name: string; role: string }>
  resources: Array<{ value: string; label: string; unit: string | null }>
}

type Page<T> = { items: T[]; total: number; page: number; pageSize: number }

type Tab = "registry" | "queue"

const QUEUE_STATUSES = [
  { value: "SUBMITTED", label: "На проверке" },
  { value: "RETURNED", label: "Возвращены" },
  { value: "CONFIRMED", label: "Подтверждены" },
  { value: "ALL", label: "Все" },
] as const

function query(params: Record<string, string | number | boolean | undefined>) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "" && value !== false) search.set(key, String(value))
  }
  return search.toString()
}

export function MetersClient({ access, initialTab }: { access: MeterScreenAccess; initialTab: Tab }) {
  const [tab, setTab] = useState<Tab>(initialTab)
  const [options, setOptions] = useState<MeterOptions | null>(null)
  const [optionsError, setOptionsError] = useState("")
  const [optionsAttempt, setOptionsAttempt] = useState(0)
  const [notice, setNotice] = useState("")

  // Без справочников фильтры пусты, а «Добавить прибор» недоступна: ошибка видна и её можно повторить.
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

  function switchTab(next: Tab) {
    setTab(next)
    setNotice("")
    window.history.replaceState(null, "", next === "queue" ? "/admin/meters?tab=queue" : "/admin/meters")
  }

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <BillingTabs active="/admin/meters" showBilling={access.canViewBilling} />
        <div>
          <h1 className="text-2xl font-semibold">Приборы учёта</h1>
          <p className="text-sm text-muted-foreground">
            Реестр приборов по зданиям и помещениям, показания с фото и их проверка. Подтверждённые показания попадают в
            расчёт начислений.
          </p>
        </div>
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Раздел">
          {(
            [
              ["registry", "Реестр"],
              ["queue", "Показания"],
            ] as const
          ).map(([value, label]) => (
            <Button
              key={value}
              type="button"
              role="tab"
              aria-selected={tab === value}
              variant={tab === value ? "default" : "outline"}
              onClick={() => switchTab(value)}
            >
              {label}
            </Button>
          ))}
        </div>
      </div>
      {notice ? (
        <p className="text-sm text-muted-foreground" role="status">
          {notice}
        </p>
      ) : null}
      {optionsError ? (
        <div className="flex flex-wrap items-center gap-3" role="alert">
          <p className="text-sm text-destructive">Не удалось загрузить здания и ресурсы для фильтров и форм. {optionsError}</p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              setOptionsError("")
              setOptionsAttempt((attempt) => attempt + 1)
            }}
          >
            Повторить
          </Button>
        </div>
      ) : null}
      {tab === "registry" ? (
        <Registry access={access} options={options} onNotice={setNotice} />
      ) : (
        <Queue access={access} options={options} onNotice={setNotice} />
      )}
    </div>
  )
}

function Registry({
  access,
  options,
  onNotice,
}: {
  access: MeterScreenAccess
  options: MeterOptions | null
  onNotice: (message: string) => void
}) {
  const [buildingId, setBuildingId] = useState("")
  // ТЗ 3.5.5: приборы помещения — индивидуальные и общие с его долей; история — в карточке прибора.
  const [premiseId, setPremiseId] = useState("")
  const [resource, setResource] = useState("")
  const [search, setSearch] = useState("")
  const [archived, setArchived] = useState(false)
  const [page, setPage] = useState<Page<MeterDto> | null>(null)
  const [error, setError] = useState("")
  const [creating, setCreating] = useState(false)
  const [reading, setReading] = useState<MeterDto | null>(null)

  const load = useCallback(
    async (pageNumber = 1) => {
      const result = await requestJson<Page<MeterDto>>(
        `/api/meters?${query({ buildingId, premiseId, resource, q: search.trim(), archived, page: pageNumber, pageSize: 50 })}`,
      )
      if (!result.ok) {
        setError(result.error)
        return
      }
      setError("")
      setPage((current) =>
        pageNumber > 1 && current ? { ...result.data, items: [...current.items, ...result.data.items] } : result.data,
      )
    },
    [buildingId, premiseId, resource, search, archived],
  )

  useEffect(() => {
    const timer = setTimeout(() => void load(), 250)
    return () => clearTimeout(timer)
  }, [load])

  const premises = options?.buildings.find((building) => building.id === buildingId)?.premises ?? []

  return (
    <section className="space-y-4" aria-label="Реестр приборов">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 lg:items-end">
        <div className="space-y-1.5">
          <Label htmlFor="meters-building">Здание</Label>
          <select
            id="meters-building"
            className={selectClass}
            value={buildingId}
            onChange={(event) => {
              setBuildingId(event.target.value)
              setPremiseId("")
            }}
          >
            <option value="">Все здания</option>
            {options?.buildings.map((building) => (
              <option key={building.id} value={building.id}>
                {building.name}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="meters-premise">Помещение</Label>
          <select
            id="meters-premise"
            className={selectClass}
            value={premiseId}
            disabled={!buildingId}
            onChange={(event) => setPremiseId(event.target.value)}
          >
            <option value="">{buildingId ? "Все помещения" : "Сначала выберите здание"}</option>
            {premises.map((premise) => (
              <option key={premise.id} value={premise.id}>
                Помещение {premise.number}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="meters-resource">Ресурс</Label>
          <select id="meters-resource" className={selectClass} value={resource} onChange={(event) => setResource(event.target.value)}>
            <option value="">Все ресурсы</option>
            {options?.resources.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="meters-search">Номер прибора или группа</Label>
          <Input id="meters-search" className="w-full min-w-0" value={search} onChange={(event) => setSearch(event.target.value)} />
        </div>
        <label className="flex h-10 items-center gap-2 text-sm">
          <input type="checkbox" checked={archived} onChange={(event) => setArchived(event.target.checked)} />
          Выведенные из учёта
        </label>
      </div>

      {access.canManage ? (
        <Button type="button" onClick={() => setCreating(true)} disabled={!options}>
          Добавить прибор
        </Button>
      ) : null}

      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      {page ? <p className="text-sm text-muted-foreground">Найдено приборов: {page.total}</p> : null}

      <ul className="space-y-3">
        {page?.items.map((meter) => (
          <li key={meter.id} className="rounded-xl border border-border px-4 py-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <Link href={`/admin/meters/${encodeURIComponent(meter.id)}`} className="font-medium text-primary underline-offset-4 hover:underline">
                  {meter.resourceLabel}, № {meter.serialNumber}
                </Link>
                <p className="text-sm">{meterPlace(meter)}</p>
                <p className="text-sm text-muted-foreground">
                  Ответственный: {meter.responsible?.name ?? "не назначен"} · Установлен {dateRu(meter.installedAt)}
                  {meter.coefficient !== "1" ? ` · Коэффициент ${meter.coefficient}` : ""}
                  {meter.isShared ? ` · Долей: ${meter.shares.length}` : ""}
                </p>
                {meter.isArchived ? <StatusPill status="SUPERSEDED" label="выведен из учёта" /> : null}
              </div>
              {access.canSubmit && !meter.isArchived ? (
                <Button type="button" variant="outline" className="w-full sm:w-auto" onClick={() => setReading(meter)}>
                  Внести показание
                </Button>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      {page && page.items.length === 0 ? <p className="text-sm text-muted-foreground">Приборов по выбранным условиям нет.</p> : null}
      {page && page.items.length < page.total ? (
        <Button type="button" variant="outline" onClick={() => void load(page.page + 1)}>
          Показать ещё
        </Button>
      ) : null}

      {creating && options ? (
        <CreateMeterDialog
          options={options}
          onClose={() => setCreating(false)}
          onSaved={async (meter) => {
            setCreating(false)
            onNotice(`Прибор № ${meter.serialNumber} добавлен в реестр.`)
            await load()
          }}
        />
      ) : null}
      {reading ? (
        <ReadingDialog
          meter={{ ...reading, place: meterPlace(reading) }}
          photoRequired={access.photoRequired}
          allowBoundary
          onClose={() => setReading(null)}
          onSaved={(message) => {
            setReading(null)
            onNotice(message)
          }}
        />
      ) : null}
    </section>
  )
}

type Placement = "PREMISE" | "SHARED" | "BUILDING"

function CreateMeterDialog({
  options,
  onClose,
  onSaved,
}: {
  options: MeterOptions
  onClose: () => void
  onSaved: (meter: MeterDto) => Promise<void>
}) {
  const today = todayIn(CUSTOMER_TIME_ZONE, new Date())
  const [resource, setResource] = useState(options.resources[0]?.value ?? "")
  const [serialNumber, setSerialNumber] = useState("")
  const [buildingId, setBuildingId] = useState(options.buildings[0]?.id ?? "")
  const [placement, setPlacement] = useState<Placement>("PREMISE")
  const [premiseId, setPremiseId] = useState("")
  const [groupName, setGroupName] = useState("")
  const [responsibleId, setResponsibleId] = useState("")
  const [installedAt, setInstalledAt] = useState(today)
  const [initialValue, setInitialValue] = useState("0")
  const [coefficient, setCoefficient] = useState("1")
  const [note, setNote] = useState("")
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)

  const building = options.buildings.find((item) => item.id === buildingId)
  const unit = options.resources.find((item) => item.value === resource)?.unit ?? ""

  async function submit() {
    setSaving(true)
    setError("")
    const result = await requestJson<{ meter: MeterDto }>("/api/meters", {
      method: "POST",
      body: {
        serialNumber: serialNumber.trim(),
        resource,
        buildingId,
        premiseId: placement === "PREMISE" ? premiseId || null : null,
        isShared: placement === "SHARED",
        ...(placement === "SHARED" && groupName.trim() ? { groupName: groupName.trim() } : {}),
        responsibleId: responsibleId || null,
        installedAt,
        initialValue: normalizeDecimal(initialValue),
        coefficient: normalizeDecimal(coefficient) || "1",
        ...(note.trim() ? { note: note.trim() } : {}),
      },
    })
    setSaving(false)
    if (!result.ok) {
      setError(result.error)
      return
    }
    await onSaved(result.data.meter)
  }

  return (
    <MeterModal title="Новый прибор учёта" error={error} saving={saving} submitLabel="Добавить" onClose={onClose} onSubmit={() => void submit()}>
      <div className="space-y-1.5">
        <Label htmlFor="meter-resource">Ресурс</Label>
        <select id="meter-resource" className={selectClass} value={resource} onChange={(event) => setResource(event.target.value)}>
          {options.resources.map((item) => (
            <option key={item.value} value={item.value}>
              {item.label}
              {item.unit ? `, ${item.unit}` : ""}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="meter-serial">Заводской номер</Label>
        <Input id="meter-serial" required className="w-full min-w-0" value={serialNumber} onChange={(event) => setSerialNumber(event.target.value)} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="meter-building">Здание</Label>
        <select
          id="meter-building"
          className={selectClass}
          value={buildingId}
          onChange={(event) => {
            setBuildingId(event.target.value)
            setPremiseId("")
          }}
        >
          {options.buildings.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
      </div>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">Что учитывает прибор</legend>
        {(
          [
            ["PREMISE", "Одно помещение"],
            ["SHARED", "Несколько помещений (общий прибор, доли задаются в карточке)"],
            ["BUILDING", "Здание целиком, без начисления арендаторам"],
          ] as const
        ).map(([value, label]) => (
          <label key={value} className="flex items-start gap-2 text-sm">
            <input type="radio" name="meter-placement" className="mt-1" checked={placement === value} onChange={() => setPlacement(value)} />
            {label}
          </label>
        ))}
      </fieldset>
      {placement === "PREMISE" ? (
        <div className="space-y-1.5">
          <Label htmlFor="meter-premise">Помещение</Label>
          <select id="meter-premise" required className={selectClass} value={premiseId} onChange={(event) => setPremiseId(event.target.value)}>
            <option value="">Выберите помещение</option>
            {building?.premises.map((item) => (
              <option key={item.id} value={item.id}>
                {item.number}
              </option>
            ))}
          </select>
        </div>
      ) : null}
      {placement === "SHARED" ? (
        <div className="space-y-1.5">
          <Label htmlFor="meter-group">Группа помещений</Label>
          <Input id="meter-group" className="w-full min-w-0" value={groupName} onChange={(event) => setGroupName(event.target.value)} />
        </div>
      ) : null}
      <div className="space-y-1.5">
        <Label htmlFor="meter-responsible">Ответственный за показания</Label>
        <select id="meter-responsible" className={selectClass} value={responsibleId} onChange={(event) => setResponsibleId(event.target.value)}>
          <option value="">Не назначен</option>
          {options.responsibles.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="meter-installed">Дата установки</Label>
          <Input
            id="meter-installed"
            type="date"
            required
            max={today}
            className="w-full min-w-0"
            value={installedAt}
            onChange={(event) => setInstalledAt(event.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="meter-initial">Начальное показание{unit ? `, ${unit}` : ""}</Label>
          <Input
            id="meter-initial"
            inputMode="decimal"
            required
            className="w-full min-w-0"
            value={initialValue}
            onChange={(event) => setInitialValue(event.target.value)}
          />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="meter-coefficient">Коэффициент трансформации</Label>
        <Input
          id="meter-coefficient"
          inputMode="decimal"
          className="w-full min-w-0"
          value={coefficient}
          onChange={(event) => setCoefficient(event.target.value)}
        />
        <p className="text-xs text-muted-foreground">Расход умножается на коэффициент; для обычных приборов — 1.</p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="meter-note">Заметка для персонала</Label>
        <Textarea id="meter-note" rows={2} value={note} onChange={(event) => setNote(event.target.value)} />
      </div>
    </MeterModal>
  )
}

function Queue({
  access,
  options,
  onNotice,
}: {
  access: MeterScreenAccess
  options: MeterOptions | null
  onNotice: (message: string) => void
}) {
  const [status, setStatus] = useState<(typeof QUEUE_STATUSES)[number]["value"]>("SUBMITTED")
  const [period, setPeriod] = useState("")
  const [buildingId, setBuildingId] = useState("")
  const [page, setPage] = useState<Page<QueueReadingDto> | null>(null)
  const [error, setError] = useState("")
  const [itemErrors, setItemErrors] = useState<Record<string, string>>({})
  const [returning, setReturning] = useState<QueueReadingDto | null>(null)
  const [busy, setBusy] = useState("")
  const [exportPeriod, setExportPeriod] = useState(() => defaultReadingPeriod(todayIn(CUSTOMER_TIME_ZONE, new Date())))

  const load = useCallback(
    async (pageNumber = 1) => {
      const result = await requestJson<Page<QueueReadingDto>>(
        `/api/meters/readings?${query({ status, period, buildingId, page: pageNumber, pageSize: 50 })}`,
      )
      if (!result.ok) {
        setError(result.error)
        return
      }
      setError("")
      setPage((current) =>
        pageNumber > 1 && current ? { ...result.data, items: [...current.items, ...result.data.items] } : result.data,
      )
    },
    [status, period, buildingId],
  )

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- очередь загружается при смене фильтров
    void load()
  }, [load])

  async function confirm(item: QueueReadingDto) {
    setBusy(item.id)
    const result = await requestJson(
      `/api/meters/${encodeURIComponent(item.meterId)}/readings/${encodeURIComponent(item.id)}`,
      { method: "PATCH", body: { action: "CONFIRM" } },
    )
    setBusy("")
    if (!result.ok) {
      setItemErrors((current) => ({ ...current, [item.id]: result.error }))
      return
    }
    setItemErrors((current) => ({ ...current, [item.id]: "" }))
    onNotice(`Показание № ${item.meter.serialNumber} за ${formatPeriodRu(item.period)} подтверждено.`)
    await load()
  }

  const exportQuery = (format: "xlsx" | "csv") => `/api/meters/export?${query({ period: exportPeriod, buildingId, format })}`

  return (
    <section className="space-y-4" aria-label="Показания">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="space-y-1.5">
          <Label htmlFor="queue-status">Состояние</Label>
          <select
            id="queue-status"
            className={selectClass}
            value={status}
            onChange={(event) => setStatus(event.target.value as typeof status)}
          >
            {QUEUE_STATUSES.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="queue-period">Период</Label>
          <Input id="queue-period" type="month" className="w-full min-w-0" value={period} onChange={(event) => setPeriod(event.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="queue-building">Здание</Label>
          <select id="queue-building" className={selectClass} value={buildingId} onChange={(event) => setBuildingId(event.target.value)}>
            <option value="">Все здания</option>
            {options?.buildings.map((building) => (
              <option key={building.id} value={building.id}>
                {building.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      {page ? <p className="text-sm text-muted-foreground">Показаний: {page.total}</p> : null}

      <ul className="space-y-3">
        {page?.items.map((item) => (
          <li key={item.id} className="rounded-xl border border-border px-4 py-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <Link
                  href={`/admin/meters/${encodeURIComponent(item.meterId)}`}
                  className="font-medium text-primary underline-offset-4 hover:underline"
                >
                  {item.meter.resourceLabel}, № {item.meter.serialNumber}
                </Link>
                <p className="text-sm">{meterPlace(item.meter)}</p>
                <p className="text-sm">
                  <span className="font-medium">
                    {formatQuantity(item.value)} {item.meter.unit}
                  </span>{" "}
                  · {item.kind === "REGULAR" ? `за ${formatPeriodRu(item.period)}` : item.kindLabel} · снято {dateRu(item.readAt)}
                </p>
                <p className="text-sm text-muted-foreground">
                  Внёс {item.submittedBy?.name ?? "—"} {dateTimeRu(item.submittedAt)}
                  {item.source === "TENANT" ? " (арендатор)" : ""}
                  {item.version > 1 ? ` · исправление, версия ${item.version}: ${item.correctionReason ?? ""}` : ""}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <StatusPill status={item.status} label={item.statusLabel} />
                  {item.photoUrl ? (
                    <a className="text-sm text-primary underline" href={item.photoUrl} target="_blank" rel="noreferrer">
                      Фото
                    </a>
                  ) : (
                    <span className="text-sm text-muted-foreground">без фото</span>
                  )}
                </div>
                {item.returnReason ? <p className="text-sm text-destructive">Причина возврата: {item.returnReason}</p> : null}
                {itemErrors[item.id] ? (
                  <p className="text-sm text-destructive" role="alert">
                    {itemErrors[item.id]}
                  </p>
                ) : null}
              </div>
              {access.canManage && item.status === "SUBMITTED" && item.isCurrent ? (
                <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
                  <Button type="button" disabled={busy === item.id} onClick={() => void confirm(item)}>
                    Подтвердить
                  </Button>
                  <Button type="button" variant="outline" onClick={() => setReturning(item)}>
                    Вернуть
                  </Button>
                </div>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      {page && page.items.length === 0 ? <p className="text-sm text-muted-foreground">Показаний по выбранным условиям нет.</p> : null}
      {page && page.items.length < page.total ? (
        <Button type="button" variant="outline" onClick={() => void load(page.page + 1)}>
          Показать ещё
        </Button>
      ) : null}

      {access.canViewBilling ? (
        <section className="space-y-3 rounded-xl border border-border p-4" aria-labelledby="readings-export-title">
          <h2 id="readings-export-title" className="font-medium">
            Выгрузка показаний
          </h2>
          <p className="text-sm text-muted-foreground">
            Показания за период{buildingId ? " по выбранному зданию" : " по всем зданиям"} вместе с историей исправлений:
            прибор, помещение, показание, проверка, кто внёс и основание исправления.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <div className="space-y-1.5">
              <Label htmlFor="export-period">Период</Label>
              <Input
                id="export-period"
                type="month"
                className="w-full min-w-0"
                value={exportPeriod}
                onChange={(event) => setExportPeriod(event.target.value)}
              />
            </div>
            <a
              className={cn("inline-flex h-10 items-center justify-center rounded-md border border-border px-4 text-sm hover:bg-muted", !exportPeriod && "pointer-events-none opacity-50")}
              href={exportQuery("xlsx")}
            >
              Скачать XLSX
            </a>
            <a
              className={cn("inline-flex h-10 items-center justify-center rounded-md border border-border px-4 text-sm hover:bg-muted", !exportPeriod && "pointer-events-none opacity-50")}
              href={exportQuery("csv")}
            >
              Скачать CSV
            </a>
          </div>
        </section>
      ) : null}

      {returning ? (
        <ReturnDialog
          item={returning}
          onClose={() => setReturning(null)}
          onSaved={async () => {
            onNotice(`Показание № ${returning.meter.serialNumber} возвращено на исправление.`)
            setReturning(null)
            await load()
          }}
        />
      ) : null}
    </section>
  )
}
