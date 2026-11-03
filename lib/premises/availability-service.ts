/**
 * Доступность помещений для персонала УК (ТЗ 3.7): сводка с внутренними количествами,
 * видимость и плановая дата (администратор), подтверждение готовности (уполномоченный
 * сотрудник). Каждое изменение пишется в журнал в той же транзакции.
 */

import type { Prisma, PrismaClient } from "@prisma/client"
import { ApiError } from "@/lib/api/errors"
import type { Actor } from "@/lib/api/with-auth"
import { audit } from "@/lib/audit/log"
import { isoDateToDate, toIsoDate, type IsoDate } from "@/lib/billing/period"
import { filterPublicCatalog } from "@/lib/catalog"
import { prisma as defaultPrisma } from "@/lib/prisma"
import {
  autoOpenPreview,
  INTERNAL_STATE_LABELS,
  internalState,
  isListed,
  leaseContract,
  OCCUPANCY_LABELS,
  publicAvailability,
  VISIBILITY_LABELS,
  type DisplayRule,
  type InternalState,
  type Occupancy,
  type Visibility,
} from "./availability"
import { readDisplayRule } from "./settings"

type Meta = { ip?: string | null; userAgent?: string | null }

function fail(status: number, code: string, message: string): never {
  throw new ApiError(status, code, message)
}

function personName(user: { firstName: string; lastName: string; companyName?: string } | null) {
  if (!user) return null
  return user.companyName || `${user.firstName} ${user.lastName}`.trim()
}

const premiseInclude = {
  building: { select: { id: true, name: true, address: true } },
  tenant: { select: { id: true, firstName: true, lastName: true, companyName: true } },
  readyConfirmedBy: { select: { id: true, firstName: true, lastName: true } },
  contracts: { where: { status: "ACTIVE" }, select: { id: true, contractNumber: true, status: true, endDate: true } },
} satisfies Prisma.PremiseInclude

type PremiseRow = Prisma.PremiseGetPayload<{ include: typeof premiseInclude }>

function availabilityFields(row: PremiseRow) {
  return {
    status: row.status as Occupancy,
    visibility: row.visibility as Visibility,
    plannedVacateAt: row.plannedVacateAt ? toIsoDate(row.plannedVacateAt) : null,
    readyAt: row.readyAt ? toIsoDate(row.readyAt) : null,
    autoPublish: row.autoPublish,
  }
}

/** Поля для журнала: что меняется в доступности помещения. */
function auditView(row: Pick<PremiseRow, "status" | "visibility" | "plannedVacateAt" | "readyAt" | "autoPublish" | "tenantId">) {
  return {
    status: row.status,
    visibility: row.visibility,
    plannedVacateAt: row.plannedVacateAt ? toIsoDate(row.plannedVacateAt) : null,
    readyAt: row.readyAt ? toIsoDate(row.readyAt) : null,
    autoPublish: row.autoPublish,
    tenantId: row.tenantId,
  }
}


function availabilityDto(row: PremiseRow, rule: DisplayRule, today: IsoDate) {
  const fields = availabilityFields(row)
  const allowed = filterPublicCatalog([{ id: row.id, address: row.building.address }]).length === 1
  const publicView = publicAvailability(fields, today)
  const state = internalState(fields, today)
  return {
    id: row.id,
    number: row.number,
    title: row.title,
    building: row.building,
    status: fields.status,
    statusLabel: OCCUPANCY_LABELS[fields.status],
    state,
    stateLabel: INTERNAL_STATE_LABELS[state],
    visibility: fields.visibility,
    visibilityLabel: VISIBILITY_LABELS[fields.visibility],
    /** Видно ли помещение на сайте при текущем правиле и запретах каталога. */
    listed: allowed && isListed(fields, rule),
    publicStatus: publicView.status,
    availableFrom: publicView.availableFrom,
    plannedVacateAt: fields.plannedVacateAt,
    readyAt: fields.readyAt,
    readyConfirmedAt: row.readyConfirmedAt ? row.readyConfirmedAt.toISOString() : null,
    readyConfirmedBy: row.readyConfirmedBy ? { id: row.readyConfirmedBy.id, name: personName(row.readyConfirmedBy) } : null,
    autoPublish: fields.autoPublish,
    tenant: row.tenant ? { id: row.tenant.id, name: personName(row.tenant) } : null,
    activeContracts: row.contracts.map((contract) => ({
      id: contract.id,
      number: contract.contractNumber,
      endDate: leaseContract(contract).endDate,
    })),
    autoOpen: autoOpenPreview({ ...fields, isArchived: row.isArchived }, row.contracts.map(leaseContract), today),
  }
}

