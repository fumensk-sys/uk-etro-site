import {
  MASTERPLAN_CAMPUS_BUILDINGS,
  type CampusSiteKey,
} from "@/lib/campus-masterplan-geometry"
import { floorLabel, formatArea } from "@/lib/format-ru"
import { PROPERTY_STATUS_CONFIG } from "@/lib/property-status"
import type { Property } from "@/lib/types"

/**
 * Сводка по корпусам публичного каталога, привязка к физическим зданиям генплана OSM,
 * форматирование коротких адресов и 6 инженерных характеристик помещения.
 *
 * Инварианты:
 * - несколько записей Building по одному физическому адресу (напр. пр-т Дзержинского, 1/4)
 *   объединяются на генплане в один физический корпус без дублирующихся пинов;
 * - неизвестные параметры (мощность, высота потолков) не придумываются («0 кВт» запрещён) —
 *   в карточке каталога опускаются без шума, на странице объекта выводятся как «По запросу».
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

export type CatalogSiteKey = CampusSiteKey

export type MasterplanBuildingGroup = {
  /** Уникальный ключ физического корпуса (CampusSiteKey для объектов на генплане OSM или buildingId) */
  siteKey: string
  /** Ключ реального OSM-полигона на генплане (null для адресов вне квартала Планетной, 30) */
  osmSiteKey: CampusSiteKey | null
  /** Порядковый номер пина на генплане (1..N для активных OSM-корпусов в каталоге) */
  pinNumber: number | null
  /** Все buildingId из БД, объединённые под этим физическим корпусом */
  buildingIds: string[]
  /** Полное читаемое название корпуса (никогда не режется с «…») */
  name: string
  /** Короткий адрес корпуса («ул. Планетная, 30», «пр-т Дзержинского, 1/4») */
  shortAddress: string
  /** Двойной/второй адрес корпуса, если известен (напр. «ул. Планетная, 30 к2в») */
  altAddress: string | null
  floors: number | null
  totalCount: number
  freeCount: number
  soonCount: number
  availableCount: number
  freeArea: number
  totalArea: number
}

const CATALOG_OSM_META = new Map(
  MASTERPLAN_CAMPUS_BUILDINGS.map((item) => [item.siteKey, item]),
)

function roundTenth(value: number): number {
  return Math.round(value * 10) / 10
}

const LEGACY_EXTERNAL_MAP_TVK_ADDRESS = /(?<![а-яёa-z0-9])(?:ул\.?\s*)?красин[а-яё]*[\s,.-]*69(?![0-9])/giu

/**
 * Заменяет устаревший ошибочный адрес корпуса ТВК с внешних карт
 * на официальный адрес УК «ЭТРО» — ул. Планетная, 30, корп. 1Б.
 */
export function normalizeOfficialPremiseAddress(rawAddress: string): string {
  if (!rawAddress) return ""
  return rawAddress.replace(LEGACY_EXTERNAL_MAP_TVK_ADDRESS, "ул. Планетная, 30, корп. 1Б")
}

/**
 * Превращает громоздкий адрес из БД/1С («Новосибирская обл., Новосибирск, Планетная ул., 30 — помещение »)
 * в лаконичный и полностью читаемый адрес для карточек («ул. Планетная, 30» или «пр-т Дзержинского, 1/4 · пом. Ц-1»).
 */
export function formatShortPremiseAddress(rawAddress: string, premiseNumber?: string): string {
  const cleaned = normalizeOfficialPremiseAddress(rawAddress).replace(/\s+/g, " ").trim()
  if (!cleaned) return ""

  // Отделяем хвост «— помещение ...» (в JS \b не работает для кириллицы)
  const dashSplit = cleaned.split(/\s*[—–-]\s*помещение(?![а-яёa-z0-9])/iu)
  let base = (dashSplit[0] ?? "").trim()
  const tailRoom = (dashSplit[1] ?? "").trim()
  const room = (premiseNumber?.trim() || tailRoom).trim()

  // Убираем региональные и городские префиксы, съедающие ширину карточки
  base = base
    .replace(/^россия\s*,\s*/iu, "")
    .replace(/^новосибирская\s+обл\.?\s*,\s*/iu, "")
    .replace(/^(?:г\.\s*)?новосибирск\s*,\s*/iu, "")
    .replace(/\s+,/g, ",")
    .replace(/,\s*$/g, "")
    .trim()

  // Приводим порядок «Планетная ул., 30» → «ул. Планетная, 30»
  base = base.replace(/^([А-ЯЁа-яё-]+)\s+ул\.?\s*,/u, "ул. $1,")
  base = base.replace(/^ул\.\s+/iu, "ул. ")
  base = base.replace(/^пр-?т\.?\s+/iu, "пр-т ")

  if (!base) base = cleaned
  return room ? `${base} · пом. ${room}` : base
}

/**
 * Объекты, которые ведутся строго в ЛК (заявки, контрагенты, пользователи, переписка, учёт),
 * но не должны отображаться на публичном сайте и карте (в т.ч. ул. Планетная, 30 к6).
 */
