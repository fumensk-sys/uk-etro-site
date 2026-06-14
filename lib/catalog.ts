import { prisma } from "@/lib/prisma"
import type { Property } from "@/lib/types"

/**
 * Публичный каталог читает помещения из БД (ТЗ 3.2: данные вносит администратор
 * через ЛК). Архивные помещения наружу не отдаются. Premise маппится в Property —
 * общий вид модели для карточек витрины.
 */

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
    images: premise.photos.map((photo) => photo.url),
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

  return premises.map((premise) => toProperty(premise as PremiseWithRelations))
}

export async function getCatalogPremise(id: string): Promise<Property | null> {
  const premise = await prisma.premise.findFirst({
    where: { id, isArchived: false },
    include: premiseInclude,
  })

  return premise ? toProperty(premise as PremiseWithRelations) : null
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
  const [buildings, premises] = await Promise.all([
    prisma.building.count(),
    prisma.premise.findMany({
      where: { isArchived: false },
      select: { area: true, status: true },
    }),
  ])

  return {
    buildings,
    premises: premises.length,
    totalArea: Math.round(premises.reduce((sum, premise) => sum + premise.area, 0)),
    freeCount: premises.filter((premise) => premise.status === "FREE").length,
  }
}
