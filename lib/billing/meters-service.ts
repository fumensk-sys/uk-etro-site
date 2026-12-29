/**
 * Сценарии API приборов учёта (ТЗ 3.5.1–3.5.2): реестр, доли общих приборов, показания
 * с фото, проверка и возврат, исправления с историей версий, замена и обнуление.
 *
 * Сервис не знает о HTTP и Prisma: работает через порт MeterStore и бросает ApiError
 * в формате платформы. Каждое изменение — одна транзакция с блокировкой прибора и
 * записью журнала (audit) внутри неё.
 */

import { ApiError } from "@/lib/api/errors"
import type { Actor } from "@/lib/api/with-auth"
import { getMeterUnit } from "@/lib/labels"
import {
  BILLING_VIEW_ROLES,
  canCorrectReading,
  canTenantSeeReading,
  isStaff,
  meterAccess,
  photoRequiredFor,
  type MeterAction,
  type TenantContractWindow,
} from "./access"
import { calculateMeterConsumption, validateShares } from "./calc"
import { Rational } from "./decimal"
import { eventDto, meterDto, meterListDto, queueReadingDto, readingDto, STAFF_VIEW, type MeterView } from "./meters-dto"
import type {
  MeterEventCreateInput,
  MeterCreateInput,
  MeterSharesInput,
  MeterUpdateInput,
  ReadingReviewInput,
  ReadingSubmitInput,
} from "./meters-schemas"
import {
  UniqueConflictError,
  type EventRecord,
  type MeterFilter,
  type MeterReader,
  type MeterRecord,
  type MeterResource,
  type MeterStore,
  type MeterUpdateData,
  type MeterWriter,
  type PageRequest,
  type ReadingCreateData,
  type ReadingRecord,
} from "./meters-store"
import { defaultPeriodStartDay, formatDateRu, type IsoDate, type Period } from "./period"
import {
  canReviewReading,
  checkMeterEvent,
  checkReading,
  parseCoefficient,
  parseMeasurement,
  readingSlotKey,
  type CheckFailure,
  type ExistingEvent,
  type ExistingReading,
} from "./readings"

export type MetersContext = {
  store: MeterStore
  actor: Actor
  /** Сегодня в часовом поясе Заказчика. */
  today: IsoDate
  now?: () => Date
  meta?: { ip?: string | null; userAgent?: string | null }
}

function fail(status: number, code: string, message: string, details?: unknown): never {
  throw new ApiError(status, code, message, details)
}

const METER_NOT_FOUND = "Прибор не найден."

/** Повтор и противоречие текущему состоянию — 409, остальное — ошибка ввода 400. */
const CONFLICT_CODES = new Set(["DUPLICATE_PERIOD", "DUPLICATE_DATE", "DUPLICATE_EVENT", "METER_ARCHIVED"])

function checkError(failure: CheckFailure): ApiError {
  return new ApiError(CONFLICT_CODES.has(failure.code) ? 409 : 400, failure.code, failure.message, failure.details)
}

const tenantScopes = new WeakMap<MetersContext, Promise<string[]>>()
const tenantContractScopes = new WeakMap<MetersContext, Promise<TenantContractWindow[]>>()

function tenantPremises(ctx: MetersContext): Promise<string[]> {
  if (ctx.actor.role !== "TENANT") return Promise.resolve([])
  let scope = tenantScopes.get(ctx)
  if (!scope) {
    scope = ctx.store.tenantPremiseIds(ctx.actor.id)
    tenantScopes.set(ctx, scope)
  }
  return scope
}

function tenantContracts(ctx: MetersContext): Promise<TenantContractWindow[]> {
  if (ctx.actor.role !== "TENANT") return Promise.resolve([])
  let scope = tenantContractScopes.get(ctx)
  if (!scope) {
    scope = ctx.store.tenantContractWindows ? ctx.store.tenantContractWindows(ctx.actor.id) : Promise.resolve([])
    tenantContractScopes.set(ctx, scope)
  }
  return scope
}

function meterTargetPremiseIds(meter: Pick<MeterRecord, "premise" | "isShared" | "shares">): string[] {
  if (meter.isShared) return meter.shares.map((share) => share.premiseId)
  return meter.premise ? [meter.premise.id] : []
}

function filterReadingsForActor(
  actor: Pick<Actor, "id" | "role">,
  meter: Pick<MeterRecord, "premise" | "isShared" | "shares">,
  readings: ReadingRecord[],
  contracts: readonly TenantContractWindow[],
): ReadingRecord[] {
  if (actor.role !== "TENANT") return readings
  const premiseIds = meterTargetPremiseIds(meter)
  return readings.filter((reading) =>
    canTenantSeeReading(actor.id, { readAt: reading.readAt, submittedById: reading.submittedBy.id }, premiseIds, contracts),
  )
}

