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

const STATUS_TONE: Record<string, string> = {
  SUBMITTED: "border-warning/40 bg-warning/10 text-foreground",
  CONFIRMED: "border-success/40 bg-success/10 text-foreground",
  RETURNED: "border-destructive/40 bg-destructive/10 text-destructive",
  DRAFT: "border-warning/40 bg-warning/10 text-foreground",
  SUPERSEDED: "border-border bg-muted text-muted-foreground",
  OK: "border-success/40 bg-success/10 text-foreground",
  ISSUE: "border-destructive/40 bg-destructive/10 text-destructive",
  UNASSIGNED: "border-border bg-muted text-muted-foreground",
}

export function StatusPill({ status, label }: { status: string; label: string }) {
  return (
    <span className={cn("inline-flex rounded-full border px-2 py-0.5 text-xs", STATUS_TONE[status] ?? "border-border")}>{label}</span>
  )
}
