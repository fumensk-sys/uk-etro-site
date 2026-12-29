/**
 * Порт хранилища реестра приборов: сервис работает с этими записями, а не с Prisma.
 * Рабочая реализация — meters-store-prisma.ts, в unit-тестах — хранилище в памяти.
 * Числа (показания, коэффициенты, доли) передаются строками без потери точности,
 * даты без времени — строками ГГГГ-ММ-ДД.
 */

import type { TenantContractWindow } from "./access"
import type { MeterEventKind, ReadingKind, ReadingStatus } from "./calc"
import type { AuditEntry } from "@/lib/audit/log"
import type { IsoDate, Period } from "./period"

export const METER_RESOURCES = ["COLD_WATER", "HOT_WATER", "ELECTRICITY", "HEATING", "GAS", "MAKEUP_WATER"] as const
export type MeterResource = (typeof METER_RESOURCES)[number]

export type ReadingSource = "STAFF" | "TENANT" | "IMPORT"

export type PersonRef = { id: string; name: string }

export type MeterRecord = {
  id: string
  serialNumber: string
  resource: MeterResource
  unit: string
  building: { id: string; name: string; address: string }
  premise: { id: string; number: string } | null
  /** Арендатор помещения прибора (кратко, для реестра); у общего прибора — null. */
  tenant: PersonRef | null
  isShared: boolean
  groupName: string
  responsible: PersonRef | null
  installedAt: IsoDate
  initialValue: string
  coefficient: string
  /** День начала расчётного периода (1 — календарный месяц). */
  periodStartDay?: number
  note: string
  isArchived: boolean
  shares: ShareRecord[]
  createdAt: Date
  updatedAt: Date
}

export type ShareRecord = { premiseId: string; premiseNumber: string; percent: string }

export type ReadingRecord = {
  id: string
  meterId: string
  kind: ReadingKind
  period: Period
  readAt: IsoDate
  value: string
  photoFileId: string | null
  note: string
  source: ReadingSource
  status: ReadingStatus
  version: number
  previousId: string | null
  /** Заполнен только у действующей версии. */
  activeKey: string | null
  correctionReason: string | null
  submittedBy: PersonRef
  submittedAt: Date
  reviewedBy: PersonRef | null
  reviewedAt: Date | null
  returnReason: string | null
}

export type QueueReadingRecord = ReadingRecord & {
  meter: Pick<MeterRecord, "id" | "serialNumber" | "resource" | "unit" | "building" | "premise">
}

export type EventRecord = {
  id: string
  meterId: string
  kind: MeterEventKind
  occurredAt: IsoDate
  finalValue: string
  initialValue: string
  previousSerial: string
  newSerial: string
  coefficientBefore: string | null
  coefficientAfter: string | null
  reason: string
  photoFileId: string | null
  createdBy: PersonRef
  createdAt: Date
  cancelledBy: PersonRef | null
  cancelledAt: Date | null
  cancelReason: string | null
}

export type MeterFilter = {
  buildingId?: string
  /** Приборы помещения: индивидуальные и общие с долей этого помещения. */
  premiseId?: string
  resource?: MeterResource
  archived?: boolean
  /** Поиск по номеру прибора и названию группы. */
  search?: string
  /** Для арендатора: только приборы этих помещений и общие с их долей. */
  premiseScope?: readonly string[]
}

export type ReadingQueueFilter = {
  status?: ReadingStatus
  period?: Period
  buildingId?: string
  meterId?: string
}

export type PageRequest = { skip: number; take: number }

export type MeterCreateData = {
  serialNumber: string
  resource: MeterResource
  unit: string
  buildingId: string
  premiseId: string | null
  isShared: boolean
  groupName: string
  responsibleId: string | null
  installedAt: IsoDate
  initialValue: string
  coefficient: string
  periodStartDay?: number
  note: string
}

export type MeterUpdateData = Partial<MeterCreateData & { isArchived: boolean }>

export type ReadingCreateData = {
  meterId: string
  kind: ReadingKind
  period: Period
  readAt: IsoDate
  value: string
  photoFileId: string | null
  note: string
  source: ReadingSource
  status: ReadingStatus
  version: number
  previousId: string | null
  activeKey: string
  correctionReason: string | null
  submittedById: string
}