function viewFor(ctx: MetersContext, premiseIds: readonly string[]): MeterView {
  return ctx.actor.role === "TENANT" ? { kind: "tenant", actorId: ctx.actor.id, premiseIds } : STAFF_VIEW
}

function accessTarget(meter: MeterRecord) {
  return {
    premiseId: meter.premise?.id ?? null,
    isShared: meter.isShared,
    isArchived: meter.isArchived,
    sharePremiseIds: meter.shares.map((share) => share.premiseId),
  }
}

async function authorize(ctx: MetersContext, meter: MeterRecord | null, action: MeterAction) {
  if (!meter) fail(404, "METER_NOT_FOUND", METER_NOT_FOUND)
  const premiseIds = await tenantPremises(ctx)
  const decision = meterAccess(ctx.actor, accessTarget(meter), action, premiseIds)
  if (decision === "not_found") fail(404, "METER_NOT_FOUND", METER_NOT_FOUND)
  if (decision === "forbidden") fail(403, "FORBIDDEN", "Недостаточно прав для этого действия.")
  return { meter, view: viewFor(ctx, premiseIds) }
}

async function loadMeter(ctx: MetersContext, reader: MeterReader, meterId: string, action: MeterAction) {
  return authorize(ctx, await reader.getMeter(meterId), action)
}

/** Начало транзакции по прибору: блокировка строки и свежая запись. */
async function lockMeter(tx: MeterWriter, meterId: string): Promise<MeterRecord> {
  if (!(await tx.lockMeter(meterId))) fail(404, "METER_NOT_FOUND", METER_NOT_FOUND)
  const meter = await tx.getMeter(meterId)
  if (!meter) fail(404, "METER_NOT_FOUND", METER_NOT_FOUND)
  return meter
}

function requireManager(ctx: MetersContext) {
  if (ctx.actor.role !== "ADMIN") fail(403, "FORBIDDEN", "Реестр приборов ведёт администратор.")
}

function now(ctx: MetersContext): Date {
  return ctx.now ? ctx.now() : new Date()
}

function auditBase(ctx: MetersContext) {
  return { actorId: ctx.actor.id, meta: ctx.meta }
}

function meterSnapshot(meter: MeterRecord): Record<string, unknown> {
  return {
    serialNumber: meter.serialNumber,
    resource: meter.resource,
    unit: meter.unit,
    buildingId: meter.building.id,
    premiseId: meter.premise?.id ?? null,
    isShared: meter.isShared,
    groupName: meter.groupName,
    responsibleId: meter.responsible?.id ?? null,
    installedAt: meter.installedAt,
    initialValue: meter.initialValue,
    coefficient: meter.coefficient,
    periodStartDay: meter.periodStartDay ?? 1,
    note: meter.note,
    isArchived: meter.isArchived,
    shares: meter.shares.map((share) => `${share.premiseNumber}: ${share.percent}%`).join("; "),
  }
}

function readingSnapshot(reading: ReadingRecord): Record<string, unknown> {
  return {
    meterId: reading.meterId,
    kind: reading.kind,
    period: reading.period,
    readAt: reading.readAt,
    value: reading.value,
    status: reading.status,
    version: reading.version,
    photoFileId: reading.photoFileId,
    note: reading.note,
  }
}

function eventSnapshot(event: EventRecord): Record<string, unknown> {
  return {
    meterId: event.meterId,
    kind: event.kind,
    occurredAt: event.occurredAt,
    finalValue: event.finalValue,
    initialValue: event.initialValue,
    previousSerial: event.previousSerial,
    newSerial: event.newSerial,
    coefficientBefore: event.coefficientBefore,
    coefficientAfter: event.coefficientAfter,
    cancelled: event.cancelledAt !== null,
  }
}

function existingReading(reading: ReadingRecord): ExistingReading {
  return {
    id: reading.id,
    kind: reading.kind,
    period: reading.period,
    readAt: reading.readAt,
    value: reading.value,
    status: reading.status,
  }
}

function existingEvent(event: EventRecord): ExistingEvent {
  return { id: event.id, occurredAt: event.occurredAt, finalValue: event.finalValue, initialValue: event.initialValue }
}

function meterState(meter: MeterRecord) {
  return {
    installedAt: meter.installedAt,
    initialValue: meter.initialValue,
    isArchived: meter.isArchived,
    periodStartDay: meter.periodStartDay ?? 1,
  }
}

async function uniqueOr<T>(work: () => Promise<T>, code: string, message: string): Promise<T> {
  try {
    return await work()
  } catch (error) {
    if (error instanceof UniqueConflictError) fail(409, code, message)
    throw error
  }
}

