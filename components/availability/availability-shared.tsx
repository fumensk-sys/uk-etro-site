"use client"

import { useId, useState, type ReactNode } from "react"
import Link from "next/link"
import { Eye, EyeOff, Globe, Hourglass } from "lucide-react"
import { requestJson } from "@/components/meters/http"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { formatDateRu } from "@/lib/billing/period"
import {
  OCCUPANCY_LABELS,
  VISIBILITIES,
  VISIBILITY_LABELS,
  type InternalState,
  type Occupancy,
  type Visibility,
} from "@/lib/premises/availability"
import { cn } from "@/lib/utils"

/** Элемент ответа GET /api/premises/availability. */
export type AvailabilityItem = {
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

export type AvailabilitySummary = {
  total: number
  free: number
  soon: number
  occupied: number
  maintenance: number
  hidden: number
  listed: number
  area: number
}

export type AvailabilityDialogState =
  | { kind: "edit"; item: AvailabilityItem }
  | { kind: "confirm"; item: AvailabilityItem }
  | { kind: "revoke"; item: AvailabilityItem }

/** Полоса слева у карточки помещения: зелёный свободно, терракот скоро освободится, графит занято, тёмный терракот ремонт. */
const STATE_STRIPE: Record<InternalState, string> = {
  FREE: "before:bg-success",
  SOON: "before:bg-brass",
  OCCUPIED: "before:bg-[#4d5348]",
  MAINTENANCE: "before:bg-warning",
}

const STATE_PILL: Record<InternalState, string> = {
  FREE: "bg-[#e0ede3] text-[#2a6439]",
  SOON: "bg-[#f6e6dc] text-[#9a431c]",
  OCCUPIED: "bg-[#e9e6dc] text-[#4d5348]",
  MAINTENANCE: "bg-[#f6e6dc] text-[#9a431c]",
}

export const fieldSelect = "min-h-11 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm"

export function premiseName(item: Pick<AvailabilityItem, "building" | "number">) {
  return `${item.building.name}, помещение ${item.number}`
}

function date(value: string | null) {
  return value ? formatDateRu(value) : "—"
}

/** null — сохранено; иначе текст ошибки по-русски. */
async function send(url: string, method: string, body: unknown) {
  const result = await requestJson(url, { method, body })
  return result.ok ? null : result.error
}

function Pill({ className, children }: { className: string; children: ReactNode }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold", className)}>{children}</span>
  )
}

