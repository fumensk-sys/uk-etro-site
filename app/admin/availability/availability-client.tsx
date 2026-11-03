"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { formatDateRu } from "@/lib/billing/period"
import {
  DISPLAY_RULE_LABELS,
  DISPLAY_RULES,
  INTERNAL_STATE_LABELS,
  OCCUPANCY_LABELS,
  VISIBILITIES,
  VISIBILITY_LABELS,
  type DisplayRule,
  type InternalState,
  type Occupancy,
  type Visibility,
} from "@/lib/premises/availability"
import { cn } from "@/lib/utils"

type Item = {
  id: string
  number: string
  title: string
  building: { id: string; name: string; address: string }
  status: Occupancy
  state: InternalState
  stateLabel: string
  visibility: Visibility
  visibilityLabel: string
  listed: boolean
  availableFrom: string | null
  plannedVacateAt: string | null
  readyAt: string | null
  readyConfirmedAt: string | null
  readyConfirmedBy: { id: string; name: string | null } | null
  autoPublish: boolean
  tenant: { id: string; name: string | null } | null
  activeContracts: Array<{ id: string; number: string; endDate: string | null }>
  autoOpen: { action: "open" | "blocked" | "none"; date: string | null; reason?: string; message: string | null }
}

type Summary = {
  total: number
  free: number
  soon: number
  occupied: number
  maintenance: number
  hidden: number
  listed: number
  area: number
}

type Dialog =
  | { kind: "edit"; item: Item }
  | { kind: "confirm"; item: Item }
  | { kind: "revoke"; item: Item }

const selectClass = "h-10 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm"

const STATE_DOT: Record<InternalState, string> = {
  FREE: "bg-success",
  SOON: "bg-brass",
  OCCUPIED: "bg-muted-foreground",
  MAINTENANCE: "bg-warning",
}

function premiseName(item: Pick<Item, "building" | "number">) {
  return `${item.building.name}, помещение ${item.number}`
}

function date(value: string | null) {
  return value ? formatDateRu(value) : "—"
}