function serialTaken(resource: MeterResource, serialNumber: string) {
  return `Прибор с номером «${serialNumber}» для этого ресурса (${resource}) уже есть в реестре.`
}

async function checkPremise(reader: MeterReader, premiseId: string, buildingId: string) {
  const premise = await reader.getPremise(premiseId)
  if (!premise) fail(400, "PREMISE_NOT_FOUND", "Помещение не найдено.", { premiseId })
  if (premise.buildingId !== buildingId) {
    fail(400, "PREMISE_OTHER_BUILDING", `Помещение ${premise.number} находится в другом здании.`, { premiseId })
  }
  if (premise.isArchived) fail(400, "PREMISE_ARCHIVED", `Помещение ${premise.number} в архиве.`, { premiseId })
  return premise
}

async function checkResponsible(reader: MeterReader, responsibleId: string | null | undefined) {
  if (!responsibleId) return
  if (!(await reader.getStaffUser(responsibleId))) {
    fail(400, "RESPONSIBLE_NOT_FOUND", "Ответственный должен быть активным сотрудником УК.", { responsibleId })
  }
}

function measurement(raw: string, field: string): string {
  const value = parseMeasurement(raw)
  if (!value) {
    fail(400, "INVALID_VALUE", "Показание — неотрицательное число, не больше 4 знаков после точки.", { field })
  }
  return value.toString()
}

function coefficient(raw: string): string {
  const value = parseCoefficient(raw)
  if (!value) fail(400, "INVALID_COEFFICIENT", "Коэффициент — число больше нуля, не больше 4 знаков после точки.")
  return value.toString()
}

// ---------- Реестр ----------

export async function listMeters(
  ctx: MetersContext,
  query: { buildingId?: string; premiseId?: string; resource?: MeterResource; archived?: boolean; q?: string },
  page: PageRequest,
) {
  const premiseIds = await tenantPremises(ctx)
  const filter: MeterFilter = {
    buildingId: query.buildingId,
    premiseId: query.premiseId,
    resource: query.resource,
    // Мастер (EMPLOYEE) и арендатор работают только с активными приборами учёта.
    archived: isStaff(ctx.actor) && ctx.actor.role !== "EMPLOYEE" ? (query.archived ?? false) : false,
    search: query.q || undefined,
  }
  if (ctx.actor.role === "TENANT") filter.premiseScope = premiseIds
  const { items, total } = await ctx.store.listMeters(filter, page)
  const view = viewFor(ctx, premiseIds)
  // Последние и последние подтверждённые показания — пакетным запросом без N+1.
  const meterIds = items.map((meter) => meter.id)
  const [lastReadings, lastConfirmedReadings, contracts] = await Promise.all([
    ctx.store.lastReadings(meterIds),
    ctx.store.lastConfirmedReadings ? ctx.store.lastConfirmedReadings(meterIds) : Promise.resolve(null),
    tenantContracts(ctx),
  ])
  const visibleReading = (meter: MeterRecord, reading: ReadingRecord | null | undefined) => {
    if (!reading) return null
    if (ctx.actor.role !== "TENANT") return reading
    return canTenantSeeReading(
      ctx.actor.id,
      { readAt: reading.readAt, submittedById: reading.submittedBy.id },
      meterTargetPremiseIds(meter),
      contracts,
    )
      ? reading
      : null
  }
  return {
    items: items.map((meter) =>
      meterListDto(
        meter,
        view,
        visibleReading(meter, lastReadings[meter.id] ?? null),
        lastConfirmedReadings ? visibleReading(meter, lastConfirmedReadings[meter.id] ?? null) : undefined,
      ),
    ),
    total,
  }
}

export async function getMeterCard(ctx: MetersContext, meterId: string) {
  const { meter, view } = await loadMeter(ctx, ctx.store, meterId, "view")
  const events = await ctx.store.listEvents(meterId, { includeCancelled: isStaff(ctx.actor) })
  return { meter: meterDto(meter, view), events: events.map(eventDto) }
}

