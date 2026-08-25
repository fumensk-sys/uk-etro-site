export type AdminProperty = {
  id: string
  buildingId: string
  title: string
  address: string
  number: string
  floor: number
  area: number
  status: "FREE" | "OCCUPIED"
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
  isArchived: boolean
  tenantId?: string | null
  monthlyRent?: number
  description?: string | null
  address?: string | null
  building?: { name?: string | null; address?: string | null } | null
}): AdminProperty {
  const title = input.title?.trim() || `№${input.number}`
  return {
    id: input.id,
    buildingId: input.buildingId,
    title,
    address: input.address ?? input.building?.address ?? "",
    number: input.number,
    floor: input.floor,
    area: input.area,
    status: occupancyStatus(input.tenantId),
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
