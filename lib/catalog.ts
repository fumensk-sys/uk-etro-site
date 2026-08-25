import { prisma } from "@/lib/prisma"
import type { Property } from "@/lib/types"
import { publicCatalogPhotoPath } from "@/lib/public-catalog-photos"

/**
 * Публичный каталог читает помещения из БД (ТЗ 3.2: данные вносит администратор
 * через ЛК). Архивные помещения наружу не отдаются. Premise маппится в Property —
 * общий вид модели для карточек витрины.
 */

const REJECTED_PROPERTY_IDS = new Set([
  "cmslcffoc0039dfcok07xaw0p",
  "cmslcffph003tdfcos40gchps",
  "cmslcffq20045dfcoqyujof5r",
  "cmslcffuj0063dfcoluw7vlvs",
])

export function filterPublicCatalog<T extends { id: string; address?: string }>(items: T[]): T[] {
  return items.filter((item) => {
    if (REJECTED_PROPERTY_IDS.has(item.id)) return false
    const address = (item.address ?? "").toLowerCase().replace(/\s+/g, " ")
    if (address.includes("дзержинского") && address.includes("1/3")) return false
    return true
  })
}

const statusMap = {
  FREE: "free",
  OCCUPIED: "occupied",
  MAINTENANCE: "maintenance",
} as const

type PremiseWithRelations = {
  id: string
  number: string
  title: string
  floor: number
  area: number
  monthlyRent: number
  status: keyof typeof statusMap
  description: string
  buildingId: string
  building: { id: string; name: string; address: string }
  photos: { url: string }[]
}

function toProperty(premise: PremiseWithRelations): Property {
  return {
    id: premise.id,
    title: premise.title || `${premise.building.name}, помещение ${premise.number}`,
    address: `${premise.building.address} — помещение ${premise.number}`,
    area: premise.area,
    floor: premise.floor,
    price: premise.monthlyRent,
    status: statusMap[premise.status] ?? "free",
    description: premise.description,
    images: premise.photos.map((photo) => publicCatalogPhotoPath(photo.url)),
    features: [],
    buildingId: premise.buildingId,
  }
}

const premiseInclude = {
  building: { select: { id: true, name: true, address: true } },
  photos: { orderBy: { sortOrder: "asc" as const }, select: { url: true } },
}

export async function getCatalog(): Promise<Property[]> {
  const premises = await prisma.premise.findMany({
    where: { isArchived: false },
    include: premiseInclude,
    orderBy: [{ building: { name: "asc" } }, { number: "asc" }],
  })

  return filterPublicCatalog(premises.map((premise) => toProperty(premise as PremiseWithRelations)))
}

export async function getCatalogPremise(id: string): Promise<Property | null> {
  const premise = await prisma.premise.findFirst({
    where: { id, isArchived: false },
    include: premiseInclude,
  })

  if (!premise) return null
  const property = toProperty(premise as PremiseWithRelations)
  return filterPublicCatalog([property])[0] ?? null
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

export async function getCatalogStats() {
  const premises = await prisma.premise.findMany({
    where: { isArchived: false },
    select: { id: true, buildingId: true, area: true, status: true },
  })
  const allowed = premises.filter((premise) => !REJECTED_PROPERTY_IDS.has(premise.id))
  const buildings = new Set(allowed.map((premise) => premise.buildingId))

  const tenants = await prisma.user.count({ where: { role: "TENANT", isActive: true } })
  return {
    buildings: buildings.size,
    premises: allowed.length,
    totalArea: Math.round(allowed.reduce((sum, premise) => sum + premise.area, 0)),
    freeCount: allowed.filter((premise) => premise.status === "FREE").length,
    tenants,
  }
}