export async function createMeter(ctx: MetersContext, input: MeterCreateInput) {
  requireManager(ctx)
  const { store } = ctx
  if (!(await store.getBuilding(input.buildingId))) fail(400, "BUILDING_NOT_FOUND", "Здание не найдено.")
  const isShared = input.isShared ?? false
  const premiseId = input.premiseId ?? null
  if (isShared && premiseId) {
    fail(400, "SHARED_WITH_PREMISE", "Общий прибор не привязывается к одному помещению: доли задаются отдельно.")
  }
  if (premiseId) await checkPremise(store, premiseId, input.buildingId)
  await checkResponsible(store, input.responsibleId)
  const unit = input.unit ?? getMeterUnit(input.resource)
  if (!unit) fail(400, "UNIT_REQUIRED", "Укажите единицу измерения.")
  if (input.installedAt > ctx.today) fail(400, "FUTURE_DATE", "Дата установки не может быть в будущем.")

  return store.transaction(async (tx) => {
    const meter = await uniqueOr(
      () =>
        tx.createMeter({
          serialNumber: input.serialNumber,
          resource: input.resource,
          unit,
          buildingId: input.buildingId,
          premiseId,
          isShared,
          groupName: input.groupName ?? "",
          responsibleId: input.responsibleId ?? null,
          installedAt: input.installedAt,
          initialValue: measurement(input.initialValue, "initialValue"),
          coefficient: coefficient(input.coefficient ?? "1"),
          periodStartDay: input.periodStartDay ?? defaultPeriodStartDay(input.resource),
          note: input.note ?? "",
        }),
      "SERIAL_TAKEN",
      serialTaken(input.resource, input.serialNumber),
    )
    await tx.audit({ ...auditBase(ctx), action: "meter.create", entity: "Meter", entityId: meter.id, after: meterSnapshot(meter) })
    return meterDto(meter, STAFF_VIEW)
  })
}

/** Поля, задающие измерение: после первого показания или замены меняются только событием. */
const MEASUREMENT_FIELDS = [
  "serialNumber",
  "resource",
  "unit",
  "buildingId",
  "installedAt",
  "initialValue",
  "coefficient",
  "periodStartDay",
] as const

export async function updateMeter(ctx: MetersContext, meterId: string, patch: MeterUpdateInput) {
  requireManager(ctx)
  return ctx.store.transaction(async (tx) => {
    const meter = await lockMeter(tx, meterId)
    const current = {
      serialNumber: meter.serialNumber,
      resource: meter.resource,
      unit: meter.unit,
      buildingId: meter.building.id,
      installedAt: meter.installedAt,
      initialValue: meter.initialValue,
      coefficient: meter.coefficient,
      periodStartDay: meter.periodStartDay ?? 1,
    }
    const next = {
      serialNumber: patch.serialNumber ?? current.serialNumber,
      resource: patch.resource ?? current.resource,
      unit: patch.unit ?? current.unit,
      buildingId: patch.buildingId ?? current.buildingId,
      installedAt: patch.installedAt ?? current.installedAt,
      initialValue: patch.initialValue !== undefined ? measurement(patch.initialValue, "initialValue") : current.initialValue,
      coefficient: patch.coefficient !== undefined ? coefficient(patch.coefficient) : current.coefficient,
      periodStartDay: patch.periodStartDay ?? current.periodStartDay,
    }
    const changed = MEASUREMENT_FIELDS.filter((field) => next[field] !== current[field])
    if (changed.length > 0) {
      const history = await tx.countHistory(meterId)
      if (history.readings + history.events > 0) {
        fail(
          409,
          "METER_HAS_HISTORY",
          "У прибора уже есть показания или замены: номер и коэффициент меняются заменой прибора, остальное — новым прибором.",
          { fields: changed },
        )
      }
    }
    if (next.installedAt > ctx.today) fail(400, "FUTURE_DATE", "Дата установки не может быть в будущем.")
    if (patch.buildingId && patch.buildingId !== current.buildingId && !(await tx.getBuilding(patch.buildingId))) {
      fail(400, "BUILDING_NOT_FOUND", "Здание не найдено.")
    }

    const isShared = patch.isShared ?? meter.isShared
    const premiseId = patch.premiseId !== undefined ? patch.premiseId : (meter.premise?.id ?? null)
    if (isShared && premiseId) {
      fail(400, "SHARED_WITH_PREMISE", "Общий прибор не привязывается к одному помещению: доли задаются отдельно.")
    }
    if (premiseId && (premiseId !== meter.premise?.id || next.buildingId !== current.buildingId)) {
      await checkPremise(tx, premiseId, next.buildingId)
    }
    if (patch.responsibleId !== undefined) await checkResponsible(tx, patch.responsibleId)

    const data: MeterUpdateData = {}
    for (const field of changed) Object.assign(data, { [field]: next[field] })
    if (isShared !== meter.isShared) data.isShared = isShared
    if (premiseId !== (meter.premise?.id ?? null)) data.premiseId = premiseId
    if (patch.groupName !== undefined) data.groupName = patch.groupName
    if (patch.responsibleId !== undefined) data.responsibleId = patch.responsibleId
    if (patch.note !== undefined) data.note = patch.note
    if (patch.isArchived !== undefined) data.isArchived = patch.isArchived

    // Доли принадлежат общему прибору своего здания.
    if (meter.shares.length > 0 && (!isShared || next.buildingId !== current.buildingId)) {
      await tx.replaceShares(meterId, [])
    }
    const updated = await uniqueOr(
      () => tx.updateMeter(meterId, data),
      "SERIAL_TAKEN",
      serialTaken(next.resource, next.serialNumber),
    )
    await tx.audit({
      ...auditBase(ctx),
      action: "meter.update",
      entity: "Meter",
      entityId: meterId,
      before: meterSnapshot(meter),
      after: meterSnapshot(updated),
    })
    return meterDto(updated, STAFF_VIEW)
  })
}

