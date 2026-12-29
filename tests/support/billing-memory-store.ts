// Хранилище реестра приборов в памяти для unit-тестов API (порт lib/billing/meters-store.ts).
// Транзакция откатывает состояние при ошибке, уникальность activeKey и (ресурс, номер) — как в БД.
import type { AuditEntry } from "../../lib/audit/log"
import type { TenantContractWindow } from "../../lib/billing/access"
import {
  UniqueConflictError,
  type EventRecord,
  type MeterCreateData,
  type MeterRecord,
  type MeterStore,
  type MeterWriter,
  type PersonRef,
  type ReadingRecord,
} from "../../lib/billing/meters-store"

type MeterRow = MeterCreateData & { id: string; isArchived: boolean; createdAt: Date; updatedAt: Date }
type ReadingRow = Omit<ReadingRecord, "submittedBy" | "reviewedBy"> & { submittedById: string; reviewedById: string | null }
type EventRow = Omit<EventRecord, "createdBy" | "cancelledBy"> & { createdById: string; cancelledById: string | null }

export type MemoryState = {
  users: Array<{ id: string; name: string; role: string; isActive: boolean }>
  buildings: Array<{ id: string; name: string; address: string }>
  premises: Array<{ id: string; buildingId: string; number: string; isArchived: boolean; tenantId: string | null }>
  contracts: Array<{ tenantId: string; premiseId: string; startDate: string; endDate: string | null; status: "ACTIVE" | "ARCHIVED" }>
  meters: MeterRow[]
  shares: Array<{ meterId: string; premiseId: string; percent: string }>
  readings: ReadingRow[]
  events: EventRow[]
  files: Array<{ id: string; ownerKind: string; ownerId: string | null; uploadedById: string }>
  audits: AuditEntry[]
}

