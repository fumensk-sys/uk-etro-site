/**
 * Смена арендатора помещения вне раздела «Доступность» (ТЗ 3.7): «Объекты» и карточка
 * пользователя. Плановая дата освобождения, подтверждение готовности и автопубликация
 * относятся к прежней аренде, поэтому новый арендатор закрывает цикл готовности. Строка
 * помещения блокируется, как в задаче premises.availability: задача не примет решение по
 * прежней аренде одновременно со сменой арендатора.
 */

import type { Prisma } from "@prisma/client"
import { audit } from "@/lib/audit/log"
import { getCapability } from "@/lib/capabilities"
import { availabilityAuditView, hasReadinessCycle, tenantChangeData } from "./availability"

type Tx = Prisma.TransactionClient

const tenancySelect = {
  id: true,
  buildingId: true,
  tenantId: true,
  status: true,
  visibility: true,
  plannedVacateAt: true,
  readyAt: true,
  autoPublish: true,
  availabilityNoticeKey: true,
} satisfies Prisma.PremiseSelect

export type TenancyRow = Prisma.PremiseGetPayload<{ select: typeof tenancySelect }>

type AuditedRow = Parameters<typeof availabilityAuditView>[0]

export const TENANT_CHANGE_REASON = "Сменился арендатор: цикл готовности закрыт"

/** Блокирует строку помещения до конца транзакции и читает её; null — помещения нет. */
export async function lockTenancy(tx: Tx, premiseId: string): Promise<TenancyRow | null> {
  const locked = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "Premise" WHERE "id" = ${premiseId} FOR UPDATE`
  if (locked.length === 0) return null
  return tx.premise.findUniqueOrThrow({ where: { id: premiseId }, select: tenancySelect })
}

/** Журнал: смена арендатора закрыла незакрытый цикл готовности. */
export async function auditTenantCycleClosed(tx: Tx, before: TenancyRow, after: AuditedRow, actorId: string | null) {
  if (before.tenantId === after.tenantId || !hasReadinessCycle(before)) return
  await audit(
    {
      actorId,
      action: "premise.availabilityChange",
      entity: "Premise",
      entityId: before.id,
      before: availabilityAuditView(before),
      after: availabilityAuditView(after),
      reason: TENANT_CHANGE_REASON,
    },
    tx,
  )
}

/** Привязать арендатора к помещению или отвязать его (tenantId = null). */
export async function setPremiseTenant(tx: Tx, premiseId: string, tenantId: string | null, actorId: string | null) {
  const current = await lockTenancy(tx, premiseId)
  if (!current) throw new Error("PREMISE_NOT_FOUND")
  const data = tenantChangeData(current, tenantId, getCapability("premiseAvailability").enabled)
  const updated = await tx.premise.update({ where: { id: premiseId }, data, select: tenancySelect })
  await auditTenantCycleClosed(tx, current, updated, actorId)
  return updated
}

/** Отвязать арендатора от его помещений, кроме keepPremiseId (его привязка не меняется). */
export async function releaseTenantPremises(tx: Tx, tenantId: string, keepPremiseId: string | null, actorId: string | null) {
  const rows = await tx.premise.findMany({
    where: { tenantId, ...(keepPremiseId ? { id: { not: keepPremiseId } } : {}) },
    select: { id: true },
    orderBy: { id: "asc" },
  })
  for (const row of rows) {
    // Пока ждали блокировку, помещение могли передать другому арендатору: его привязку не трогаем.
    const current = await lockTenancy(tx, row.id)
    if (current?.tenantId === tenantId) await setPremiseTenant(tx, row.id, null, actorId)
  }
}