export async function setMeterShares(ctx: MetersContext, meterId: string, input: MeterSharesInput) {
  requireManager(ctx)
  const issue = validateShares(input.shares)
  if (issue) fail(400, issue.code, issue.message, issue.details)
  const shares = input.shares.map((share) => ({ premiseId: share.premiseId, percent: Rational.parse(share.percent).toString() }))

  return ctx.store.transaction(async (tx) => {
    const meter = await lockMeter(tx, meterId)
    if (!meter.isShared) fail(409, "METER_NOT_SHARED", "Доли задаются только для общего прибора.")
    for (const share of shares) await checkPremise(tx, share.premiseId, meter.building.id)
    await tx.replaceShares(meterId, shares)
    const updated = (await tx.getMeter(meterId)) as MeterRecord
    await tx.audit({
      ...auditBase(ctx),
      action: "meter.sharesChange",
      entity: "Meter",
      entityId: meterId,
      before: { shares: meterSnapshot(meter).shares },
      after: { shares: meterSnapshot(updated).shares },
    })
    return meterDto(updated, STAFF_VIEW)
  })
}

// ---------- Показания ----------

export async function listMeterReadings(ctx: MetersContext, meterId: string, options: { history?: boolean }) {
  const { meter, view } = await loadMeter(ctx, ctx.store, meterId, "view")
  const [readings, contracts] = await Promise.all([
    ctx.store.listReadings(meterId, { history: Boolean(options.history) && isStaff(ctx.actor) }),
    tenantContracts(ctx),
  ])
  const visible = filterReadingsForActor(ctx.actor, meter, readings, contracts)
  return { items: visible.map((reading) => readingDto(reading, view)) }
}

async function createVersion(tx: MeterWriter, data: ReadingCreateData) {
  return uniqueOr(
    () => tx.createReading(data),
    "DUPLICATE_PERIOD",
    "Показание за этот период уже внесено: исправьте действующее.",
  )
}

async function attachPhoto(ctx: MetersContext, tx: MeterWriter, fileId: string, readingId: string) {
  if (!(await tx.attachPhoto(fileId, readingId, ctx.actor.id))) {
    fail(400, "PHOTO_NOT_FOUND", "Фото не найдено или уже привязано к другому показанию: загрузите его заново.")
  }
}

export async function submitReading(ctx: MetersContext, meterId: string, input: ReadingSubmitInput) {
  const { view } = await loadMeter(ctx, ctx.store, meterId, "submit")
  return ctx.store.transaction(async (tx) => {
    const meter = await lockMeter(tx, meterId)
    const [readings, events] = await Promise.all([tx.listReadings(meterId), tx.listEvents(meterId)])
    const check = checkReading({
      draft: {
        kind: input.kind ?? "REGULAR",
        period: input.period ?? null,
        readAt: input.readAt,
        value: input.value,
        photoFileId: input.photoFileId ?? null,
      },
      meter: meterState(meter),
      readings: readings.map(existingReading),
      events: events.map(existingEvent),
      today: ctx.today,
      requirePhoto: photoRequiredFor(ctx.actor),
    })
    if (!check.ok) throw checkError(check)

    const reading = await createVersion(tx, {
      meterId,
      kind: check.kind,
      period: check.period,
      readAt: check.readAt,
      value: check.value.toString(),
      photoFileId: input.photoFileId ?? null,
      note: input.note ?? "",
      source: ctx.actor.role === "TENANT" ? "TENANT" : "STAFF",
      status: "SUBMITTED",
      version: 1,
      previousId: null,
      activeKey: readingSlotKey(meterId, check.kind, check.period, check.readAt),
      correctionReason: null,
      submittedById: ctx.actor.id,
    })
    if (input.photoFileId) await attachPhoto(ctx, tx, input.photoFileId, reading.id)
    await tx.audit({
      ...auditBase(ctx),
      action: "meterReading.submit",
      entity: "MeterReading",
      entityId: reading.id,
      after: readingSnapshot(reading),
    })
    return readingDto(reading, view)
  })
}