export function isCabinetOnlyAddress(address?: string | null): boolean {
  const normalized = (address ?? "").toLowerCase().replace(/ё/g, "е").replace(/\s+/g, " ")
  return /планетн[а-я]*[^0-9]*30[\s,.-]*к(?:орп\.?)?\s*6(?![а-яa-z0-9])/u.test(normalized)
}

/**
 * Определяет, какому физическому корпусу на 3D-генплане квартала (из 9 активных корпусов УК «ЭТРО»)
 * соответствует помещение или адрес. Учитывает двойную адресацию 2ГИС / Яндекс Карт.
 */
export function resolveCampusSiteKey(
  input: string | Pick<Property, "address" | "buildingAddress" | "buildingName">,
): CampusSiteKey | null {
  const addr = (
    typeof input === "string"
      ? input
      : `${input.buildingAddress ?? ""} ${input.address ?? ""}`
  )
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/\s+/g, " ")
  const name = (typeof input === "string" ? "" : input.buildingName ?? "")
    .toLowerCase()
    .replace(/ё/g, "е")

  // Сначала более специфичные корпуса с литерами/номерами корпусов
  if (/дзержинского[^0-9]*1\s*\/\s*4[\s,.-]*к(?:орп\.?)?\s*3(?![0-9])/u.test(addr)) {
    return "dzerzhinskogo-1-4k3"
  }

  // ТЦ «Практика» / «Практика Уюта» — пр-т Дзержинского, 1/4 (= Планетная, 30 к2в)
  if (
    /(?:дзержинского[^0-9]*1\s*\/\s*4(?![0-9]))|(?:планетн[а-я]*[^0-9]*30[\s,.-]*к(?:орп\.?)?\s*2\s*в(?![а-яa-z0-9]))/u.test(addr) ||
    name.includes("практика")
  ) {
    return "dzerzhinskogo-1-4"
  }

  // Офисное здание — Планетная, 30к2Б (= пр-т Дзержинского, 1/2)
  if (
    /(?:30[\s,.-]*к(?:орп\.?)?\s*2\s*б(?![а-яa-z0-9]))|(?:дзержинского[^0-9]*1\s*\/\s*2(?![0-9]))/u.test(addr)
  ) {
    return "planetnaya-30k2b"
  }

  // Корпус 2А — ул. Планетная, 30 к2А (way/526343197)
  if (/30[\s,.-]*к(?:орп\.?)?\s*2\s*а(?![а-яa-z0-9])/u.test(addr)) {
    return "planetnaya-30k2a"
  }

  // Бизнес-центр на Планетной — угловой блок 30 / 30 к2Г (way/53275155)
  if (/30[\s,.-]*к(?:орп\.?)?\s*2\s*г(?![а-яa-z0-9])/u.test(addr)) {
    return "planetnaya-30"
  }

  // Корпус 12 — ул. Планетная, 30 к12 (rel/21210486, северо-западный торец 30 к5)
  if (/30[\s,.-]*к(?:орп\.?)?\s*12(?![0-9а-яa-z])/u.test(addr)) {
    return "planetnaya-30k12"
  }

  // Корпус 5 — Планетная, 30 к5 (Фишер Шпиндель Технолоджи / Авангардпласт)
  if (/30[\s,.-]*к(?:орп\.?)?\s*5(?![а-яa-z0-9])/u.test(addr)) {
    return "planetnaya-30k5"
  }

  // Офис УК «ЭТРО» — Планетная, 30 к1А
  if (/30[\s,.-]*к(?:орп\.?)?\s*1\s*а(?![а-яa-z0-9])/u.test(addr)) {
    return "uk-office"
  }

  // Торгово-выставочный комплекс — ул. Планетная, 30, корп. 1Б (= Планетная, 30/1)
  if (
    /(?:30[\s,.-]*к(?:орп\.?)?\s*1\s*б(?![а-яa-z0-9]))|(?:планетн[а-я]*[^0-9]*30\s*\/\s*1(?![0-9]))|(?:красин[а-я]*[^0-9]*69(?![0-9]))/u.test(addr)
  ) {
    return "planetnaya-30k1b"
  }

  // Бизнес-центр на Планетной — точный адрес Планетная, 30 (без других литер/корпусов)
  if (/планетн[а-я]*[^0-9]*30(?![\s,./-]*(?:к|корп|стр|\/|\d))/u.test(addr)) {
    return "planetnaya-30"
  }

  return null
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
 * Агрегирует корпуса каталога по buildingId (базовая сводка для совместимости и отчётов).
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
 * Группирует помещения публичного каталога по физическому корпусу/адресу для генплана.
 * Все записи Building по одному физическому адресу (например, 3 записи пр-та Дзержинского, 1/4)
 * объединяются в один корпус с общим счётчиком помещений и единым пином на карте.
 */