/** Карточка доступности одного помещения: состояние, видимость на сайте, плановая дата, готовность и действия. */
export function PremiseAvailabilityCard({
  item,
  canManage,
  focused,
  onOpen,
  headingLevel = 3,
  cardLink = false,
}: {
  item: AvailabilityItem
  canManage: boolean
  focused?: boolean
  onOpen: (dialog: AvailabilityDialogState) => void
  headingLevel?: 2 | 3
  /** Название ведёт в карточку помещения /admin/properties/<id> (раздел «Объекты» открыт только ADMIN). */
  cardLink?: boolean
}) {
  const Heading = headingLevel === 2 ? "h2" : "h3"
  const hidden = item.visibility === "HIDDEN"
  return (
    <article
      id={`premise-${item.id}`}
      aria-label={premiseName(item)}
      className={cn(
        "relative space-y-4 overflow-hidden rounded-2xl border border-border bg-card py-5 pl-7 pr-5 shadow-sm before:absolute before:inset-y-0 before:left-0 before:w-1.5",
        STATE_STRIPE[item.state],
        focused && "ring-2 ring-primary",
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-2">
          <Heading className="break-words font-semibold">
            {cardLink ? (
              <Link href={`/admin/properties/${item.id}`} className="inline-flex min-h-11 items-center underline-offset-4 hover:underline">
                {premiseName(item)}
              </Link>
            ) : (
              premiseName(item)
            )}
          </Heading>
          <div className="flex flex-wrap items-center gap-2">
            <Pill className={STATE_PILL[item.state]}>
              {item.state === "SOON" ? <Hourglass className="size-3.5" aria-hidden="true" /> : null}
              {item.state === "SOON" && item.availableFrom ? `Освободится с ${formatDateRu(item.availableFrom)}` : item.stateLabel}
            </Pill>
            <Pill className={hidden ? "bg-[#f8e3e0] text-[#a8231b]" : "bg-secondary text-secondary-foreground"}>
              {hidden ? <EyeOff className="size-3.5" aria-hidden="true" /> : <Eye className="size-3.5" aria-hidden="true" />}
              {item.visibilityLabel}
            </Pill>
            <Pill className={item.listed ? "bg-[#e6eef3] text-[#2f5a75]" : "bg-muted text-muted-foreground"}>
              <Globe className="size-3.5" aria-hidden="true" />
              {item.listed ? "Видно на сайте" : "Не видно на сайте"}
            </Pill>
          </div>
        </div>
        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
          {canManage ? (
            <Button type="button" variant="outline" className="min-h-11" onClick={() => onOpen({ kind: "edit", item })}>
              Изменить
            </Button>
          ) : null}
          {item.status !== "FREE" ? (
            <Button type="button" variant="outline" className="min-h-11" onClick={() => onOpen({ kind: "confirm", item })}>
              {item.readyAt ? "Изменить дату готовности" : "Подтвердить готовность"}
            </Button>
          ) : null}
          {item.readyAt ? (
            <Button type="button" variant="outline" className="min-h-11" onClick={() => onOpen({ kind: "revoke", item })}>
              Отменить подтверждение
            </Button>
          ) : null}
        </div>
      </div>

      <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-muted-foreground">Арендатор</dt>
          <dd>{item.tenant?.name ? item.tenant.name : "Без арендатора"}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Договор аренды</dt>
          <dd className="tabular-nums">
            {item.activeContracts.length === 0
              ? "Действующего договора нет"
              : item.activeContracts
                  .map((contract) => `№ ${contract.number}${contract.endDate ? ` до ${formatDateRu(contract.endDate)}` : ", бессрочный"}`)
                  .join("; ")}
          </dd>
        </div>
        {item.status !== "FREE" ? (
          <>
            <div>
              <dt className="text-muted-foreground">Плановое освобождение</dt>
              <dd className="tabular-nums">{date(item.plannedVacateAt)}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Готовность</dt>
              <dd className="tabular-nums">
                {item.readyAt
                  ? `подтверждена на ${formatDateRu(item.readyAt)}${item.readyConfirmedBy?.name ? ` (${item.readyConfirmedBy.name})` : ""}`
                  : "не подтверждена"}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Автопубликация</dt>
              <dd>{item.autoPublish ? "разрешена" : "не разрешена"}</dd>
            </div>
          </>
        ) : null}
      </dl>

      {item.autoOpen.message ? (
        <p className={cn("text-sm", item.autoOpen.action === "blocked" ? "text-destructive" : "text-success")}>{item.autoOpen.message}</p>
      ) : null}
    </article>
  )
}

/** Окно изменения: видимость и занятость (ADMIN), подтверждение и отмена готовности (уполномоченный сотрудник). */
export function AvailabilityDialog({
  dialog,
  onClose,
  onSaved,
}: {
  dialog: AvailabilityDialogState
  onClose: () => void
  onSaved: (message: string) => Promise<void>
}) {
  const { item } = dialog
  const [visibility, setVisibility] = useState<Visibility>(item.visibility)
  const [status, setStatus] = useState<Occupancy>(item.status)
  const [plannedVacateAt, setPlannedVacateAt] = useState(item.plannedVacateAt ?? "")
  const [autoPublish, setAutoPublish] = useState(item.autoPublish)
  const [readyAt, setReadyAt] = useState(item.readyAt ?? item.plannedVacateAt ?? "")
  const [text, setText] = useState("")
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)
  const baseId = useId()

  const title =
    dialog.kind === "edit" ? "Доступность помещения" : dialog.kind === "confirm" ? "Подтверждение готовности" : "Отмена подтверждения"

  async function submit(event: React.FormEvent) {
    event.preventDefault()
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
    const name = premiseName(item)
    await onSaved(
      dialog.kind === "edit"
        ? `Изменения сохранены: ${name}.`
        : dialog.kind === "confirm"
          ? `Готовность подтверждена на ${formatDateRu(readyAt)}: ${name}.`
          : `Подтверждение готовности отменено: ${name}.`,
    )
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent showCloseButton={false} className="max-h-[92vh] overflow-y-auto">
        <form onSubmit={submit} className="grid gap-4" aria-label={title}>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{premiseName(item)}</DialogDescription>
          </DialogHeader>
          {error ? (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          ) : null}

          {dialog.kind === "edit" ? (
            <>
              <div className="space-y-1.5">
                <Label htmlFor={`${baseId}-visibility`}>Показ на сайте</Label>
                <select id={`${baseId}-visibility`} className={fieldSelect} value={visibility} onChange={(event) => setVisibility(event.target.value as Visibility)}>
                  {VISIBILITIES.map((value) => (
                    <option key={value} value={value}>
                      {VISIBILITY_LABELS[value]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${baseId}-status`}>Фактическая занятость</Label>
                <select id={`${baseId}-status`} className={fieldSelect} value={status} onChange={(event) => setStatus(event.target.value as Occupancy)}>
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
                    <Label htmlFor={`${baseId}-planned`}>Плановая дата освобождения</Label>
                    <Input id={`${baseId}-planned`} type="date" className="min-h-11 w-full min-w-0 tabular-nums" value={plannedVacateAt} onChange={(event) => setPlannedVacateAt(event.target.value)} />
                  </div>
                  <label className="flex min-h-11 items-start gap-3 text-sm">
                    <input type="checkbox" className="mt-0.5 size-4" checked={autoPublish} onChange={(event) => setAutoPublish(event.target.checked)} />
                    Разрешить автопубликацию: открыть помещение на сайте, когда наступит подтверждённая дата готовности
                  </label>
                </>
              ) : null}
              <div className="space-y-1.5">
                <Label htmlFor={`${baseId}-reason`}>Комментарий для журнала</Label>
                <Textarea id={`${baseId}-reason`} rows={2} value={text} onChange={(event) => setText(event.target.value)} />
              </div>
            </>
          ) : null}

          {dialog.kind === "confirm" ? (
            <>
              <p className="text-sm text-muted-foreground">
                Укажите дату, с которой помещение готово к сдаче. Помещение откроется на сайте в эту дату, если автопубликация разрешена и договор аренды на эту дату не действует.
              </p>
              <div className="space-y-1.5">
                <Label htmlFor={`${baseId}-ready`}>Дата готовности</Label>
                <Input id={`${baseId}-ready`} type="date" required className="min-h-11 w-full min-w-0 tabular-nums" value={readyAt} onChange={(event) => setReadyAt(event.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${baseId}-note`}>Основание (акт, осмотр)</Label>
                <Textarea id={`${baseId}-note`} rows={2} value={text} onChange={(event) => setText(event.target.value)} />
              </div>
            </>
          ) : null}

          {dialog.kind === "revoke" ? (
            <div className="space-y-1.5">
              <Label htmlFor={`${baseId}-revoke`}>Причина, например продление аренды</Label>
              <Textarea id={`${baseId}-revoke`} rows={3} required minLength={3} value={text} onChange={(event) => setText(event.target.value)} />
            </div>
          ) : null}

          <DialogFooter>
            <Button type="button" variant="outline" className="min-h-11" onClick={onClose} disabled={saving}>
              Отмена
            </Button>
            <Button type="submit" className="min-h-11" disabled={saving}>
              {saving ? "Сохраняю…" : "Сохранить"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