async function loadReading(reader: MeterReader, meterId: string, readingId: string) {
  const reading = await reader.getReading(readingId)
  if (!reading || reading.meterId !== meterId) fail(404, "READING_NOT_FOUND", "Показание не найдено.")
  return reading
}

function requireCurrent(reading: ReadingRecord) {
  if (reading.activeKey === null) {
    fail(409, "READING_SUPERSEDED", "Показание уже исправлено: откройте действующую версию.")
  }
}

export async function reviewReading(ctx: MetersContext, meterId: string, readingId: string, input: ReadingReviewInput) {
  const { meter: visible, view } = await loadMeter(ctx, ctx.store, meterId, "view")
  await loadReading(ctx.store, meterId, readingId)

  if (input.action === "CONFIRM" || input.action === "RETURN") {
    await authorize(ctx, visible, "review")
    return ctx.store.transaction(async (tx) => {
      const meter = await lockMeter(tx, meterId)
      const reading = await loadReading(tx, meterId, readingId)
      requireCurrent(reading)
      if (!canReviewReading(reading.status, input.action)) {
        fail(409, "INVALID_STATUS", `Показание ${reading.status === "CONFIRMED" ? "уже подтверждено" : "возвращено"}: проверять можно только показание на проверке.`)
      }
      if (input.action === "CONFIRM") {
        // Данные вокруг могли измениться после ввода: подтверждаем только согласованное показание.
        const [readings, events] = await Promise.all([tx.listReadings(meterId), tx.listEvents(meterId)])
        const check = checkReading({
          draft: { kind: reading.kind, period: reading.period, readAt: reading.readAt, value: reading.value, photoFileId: reading.photoFileId },
          meter: { ...meterState(meter), isArchived: false },
          readings: readings.map(existingReading),
          events: events.map(existingEvent),
          today: reading.readAt > ctx.today ? reading.readAt : ctx.today,
          requirePhoto: false,
          replacingId: reading.id,
        })
        if (!check.ok) fail(409, check.code, `Показание нельзя подтвердить: ${check.message}`, check.details)
      }
      const updated = await tx.reviewReading(readingId, "SUBMITTED", {
        status: input.action === "CONFIRM" ? "CONFIRMED" : "RETURNED",
        reviewedById: ctx.actor.id,
        reviewedAt: now(ctx),
        returnReason: input.action === "RETURN" ? input.reason : null,
      })
      if (!updated) fail(409, "STATE_CONFLICT", "Показание уже изменено другим пользователем: обновите страницу.")
      await tx.audit({
        ...auditBase(ctx),
        action: input.action === "CONFIRM" ? "meterReading.confirm" : "meterReading.return",
        entity: "MeterReading",
        entityId: readingId,
        before: { status: reading.status },
        after: { status: updated.status },
        reason: input.action === "RETURN" ? input.reason : null,
      })
      return readingDto(updated, view)
    })
  }

  return ctx.store.transaction(async (tx) => {
    const meter = await lockMeter(tx, meterId)
    const current = await loadReading(tx, meterId, readingId)
    requireCurrent(current)
    if (!canCorrectReading(ctx.actor, current)) {
      fail(403, "FORBIDDEN", "Исправить можно своё показание до подтверждения; подтверждённое исправляет администратор.")
    }
    if (ctx.actor.role !== "ADMIN") await authorize(ctx, meter, "submit")

    const kind = input.kind ?? current.kind
    const draft = {
      kind,
      period: input.period !== undefined ? input.period : current.period,
      readAt: input.readAt ?? current.readAt,
      value: input.value ?? current.value,
      photoFileId: input.photoFileId !== undefined ? input.photoFileId : current.photoFileId,
    }
    const [readings, events] = await Promise.all([tx.listReadings(meterId), tx.listEvents(meterId)])
    const check = checkReading({
      draft,
      meter: meterState(meter),
      readings: readings.map(existingReading),
      events: events.map(existingEvent),
      today: ctx.today,
      requirePhoto: photoRequiredFor(ctx.actor),
      replacingId: current.id,
    })
    if (!check.ok) throw checkError(check)
    const note = input.note ?? current.note
    const unchanged =
      check.kind === current.kind &&
      check.period === current.period &&
      check.readAt === current.readAt &&
      check.value.eq(current.value) &&
      draft.photoFileId === current.photoFileId &&
      note === current.note
    if (unchanged) fail(400, "NO_CHANGES", "Исправление не меняет показание.")

    if (!(await tx.retireReading(current.id))) {
      fail(409, "STATE_CONFLICT", "Показание уже изменено другим пользователем: обновите страницу.")
    }
    const next = await createVersion(tx, {
      meterId,
      kind: check.kind,
      period: check.period,
      readAt: check.readAt,
      value: check.value.toString(),
      photoFileId: draft.photoFileId ?? null,
      note,
      source: ctx.actor.role === "TENANT" ? "TENANT" : "STAFF",
      status: "SUBMITTED",
      version: current.version + 1,
      previousId: current.id,
      activeKey: readingSlotKey(meterId, check.kind, check.period, check.readAt),
      correctionReason: input.reason,
      submittedById: ctx.actor.id,
    })
    if (draft.photoFileId && draft.photoFileId !== current.photoFileId) {
      await attachPhoto(ctx, tx, draft.photoFileId, next.id)
    }
    await tx.audit({
      ...auditBase(ctx),
      action: "meterReading.correct",
      entity: "MeterReading",
      entityId: next.id,
      before: readingSnapshot(current),
      after: readingSnapshot(next),
      reason: input.reason,
    })
    return readingDto(next, viewFor(ctx, await tenantPremises(ctx)))
  })
}

