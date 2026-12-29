/**
 * Хранилище реестра приборов на Prisma (PostgreSQL). Записи идут в одной транзакции
 * с журналом: audit(entry, tx) из lib/audit/log.ts. Перед изменением прибора строка
 * Meter блокируется (SELECT … FOR UPDATE), поэтому проверки «показание за период уже
 * есть», «меньше предыдущего» и запись не разъезжаются при одновременных запросах.
 */

import { Prisma, type PrismaClient } from "@prisma/client"
import { audit } from "@/lib/audit/log"
import { prisma } from "@/lib/prisma"
import type { TenantContractWindow } from "./access"
import { Rational } from "./decimal"
import { isoDateToDate, toIsoDate } from "./period"
import {
  UniqueConflictError,
  type EventRecord,
  type MeterFilter,
  type MeterReader,
  type MeterRecord,
  type MeterStore,
  type MeterWriter,
  type PersonRef,
  type QueueReadingRecord,
  type ReadingRecord,
} from "./meters-store"

type Db = PrismaClient | Prisma.TransactionClient

export const METER_PHOTO_OWNER_KIND = "MeterReading"

const personSelect = { select: { id: true, firstName: true, lastName: true } } as const

const meterInclude = {
  building: { select: { id: true, name: true, address: true } },
  premise: {
    select: {
      id: true,
      number: true,
      tenant: { select: { id: true, firstName: true, lastName: true, companyName: true } },
    },
  },
  responsible: personSelect,
  shares: { select: { premiseId: true, percent: true, premise: { select: { number: true } } } },
} satisfies Prisma.MeterInclude

const readingInclude = { submittedBy: personSelect, reviewedBy: personSelect } satisfies Prisma.MeterReadingInclude

const eventInclude = { createdBy: personSelect, cancelledBy: personSelect } satisfies Prisma.MeterEventInclude

type MeterRow = Prisma.MeterGetPayload<{ include: typeof meterInclude }>
type ReadingRow = Prisma.MeterReadingGetPayload<{ include: typeof readingInclude }>
type EventRow = Prisma.MeterEventGetPayload<{ include: typeof eventInclude }>

function decimal(value: Prisma.Decimal | null): string | null {
  return value === null ? null : Rational.parse(value).toString()
}

function person(user: { id: string; firstName: string; lastName: string } | null): PersonRef | null {
  if (!user) return null
  return { id: user.id, name: `${user.firstName} ${user.lastName}`.trim() }
}

