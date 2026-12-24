import { StatusBadge, type StatusKey } from "@/components/ui/status-badge"
import type { MeterDto } from "@/lib/billing/meters-dto"
import { CUSTOMER_TIME_ZONE, formatDateRu } from "@/lib/billing/period"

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

/** Устаревший помощник левой полосы — по дизайн-системе статус передаётся StatusBadge (иконка + подпись). */
export function statusBar(_status: string | null | undefined) {
  return ""
}

export function StatusPill({ status, label, className }: { status: string; label: string; className?: string }) {
  return (
    <StatusBadge status={STATUS_MAP[status] ?? "paused"} className={className}>
      {label}
    </StatusBadge>
  )
}