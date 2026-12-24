import { CUSTOMER_TIME_ZONE, toIsoDate, todayIn, type IsoDate } from "@/lib/billing/period"
import { getCapability } from "@/lib/capabilities"
import { prisma } from "@/lib/prisma"
import { DEFAULT_DISPLAY_RULE, isListed, publicAvailability, type DisplayRule, type Visibility } from "@/lib/premises/availability"
import { readDisplayRule } from "@/lib/premises/settings"
import type { Property } from "@/lib/types"
import {
  filterCleanStorefrontPhotos,
  isCabinetOnlyAddress,
  normalizeOfficialPremiseAddress,
  sortCatalogProperties,
} from "@/lib/catalog-engineering"
import { publicCatalogPhotoPath } from "@/lib/public-catalog-photos"

/**
 * Публичный каталог читает помещения из БД (ТЗ 3.2: данные вносит администратор
 * через ЛК). Архивные помещения наружу не отдаются. Premise маппится в Property —
 * общий вид модели для карточек витрины.
 *
 * С флагом premiseAvailability (ТЗ 3.7) выдача следует правилу показа сайта и видимости
 * помещения, а занятое помещение с будущей датой готовности или освобождения показывается
 * как «Скоро освободится» с датой. Без флага каталог работает как в Этапе 1.
 */

const REJECTED_PROPERTY_IDS = new Set([
  "cmslcffoc0039dfcok07xaw0p",
  "cmslcffph003tdfcos40gchps",
  "cmslcffq20045dfcoqyujof5r",
  "cmslcffuj0063dfcoluw7vlvs",
])

export function isCabinetOnlyStorefrontAddress(address?: string | null): boolean {
  return isCabinetOnlyAddress(address)
}

export function filterPublicCatalog<T extends { id: string; address?: string }>(items: T[]): T[] {
  return items.filter((item) => {
    if (REJECTED_PROPERTY_IDS.has(item.id)) return false
    const address = (item.address ?? "").toLowerCase().replace(/\s+/g, " ")
    if (address.includes("дзержинского") && address.includes("1/3")) return false
    if (isCabinetOnlyStorefrontAddress(item.address)) return false
    return true
  })
}

const statusMap = {
  FREE: "free",
  OCCUPIED: "occupied",
  MAINTENANCE: "maintenance",
} as const

type CatalogContext = { enabled: boolean; rule: DisplayRule; today: IsoDate }

/** Флаг, правило показа и сегодняшняя дата Заказчика для одного запроса каталога. */
export async function catalogContext(now: Date = new Date()): Promise<CatalogContext> {
  const enabled = getCapability("premiseAvailability").enabled
  return {
    enabled,
    rule: enabled ? await readDisplayRule() : DEFAULT_DISPLAY_RULE,
    today: todayIn(CUSTOMER_TIME_ZONE, now),
  }
}

type AvailabilityRow = {
  status: keyof typeof statusMap
  visibility: Visibility
  plannedVacateAt: Date | null
  readyAt: Date | null
}

/** Попадает ли помещение (не архивное) в публичную выдачу; без флага — всегда. */
export function isCatalogListed(premise: AvailabilityRow, context: CatalogContext): boolean {
  return !context.enabled || isListed(premise, context.rule)
}

type PremiseWithRelations = AvailabilityRow & {
  id: string
  number: string
  title: string
  floor: number
  area: number
  monthlyRent: number
  description: string
  buildingId: string
  building: { id: string; name: string; address: string; floors?: number }
  photos: { url: string }[]
}

function toProperty(premise: PremiseWithRelations, context: CatalogContext): Property {
  const availability = context.enabled
    ? publicAvailability(
        {
          status: premise.status,
          plannedVacateAt: premise.plannedVacateAt ? toIsoDate(premise.plannedVacateAt) : null,
          readyAt: premise.readyAt ? toIsoDate(premise.readyAt) : null,
        },
        context.today,
      )
    : { status: statusMap[premise.status] ?? "free", availableFrom: null }
  const trimmedNumber = premise.number.trim()
  const buildingAddress = normalizeOfficialPremiseAddress(premise.building.address)
  const fullAddress = trimmedNumber
    ? `${buildingAddress} — помещение ${trimmedNumber}`
    : buildingAddress
  return {
    id: premise.id,
    title: premise.title || (trimmedNumber ? `${premise.building.name}, помещение ${trimmedNumber}` : premise.building.name),
    address: fullAddress,
    area: premise.area,
    floor: premise.floor,
    price: premise.monthlyRent,
    status: availability.status,
    availableFrom: availability.availableFrom,
    description: premise.description,
    images: filterCleanStorefrontPhotos(premise.photos.map((photo) => publicCatalogPhotoPath(photo.url))),
    features: [],
    buildingId: premise.buildingId,
    buildingName: premise.building.name,
    buildingAddress,
    premiseNumber: premise.number,
    buildingFloors: premise.building.floors,
  }
}