function toMeter(row: MeterRow): MeterRecord {
  return {
    id: row.id,
    serialNumber: row.serialNumber,
    resource: row.resource,
    unit: row.unit,
    building: row.building,
    premise: row.premise ? { id: row.premise.id, number: row.premise.number } : null,
    tenant: row.premise?.tenant
      ? {
          id: row.premise.tenant.id,
          name:
            row.premise.tenant.companyName ||
            `${row.premise.tenant.firstName} ${row.premise.tenant.lastName}`.trim(),
        }
      : null,
    isShared: row.isShared,
    groupName: row.groupName,
    responsible: person(row.responsible),
    installedAt: toIsoDate(row.installedAt),
    initialValue: decimal(row.initialValue) as string,
    coefficient: decimal(row.coefficient) as string,
    periodStartDay: row.periodStartDay,
    note: row.note,
    isArchived: row.isArchived,
    shares: row.shares
      .map((share) => ({ premiseId: share.premiseId, premiseNumber: share.premise.number, percent: decimal(share.percent) as string }))
      .sort((a, b) => a.premiseNumber.localeCompare(b.premiseNumber, "ru", { numeric: true })),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

function toReading(row: ReadingRow): ReadingRecord {
  return {
    id: row.id,
    meterId: row.meterId,
    kind: row.kind,
    period: row.period,
    readAt: toIsoDate(row.readAt),
    value: decimal(row.value) as string,
    photoFileId: row.photoFileId,
    note: row.note,
    source: row.source,
    status: row.status,
    version: row.version,
    previousId: row.previousId,
    activeKey: row.activeKey,
    correctionReason: row.correctionReason,
    submittedBy: person(row.submittedBy) as PersonRef,
    submittedAt: row.submittedAt,
    reviewedBy: person(row.reviewedBy),
    reviewedAt: row.reviewedAt,
    returnReason: row.returnReason,
  }
}

function toEvent(row: EventRow): EventRecord {
  return {
    id: row.id,
    meterId: row.meterId,
    kind: row.kind,
    occurredAt: toIsoDate(row.occurredAt),
    finalValue: decimal(row.finalValue) as string,
    initialValue: decimal(row.initialValue) as string,
    previousSerial: row.previousSerial,
    newSerial: row.newSerial,
    coefficientBefore: decimal(row.coefficientBefore),
    coefficientAfter: decimal(row.coefficientAfter),
    reason: row.reason,
    photoFileId: row.photoFileId,
    createdBy: person(row.createdBy) as PersonRef,
    createdAt: row.createdAt,
    cancelledBy: person(row.cancelledBy),
    cancelledAt: row.cancelledAt,
    cancelReason: row.cancelReason,
  }
}

function meterWhere(filter: MeterFilter): Prisma.MeterWhereInput {
  const and: Prisma.MeterWhereInput[] = []
  if (filter.buildingId) and.push({ buildingId: filter.buildingId })
  if (filter.resource) and.push({ resource: filter.resource })
  if (filter.archived !== undefined) and.push({ isArchived: filter.archived })
  if (filter.premiseId) {
    and.push({ OR: [{ premiseId: filter.premiseId }, { shares: { some: { premiseId: filter.premiseId } } }] })
  }
  if (filter.premiseScope) {
    const ids = [...filter.premiseScope]
    and.push({ OR: [{ premiseId: { in: ids } }, { shares: { some: { premiseId: { in: ids } } } }] })
  }
  if (filter.search) {
    and.push({
      OR: [
        { serialNumber: { contains: filter.search, mode: "insensitive" } },
        { groupName: { contains: filter.search, mode: "insensitive" } },
        { premise: { is: { number: { contains: filter.search, mode: "insensitive" } } } },
        { building: { name: { contains: filter.search, mode: "insensitive" } } },
      ],
    })
  }
  return and.length > 0 ? { AND: and } : {}
}

/** Нарушение уникальности Prisma (P2002) → UniqueConflictError с именем ограничения. */
async function unique<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const target = (error.meta?.target as string[] | string | undefined) ?? "unique"
      throw new UniqueConflictError(Array.isArray(target) ? target.join(",") : target)
    }
    throw error
  }
}

/** Интервалы дат договоров арендатора по помещениям (портальные Contract и импортированные LeaseContract). */
export async function loadTenantContractWindows(db: Db, userId: string): Promise<TenantContractWindow[]> {
  const [portalContracts, leasePremises] = await Promise.all([
    db.contract.findMany({
      where: { tenantId: userId },
      select: { premiseId: true, startDate: true, endDate: true },
    }),
    db.leaseContractPremise.findMany({
      where: {
        leaseContract: {
          isArchived: false,
          counterparty: { portalUserId: userId },
        },
      },
      select: {
        premiseId: true,
        startDate: true,
        endDate: true,
        leaseContract: { select: { date: true, startDate: true, endDate: true, terminationDate: true } },
      },
    }),
  ])

  const windows: TenantContractWindow[] = portalContracts.map((contract) => ({
    premiseId: contract.premiseId,
    startDate: toIsoDate(contract.startDate),
    endDate: contract.endDate ? toIsoDate(contract.endDate) : null,
  }))

  for (const row of leasePremises) {
    const effectiveStart = row.startDate ?? row.leaseContract.startDate ?? row.leaseContract.date
    const effectiveEnd = row.endDate ?? row.leaseContract.terminationDate ?? row.leaseContract.endDate
    windows.push({
      premiseId: row.premiseId,
      startDate: toIsoDate(effectiveStart),
      endDate: effectiveEnd ? toIsoDate(effectiveEnd) : null,
    })
  }

  return windows
}

