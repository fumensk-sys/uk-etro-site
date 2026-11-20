import { formatDateRu } from "@/lib/billing/period"
import type { Property } from "@/lib/types"

/** Состояния помещения на витрине: подпись и цвет точки (ТЗ 3.7.1). */
export const PROPERTY_STATUS_CONFIG: Record<Property["status"], { label: string; dot: string }> = {
  free: { label: "Свободно", dot: "bg-success" },
  soon: { label: "Скоро освободится", dot: "bg-brass" },
  occupied: { label: "Занято", dot: "bg-muted-foreground" },
  maintenance: { label: "На ремонте", dot: "bg-warning" },
}

/** Подпись состояния; для «Скоро освободится» — с плановой датой. */
export function propertyStatusLabel(property: Pick<Property, "status" | "availableFrom">): string {
  if (property.status === "soon" && property.availableFrom) {
    return `Освободится с ${formatDateRu(property.availableFrom)}`
  }
  return PROPERTY_STATUS_CONFIG[property.status].label
}

/** Плашки состояния на витрине (токены Этапа 1 без жёлтого): зелёный, терракот, графит. Состояние не только цветом: подпись всегда рядом. */
export const PROPERTY_STATUS_BADGE: Record<Property["status"], { pill: string; stripe: string }> = {
  free: { pill: "bg-[#e0ede3] text-[#2a6439]", stripe: "before:bg-success" },
  soon: { pill: "bg-[#f6e6dc] text-[#9a431c]", stripe: "before:bg-brass" },
  occupied: { pill: "bg-[#e9e6dc] text-[#4d5348]", stripe: "before:bg-[#4d5348]" },
  maintenance: { pill: "bg-[#f6e6dc] text-[#9a431c]", stripe: "before:bg-warning" },
}

/** Подпись плашки: для «Скоро освободится» дата идёт после слов «Скоро освободится с». */
export function propertyStatusBadgeLabel(property: Pick<Property, "status" | "availableFrom">): string {
  if (property.status === "soon" && property.availableFrom) {
    return `Скоро освободится с ${formatDateRu(property.availableFrom)}`
  }
  return PROPERTY_STATUS_CONFIG[property.status].label
}
