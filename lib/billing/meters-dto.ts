/**
 * Ответы API приборов учёта. Арендатор получает урезанный вид: без ответственного,
 * служебной заметки, долей чужих помещений и имён сотрудников УК.
 */

import { getMeterTypeLabel } from "@/lib/labels"
import { READING_STATUS_LABELS } from "./readings"
import { fileUrl } from "@/lib/files"
import type { EventRecord, MeterRecord, PersonRef, QueueReadingRecord, ReadingRecord } from "./meters-store"

export type MeterView = { kind: "staff" } | { kind: "tenant"; actorId: string; premiseIds: readonly string[] }

export const STAFF_VIEW: MeterView = { kind: "staff" }

const EVENT_KIND_LABELS = { REPLACEMENT: "замена прибора", RESET: "обнуление счётчика" } as const

const READING_KIND_LABELS = { REGULAR: "за период", BOUNDARY: "на дату смены тарифа" } as const

export function meterDto(meter: MeterRecord, view: MeterView) {
  const tenantView = view.kind === "tenant"
  return {
    id: meter.id,
    serialNumber: meter.serialNumber,
    resource: meter.resource,
    resourceLabel: getMeterTypeLabel(meter.resource),
    unit: meter.unit,
    building: meter.building,
    premise: meter.premise,
    // Арендатор помещения: чужой арендатор не раскрывается другому арендатору.
    tenant: tenantView && meter.tenant?.id !== view.actorId ? null : meter.tenant,
    isShared: meter.isShared,
    groupName: meter.groupName,
    responsible: tenantView ? null : meter.responsible,
    installedAt: meter.installedAt,
    initialValue: meter.initialValue,
    coefficient: meter.coefficient,
    periodStartDay: meter.periodStartDay ?? 1,
    note: tenantView ? "" : meter.note,
    isArchived: meter.isArchived,
    shares: tenantView ? meter.shares.filter((share) => view.premiseIds.includes(share.premiseId)) : meter.shares,
    createdAt: meter.createdAt.toISOString(),
    updatedAt: meter.updatedAt.toISOString(),
  }
}

/** Краткое последнее показание для строки реестра (без фото и служебных полей). */
export type LastReadingBrief = {
  id: string
  value: string
  /** Дата снятия, ГГГГ-ММ-ДД. */
  readingDate: string
  status: ReadingRecord["status"]
  statusLabel: string
  kind: ReadingRecord["kind"]
  period: string
}

export function lastReadingBrief(reading: ReadingRecord | null | undefined): LastReadingBrief | null {
  if (!reading) return null
  return {
    id: reading.id,
    value: reading.value,
    readingDate: reading.readAt,
    status: reading.status,
    statusLabel: READING_STATUS_LABELS[reading.status],
    kind: reading.kind,
    period: reading.period,
  }
}

/** Элемент реестра: поля прибора, последнее и последнее подтверждённое показание из одного пакетного запроса. */
export function meterListDto(
  meter: MeterRecord,
  view: MeterView,
  lastReading: ReadingRecord | null | undefined,
  lastConfirmedReading?: ReadingRecord | null | undefined,
) {
  return {
    ...meterDto(meter, view),
    lastReading: lastReadingBrief(lastReading),
    lastConfirmedReading: lastReadingBrief(
      lastConfirmedReading !== undefined
        ? lastConfirmedReading
        : lastReading?.status === "CONFIRMED"
          ? lastReading
          : null,
    ),
  }
}

export type MeterDto = ReturnType<typeof meterDto> & {
  /** Заполняется только в списке реестра (GET /api/meters). */
  lastReading?: LastReadingBrief | null
  /** Последнее подтверждённое показание (GET /api/meters). */
  lastConfirmedReading?: LastReadingBrief | null
}

function person(ref: PersonRef | null, view: MeterView): PersonRef | null {
  if (!ref) return null
  if (view.kind === "tenant" && ref.id !== view.actorId) return null
  return ref
}

export function readingDto(reading: ReadingRecord, view: MeterView) {
  return {
    id: reading.id,
    meterId: reading.meterId,
    kind: reading.kind,
    kindLabel: READING_KIND_LABELS[reading.kind],
    period: reading.period,
    readAt: reading.readAt,
    value: reading.value,
    photoUrl: reading.photoFileId ? fileUrl(reading.photoFileId) : null,
    note: reading.note,
    source: reading.source,
    status: reading.status,
    statusLabel: READING_STATUS_LABELS[reading.status],
    version: reading.version,
    isCurrent: reading.activeKey !== null,
    previousId: reading.previousId,
    correctionReason: reading.correctionReason,
    submittedBy: person(reading.submittedBy, view),
    submittedAt: reading.submittedAt.toISOString(),
    reviewedBy: view.kind === "tenant" ? null : reading.reviewedBy,
    reviewedAt: reading.reviewedAt ? reading.reviewedAt.toISOString() : null,
    returnReason: reading.returnReason,
  }
}

export type ReadingDto = ReturnType<typeof readingDto>

export function queueReadingDto(reading: QueueReadingRecord) {
  return {
    ...readingDto(reading, STAFF_VIEW),
    meter: {
      id: reading.meter.id,
      serialNumber: reading.meter.serialNumber,
      resource: reading.meter.resource,
      resourceLabel: getMeterTypeLabel(reading.meter.resource),
      unit: reading.meter.unit,
      building: reading.meter.building,
      premise: reading.meter.premise,
    },
  }
}

export type QueueReadingDto = ReturnType<typeof queueReadingDto>

export function eventDto(event: EventRecord) {
  return {
    id: event.id,
    meterId: event.meterId,
    kind: event.kind,
    kindLabel: EVENT_KIND_LABELS[event.kind],
    occurredAt: event.occurredAt,
    finalValue: event.finalValue,
    initialValue: event.initialValue,
    previousSerial: event.previousSerial,
    newSerial: event.newSerial,
    coefficientBefore: event.coefficientBefore,
    coefficientAfter: event.coefficientAfter,
    reason: event.reason,
    photoUrl: event.photoFileId ? fileUrl(event.photoFileId) : null,
    createdBy: event.createdBy,
    createdAt: event.createdAt.toISOString(),
    isCancelled: event.cancelledAt !== null,
    cancelledBy: event.cancelledBy,
    cancelledAt: event.cancelledAt ? event.cancelledAt.toISOString() : null,
    cancelReason: event.cancelReason,
  }
}

export type EventDto = ReturnType<typeof eventDto>