function createReader(db: Db): MeterReader {
  return {
    async getMeter(id) {
      const row = await db.meter.findUnique({ where: { id }, include: meterInclude })
      return row ? toMeter(row) : null
    },
    async listMeters(filter, page) {
      const where = meterWhere(filter)
      const [rows, total] = await Promise.all([
        db.meter.findMany({
          where,
          include: meterInclude,
          orderBy: [{ building: { name: "asc" } }, { resource: "asc" }, { serialNumber: "asc" }],
          skip: page.skip,
          take: page.take,
        }),
        db.meter.count({ where }),
      ])
      return { items: rows.map(toMeter), total }
    },
    async lastReadings(meterIds) {
      const ids = [...new Set(meterIds)]
      const result: Record<string, ReadingRecord | null> = Object.fromEntries(ids.map((id) => [id, null]))
      if (ids.length === 0) return result
      const rows = await db.meterReading.findMany({
        where: { meterId: { in: ids }, activeKey: { not: null } },
        include: readingInclude,
        orderBy: [{ readAt: "desc" }, { version: "desc" }],
      })
      for (const row of rows) {
        if (result[row.meterId] == null) result[row.meterId] = toReading(row)
      }
      return result
    },
    async lastConfirmedReadings(meterIds) {
      const ids = [...new Set(meterIds)]
      const result: Record<string, ReadingRecord | null> = Object.fromEntries(ids.map((id) => [id, null]))
      if (ids.length === 0) return result
      const rows = await db.meterReading.findMany({
        where: { meterId: { in: ids }, activeKey: { not: null }, status: "CONFIRMED" },
        include: readingInclude,
        orderBy: [{ readAt: "desc" }, { version: "desc" }],
      })
      for (const row of rows) {
        if (result[row.meterId] == null) result[row.meterId] = toReading(row)
      }
      return result
    },
    async listReadings(meterId, options) {
      const rows = await db.meterReading.findMany({
        where: { meterId, ...(options?.history ? {} : { activeKey: { not: null } }) },
        include: readingInclude,
        orderBy: [{ readAt: "desc" }, { version: "desc" }],
      })
      return rows.map(toReading)
    },
    async getReading(id) {
      const row = await db.meterReading.findUnique({ where: { id }, include: readingInclude })
      return row ? toReading(row) : null
    },
    async listReadingQueue(filter, page) {
      const where: Prisma.MeterReadingWhereInput = {
        activeKey: { not: null },
        ...(filter.status ? { status: filter.status } : {}),
        ...(filter.period ? { period: filter.period } : {}),
        ...(filter.meterId ? { meterId: filter.meterId } : {}),
        ...(filter.buildingId ? { meter: { buildingId: filter.buildingId } } : {}),
      }
      const [rows, total] = await Promise.all([
        db.meterReading.findMany({
          where,
          include: {
            ...readingInclude,
            meter: {
              select: {
                id: true,
                serialNumber: true,
                resource: true,
                unit: true,
                building: { select: { id: true, name: true, address: true } },
                premise: { select: { id: true, number: true } },
              },
            },
          },
          orderBy: [{ submittedAt: "asc" }, { id: "asc" }],
          skip: page.skip,
          take: page.take,
        }),
        db.meterReading.count({ where }),
      ])
      const items: QueueReadingRecord[] = rows.map((row) => ({ ...toReading(row), meter: row.meter }))
      return { items, total }
    },
    async listEvents(meterId, options) {
      const rows = await db.meterEvent.findMany({
        where: { meterId, ...(options?.includeCancelled ? {} : { cancelledAt: null }) },
        include: eventInclude,
        orderBy: [{ occurredAt: "asc" }, { createdAt: "asc" }],
      })
      return rows.map(toEvent)
    },
    async getEvent(id) {
      const row = await db.meterEvent.findUnique({ where: { id }, include: eventInclude })
      return row ? toEvent(row) : null
    },
    async getBuilding(id) {
      return db.building.findUnique({ where: { id }, select: { id: true } })
    },
    async getPremise(id) {
      return db.premise.findUnique({ where: { id }, select: { id: true, buildingId: true, number: true, isArchived: true } })
    },
    async getStaffUser(id) {
      return db.user.findFirst({
        where: { id, isActive: true, role: { in: ["ADMIN", "DEPT_HEAD", "CONTRACT_OFFICER", "EMPLOYEE"] } },
        select: { id: true },
      })
    },
    async tenantPremiseIds(userId) {
      const rows = await db.premise.findMany({
        where: { OR: [{ tenantId: userId }, { contracts: { some: { tenantId: userId, status: "ACTIVE" } } }] },
        select: { id: true },
      })
      return rows.map((row) => row.id)
    },
    async tenantContractWindows(userId) {
      return loadTenantContractWindows(db, userId)
    },
  }
}