export async function listReadingQueue(
  ctx: MetersContext,
  query: { status?: "SUBMITTED" | "CONFIRMED" | "RETURNED" | "ALL"; period?: Period; buildingId?: string; meterId?: string },
  page: PageRequest,
) {
  if (!BILLING_VIEW_ROLES.includes(ctx.actor.role)) fail(404, "NOT_FOUND", "Не найдено.")
  const status = query.status === "ALL" ? undefined : (query.status ?? "SUBMITTED")
  const { items, total } = await ctx.store.listReadingQueue(
    { status, period: query.period, buildingId: query.buildingId, meterId: query.meterId },
    page,
  )
  return { items: items.map(queueReadingDto), total }
}

export async function meterConsumption(ctx: MetersContext, meterId: string, period: Period) {
  const { meter } = await loadMeter(ctx, ctx.store, meterId, "view")
  const [rawReadings, events, contracts] = await Promise.all([
    ctx.store.listReadings(meterId),
    ctx.store.listEvents(meterId),
    tenantContracts(ctx),
  ])
  const readings = filterReadingsForActor(ctx.actor, meter, rawReadings, contracts)
  const result = calculateMeterConsumption({
    meter: {
      id: meter.id,
      unit: meter.unit,
      coefficient: meter.coefficient,
      installedAt: meter.installedAt,
      initialValue: meter.initialValue,
      periodStartDay: meter.periodStartDay ?? 1,
    },
    period,
    readings: readings.map(existingReading),
    events: events.map((event) => ({
      ...existingEvent(event),
      kind: event.kind,
      coefficientBefore: event.coefficientBefore,
      coefficientAfter: event.coefficientAfter,
    })),
  })
  return { unit: meter.unit, result }
}

// ---------- Замены и обнуления ----------

export async function listMeterEvents(ctx: MetersContext, meterId: string) {
  await loadMeter(ctx, ctx.store, meterId, "view")
  const events = await ctx.store.listEvents(meterId, { includeCancelled: isStaff(ctx.actor) })
  return { items: events.map(eventDto) }
}

export async function createMeterEvent(ctx: MetersContext, meterId: string, input: MeterEventCreateInput) {
  await loadMeter(ctx, ctx.store, meterId, "manage")
  return ctx.store.transaction(async (tx) => {
    const meter = await lockMeter(tx, meterId)
    const [readings, events] = await Promise.all([tx.listReadings(meterId), tx.listEvents(meterId)])
    const check = checkMeterEvent({
      draft: {
        kind: input.kind,
        occurredAt: input.occurredAt,
        finalValue: input.finalValue,
        initialValue: input.initialValue,
        coefficientAfter: input.coefficientAfter ?? null,
      },
      meter: meterState(meter),
      readings: readings.map(existingReading),
      events: events.map(existingEvent),
      today: ctx.today,
    })
    if (!check.ok) throw checkError(check)
    const latest = events.at(-1)
    if (latest && check.occurredAt <= latest.occurredAt) {
      fail(
        409,
        "EVENT_NOT_LATEST",
        `Замену можно добавить только после последней — от ${formatDateRu(latest.occurredAt)}; более раннюю сначала отмените.`,
        { latestEventId: latest.id },
      )
    }
    const newSerial = (input.newSerial ?? "").trim()
    if (newSerial && input.kind === "RESET") {
      fail(400, "SERIAL_ON_RESET", "Новый номер указывается только при замене прибора.")
    }
    if (check.coefficientAfter !== null && input.kind === "RESET") {
      fail(400, "COEFFICIENT_ON_RESET", "Коэффициент меняется только при замене прибора.")
    }
    const serialChanges = newSerial !== "" && newSerial !== meter.serialNumber
    const coefficientChanges = check.coefficientAfter !== null && !check.coefficientAfter.eq(meter.coefficient)
    let updated = meter
    if (serialChanges || coefficientChanges) {
      updated = await uniqueOr(
        () =>
          tx.updateMeter(meterId, {
            ...(serialChanges ? { serialNumber: newSerial } : {}),
            ...(coefficientChanges ? { coefficient: (check.coefficientAfter as Rational).toString() } : {}),
          }),
        "SERIAL_TAKEN",
        serialTaken(meter.resource, newSerial),
      )
    }
    const event = await tx.createEvent({
      meterId,
      kind: input.kind,
      occurredAt: check.occurredAt,
      finalValue: check.finalValue.toString(),
      initialValue: check.initialValue.toString(),
      previousSerial: serialChanges ? meter.serialNumber : "",
      newSerial: serialChanges ? newSerial : "",
      coefficientBefore: coefficientChanges ? meter.coefficient : null,
      coefficientAfter: coefficientChanges ? (check.coefficientAfter as Rational).toString() : null,
      reason: input.reason ?? "",
      photoFileId: null,
      createdById: ctx.actor.id,
    })
    await tx.audit({
      ...auditBase(ctx),
      action: "meterEvent.create",
      entity: "MeterEvent",
      entityId: event.id,
      after: eventSnapshot(event),
      reason: input.reason ?? null,
    })
    return { event: eventDto(event), meter: meterDto(updated, STAFF_VIEW) }
  })
}