export type AvailabilityItem = ReturnType<typeof availabilityDto>

export type AvailabilityFilter = { buildingId?: string; state?: InternalState; hidden?: boolean }

/** Все неархивные помещения с состоянием и внутренние количества (скрытые учитываются). */
export async function listAvailability(filter: AvailabilityFilter, today: IsoDate, db: PrismaClient = defaultPrisma) {
  const [rule, rows] = await Promise.all([
    readDisplayRule(db),
    db.premise.findMany({
      where: { isArchived: false, ...(filter.buildingId ? { buildingId: filter.buildingId } : {}) },
      include: premiseInclude,
      orderBy: [{ building: { name: "asc" } }, { number: "asc" }],
    }),
  ])
  const all = rows.map((row) => availabilityDto(row, rule, today))
  const summary = {
    total: all.length,
    free: all.filter((item) => item.state === "FREE").length,
    soon: all.filter((item) => item.state === "SOON").length,
    occupied: all.filter((item) => item.state === "OCCUPIED").length,
    maintenance: all.filter((item) => item.state === "MAINTENANCE").length,
    hidden: all.filter((item) => item.visibility === "HIDDEN").length,
    listed: all.filter((item) => item.listed).length,
    area: Math.round(rows.reduce((sum, row) => sum + row.area, 0) * 10) / 10,
  }
  const items = all.filter(
    (item) =>
      (!filter.state || item.state === filter.state) && (filter.hidden === undefined || (item.visibility === "HIDDEN") === filter.hidden),
  )
  return { rule, summary, items }
}

