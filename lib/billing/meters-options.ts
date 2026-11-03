/**
 * Справочники для форм приборов учёта (флаг METERS): здания с помещениями, сотрудники, которых
 * можно назначить ответственными за снятие показаний, и ресурсы с единицами. Только персоналу.
 */

import type { PrismaClient } from "@prisma/client"
import { createWithAuth, type AuthDeps } from "@/lib/api/with-auth"
import { getMeterTypeLabel, getMeterUnit } from "@/lib/labels"
import { prisma } from "@/lib/prisma"
import { STAFF_ROLES } from "./access"
import { METER_RESOURCES } from "./meters-store"

/** Ответственным может быть тот, кто вправе передавать показания (lib/billing/access.ts). */
const RESPONSIBLE_ROLES = ["ADMIN", "DEPT_HEAD", "EMPLOYEE"] as const

export async function meterFormOptions(db: PrismaClient = prisma) {
  const [buildings, staff] = await Promise.all([
    db.building.findMany({
      select: {
        id: true,
        name: true,
        premises: { where: { isArchived: false }, select: { id: true, number: true }, orderBy: { number: "asc" } },
      },
      orderBy: { name: "asc" },
    }),
    db.user.findMany({
      where: { isActive: true, role: { in: [...RESPONSIBLE_ROLES] } },
      select: { id: true, firstName: true, lastName: true, role: true },
      orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
    }),
  ])
  return {
    buildings,
    responsibles: staff.map((user) => ({ id: user.id, name: `${user.lastName} ${user.firstName}`.trim(), role: user.role })),
    resources: METER_RESOURCES.map((value) => ({ value, label: getMeterTypeLabel(value), unit: getMeterUnit(value) })),
  }
}

export function createMeterOptionsRoute(deps: AuthDeps & { client?: PrismaClient } = {}) {
  const withAuth = createWithAuth(deps)
  return withAuth(async () => Response.json(await meterFormOptions(deps.client ?? prisma)), {
    roles: STAFF_ROLES,
    capability: "meters",
  })
}
