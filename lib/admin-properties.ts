import type { CampusSiteKey } from "@/lib/campus-masterplan-geometry"
import { resolveCampusSiteKey } from "@/lib/catalog-engineering"

export type AdminPropertyStatus = "FREE" | "OCCUPIED" | "MAINTENANCE"
export type AdminPropertyVisibility = "AUTO" | "SHOWN" | "HIDDEN"

export type AdminProperty = {
  id: string
  buildingId: string
  buildingName: string
  siteKey: CampusSiteKey | null
  title: string
  address: string
  number: string
  floor: number
  area: number
  status: AdminPropertyStatus
  visibility: AdminPropertyVisibility
  isArchived: boolean
  tenantId: string | null
  monthlyRent: number
  description: string
}

export function occupancyStatus(tenantId: string | null | undefined): "FREE" | "OCCUPIED" {
  return tenantId ? "OCCUPIED" : "FREE"
}

export function serializeAdminProperty(input: {
  id: string
  buildingId: string
  number: string
  title?: string | null
  floor: number
  area: number
  status?: AdminPropertyStatus | null
  visibility?: AdminPropertyVisibility | null
  isArchived: boolean
  tenantId?: string | null
  monthlyRent?: number
  description?: string | null
  address?: string | null
  siteKey?: CampusSiteKey | null
  building?: { name?: string | null; address?: string | null } | null
}): AdminProperty {
  const title = input.title?.trim() || `№${input.number}`
  const address = input.address ?? input.building?.address ?? ""
  const buildingName = input.building?.name?.trim() ?? ""
  const siteKey =
    input.siteKey !== undefined
      ? input.siteKey
      : resolveCampusSiteKey({
          address,
          buildingAddress: input.building?.address ?? undefined,
          buildingName: buildingName || undefined,
        })

  return {
    id: input.id,
    buildingId: input.buildingId,
    buildingName,
    siteKey,
    title,
    address,
    number: input.number,
    floor: input.floor,
    area: input.area,
    status: input.status ?? occupancyStatus(input.tenantId),
    visibility: input.visibility ?? "AUTO",
    isArchived: input.isArchived,
    tenantId: input.tenantId ?? null,
    monthlyRent: input.monthlyRent ?? 0,
    description: input.description ?? "",
  }
}

export function propertyPhotoKey(premiseId: string, storedName: string) {
  const id = premiseId.replace(/[^a-zA-Z0-9_-]/g, "")
  const name = storedName.replace(/[^a-zA-Z0-9._-]/g, "")
  if (!id || !name || name.includes("..")) {
    throw new Error("INVALID_PHOTO_KEY")
  }
  return `properties/${id}/${name}`
}