function createWriter(tx: Prisma.TransactionClient): MeterWriter {
  return {
    ...createReader(tx),
    async lockMeter(id) {
      const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "Meter" WHERE "id" = ${id} FOR UPDATE`
      return rows.length === 1
    },
    async countHistory(meterId) {
      const [readings, events] = await Promise.all([
        tx.meterReading.count({ where: { meterId } }),
        tx.meterEvent.count({ where: { meterId } }),
      ])
      return { readings, events }
    },
    async createMeter(data) {
      const row = await unique(() =>
        tx.meter.create({
          data: { ...data, installedAt: isoDateToDate(data.installedAt) },
          include: meterInclude,
        }),
      )
      return toMeter(row)
    },
    async updateMeter(id, data) {
      const { installedAt, ...rest } = data
      const row = await unique(() =>
        tx.meter.update({
          where: { id },
          data: { ...rest, ...(installedAt ? { installedAt: isoDateToDate(installedAt) } : {}) },
          include: meterInclude,
        }),
      )
      return toMeter(row)
    },
    async replaceShares(meterId, shares) {
      await tx.meterShare.deleteMany({ where: { meterId } })
      if (shares.length > 0) {
        await tx.meterShare.createMany({ data: shares.map((share) => ({ meterId, ...share })) })
      }
    },
    async createReading(data) {
      const row = await unique(() =>
        tx.meterReading.create({ data: { ...data, readAt: isoDateToDate(data.readAt) }, include: readingInclude }),
      )
      return toReading(row)
    },
    async reviewReading(id, expectedStatus, data) {
      const result = await tx.meterReading.updateMany({
        where: { id, status: expectedStatus, activeKey: { not: null } },
        data,
      })
      if (result.count !== 1) return null
      const row = await tx.meterReading.findUnique({ where: { id }, include: readingInclude })
      return row ? toReading(row) : null
    },
    async retireReading(id) {
      const result = await tx.meterReading.updateMany({
        where: { id, activeKey: { not: null } },
        data: { activeKey: null },
      })
      return result.count === 1
    },
    async createEvent(data) {
      const row = await tx.meterEvent.create({
        data: { ...data, occurredAt: isoDateToDate(data.occurredAt) },
        include: eventInclude,
      })
      return toEvent(row)
    },
    async cancelEvent(id, data) {
      const result = await tx.meterEvent.updateMany({ where: { id, cancelledAt: null }, data })
      return result.count === 1
    },
    async attachPhoto(fileId, readingId, uploadedById) {
      const result = await tx.storedFile.updateMany({
        where: { id: fileId, ownerKind: METER_PHOTO_OWNER_KIND, ownerId: null, uploadedById, status: "READY" },
        data: { ownerId: readingId },
      })
      return result.count === 1
    },
    async audit(entry) {
      await audit(entry, tx)
    },
  }
}

export function createPrismaMeterStore(client: PrismaClient = prisma): MeterStore {
  return {
    ...createReader(client),
    transaction(work) {
      return client.$transaction((tx) => work(createWriter(tx)))
    },
  }
}