const premiseInclude = {
  building: { select: { id: true, name: true, address: true, floors: true } },
  photos: { orderBy: { sortOrder: "asc" as const }, select: { url: true } },
}

export async function getCatalog(): Promise<Property[]> {
  const context = await catalogContext()
  const premises = await prisma.premise.findMany({
    where: { isArchived: false },
    include: premiseInclude,
    orderBy: [{ building: { name: "asc" } }, { number: "asc" }],
  })

  return sortCatalogProperties(
    filterPublicCatalog(
      premises
        .filter((premise) => isCatalogListed(premise, context))
        .map((premise) => toProperty(premise as PremiseWithRelations, context)),
    ),
    "available-first",
  )
}

export async function getCatalogPremise(id: string): Promise<Property | null> {
  const context = await catalogContext()
  const premise = await prisma.premise.findFirst({
    where: { id, isArchived: false },
    include: premiseInclude,
  })

  if (!premise || !isCatalogListed(premise, context)) return null
  const property = toProperty(premise as PremiseWithRelations, context)
  return filterPublicCatalog([property])[0] ?? null
}

/** id помещений публичной выдачи — для карты сайта и публичных фото. */
export async function listCatalogPremiseIds(): Promise<string[]> {
  const context = await catalogContext()
  const premises = await prisma.premise.findMany({
    where: { isArchived: false },
    select: { id: true, status: true, visibility: true, plannedVacateAt: true, readyAt: true, building: { select: { address: true } } },
  })
  return filterPublicCatalog(
    premises.filter((premise) => isCatalogListed(premise, context)).map((premise) => ({ id: premise.id, address: premise.building.address })),
  ).map((premise) => premise.id)
}

export async function getSimilarPremises(property: Property, take = 3): Promise<Property[]> {
  const all = await getCatalog()

  return all
    .filter((item) => item.id !== property.id)
    .sort((a, b) => {
      if (a.status === "free" && b.status !== "free") return -1
      if (a.status !== "free" && b.status === "free") return 1
      return Math.abs(a.price - property.price) - Math.abs(b.price - property.price)
    })
    .slice(0, take)
}

export async function getFeaturedPremises(take = 3): Promise<Property[]> {
  const all = await getCatalog()
  return all.filter((item) => item.status === "free").slice(0, take)
}

/**
 * Цифры для главной и «О компании» считаются по публичному каталогу: скрытые (HIDDEN) помещения,
 * архивные и записи учёта из 1С в них не входят, иначе на сайте было бы «145 помещений», а в каталоге —
 * несколько десятков. Скрытые остаются в учёте (ТЗ 3.7.1), но публичных цифр не раздувают.
 */
export async function getCatalogStats() {
  const context = await catalogContext()
  const premises = await prisma.premise.findMany({
    where: { isArchived: false },
    select: {
      id: true,
      buildingId: true,
      area: true,
      status: true,
      visibility: true,
      plannedVacateAt: true,
      readyAt: true,
      building: { select: { address: true } },
    },
  })
  const allowed = premises.filter(
    (premise) =>
      premise.visibility !== "HIDDEN" &&
      isCatalogListed(premise, context) &&
      filterPublicCatalog([{ id: premise.id, address: premise.building.address }]).length === 1,
  )
  const buildings = new Set(allowed.map((premise) => premise.buildingId))

  const freePremises = allowed.filter((premise) => premise.status === "FREE" && isCatalogListed(premise, context))
  const tenants = await prisma.user.count({ where: { role: "TENANT", isActive: true } })
  return {
    buildings: buildings.size,
    premises: allowed.length,
    totalArea: Math.round(allowed.reduce((sum, premise) => sum + premise.area, 0)),
    freeCount: freePremises.length,
    freeArea: Math.round(freePremises.reduce((sum, premise) => sum + premise.area, 0) * 10) / 10,
    tenants,
  }
}