export type ReadingReviewData = {
  status: ReadingStatus
  reviewedById: string
  reviewedAt: Date
  returnReason: string | null
}

export type EventCreateData = {
  meterId: string
  kind: MeterEventKind
  occurredAt: IsoDate
  finalValue: string
  initialValue: string
  previousSerial: string
  newSerial: string
  coefficientBefore: string | null
  coefficientAfter: string | null
  reason: string
  photoFileId: string | null
  createdById: string
}

/** Нарушение уникальности (номер прибора, действующее показание за период). */
export class UniqueConflictError extends Error {
  constructor(readonly target: string) {
    super(`unique conflict: ${target}`)
    this.name = "UniqueConflictError"
  }
}

export interface MeterReader {
  getMeter(id: string): Promise<MeterRecord | null>
  listMeters(filter: MeterFilter, page: PageRequest): Promise<{ items: MeterRecord[]; total: number }>
  /** Последнее действующее показание по каждому прибору — одним запросом (без N+1). */
  lastReadings(meterIds: readonly string[]): Promise<Record<string, ReadingRecord | null>>
  /** Последнее подтверждённое показание по каждому прибору — одним запросом (без N+1). */
  lastConfirmedReadings?(meterIds: readonly string[]): Promise<Record<string, ReadingRecord | null>>
  /** Действующие версии показаний; с history — все версии. */
  listReadings(meterId: string, options?: { history?: boolean }): Promise<ReadingRecord[]>
  getReading(id: string): Promise<ReadingRecord | null>
  listReadingQueue(filter: ReadingQueueFilter, page: PageRequest): Promise<{ items: QueueReadingRecord[]; total: number }>
  /** Действующие события; с includeCancelled — и отменённые. */
  listEvents(meterId: string, options?: { includeCancelled?: boolean }): Promise<EventRecord[]>
  getEvent(id: string): Promise<EventRecord | null>
  getBuilding(id: string): Promise<{ id: string } | null>
  getPremise(id: string): Promise<{ id: string; buildingId: string; number: string; isArchived: boolean } | null>
  /** Активный сотрудник УК (для поля «ответственный»). */
  getStaffUser(id: string): Promise<{ id: string } | null>
  /** Помещения арендатора: привязка Premise.tenantId или действующий договор. */
  tenantPremiseIds(userId: string): Promise<string[]>
  /** Интервалы дат договоров арендатора по помещениям (для фильтрации истории показаний и фото). */
  tenantContractWindows?(userId: string): Promise<TenantContractWindow[]>
}

export interface MeterWriter extends MeterReader {
  /** Блокировка строки прибора до конца транзакции: записи по одному прибору идут по очереди. */
  lockMeter(id: string): Promise<boolean>
  countHistory(meterId: string): Promise<{ readings: number; events: number }>
  createMeter(data: MeterCreateData): Promise<MeterRecord>
  updateMeter(id: string, data: MeterUpdateData): Promise<MeterRecord>
  replaceShares(meterId: string, shares: Array<{ premiseId: string; percent: string }>): Promise<void>
  createReading(data: ReadingCreateData): Promise<ReadingRecord>
  /** Меняет статус действующей версии, если он ещё равен expectedStatus; иначе null. */
  reviewReading(id: string, expectedStatus: ReadingStatus, data: ReadingReviewData): Promise<ReadingRecord | null>
  /** Снимает признак действующей версии перед исправлением; false — версия уже не действующая. */
  retireReading(id: string): Promise<boolean>
  createEvent(data: EventCreateData): Promise<EventRecord>
  /** Отменяет действующее событие; false — уже отменено. */
  cancelEvent(id: string, data: { cancelledById: string; cancelledAt: Date; cancelReason: string }): Promise<boolean>
  /**
   * Привязывает загруженное фото к показанию: файл вида "MeterReading", ещё без владельца,
   * загружен этим пользователем и готов. false — такого файла нет.
   */
  attachPhoto(fileId: string, readingId: string, uploadedById: string): Promise<boolean>
  audit(entry: AuditEntry): Promise<void>
}

export interface MeterStore extends MeterReader {
  transaction<T>(work: (tx: MeterWriter) => Promise<T>): Promise<T>
}
