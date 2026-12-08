import { StatusBadge, type StatusKey } from "@/components/ui/status-badge"
import type { MeterDto } from "@/lib/billing/meters-dto"
import { CUSTOMER_TIME_ZONE, formatDateRu } from "@/lib/billing/period"
import { cn } from "@/lib/utils"

type PlaceSource = Pick<MeterDto, "building" | "premise"> & { isShared?: boolean; groupName?: string }

/** Где стоит прибор: помещение, общий прибор группы или прибор здания. */
export function meterPlace(meter: PlaceSource) {
  if (meter.premise) return `${meter.building.name}, помещение ${meter.premise.number}`
  if (meter.isShared) return `${meter.building.name}, общий прибор${meter.groupName ? `: ${meter.groupName}` : ""}`
  return `${meter.building.name}, прибор здания`
}

export function dateRu(value: string | null | undefined) {
  return value ? formatDateRu(value) : "—"
}

export function dateTimeRu(value: string | null | undefined) {
  if (!value) return "—"
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString("ru-RU", { timeZone: CUSTOMER_TIME_ZONE, dateStyle: "short", timeStyle: "short" })
}

const STATUS_MAP: Record<string, StatusKey> = {
  SUBMITTED: "reading_submitted",
  CONFIRMED: "reading_ok",
  RETURNED: "reading_returned",
  DRAFT: "charge_draft",
  SUPERSEDED: "charge_superseded",
  OK: "done",
  ISSUE: "reading_missing",
  UNASSIGNED: "paused",
}

const STATUS_BAR: Record<string, string> = {
  SUBMITTED: "border-l-info",
  CONFIRMED: "border-l-success",
  RETURNED: "border-l-destructive",
  DRAFT: "border-l-info",
  SUPERSEDED: "border-l-border",
  OK: "border-l-success",
  ISSUE: "border-l-warning",
  UNASSIGNED: "border-l-border",
}

/** Цветная полоса по левому краю карточки-строки по статусу. */
export function statusBar(status: string | null | undefined) {
  return cn("border-l-4", (status && STATUS_BAR[status]) || "border-l-border")
}

export function StatusPill({ status, label, className }: { status: string; label: string; className?: string }) {
  return (
    <StatusBadge status={STATUS_MAP[status] ?? "paused"} className={className}>
      {label}
    </StatusBadge>
  )
}