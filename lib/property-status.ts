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