async function send(url: string, method: string, body: unknown) {
  const response = await fetch(url, {
    method,
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
  const data = (await response.json().catch(() => ({}))) as { error?: string; details?: Array<{ message: string }> }
  if (response.ok) return null
  return data.details?.[0]?.message ?? data.error ?? "Не удалось сохранить изменения."
}

export function AvailabilityClient({ canManage, focusId }: { canManage: boolean; focusId: string | null }) {
  const [items, setItems] = useState<Item[]>([])
  const [summary, setSummary] = useState<Summary | null>(null)
  const [rule, setRule] = useState<DisplayRule>("ALL")
  const [ruleDraft, setRuleDraft] = useState<DisplayRule>("ALL")
  const [loadError, setLoadError] = useState("")
  const [notice, setNotice] = useState("")
  const [buildingId, setBuildingId] = useState("")
  const [state, setState] = useState<"" | InternalState>("")
  const [hiddenOnly, setHiddenOnly] = useState(false)
  const [dialog, setDialog] = useState<Dialog | null>(null)

  const load = useCallback(async () => {
    const response = await fetch("/api/premises/availability", { credentials: "include", cache: "no-store" })
    const data = (await response.json().catch(() => ({}))) as { items?: Item[]; summary?: Summary; rule?: DisplayRule; error?: string }
    if (!response.ok) {
      setLoadError(data.error || "Не удалось загрузить помещения.")
      return
    }
    setLoadError("")
    setItems(data.items ?? [])
    setSummary(data.summary ?? null)
    setRule(data.rule ?? "ALL")
    setRuleDraft(data.rule ?? "ALL")
  }, [])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- список загружается при открытии
    void load()
  }, [load])

  useEffect(() => {
    if (!focusId || items.length === 0) return
    document.getElementById(`premise-${focusId}`)?.scrollIntoView({ block: "center" })
  }, [focusId, items])

  const buildings = useMemo(() => {
    const map = new Map(items.map((item) => [item.building.id, item.building.name]))
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1], "ru"))
  }, [items])

  const visible = items.filter(
    (item) =>
      (!buildingId || item.building.id === buildingId) &&
      (!state || item.state === state) &&
      (!hiddenOnly || item.visibility === "HIDDEN"),
  )

  async function saveRule() {
    setNotice("")
    const error = await send("/api/premises/display-rule", "PUT", { rule: ruleDraft })
    if (error) {
      setNotice(error)
      return
    }
    setNotice("Правило показа сохранено.")
    await load()
  }

  const tiles: Array<[string, number | string]> = summary
    ? [
        ["Всего помещений", summary.total],
        ["Свободно", summary.free],
        ["Скоро освободится", summary.soon],
        ["Занято", summary.occupied],
        ["На ремонте", summary.maintenance],
        ["Скрыто с сайта", summary.hidden],
        ["Видно на сайте", summary.listed],
        ["Площадь, м²", summary.area.toLocaleString("ru-RU")],
      ]
    : []

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Доступность помещений</h1>
        <p className="text-sm text-muted-foreground">
          Что видно на сайте и когда помещения освобождаются. Скрытые помещения остаются в учёте и сводке. Окончание
          договора само по себе помещение не открывает: нужна подтверждённая дата готовности.
        </p>
      </div>
      {loadError ? <p className="text-sm text-destructive">{loadError}</p> : null}

      {summary ? (
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {tiles.map(([label, value]) => (
            <div key={label} className="rounded-xl border border-border px-4 py-3">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="text-xl font-semibold">{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      <section className="space-y-3 rounded-xl border border-border p-4" aria-labelledby="display-rule-title">
        <h2 id="display-rule-title" className="font-medium">
          Правило показа на сайте
        </h2>
        {canManage ? (
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <select
              aria-label="Правило показа"
              className={cn(selectClass, "sm:max-w-md")}
              value={ruleDraft}
              onChange={(event) => setRuleDraft(event.target.value as DisplayRule)}
            >
              {DISPLAY_RULES.map((value) => (
                <option key={value} value={value}>
                  {DISPLAY_RULE_LABELS[value]}
                </option>
              ))}
            </select>
            <Button type="button" variant="outline" disabled={ruleDraft === rule} onClick={() => void saveRule()}>
              Сохранить правило
            </Button>
          </div>
        ) : (
          <p className="text-sm">{DISPLAY_RULE_LABELS[rule]}</p>
        )}
        <p className="text-xs text-muted-foreground">
          «Скрыто с сайта» убирает помещение из выдачи при любом правиле. При правиле «Только выбранные вручную» на сайте
          только помещения с отметкой «Выбрано для показа». На сайте нет арендатора и условий договора.
        </p>
        {notice ? <p className="text-sm text-muted-foreground" role="status">{notice}</p> : null}
      </section>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <div className="space-y-1.5">
          <Label htmlFor="filter-building">Здание</Label>
          <select id="filter-building" className={selectClass} value={buildingId} onChange={(event) => setBuildingId(event.target.value)}>
            <option value="">Все здания</option>
            {buildings.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="filter-state">Состояние</Label>
          <select
            id="filter-state"
            className={selectClass}
            value={state}
            onChange={(event) => setState(event.target.value as "" | InternalState)}
          >
            <option value="">Все состояния</option>
            {(Object.keys(INTERNAL_STATE_LABELS) as InternalState[]).map((value) => (
              <option key={value} value={value}>
                {INTERNAL_STATE_LABELS[value]}
              </option>
            ))}
          </select>
        </div>
        <label className="flex h-10 items-center gap-2 text-sm">
          <input type="checkbox" checked={hiddenOnly} onChange={(event) => setHiddenOnly(event.target.checked)} />
          Только скрытые
        </label>
      </div>

      <ul className="space-y-3">
        {visible.map((item) => (
          <li
            key={item.id}
            id={`premise-${item.id}`}
            className={cn("rounded-xl border border-border px-4 py-3", focusId === item.id && "ring-2 ring-primary")}
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <p className="font-medium">{premiseName(item)}</p>
                <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                  <span className="inline-flex items-center gap-1.5">
                    <span className={cn("h-2 w-2 rounded-full", STATE_DOT[item.state])} aria-hidden="true" />
                    {item.state === "SOON" && item.availableFrom ? `Освободится с ${formatDateRu(item.availableFrom)}` : item.stateLabel}
                  </span>
                  <span className="text-muted-foreground">{item.listed ? "видно на сайте" : "не видно на сайте"}</span>
                  <span className="text-muted-foreground">{item.visibilityLabel}</span>
                </p>
                <p className="text-sm text-muted-foreground">
                  {item.tenant?.name ? `Арендатор: ${item.tenant.name}` : "Без арендатора"}
                  {item.activeContracts.map((contract) => (
                    <span key={contract.id}>
                      {" · "}Договор № {contract.number}
                      {contract.endDate ? ` до ${formatDateRu(contract.endDate)}` : ", бессрочный"}
                    </span>
                  ))}
                </p>
                {item.status !== "FREE" ? (
                  <p className="text-sm text-muted-foreground">
                    Плановое освобождение: {date(item.plannedVacateAt)} · Готовность:{" "}
                    {item.readyAt
                      ? `подтверждена на ${formatDateRu(item.readyAt)}${item.readyConfirmedBy?.name ? ` (${item.readyConfirmedBy.name})` : ""}`
                      : "не подтверждена"}{" "}
                    · Автопубликация: {item.autoPublish ? "разрешена" : "не разрешена"}
                  </p>
                ) : null}
                {item.autoOpen.message ? (
                  <p className={cn("text-sm", item.autoOpen.action === "blocked" ? "text-destructive" : "text-success")}>
                    {item.autoOpen.message}
                  </p>
                ) : null}
              </div>
              <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
                {canManage ? (
                  <Button type="button" variant="outline" onClick={() => setDialog({ kind: "edit", item })}>
                    Изменить
                  </Button>
                ) : null}
                {item.status !== "FREE" ? (
                  <Button type="button" variant="outline" onClick={() => setDialog({ kind: "confirm", item })}>
                    {item.readyAt ? "Изменить дату готовности" : "Подтвердить готовность"}
                  </Button>
                ) : null}
                {item.readyAt ? (
                  <Button type="button" variant="outline" onClick={() => setDialog({ kind: "revoke", item })}>
                    Отменить подтверждение
                  </Button>
                ) : null}
              </div>
            </div>
          </li>
        ))}
      </ul>
      {visible.length === 0 && !loadError ? <p className="text-sm text-muted-foreground">Помещений по выбранным условиям нет.</p> : null}

      {dialog ? (
        <AvailabilityDialog
          dialog={dialog}
          onClose={() => setDialog(null)}
          onSaved={async () => {
            setDialog(null)
            await load()
          }}
        />
      ) : null}
    </div>
  )
}

function AvailabilityDialog({ dialog, onClose, onSaved }: { dialog: Dialog; onClose: () => void; onSaved: () => Promise<void> }) {
  const { item } = dialog
  const [visibility, setVisibility] = useState<Visibility>(item.visibility)
  const [status, setStatus] = useState<Occupancy>(item.status)
  const [plannedVacateAt, setPlannedVacateAt] = useState(item.plannedVacateAt ?? "")
  const [autoPublish, setAutoPublish] = useState(item.autoPublish)
  const [readyAt, setReadyAt] = useState(item.readyAt ?? item.plannedVacateAt ?? "")
  const [text, setText] = useState("")
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)

  const title =
    dialog.kind === "edit" ? "Доступность помещения" : dialog.kind === "confirm" ? "Подтверждение готовности" : "Отмена подтверждения"

  async function submit() {
    setSaving(true)
    setError("")
    let failure: string | null
    if (dialog.kind === "edit") {
      const body: Record<string, unknown> = {}
      if (visibility !== item.visibility) body.visibility = visibility
      if (status !== item.status) body.status = status
      if ((plannedVacateAt || null) !== item.plannedVacateAt) body.plannedVacateAt = plannedVacateAt || null
      if (autoPublish !== item.autoPublish) body.autoPublish = autoPublish
      if (Object.keys(body).length === 0) {
        setSaving(false)
        onClose()
        return
      }
      if (text.trim()) body.reason = text.trim()
      failure = await send(`/api/premises/${encodeURIComponent(item.id)}/availability`, "PATCH", body)
    } else if (dialog.kind === "confirm") {
      failure = await send(`/api/premises/${encodeURIComponent(item.id)}/readiness`, "POST", {
        action: "CONFIRM",
        readyAt,
        ...(text.trim() ? { note: text.trim() } : {}),
      })
    } else {
      failure = await send(`/api/premises/${encodeURIComponent(item.id)}/readiness`, "POST", { action: "REVOKE", reason: text.trim() })
    }
    setSaving(false)
    if (failure) {
      setError(failure)
      return
    }
    await onSaved()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-3 sm:items-center">
      <form
        className="max-h-[92vh] w-full min-w-0 max-w-lg space-y-3 overflow-y-auto rounded-2xl border border-border bg-background p-4"
        aria-label={title}
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <div>
          <h2 className="font-medium">{title}</h2>
          <p className="text-sm text-muted-foreground">{premiseName(item)}</p>
        </div>
        {error ? (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        ) : null}

        {dialog.kind === "edit" ? (
          <>
            <div className="space-y-1.5">
              <Label htmlFor="availability-visibility">Показ на сайте</Label>
              <select
                id="availability-visibility"
                className={selectClass}
                value={visibility}
                onChange={(event) => setVisibility(event.target.value as Visibility)}
              >
                {VISIBILITIES.map((value) => (
                  <option key={value} value={value}>
                    {VISIBILITY_LABELS[value]}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="availability-status">Фактическая занятость</Label>
              <select
                id="availability-status"
                className={selectClass}
                value={status}
                onChange={(event) => setStatus(event.target.value as Occupancy)}
              >
                {(Object.keys(OCCUPANCY_LABELS) as Occupancy[]).map((value) => (
                  <option key={value} value={value}>
                    {OCCUPANCY_LABELS[value]}
                  </option>
                ))}
              </select>
              {status === "FREE" && item.tenant ? (
                <p className="text-xs text-muted-foreground">Сначала отвяжите арендатора в разделе «Объекты».</p>
              ) : null}
            </div>
            {status !== "FREE" ? (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="availability-planned">Плановая дата освобождения</Label>
                  <Input
                    id="availability-planned"
                    type="date"
                    className="w-full min-w-0"
                    value={plannedVacateAt}
                    onChange={(event) => setPlannedVacateAt(event.target.value)}
                  />
                </div>
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={autoPublish}
                    onChange={(event) => setAutoPublish(event.target.checked)}
                  />
                  Разрешить автопубликацию: открыть помещение на сайте, когда наступит подтверждённая дата готовности
                </label>
              </>
            ) : null}
            <div className="space-y-1.5">
              <Label htmlFor="availability-reason">Комментарий для журнала</Label>
              <Textarea id="availability-reason" rows={2} value={text} onChange={(event) => setText(event.target.value)} />
            </div>
          </>
        ) : null}

        {dialog.kind === "confirm" ? (
          <>
            <p className="text-sm text-muted-foreground">
              Укажите дату, с которой помещение готово к сдаче. Помещение откроется на сайте в эту дату, если
              автопубликация разрешена и договор аренды на эту дату не действует.
            </p>
            <div className="space-y-1.5">
              <Label htmlFor="availability-ready">Дата готовности</Label>
              <Input
                id="availability-ready"
                type="date"
                required
                className="w-full min-w-0"
                value={readyAt}
                onChange={(event) => setReadyAt(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="availability-note">Основание (акт, осмотр)</Label>
              <Textarea id="availability-note" rows={2} value={text} onChange={(event) => setText(event.target.value)} />
            </div>
          </>
        ) : null}

        {dialog.kind === "revoke" ? (
          <div className="space-y-1.5">
            <Label htmlFor="availability-revoke">Причина, например продление аренды</Label>
            <Textarea
              id="availability-revoke"
              rows={3}
              required
              minLength={3}
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
          </div>
        ) : null}

        <div className="flex flex-col gap-2 sm:flex-row">
          <Button type="submit" disabled={saving}>
            Сохранить
          </Button>
          <Button type="button" variant="outline" onClick={onClose}>
            Отмена
          </Button>
        </div>
      </form>
    </div>
  )
}
