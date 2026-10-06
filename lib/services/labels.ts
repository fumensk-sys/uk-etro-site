import type { ServiceCategoryValue } from "@/lib/inquiries/labels"

/**
 * Витрина услуг ТЗ 3.1.1: уборка, охрана, Интернет и инженерное обслуживание.
 * Короткие описания разделов — общие; описание, территорию, условия и цены
 * конкретных услуг даёт Заказчик, их вводит администратор.
 */

export const SHOWCASE_CATEGORIES = ["CLEANING", "SECURITY", "INTERNET", "ENGINEERING"] as const satisfies readonly ServiceCategoryValue[]

export const SERVICE_CATEGORY_DESCRIPTIONS: Record<ServiceCategoryValue, string> = {
  CLEANING: "Уборка помещений и мест общего пользования.",
  SECURITY: "Охрана и пропускной режим.",
  INTERNET: "Подключение к интернету и связи.",
  ENGINEERING: "Электрика, сантехника, вентиляция и текущий ремонт.",
  OTHER: "Опишите задачу, и мы подберём решение.",
}

export const SERVICE_PRICE_KINDS = ["FIXED", "FROM", "ON_REQUEST"] as const
export type ServicePriceKindValue = (typeof SERVICE_PRICE_KINDS)[number]

export const SERVICE_PRICE_KIND_LABELS: Record<ServicePriceKindValue, string> = {
  FIXED: "Фиксированная цена",
  FROM: "Цена «от»",
  ON_REQUEST: "По запросу",
}

/** Адреса, занятые страницами витрины: /services/external. */
export const RESERVED_SERVICE_SLUGS = ["external"] as const

export function formatServicePrice(offer: {
  priceKind: ServicePriceKindValue
  priceAmount: string | null
  priceUnit: string
}): string {
  if (offer.priceKind === "ON_REQUEST" || !offer.priceAmount) return "По запросу"
  const value = Number(offer.priceAmount)
  if (!Number.isFinite(value) || value <= 0) return "По запросу"
  const amount = `${value.toLocaleString("ru-RU", { maximumFractionDigits: 2 })} ₽`
  const unit = offer.priceUnit.trim() ? ` ${offer.priceUnit.trim()}` : ""
  return offer.priceKind === "FROM" ? `от ${amount}${unit}` : `${amount}${unit}`
}