async function lockPremise(tx: Prisma.TransactionClient, premiseId: string) {
  const locked = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "Premise" WHERE "id" = ${premiseId} FOR UPDATE`
  if (locked.length === 0) fail(404, "PREMISE_NOT_FOUND", "Помещение не найдено.")
  const row = await tx.premise.findUniqueOrThrow({ where: { id: premiseId }, include: premiseInclude })
  if (row.isArchived) fail(409, "PREMISE_ARCHIVED", "Помещение в архиве: сначала верните его из архива.")
  return row
}

export type AvailabilityPatch = {
  visibility?: Visibility
  status?: Occupancy
  plannedVacateAt?: IsoDate | null
  autoPublish?: boolean
  reason?: string
}

/** Видимость, занятость, плановая дата освобождения и разрешение автопубликации (администратор). */
export async function updateAvailability(
  actor: Pick<Actor, "id">,
  premiseId: string,
  patch: AvailabilityPatch,
  context: { today: IsoDate; meta?: Meta },
  client: PrismaClient = defaultPrisma,
) {
  return client.$transaction(async (tx) => {
    const current = await lockPremise(tx, premiseId)
    const nextStatus = patch.status ?? current.status
    if (nextStatus === "FREE" && patch.plannedVacateAt) {
      fail(409, "ALREADY_FREE", "Помещение свободно: плановая дата освобождения задаётся только для занятого помещения.")
    }
    const data: Prisma.PremiseUncheckedUpdateInput = {}
    if (patch.visibility !== undefined) data.visibility = patch.visibility
    if (patch.autoPublish !== undefined) data.autoPublish = patch.autoPublish
    if (patch.plannedVacateAt !== undefined) {
      data.plannedVacateAt = patch.plannedVacateAt ? isoDateToDate(patch.plannedVacateAt) : null
    }
    if (patch.status !== undefined && patch.status !== current.status) {
      if (patch.status === "FREE") {
        if (current.tenantId) {
          fail(409, "TENANT_BOUND", "Помещение привязано к арендатору: сначала отвяжите арендатора в карточке помещения.")
        }
        // Освобождение подтверждено вручную: цикл готовности закрыт.
        Object.assign(data, { plannedVacateAt: null, readyAt: null, readyConfirmedAt: null, readyConfirmedById: null, autoPublish: false })
      }
      data.status = patch.status
    }
    // Новые вводные для задачи автопубликации: напоминание по ним может понадобиться снова.
    if (data.status !== undefined || data.plannedVacateAt !== undefined || data.autoPublish !== undefined) {
      data.availabilityNoticeKey = null
    }
    const updated = await tx.premise.update({ where: { id: premiseId }, data, include: premiseInclude })
    await audit(
      {
        actorId: actor.id,
        action: "premise.availabilityChange",
        entity: "Premise",
        entityId: premiseId,
        before: auditView(current),
        after: auditView(updated),
        reason: patch.reason ?? null,
        meta: context.meta,
      },
      tx,
    )
    return availabilityDto(updated, await readDisplayRule(tx), context.today)
  })
}

/**
 * Подтверждение готовности (ТЗ 3.7.2): окончание договора само по себе помещение не
 * освобождает — дату готовности фиксирует уполномоченный сотрудник.
 */
export async function confirmReadiness(
  actor: Pick<Actor, "id">,
  premiseId: string,
  input: { readyAt: IsoDate; note?: string },
  context: { today: IsoDate; now: Date; meta?: Meta },
  client: PrismaClient = defaultPrisma,
) {
  return client.$transaction(async (tx) => {
    const current = await lockPremise(tx, premiseId)
    if (current.status === "FREE") fail(409, "ALREADY_FREE", "Помещение уже свободно: подтверждать готовность не нужно.")
    const updated = await tx.premise.update({
      where: { id: premiseId },
      data: {
        readyAt: isoDateToDate(input.readyAt),
        readyConfirmedAt: context.now,
        readyConfirmedById: actor.id,
        availabilityNoticeKey: null,
      },
      include: premiseInclude,
    })
    await audit(
      {
        actorId: actor.id,
        action: "premise.readinessConfirm",
        entity: "Premise",
        entityId: premiseId,
        before: { readyAt: current.readyAt ? toIsoDate(current.readyAt) : null },
        after: { readyAt: input.readyAt },
        reason: input.note ?? null,
        meta: context.meta,
      },
      tx,
    )
    return availabilityDto(updated, await readDisplayRule(tx), context.today)
  })
}

/** Отмена подтверждения, например при продлении аренды; причина обязательна. */
export async function revokeReadiness(
  actor: Pick<Actor, "id">,
  premiseId: string,
  input: { reason: string },
  context: { today: IsoDate; meta?: Meta },
  client: PrismaClient = defaultPrisma,
) {
  return client.$transaction(async (tx) => {
    const current = await lockPremise(tx, premiseId)
    if (!current.readyAt) fail(409, "NOT_CONFIRMED", "Готовность помещения не подтверждена.")
    const updated = await tx.premise.update({
      where: { id: premiseId },
      data: { readyAt: null, readyConfirmedAt: null, readyConfirmedById: null, availabilityNoticeKey: null },
      include: premiseInclude,
    })
    await audit(
      {
        actorId: actor.id,
        action: "premise.readinessRevoke",
        entity: "Premise",
        entityId: premiseId,
        before: { readyAt: toIsoDate(current.readyAt) },
        after: { readyAt: null },
        reason: input.reason,
        meta: context.meta,
      },
      tx,
    )
    return availabilityDto(updated, await readDisplayRule(tx), context.today)
  })
}
