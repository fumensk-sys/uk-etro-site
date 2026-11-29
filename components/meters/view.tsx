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

// Статусы показаний, расчётов и строк: терракот/синий/зелёный/красный по DESIGN.md п. 1, без жёлтого.
// Состояние всегда выражено и текстом, и точкой, и полосой слева, не только цветом.
const STATUS_TONE: Record<string, string> = {
  SUBMITTED: "bg-info/10 text-info",
  CONFIRMED: "bg-success/10 text-success",
  RETURNED: "bg-destructive/10 text-destructive",
  DRAFT: "bg-info/10 text-info",
  SUPERSEDED: "bg-muted text-muted-foreground",
  OK: "bg-success/10 text-success",
  ISSUE: "bg-warning/10 text-warning",
  UNASSIGNED: "bg-muted text-muted-foreground",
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
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold before:size-1.5 before:rounded-full before:bg-current",
        STATUS_TONE[status] ?? "bg-muted text-muted-foreground",
        className,
      )}
    >
      {label}
    </span>
  )
}