export function groupMasterplanBuildings(properties: readonly Property[]): MasterplanBuildingGroup[] {
  const map = new Map<string, MasterplanBuildingGroup>()

  for (const property of properties) {
    const buildingId = property.buildingId
    if (!buildingId) continue

    const osmSiteKey = resolveCampusSiteKey(property)
    const key = osmSiteKey ?? buildingId
    const existing = map.get(key)
    const isFree = property.status === "free"
    const isSoon = property.status === "soon"
    const isAvailable = isFree || isSoon

    if (!existing) {
      const meta = osmSiteKey ? CATALOG_OSM_META.get(osmSiteKey) : undefined
      const fallbackAddress = formatShortPremiseAddress(
        property.buildingAddress?.trim() || property.address,
      )
      map.set(key, {
        siteKey: key,
        osmSiteKey,
        pinNumber: meta?.order ?? null,
        buildingIds: [buildingId],
        name: meta?.canonicalName ?? deriveBuildingName(property),
        shortAddress: meta?.shortAddress ?? fallbackAddress,
        altAddress: meta?.altAddress ?? null,
        floors:
          meta?.floors ??
          (typeof property.buildingFloors === "number" && property.buildingFloors > 0
            ? property.buildingFloors
            : null),
        totalCount: 1,
        freeCount: isFree ? 1 : 0,
        soonCount: isSoon ? 1 : 0,
        availableCount: isAvailable ? 1 : 0,
        freeArea: isAvailable ? property.area : 0,
        totalArea: property.area,
      })
    } else {
      if (!existing.buildingIds.includes(buildingId)) {
        existing.buildingIds.push(buildingId)
      }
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

  const sorted = [...map.values()]
    .map((item) => ({
      ...item,
      freeArea: roundTenth(item.freeArea),
      totalArea: roundTenth(item.totalArea),
    }))
    .sort((left, right) => {
      if (left.pinNumber !== null && right.pinNumber !== null) {
        return left.pinNumber - right.pinNumber
      }
      if (left.pinNumber !== null) return -1
      if (right.pinNumber !== null) return 1
      return left.name.localeCompare(right.name, "ru", { numeric: true })
    })

  // Присваиваем плотную последовательную нумерацию пинов 1..N активным корпусам квартала
  let nextPin = 1
  return sorted.map((item) => ({
    ...item,
    pinNumber: item.osmSiteKey ? nextPin++ : null,
  }))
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

export type CatalogSortBy =
  | "available-first"
  | "price-asc"
  | "price-desc"
  | "area-asc"
  | "area-desc"

const AVAILABILITY_SORT_RANK: Record<Property["status"], number> = {
  free: 0,
  soon: 1,
  occupied: 2,
  maintenance: 3,
}

/**
 * Единая сортировка выдачи каталога для сервера и клиента.
 * По умолчанию («available-first»): сначала свободные, затем «скоро освободится»,
 * далее занятые и на ремонте; внутри каждой группы — по возрастанию ставки.
 */
export function sortCatalogProperties<T extends Pick<Property, "status" | "price" | "area" | "title">>(
  items: readonly T[],
  sortBy: CatalogSortBy = "available-first",
): T[] {
  const copy = [...items]
  switch (sortBy) {
    case "available-first":
      copy.sort((a, b) => {
        const rankDiff = AVAILABILITY_SORT_RANK[a.status] - AVAILABILITY_SORT_RANK[b.status]
        if (rankDiff !== 0) return rankDiff
        const priceDiff = a.price - b.price
        if (priceDiff !== 0) return priceDiff
        return a.title.localeCompare(b.title, "ru", { numeric: true })
      })
      break
    case "price-asc":
      copy.sort((a, b) => a.price - b.price || AVAILABILITY_SORT_RANK[a.status] - AVAILABILITY_SORT_RANK[b.status])
      break
    case "price-desc":
      copy.sort((a, b) => b.price - a.price || AVAILABILITY_SORT_RANK[a.status] - AVAILABILITY_SORT_RANK[b.status])
      break
    case "area-asc":
      copy.sort((a, b) => a.area - b.area || AVAILABILITY_SORT_RANK[a.status] - AVAILABILITY_SORT_RANK[b.status])
      break
    case "area-desc":
      copy.sort((a, b) => b.area - a.area || AVAILABILITY_SORT_RANK[a.status] - AVAILABILITY_SORT_RANK[b.status])
      break
  }
  return copy
}

const DISALLOWED_STOREFRONT_PHOTO_PATTERNS: readonly RegExp[] = [
  /^\/properties\/property-[1-5]\//i,
  /^\/properties\/real\/(?:hq-1|k41-1|saturn-1|saturn-2)\.webp$/i,
  /^\/images\/uk-etro-planetnaya-30-1a\.png$/i,
]

/**
 * Фото-политика PR 2 (DESIGN.md): не допускаем на витрину дублированные стоковые
 * рендеры, кадры с водяным знаком 2ГИС, чужие бренды и старую вывеску с жёлтым овалом.
 * Для карточек без чистых фотографий витрина честно рендерит 3D-портрет корпуса.
 */
export function isDisallowedStorefrontPhoto(url: string): boolean {
  const normalized = url.trim().split("?")[0] ?? ""
  if (!normalized) return true
  return DISALLOWED_STOREFRONT_PHOTO_PATTERNS.some((pattern) => pattern.test(normalized))
}

export function filterCleanStorefrontPhotos(urls: readonly string[]): string[] {
  return urls.filter((url) => !isDisallowedStorefrontPhoto(url))
}
