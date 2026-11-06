/**
 * Кто ведёт доступность помещений (ТЗ 3.7.2). Решение платформы (чат 1) до ответа Заказчика
 * (реестр входов, строка 21): сводку с арендаторами и номерами договоров видит и готовность
 * подтверждает администратор, договорной отдел (CONTRACT_OFFICER) и руководитель или
 * замещающий подразделения вида CONTRACTS. Замещающий получает права руководителя, даже если
 * его роль EMPLOYEE (контракт платформы, раздел 2). Остальным руководителям — 403.
 */

import type { PrismaClient } from "@prisma/client"
import { managedDepartmentIds, type DepartmentActor } from "@/lib/access/departments"
import { prisma } from "@/lib/prisma"

/** Роли, которые проходят правило поверхности; подразделение проверяет canHandleAvailability. */
export const AVAILABILITY_DESK_ROLES = ["ADMIN", "DEPT_HEAD", "CONTRACT_OFFICER", "EMPLOYEE"] as const

export async function canHandleAvailability(actor: DepartmentActor, db: PrismaClient = prisma): Promise<boolean> {
  if (actor.role === "ADMIN" || actor.role === "CONTRACT_OFFICER") return true
  if (actor.role !== "DEPT_HEAD" && actor.role !== "EMPLOYEE") return false
  const managed = await managedDepartmentIds(actor, db)
  if (managed.length === 0) return false
  const contracts = await db.department.findMany({
    where: { id: { in: managed }, kind: "CONTRACTS", isActive: true },
    select: { id: true },
  })
  return contracts.length > 0
}

export const AVAILABILITY_FORBIDDEN_MESSAGE =
  "Раздел ведут администратор, договорной отдел и руководитель или замещающий договорного подразделения."