export async function cancelMeterEvent(ctx: MetersContext, meterId: string, eventId: string, reason: string) {
  await loadMeter(ctx, ctx.store, meterId, "manage")
  return ctx.store.transaction(async (tx) => {
    const meter = await lockMeter(tx, meterId)
    const event = await tx.getEvent(eventId)
    if (!event || event.meterId !== meterId) fail(404, "EVENT_NOT_FOUND", "Замена не найдена.")
    if (event.cancelledAt) fail(409, "EVENT_CANCELLED", "Замена уже отменена.")
    const latest = (await tx.listEvents(meterId)).at(-1)
    if (latest && latest.id !== event.id) {
      fail(409, "EVENT_NOT_LATEST", `Отменить можно только последнюю замену — от ${formatDateRu(latest.occurredAt)}.`, {
        latestEventId: latest.id,
      })
    }
    const cancelledAt = now(ctx)
    if (!(await tx.cancelEvent(eventId, { cancelledById: ctx.actor.id, cancelledAt, cancelReason: reason }))) {
      fail(409, "STATE_CONFLICT", "Замена уже изменена другим пользователем: обновите страницу.")
    }
    const revert: MeterUpdateData = {}
    if (event.newSerial && event.previousSerial) revert.serialNumber = event.previousSerial
    if (event.coefficientBefore) revert.coefficient = event.coefficientBefore
    const updated =
      Object.keys(revert).length > 0
        ? await uniqueOr(
            () => tx.updateMeter(meterId, revert),
            "SERIAL_TAKEN",
            serialTaken(meter.resource, revert.serialNumber ?? meter.serialNumber),
          )
        : meter
    const cancelled = (await tx.getEvent(eventId)) as EventRecord
    await tx.audit({
      ...auditBase(ctx),
      action: "meterEvent.cancel",
      entity: "MeterEvent",
      entityId: eventId,
      before: eventSnapshot(event),
      after: eventSnapshot(cancelled),
      reason,
    })
    return { event: eventDto(cancelled), meter: meterDto(updated, STAFF_VIEW) }
  })
}

// ---------- Помещение ----------

/** Приборы помещения с последним действующим показанием за период (ТЗ 3.5.5, история по помещению). */
export async function premiseMeters(ctx: MetersContext, premiseId: string) {
  const premise = await ctx.store.getPremise(premiseId)
  const premiseIds = await tenantPremises(ctx)
  if (!premise || (ctx.actor.role === "TENANT" && !premiseIds.includes(premiseId))) {
    fail(404, "PREMISE_NOT_FOUND", "Помещение не найдено.")
  }
  const view = viewFor(ctx, premiseIds)
  const [{ items }, contracts] = await Promise.all([
    ctx.store.listMeters({ premiseId, archived: false }, { skip: 0, take: 100 }),
    tenantContracts(ctx),
  ])
  const meters = await Promise.all(
    items.map(async (meter) => {
      const readings = filterReadingsForActor(ctx.actor, meter, await ctx.store.listReadings(meter.id), contracts)
      const last = readings.find((reading) => reading.kind === "REGULAR") ?? null
      return { ...meterDto(meter, view), lastReading: last ? readingDto(last, view) : null }
    }),
  )
  return { premise: { id: premise.id, number: premise.number }, meters }
}
