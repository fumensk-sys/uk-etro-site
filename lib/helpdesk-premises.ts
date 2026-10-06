import { isStaffRole } from "@/lib/role-policy"

export type HelpdeskPremise = {
  id: string
  title: string
  address: string
  floor: number
  area: number
  status: string
  tenantId?: string | null
}

export function serializeHelpdeskPremise(input: {
  id: string
  number: string
  title?: string | null
  floor: number
  area: number
  status: string
  tenantId?: string | null
  building?: { name?: string | null; address?: string | null } | null
}): HelpdeskPremise {
  const title = input.title?.trim() || `№${input.number}`
  return {
    id: input.id,
    title: input.building?.name ? `${input.building.name} · ${title}` : title,
    address: input.building?.address ?? "",
    floor: input.floor,
    area: input.area,
    status: input.status,
    tenantId: input.tenantId ?? null,
  }
}

export function canListAllHelpdeskPremises(role: string) {
  return isStaffRole(role)
}

export function isAssignedToTenant(premise: { tenantId?: string | null }, userId: string) {
  return premise.tenantId === userId
}
