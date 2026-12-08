import { floorLabel, formatArea } from "@/lib/format-ru"
import { PROPERTY_STATUS_CONFIG } from "@/lib/property-status"
import type { Property } from "@/lib/types"

/**
 * Сводка по корпусам публичного каталога и 6 унифицированных инженерных полей
 * для карточек /properties и страницы объекта /properties/[id].
 *
 * Инварианты:
 * - в схеме участвуют только корпуса, у которых есть помещения в публичной выдаче;
 * - неизвестные параметры (мощность, высота потолков) не придумываются («0 кВт» запрещён) —
 *   выводим честное «По запросу», если значение явно не указано в описании/свойствах.
 */

const MONTHS_GENITIVE = [
  "января",
  "февраля",
  "марта",
  "апреля",
  "мая",
  "июня",
  "июля",
  "августа",
  "сентября",
  "октября",
  "ноября",
  "декабря",
] as const

export type CatalogBuildingSummary = {
  id: string
  name: string
  shortLabel: string
  address: string
  floors: number | null
  totalCount: number
  freeCount: number
  soonCount: number
  availableCount: number
  freeArea: number
  totalArea: number
}

function roundTenth(value: number): number {
  return Math.round(value * 10) / 10
}

function deriveBuildingName(property: Property): string {
  if (property.buildingName?.trim()) return property.buildingName.trim()
  const titleMatch = property.title.match(/(корпус\s*[№#]?\s*[а-яёa-z0-9-]+|литер[а]?\s*[а-яёa-z0-9-]+|строение\s*[№#]?\s*[а-яёa-z0-9-]+)/iu)
  if (titleMatch) {
    const raw = titleMatch[1].trim()
    return raw.charAt(0).toUpperCase() + raw.slice(1)
  }
  const addressBase = property.address.split("—")[0]?.trim()
  return addressBase || "Корпус"
}

function makeShortBuildingLabel(name: string): string {
  const trimmed = name.trim()
  const compact = trimmed.match(/(корпус\s*[№#]?\s*[а-яёa-z0-9-]+|литер[а]?\s*[а-яёa-z0-9-]+|стр\.?\s*[а-яёa-z0-9-]+)/iu)
  if (compact) {
    const raw = compact[1].trim()
    return raw.charAt(0).toUpperCase() + raw.slice(1)
  }
  return trimmed.length > 20 ? `${trimmed.slice(0, 19).trimEnd()}…` : trimmed
}

/**
 * Агрегирует только корпуса, присутствующие в переданной публичной выборке каталога.
 * Для каждого корпуса считает общее число помещений, доступные (свободные + скоро освободятся) и их площадь.
 */
export function summarizeCatalogBuildings(properties: readonly Property[]): CatalogBuildingSummary[] {
  const map = new Map<string, CatalogBuildingSummary>()

  for (const property of properties) {
    const id = property.buildingId
    if (!id) continue
    const existing = map.get(id)
    const isFree = property.status === "free"
    const isSoon = property.status === "soon"
    const isAvailable = isFree || isSoon

    if (!existing) {
      const name = deriveBuildingName(property)
      map.set(id, {
        id,
        name,
        shortLabel: makeShortBuildingLabel(name),
        address: property.buildingAddress?.trim() || property.address.split("—")[0]?.trim() || "",
        floors: typeof property.buildingFloors === "number" && property.buildingFloors > 0 ? property.buildingFloors : null,
        totalCount: 1,
        freeCount: isFree ? 1 : 0,
        soonCount: isSoon ? 1 : 0,
        availableCount: isAvailable ? 1 : 0,
        freeArea: isAvailable ? property.area : 0,
        totalArea: property.area,
      })
    } else {
      existing.totalCount += 1
      if (isFree) existing.freeCount += 1
      if (isSoon) existing.soonCount += 1
      if (isAvailable) {
        existing.availableCount += 1
        existing.freeArea += property.area
      }
      existing.totalArea += property.area
    }
  }

  return [...map.values()]
    .map((item) => ({
      ...item,
      freeArea: roundTenth(item.freeArea),
      totalArea: roundTenth(item.totalArea),
    }))
    .sort((left, right) => left.name.localeCompare(right.name, "ru", { numeric: true }))
}

/**
 * Человекочитаемая дата освобождения для статуса «Скоро освободится»:
 * «2027-01-15» → «Освобождается с 15 января» (без риска расхождения часовых поясов).
 */
export function formatAvailabilityHuman(property: Pick<Property, "status" | "availableFrom">): string {
  if (property.status === "soon" && property.availableFrom) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(property.availableFrom.trim())
    if (match) {
      const monthIndex = Number(match[2]) - 1
      const day = Number(match[3])
      const monthName = MONTHS_GENITIVE[monthIndex]
      if (monthName && day >= 1 && day <= 31) {
        return `Освобождается с ${day} ${monthName}`
      }
    }
  }
  return PROPERTY_STATUS_CONFIG[property.status].label
}

function formatDecimalRu(raw: string): string {
  const num = Number(raw.replace(",", "."))
  if (!Number.isFinite(num) || num <= 0) return ""
  return num.toLocaleString("ru-RU", { maximumFractionDigits: 1 })
}

function extractPowerLabel(text: string): string {
  const explicit =
    /(?:мощност[ьи]|электр[а-яё]*|подключен[а-яё]*)\D{0,24}(\d+(?:[.,]\d+)?)\s*квт/iu.exec(text) ??
    /(\d+(?:[.,]\d+)?)\s*квт/iu.exec(text)
  if (!explicit) return "По запросу"
  const formatted = formatDecimalRu(explicit[1])
  return formatted ? `${formatted}\u00A0кВт` : "По запросу"
}

function extractCeilingHeightLabel(text: string): string {
  const explicit =
    /(?:высот[аы]|потолк[аиов]*)\D{0,24}(\d+(?:[.,]\d+)?)\s*м(?![²2а-яё])/iu.exec(text) ??
    /(?:h\s*=\s*)(\d+(?:[.,]\d+)?)\s*м(?![²2а-яё])/iu.exec(text)
  if (!explicit) return "По запросу"
  const num = Number(explicit[1].replace(",", "."))
  // Защита от случайных чисел вроде «30 м от входа»
  if (!Number.isFinite(num) || num < 1.8 || num > 25) return "По запросу"
  return `${num.toLocaleString("ru-RU", { maximumFractionDigits: 1 })}\u00A0м`
}

function extractPurposeLabel(property: Pick<Property, "title" | "description" | "features">): string {
  const combined = `${property.title} ${property.description} ${property.features.join(" ")}`.toLowerCase()
  if (/(офис|кабинет|бизнес)/u.test(combined)) return "Офисное"
  if (/(склад|ангар|бокс|хранен|логист)/u.test(combined)) return "Складское"
  if (/(торгов|магазин|шоурум|витрин|ритейл|салон|кафе)/u.test(combined)) return "Торговое"
  if (/(производств|цех|мастерск|автосервис|сто\b|сервис)/u.test(combined)) return "Производственное"
  if (/(свободн[а-яё\s]*назнач|универсальн)/u.test(combined)) return "Свободного назначения"
  return "Коммерческое"
}

export type EngineeringSpecs = {
  area: string
  floor: string
  power: string
  ceilingHeight: string
  purpose: string
  availability: string
}

/**
 * 6 унифицированных инженерных характеристик помещения для витрины и карточки объекта:
 * площадь, этаж, электромощность, высота потолков, назначение, статус/дата освобождения.
 */
export function extractEngineeringSpecs(
  property: Pick<Property, "area" | "floor" | "title" | "description" | "features" | "status" | "availableFrom">,
): EngineeringSpecs {
  const combinedText = [property.title, property.description, ...property.features].filter(Boolean).join(" ")
  return {
    area: formatArea(property.area),
    floor: floorLabel(property.floor),
    power: extractPowerLabel(combinedText),
    ceilingHeight: extractCeilingHeightLabel(combinedText),
    purpose: extractPurposeLabel(property),
    availability: formatAvailabilityHuman(property),
  }
}