export function createMemoryMeterStore(seed: Partial<MemoryState> = {}) {
  let state: MemoryState = {
    users: [],
    buildings: [],
    premises: [],
    contracts: [],
    meters: [],
    shares: [],
    readings: [],
    events: [],
    files: [],
    audits: [],
    ...seed,
  }
  let sequence = 0
  const nextId = (prefix: string) => `${prefix}${++sequence}`

  const person = (id: string | null): PersonRef | null => {
    if (!id) return null
    const user = state.users.find((item) => item.id === id)
    return { id, name: user?.name ?? id }
  }

  const toMeter = (row: MeterRow): MeterRecord => {
    const building = state.buildings.find((item) => item.id === row.buildingId)!
    const premise = row.premiseId ? state.premises.find((item) => item.id === row.premiseId)! : null
    return {
      id: row.id,
      serialNumber: row.serialNumber,
      resource: row.resource,
      unit: row.unit,
      building: { id: building.id, name: building.name, address: building.address },
      premise: premise ? { id: premise.id, number: premise.number } : null,
      tenant: null,
      isShared: row.isShared,
      groupName: row.groupName,
      responsible: person(row.responsibleId),
      installedAt: row.installedAt,
      initialValue: row.initialValue,
      coefficient: row.coefficient,
      note: row.note,
      isArchived: row.isArchived,
      shares: state.shares
        .filter((share) => share.meterId === row.id)
        .map((share) => ({
          premiseId: share.premiseId,
          premiseNumber: state.premises.find((item) => item.id === share.premiseId)?.number ?? "",
          percent: share.percent,
        })),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    }
  }

  const toReading = (row: ReadingRow): ReadingRecord => {
    const { submittedById, reviewedById, ...rest } = row
    return { ...rest, submittedBy: person(submittedById)!, reviewedBy: person(reviewedById) }
  }

  const toEvent = (row: EventRow): EventRecord => {
    const { createdById, cancelledById, ...rest } = row
    return { ...rest, createdBy: person(createdById)!, cancelledBy: person(cancelledById) }
  }

  const byDateDesc = (a: ReadingRow, b: ReadingRow) =>
    a.readAt === b.readAt ? b.version - a.version : a.readAt < b.readAt ? 1 : -1

  const writer: MeterWriter = {
    async getMeter(id) {
      const row = state.meters.find((item) => item.id === id)
      return row ? toMeter(row) : null
    },
    async listMeters(filter, page) {
      const sharesOf = (meterId: string) => state.shares.filter((share) => share.meterId === meterId).map((share) => share.premiseId)
      const rows = state.meters.filter((row) => {
        if (filter.buildingId && row.buildingId !== filter.buildingId) return false
        if (filter.resource && row.resource !== filter.resource) return false
        if (filter.archived !== undefined && row.isArchived !== filter.archived) return false
        if (filter.premiseId && row.premiseId !== filter.premiseId && !sharesOf(row.id).includes(filter.premiseId)) return false
        if (filter.premiseScope) {
          const scope = filter.premiseScope
          if (!(row.premiseId && scope.includes(row.premiseId)) && !sharesOf(row.id).some((id) => scope.includes(id))) return false
        }
        if (filter.search) {
          const q = filter.search.toLowerCase()
          const premiseNumber = row.premiseId ? (state.premises.find((item) => item.id === row.premiseId)?.number ?? "") : ""
          const buildingName = state.buildings.find((item) => item.id === row.buildingId)?.name ?? ""
          const haystack = `${row.serialNumber} ${row.groupName} ${premiseNumber} ${buildingName}`.toLowerCase()
          if (!haystack.includes(q)) return false
        }
        return true
      })
      return { items: rows.slice(page.skip, page.skip + page.take).map(toMeter), total: rows.length }
    },
    async lastReadings(meterIds) {
      const result: Record<string, ReadingRecord | null> = Object.fromEntries([...new Set(meterIds)].map((id) => [id, null]))
      for (const row of state.readings.filter((item) => item.activeKey !== null && meterIds.includes(item.meterId)).sort(byDateDesc)) {
        if (result[row.meterId] == null) result[row.meterId] = toReading(row)
      }
      return result
    },
    async lastConfirmedReadings(meterIds) {
      const result: Record<string, ReadingRecord | null> = Object.fromEntries([...new Set(meterIds)].map((id) => [id, null]))
      for (const row of state.readings
        .filter((item) => item.activeKey !== null && item.status === "CONFIRMED" && meterIds.includes(item.meterId))
        .sort(byDateDesc)) {
        if (result[row.meterId] == null) result[row.meterId] = toReading(row)
      }
      return result
    },
    async listReadings(meterId, options) {
      return state.readings
        .filter((row) => row.meterId === meterId && (options?.history || row.activeKey !== null))
        .sort(byDateDesc)
        .map(toReading)
    },
    async getReading(id) {
      const row = state.readings.find((item) => item.id === id)
      return row ? toReading(row) : null
    },
    async listReadingQueue(filter, page) {
      const rows = state.readings.filter((row) => {
        if (row.activeKey === null) return false
        if (filter.status && row.status !== filter.status) return false
        if (filter.period && row.period !== filter.period) return false
        if (filter.meterId && row.meterId !== filter.meterId) return false
        const meter = state.meters.find((item) => item.id === row.meterId)!
        return !filter.buildingId || meter.buildingId === filter.buildingId
      })
      const items = rows.slice(page.skip, page.skip + page.take).map((row) => {
        const meter = toMeter(state.meters.find((item) => item.id === row.meterId)!)
        return { ...toReading(row), meter }
      })
      return { items, total: rows.length }
    },
    async listEvents(meterId, options) {
      return state.events
        .filter((row) => row.meterId === meterId && (options?.includeCancelled || row.cancelledAt === null))
        .sort((a, b) => (a.occurredAt < b.occurredAt ? -1 : a.occurredAt > b.occurredAt ? 1 : 0))
        .map(toEvent)
    },
    async getEvent(id) {
      const row = state.events.find((item) => item.id === id)
      return row ? toEvent(row) : null
    },
    async getBuilding(id) {
      return state.buildings.find((item) => item.id === id) ? { id } : null
    },
    async getPremise(id) {
      const premise = state.premises.find((item) => item.id === id)
      return premise ? { id: premise.id, buildingId: premise.buildingId, number: premise.number, isArchived: premise.isArchived } : null
    },
    async getStaffUser(id) {
      const user = state.users.find((item) => item.id === id && item.isActive && item.role !== "TENANT")
      return user ? { id } : null
    },
    async tenantPremiseIds(userId) {
      const activeContractPremises = new Set(
        state.contracts.filter((contract) => contract.tenantId === userId && contract.status === "ACTIVE").map((contract) => contract.premiseId),
      )
      return state.premises
        .filter((premise) => premise.tenantId === userId || activeContractPremises.has(premise.id))
        .map((premise) => premise.id)
    },
    async tenantContractWindows(userId): Promise<TenantContractWindow[]> {
      return state.contracts
        .filter((contract) => contract.tenantId === userId)
        .map((contract) => ({ premiseId: contract.premiseId, startDate: contract.startDate, endDate: contract.endDate }))
    },
    async lockMeter(id) {
      return state.meters.some((item) => item.id === id)
    },
    async countHistory(meterId) {
      return {
        readings: state.readings.filter((row) => row.meterId === meterId).length,
        events: state.events.filter((row) => row.meterId === meterId).length,
      }
    },
    async createMeter(data) {
      if (state.meters.some((row) => row.resource === data.resource && row.serialNumber === data.serialNumber)) {
        throw new UniqueConflictError("resource,serialNumber")
      }
      const row: MeterRow = { ...data, id: nextId("meter"), isArchived: false, createdAt: new Date(), updatedAt: new Date() }
      state.meters.push(row)
      return toMeter(row)
    },
    async updateMeter(id, data) {
      const row = state.meters.find((item) => item.id === id)!
      const next = { ...row, ...data, updatedAt: new Date() }
      if (state.meters.some((other) => other.id !== id && other.resource === next.resource && other.serialNumber === next.serialNumber)) {
        throw new UniqueConflictError("resource,serialNumber")
      }
      Object.assign(row, next)
      return toMeter(row)
    },
    async replaceShares(meterId, shares) {
      state.shares = state.shares.filter((share) => share.meterId !== meterId)
      state.shares.push(...shares.map((share) => ({ meterId, ...share })))
    },
    async createReading(data) {
      if (state.readings.some((row) => row.activeKey === data.activeKey)) throw new UniqueConflictError("activeKey")
      const row: ReadingRow = {
        ...data,
        id: nextId("reading"),
        submittedAt: new Date(),
        reviewedById: null,
        reviewedAt: null,
        returnReason: null,
      }
      state.readings.push(row)
      return toReading(row)
    },
    async reviewReading(id, expectedStatus, data) {
      const row = state.readings.find((item) => item.id === id)
      if (!row || row.status !== expectedStatus || row.activeKey === null) return null
      Object.assign(row, data)
      return toReading(row)
    },
    async retireReading(id) {
      const row = state.readings.find((item) => item.id === id)
      if (!row || row.activeKey === null) return false
      row.activeKey = null
      return true
    },
    async createEvent(data) {
      const row: EventRow = { ...data, id: nextId("event"), createdAt: new Date(), cancelledById: null, cancelledAt: null, cancelReason: null }
      state.events.push(row)
      return toEvent(row)
    },
    async cancelEvent(id, data) {
      const row = state.events.find((item) => item.id === id)
      if (!row || row.cancelledAt) return false
      Object.assign(row, data)
      return true
    },
    async attachPhoto(fileId, readingId, uploadedById) {
      const file = state.files.find(
        (item) => item.id === fileId && item.ownerKind === "MeterReading" && item.ownerId === null && item.uploadedById === uploadedById,
      )
      if (!file) return false
      file.ownerId = readingId
      return true
    },
    async audit(entry) {
      state.audits.push(entry)
    },
  }

  const store: MeterStore = {
    ...writer,
    async transaction(work) {
      const snapshot = structuredClone(state)
      try {
        return await work(writer)
      } catch (error) {
        state = snapshot
        throw error
      }
    },
  }

  return { store, state: () => state }
}
