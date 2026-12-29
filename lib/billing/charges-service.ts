/**
 * Тарифы, расчёты начислений с версиями и выгрузки (ТЗ 3.5.3–3.5.5) на Prisma.
 * Чистые правила — в tariffs.ts, charge-run.ts и calc.ts; здесь чтение данных, версии,
 * подтверждение и журнал в одной транзакции. Расчёт и тарифы видит персонал УК,
 * создаёт и подтверждает — администратор.
 */

import { Prisma, type PrismaClient } from "@prisma/client"
import { ApiError } from "@/lib/api/errors"
import type { Actor } from "@/lib/api/with-auth"
import { audit } from "@/lib/audit/log"
import { getMeterTypeLabel, getMeterUnit } from "@/lib/labels"
import { prisma as defaultPrisma } from "@/lib/prisma"
import { DEFAULT_BILLING_RULES, type BillingRules } from "./calc"
import { buildChargeLines, summarizeLines, type ChargeLineDetails, type RunMeter } from "./charge-run"
import { Rational } from "./decimal"
import { numberCell, type ExportTable } from "./export"
import { addDays, formatDateRu, formatPeriodRu, isIsoDate, isoDateToDate, periodEnd, toIsoDate, type Period } from "./period"
import { READING_STATUS_LABELS } from "./readings"
import { readBillingRules } from "./settings"
import { checkTariff, type CurrentTariff } from "./tariffs"

type Db = PrismaClient | Prisma.TransactionClient
type Meta = { ip?: string | null; userAgent?: string | null }

const RUN_STATUS_LABELS = { DRAFT: "на проверке", CONFIRMED: "подтверждён", SUPERSEDED: "заменён новой версией" } as const
const LINE_STATUS_LABELS = { OK: "начислено", ISSUE: "не рассчитано", UNASSIGNED: "прибор здания" } as const

function fail(status: number, code: string, message: string, details?: unknown): never {
  throw new ApiError(status, code, message, details)
}

function dec(value: Prisma.Decimal | null): string | null {
  return value === null ? null : Rational.parse(value).toString()
}

function personName(user: { firstName: string; lastName: string } | null): string | null {
  return user ? `${user.firstName} ${user.lastName}`.trim() : null
}

/** Транзакционная блокировка по ключу: версии тарифов и расчётов не разъезжаются. */
async function lockKey(tx: Prisma.TransactionClient, key: string) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))::text`
}

// ---------- Тарифы ----------

const tariffInclude = {
  building: { select: { id: true, name: true } },
  createdBy: { select: { id: true, firstName: true, lastName: true } },
} satisfies Prisma.TariffInclude

type TariffRow = Prisma.TariffGetPayload<{ include: typeof tariffInclude }>

function tariffDto(row: TariffRow) {
  return {
    id: row.id,
    name: row.name,
    resource: row.resource,
    resourceLabel: getMeterTypeLabel(row.resource),
    unit: row.unit,
    price: dec(row.price),
    component: row.component,
    vatRate: dec(row.vatRate),
    priceWithVat: row.priceWithVat === null ? null : Rational.parse(row.priceWithVat).toFixed(2),
    validFrom: toIsoDate(row.validFrom),
    validTo: row.validTo ? toIsoDate(row.validTo) : null,
    building: row.building,
    version: row.version,
    previousId: row.previousId,
    isCurrent: row.isCurrent,
    note: row.note,
    createdBy: { id: row.createdBy.id, name: personName(row.createdBy) },
    createdAt: row.createdAt.toISOString(),
  }
}

function currentTariff(row: TariffRow | Prisma.TariffGetPayload<object>): CurrentTariff {
  return {
    id: row.id,
    version: row.version,
    name: row.name,
    resource: row.resource,
    buildingId: row.buildingId,
    unit: row.unit,
    price: dec(row.price) as string,
    component: row.component,
    vatRate: dec(row.vatRate) as string,
    priceWithVat: row.priceWithVat === null ? null : Rational.parse(row.priceWithVat).toFixed(2),
    validFrom: toIsoDate(row.validFrom),
    validTo: row.validTo ? toIsoDate(row.validTo) : null,
  }
}

export type TariffInput = {
  name: string
  resource: Prisma.TariffCreateInput["resource"]
  unit?: string
  price: string
  /** Составляющая по одному прибору («water», «wastewater»); по умолчанию "". */
  component?: string
  /** НДС, %: цена с НДС за единицу считается и хранится до копеек. */
  vatRate?: string
  validFrom: string
  validTo?: string | null
  buildingId?: string | null
  note?: string
  /** Смена тарифа: этот действующий тариф той же области закрывается днём раньше validFrom. */
  replaceTariffId?: string
}

export async function listTariffs(
  filter: { resource?: TariffInput["resource"]; buildingId?: string; history?: boolean },
  db: Db = defaultPrisma,
) {
  const rows = await db.tariff.findMany({
    where: {
      ...(filter.history ? {} : { isCurrent: true }),
      ...(filter.resource ? { resource: filter.resource } : {}),
      ...(filter.buildingId ? { OR: [{ buildingId: filter.buildingId }, { buildingId: null }] } : {}),
    },
    include: tariffInclude,
    orderBy: [{ resource: "asc" }, { validFrom: "desc" }, { version: "desc" }],
  })
  return { items: rows.map(tariffDto) }
}

async function scopeTariffs(tx: Prisma.TransactionClient, resource: string, buildingId: string | null) {
  const rows = await tx.tariff.findMany({
    where: { isCurrent: true, resource: resource as TariffInput["resource"], buildingId },
  })
  return rows.map(currentTariff)
}

function tariffKey(resource: string, buildingId: string | null) {
  return `tariff:${resource}:${buildingId ?? "*"}`
}

export async function createTariff(actor: Actor, input: TariffInput, meta: Meta = {}, client: PrismaClient = defaultPrisma) {
  const buildingId = input.buildingId ?? null
  if (buildingId && !(await client.building.findUnique({ where: { id: buildingId }, select: { id: true } }))) {
    fail(400, "BUILDING_NOT_FOUND", "Здание не найдено.")
  }
  const unit = input.unit?.trim() || getMeterUnit(input.resource)
  if (!unit) fail(400, "UNIT_REQUIRED", "Укажите единицу измерения тарифа.")
  return client.$transaction(async (tx) => {
    await lockKey(tx, tariffKey(input.resource, buildingId))
    if (input.replaceTariffId) {
      // Закрытие прежнего и новый тариф — одна транзакция: при ошибке не меняется ничего.
      const previous = await tx.tariff.findUnique({
        where: { id: input.replaceTariffId },
        select: { resource: true, buildingId: true, component: true, validFrom: true, validTo: true, isCurrent: true },
      })
      if (!previous) fail(404, "TARIFF_NOT_FOUND", "Тариф не найден.")
      if (previous.resource !== input.resource || previous.buildingId !== buildingId || previous.component !== (input.component ?? "").trim().toLowerCase()) {
        fail(409, "TARIFF_SCOPE_MISMATCH", "Закрыть можно только тариф того же ресурса и здания.")
      }
      if (!previous.isCurrent) fail(409, "TARIFF_SUPERSEDED", "Тариф уже исправлен: откройте действующую версию.")
      if (!isIsoDate(input.validFrom)) fail(400, "INVALID_DATE", "Дата начала действия в формате ГГГГ-ММ-ДД.")
      if (toIsoDate(previous.validFrom) >= input.validFrom) {
        fail(409, "TARIFF_REPLACE_DATE", "Новый тариф должен начинаться позже прежнего: прежний закрывается днём раньше.")
      }
      // Заменить можно только тариф, который действует на дату нового: закрытый раньше замена продлила бы.
      if (previous.validTo && toIsoDate(previous.validTo) < input.validFrom) {
        fail(
          409,
          "TARIFF_REPLACE_CLOSED",
          `Прежний тариф действует только по ${formatDateRu(toIsoDate(previous.validTo))}: закрывать нечего, добавьте новый тариф без замены.`,
        )
      }
      await correctTariffIn(
        tx,
        actor,
        input.replaceTariffId,
        { reason: `Смена тарифа с ${formatDateRu(input.validFrom)}`, validTo: addDays(input.validFrom, -1) },
        meta,
      )
    }
    const check = checkTariff(
      { price: input.price, validFrom: input.validFrom, validTo: input.validTo ?? null, vatRate: input.vatRate, component: input.component },
      { resource: input.resource, buildingId },
      await scopeTariffs(tx, input.resource, buildingId),
    )
    if (!check.ok) fail(check.code === "TARIFF_OVERLAP" ? 409 : 400, check.code, check.message, check.details)
    const row = await tx.tariff.create({
      data: {
        name: input.name,
        resource: input.resource,
        unit,
        price: check.price.toString(),
        component: check.component,
        vatRate: check.vatRate.toString(),
        priceWithVat: check.vatRate.isZero() ? null : check.priceWithVat.toFixed(2),
        validFrom: isoDateToDate(check.validFrom),
        validTo: check.validTo ? isoDateToDate(check.validTo) : null,
        buildingId,
        note: input.note ?? "",
        createdById: actor.id,
      },
      include: tariffInclude,
    })
    await audit(
      { actorId: actor.id, action: "tariff.create", entity: "Tariff", entityId: row.id, after: currentTariff(row), meta },
      tx,
    )
    return tariffDto(row)
  })
}

export type TariffCorrection = {
  reason: string
  name?: string
  price?: string
  vatRate?: string
  validFrom?: string
  validTo?: string | null
  note?: string
}

/** Исправление тарифа — новая версия; прежняя остаётся у выполненных расчётов. */
export async function correctTariff(
  actor: Actor,
  tariffId: string,
  input: TariffCorrection,
  meta: Meta = {},
  client: PrismaClient = defaultPrisma,
) {
  const existing = await client.tariff.findUnique({ where: { id: tariffId }, select: { resource: true, buildingId: true } })
  if (!existing) fail(404, "TARIFF_NOT_FOUND", "Тариф не найден.")
  return client.$transaction(async (tx) => {
    await lockKey(tx, tariffKey(existing.resource, existing.buildingId))
    return tariffDto(await correctTariffIn(tx, actor, tariffId, input, meta))
  })
}

/** Новая версия тарифа внутри транзакции; блокировку области берёт вызывающий. */
async function correctTariffIn(tx: Prisma.TransactionClient, actor: Actor, tariffId: string, input: TariffCorrection, meta: Meta) {
  const current = await tx.tariff.findUnique({ where: { id: tariffId }, include: tariffInclude })
  if (!current) fail(404, "TARIFF_NOT_FOUND", "Тариф не найден.")
  if (!current.isCurrent) fail(409, "TARIFF_SUPERSEDED", "Тариф уже исправлен: откройте действующую версию.")
  const before = currentTariff(current)
  const draft = {
    price: input.price ?? before.price,
    vatRate: input.vatRate ?? before.vatRate,
    component: before.component,
    validFrom: input.validFrom ?? before.validFrom,
    validTo: input.validTo !== undefined ? input.validTo : before.validTo,
  }
  const check = checkTariff(
    draft,
    { resource: current.resource, buildingId: current.buildingId },
    await scopeTariffs(tx, current.resource, current.buildingId),
    current.id,
  )
  if (!check.ok) fail(check.code === "TARIFF_OVERLAP" ? 409 : 400, check.code, check.message, check.details)
  await tx.tariff.update({ where: { id: current.id }, data: { isCurrent: false } })
  const row = await tx.tariff.create({
    data: {
      name: input.name ?? current.name,
      resource: current.resource,
      unit: current.unit,
      price: check.price.toString(),
      component: check.component,
      vatRate: check.vatRate.toString(),
      priceWithVat: check.vatRate.isZero() ? null : check.priceWithVat.toFixed(2),
      validFrom: isoDateToDate(check.validFrom),
      validTo: check.validTo ? isoDateToDate(check.validTo) : null,
      buildingId: current.buildingId,
      version: current.version + 1,
      previousId: current.id,
      note: input.note ?? current.note,
      createdById: actor.id,
    },
    include: tariffInclude,
  })
  await audit(
    {
      actorId: actor.id,
      action: "tariff.correct",
      entity: "Tariff",
      entityId: row.id,
      before,
      after: currentTariff(row),
      reason: input.reason,
      meta,
    },
    tx,
  )
  return row
}

// ---------- Расчёты ----------

const runInclude = {
  building: { select: { id: true, name: true } },
  createdBy: { select: { id: true, firstName: true, lastName: true } },
  confirmedBy: { select: { id: true, firstName: true, lastName: true } },
} satisfies Prisma.ChargeRunInclude

type RunRow = Prisma.ChargeRunGetPayload<{ include: typeof runInclude }>

function runDto(row: RunRow) {
  return {
    id: row.id,
    period: row.period,
    periodLabel: formatPeriodRu(row.period),
    building: row.building,
    version: row.version,
    status: row.status,
    statusLabel: RUN_STATUS_LABELS[row.status],
    rules: row.rules as BillingRules,
    totalAmount: Rational.parse(row.totalAmount).toFixed(2),
    linesCount: row.linesCount,
    issuesCount: row.issuesCount,
    note: row.note,
    createdBy: { id: row.createdBy.id, name: personName(row.createdBy) },
    createdAt: row.createdAt.toISOString(),
    confirmedBy: row.confirmedBy ? { id: row.confirmedBy.id, name: personName(row.confirmedBy) } : null,
    confirmedAt: row.confirmedAt ? row.confirmedAt.toISOString() : null,
  }
}

const lineInclude = {
  meter: { select: { id: true, serialNumber: true, resource: true, unit: true } },
  premise: { select: { id: true, number: true } },
} satisfies Prisma.ChargeLineInclude

type LineRow = Prisma.ChargeLineGetPayload<{ include: typeof lineInclude }>

function lineDto(row: LineRow) {
  return {
    id: row.id,
    meter: { ...row.meter, resourceLabel: getMeterTypeLabel(row.meter.resource) },
    premise: row.premise,
    status: row.status,
    statusLabel: LINE_STATUS_LABELS[row.status],
    component: row.component,
    sharePercent: dec(row.sharePercent),
    consumption: dec(row.consumption),
    amount: row.amount === null ? null : Rational.parse(row.amount).toFixed(2),
    unit: row.unit,
    issueCode: row.issueCode,
    issueMessage: row.issueMessage,
    details: row.details as ChargeLineDetails,
  }
}

function runKey(buildingId: string, period: Period) {
  return `charge-run:${buildingId}:${period}`
}

/** Данные здания для расчёта: приборы, действующие показания до периода, события, доли, тарифы. */
async function loadRunInput(tx: Prisma.TransactionClient, buildingId: string, period: Period) {
  const meters = await tx.meter.findMany({
    where: { buildingId, installedAt: { lt: isoDateToDate(periodEnd(period)) } },
    include: {
      shares: { select: { premiseId: true, percent: true, premise: { select: { isArchived: true } } } },
      readings: { where: { activeKey: { not: null }, period: { lte: period } } },
      events: { where: { cancelledAt: null } },
    },
    orderBy: [{ resource: "asc" }, { serialNumber: "asc" }],
  })
  const resources = [...new Set(meters.map((meter) => meter.resource))]
  const tariffs = await tx.tariff.findMany({
    where: { isCurrent: true, resource: { in: resources }, OR: [{ buildingId }, { buildingId: null }] },
  })
  const runMeters: RunMeter[] = meters
    .filter((meter) => !meter.isArchived || meter.readings.some((reading) => reading.kind === "REGULAR" && reading.period === period))
    .map((meter) => ({
      id: meter.id,
      serialNumber: meter.serialNumber,
      resource: meter.resource,
      unit: meter.unit,
      coefficient: dec(meter.coefficient) as string,
      installedAt: toIsoDate(meter.installedAt),
      initialValue: dec(meter.initialValue) as string,
      periodStartDay: meter.periodStartDay,
      premiseId: meter.premiseId,
      isShared: meter.isShared,
      shares: meter.shares.map((share) => ({
        premiseId: share.premiseId,
        percent: dec(share.percent) as string,
        isArchived: share.premise.isArchived,
      })),
      readings: meter.readings.map((reading) => ({
        id: reading.id,
        kind: reading.kind,
        period: reading.period,
        readAt: toIsoDate(reading.readAt),
        value: dec(reading.value) as string,
        status: reading.status,
      })),
      events: meter.events.map((event) => ({
        id: event.id,
        kind: event.kind,
        occurredAt: toIsoDate(event.occurredAt),
        finalValue: dec(event.finalValue) as string,
        initialValue: dec(event.initialValue) as string,
        coefficientBefore: dec(event.coefficientBefore),
        coefficientAfter: dec(event.coefficientAfter),
      })),
    }))
  return { meters: runMeters, tariffs: tariffs.map(currentTariff) }
}

export async function createChargeRun(
  actor: Actor,
  input: { period: Period; buildingId: string; rules?: Partial<BillingRules>; note?: string },
  meta: Meta = {},
  client: PrismaClient = defaultPrisma,
) {
  if (!(await client.building.findUnique({ where: { id: input.buildingId }, select: { id: true } }))) {
    fail(400, "BUILDING_NOT_FOUND", "Здание не найдено.")
  }
  // Правила: значения по умолчанию → протокол настройки (SiteSetting «billing.rules») → явные в запросе.
  const rules: BillingRules = { ...DEFAULT_BILLING_RULES, ...(await readBillingRules(client)), ...input.rules }
  return client.$transaction(
    async (tx) => {
      await lockKey(tx, runKey(input.buildingId, input.period))
      const data = await loadRunInput(tx, input.buildingId, input.period)
      if (data.meters.length === 0) fail(409, "NO_METERS", "В здании нет приборов, установленных до конца периода.")
      const lines = buildChargeLines({ period: input.period, buildingId: input.buildingId, rules, ...data })
      const totals = summarizeLines(lines)
      const latest = await tx.chargeRun.findFirst({
        where: { buildingId: input.buildingId, period: input.period },
        orderBy: { version: "desc" },
        select: { version: true },
      })
      await tx.chargeRun.updateMany({
        where: { buildingId: input.buildingId, period: input.period, status: "DRAFT" },
        data: { status: "SUPERSEDED" },
      })
      const run = await tx.chargeRun.create({
        data: {
          period: input.period,
          buildingId: input.buildingId,
          version: (latest?.version ?? 0) + 1,
          rules,
          totalAmount: new Prisma.Decimal(totals.totalAmount),
          linesCount: totals.linesCount,
          issuesCount: totals.issuesCount,
          note: input.note ?? "",
          createdById: actor.id,
        },
        include: runInclude,
      })
      if (lines.length > 0) {
        await tx.chargeLine.createMany({
          data: lines.map((line) => ({
            runId: run.id,
            meterId: line.meterId,
            component: line.component ?? "",
            premiseId: line.premiseId,
            status: line.status,
            sharePercent: line.sharePercent === null ? null : new Prisma.Decimal(line.sharePercent),
            consumption: line.consumption === null ? null : new Prisma.Decimal(line.consumption),
            amount: line.amount === null ? null : new Prisma.Decimal(line.amount),
            unit: line.unit,
            issueCode: line.issueCode,
            issueMessage: line.issueMessage,
            details: line.details as Prisma.InputJsonValue,
          })),
        })
      }
      await audit(
        {
          actorId: actor.id,
          action: "chargeRun.create",
          entity: "ChargeRun",
          entityId: run.id,
          after: { period: run.period, buildingId: run.buildingId, version: run.version, rules, ...totals },
          meta,
        },
        tx,
      )
      return runDto(run)
    },
    { timeout: 30_000 },
  )
}

export async function confirmChargeRun(
  actor: Actor,
  runId: string,
  options: { acceptIssues?: boolean },
  meta: Meta = {},
  client: PrismaClient = defaultPrisma,
) {
  const scope = await client.chargeRun.findUnique({ where: { id: runId }, select: { buildingId: true, period: true } })
  if (!scope) fail(404, "RUN_NOT_FOUND", "Расчёт не найден.")
  return client.$transaction(async (tx) => {
    await lockKey(tx, runKey(scope.buildingId, scope.period))
    const run = await tx.chargeRun.findUniqueOrThrow({ where: { id: runId } })
    if (run.status !== "DRAFT") fail(409, "INVALID_STATUS", `Расчёт ${RUN_STATUS_LABELS[run.status]}: подтвердить можно только расчёт на проверке.`)
    if (run.issuesCount > 0 && !options.acceptIssues) {
      fail(409, "RUN_HAS_ISSUES", `В расчёте ${run.issuesCount} строк без начисления: исправьте данные и пересчитайте или подтвердите с причинами.`, {
        issuesCount: run.issuesCount,
      })
    }
    const runLines = await tx.chargeLine.findMany({
      where: { runId },
      select: { details: true },
    })
    const usedReadingIds = [
      ...new Set(
        runLines.flatMap((line) => {
          const details = line.details as ChargeLineDetails | null
          return Array.isArray(details?.readingIds) ? details.readingIds : []
        }),
      ),
    ]
    if (usedReadingIds.length > 0) {
      const activeConfirmed = await tx.meterReading.findMany({
        where: { id: { in: usedReadingIds }, activeKey: { not: null }, status: "CONFIRMED" },
        select: { id: true },
      })
      const validIds = new Set(activeConfirmed.map((reading) => reading.id))
      const staleReadingIds = usedReadingIds.filter((id) => !validIds.has(id))
      if (staleReadingIds.length > 0) {
        fail(
          409,
          "STALE_CHARGE_RUN",
          "Исходные показания изменились после расчёта: выполните пересчёт перед подтверждением.",
          { readingIds: staleReadingIds },
        )
      }
    }
    const previous = await tx.chargeRun.findMany({
      where: { buildingId: run.buildingId, period: run.period, status: "CONFIRMED" },
      select: { id: true, version: true },
    })
    await tx.chargeRun.updateMany({ where: { id: { in: previous.map((item) => item.id) } }, data: { status: "SUPERSEDED" } })
    const confirmed = await tx.chargeRun.update({
      where: { id: runId },
      data: { status: "CONFIRMED", confirmedById: actor.id, confirmedAt: new Date() },
      include: runInclude,
    })
    await audit(
      {
        actorId: actor.id,
        action: "chargeRun.confirm",
        entity: "ChargeRun",
        entityId: runId,
        before: { status: "DRAFT", supersedes: previous.map((item) => item.version).join(", ") || null },
        after: { status: "CONFIRMED", issuesAccepted: run.issuesCount > 0 },
        meta,
      },
      tx,
    )
    return runDto(confirmed)
  })
}

export async function listChargeRuns(
  filter: { buildingId?: string; period?: Period },
  page: { skip: number; take: number },
  db: Db = defaultPrisma,
) {
  const where: Prisma.ChargeRunWhereInput = {
    ...(filter.buildingId ? { buildingId: filter.buildingId } : {}),
    ...(filter.period ? { period: filter.period } : {}),
  }
  const [rows, total] = await Promise.all([
    db.chargeRun.findMany({ where, include: runInclude, orderBy: [{ period: "desc" }, { version: "desc" }], skip: page.skip, take: page.take }),
    db.chargeRun.count({ where }),
  ])
  return { items: rows.map(runDto), total }
}

export async function getChargeRun(runId: string, db: Db = defaultPrisma) {
  const run = await db.chargeRun.findUnique({ where: { id: runId }, include: runInclude })
  if (!run) fail(404, "RUN_NOT_FOUND", "Расчёт не найден.")
  const lines = await db.chargeLine.findMany({
    where: { runId },
    include: lineInclude,
    orderBy: [{ premise: { number: "asc" } }, { meter: { serialNumber: "asc" } }],
  })
  return { run: runDto(run), lines: lines.map(lineDto) }
}

// ---------- Выгрузки ----------

function pointLabel(point: ChargeLineDetails["opening"]): [string | null, number | null] {
  if (!point) return [null, null]
  const value = point.type === "EVENT" ? point.initialValue : point.value
  return [formatDateRu(point.date), numberCell(value)]
}

export async function chargeRunTable(runId: string, db: Db = defaultPrisma): Promise<{ table: ExportTable; fileBase: string }> {
  const { run, lines } = await getChargeRun(runId, db)
  const columns = [
    "Здание", "Период", "Версия", "Статус расчёта", "Помещение", "Прибор", "Ресурс", "Ед.",
    "Начало: дата", "Начало: показание", "Конец: дата", "Конец: показание", "Расход", "Доля, %",
    "Тарифы", "Сумма, ₽", "Строка", "Причина",
  ]
  const rows = lines.map((line) => {
    const [openingDate, openingValue] = pointLabel(line.details.opening)
    const [closingDate, closingValue] = pointLabel(line.details.closing)
    const tariffs = (line.details.tariffs ?? []).map((tariff) => `${tariff.price} ₽ (в. ${tariff.tariffVersion})`).join("; ")
    return [
      run.building.name, run.periodLabel, run.version, run.statusLabel, line.premise?.number ?? null,
      line.meter.serialNumber, line.meter.resourceLabel, line.unit, openingDate, openingValue, closingDate, closingValue,
      numberCell(line.consumption), numberCell(line.sharePercent), tariffs || null, numberCell(line.amount),
      line.statusLabel, line.issueMessage,
    ]
  })
  rows.push(["Итого", null, null, null, null, null, null, null, null, null, null, null, null, null, null, numberCell(run.totalAmount), null, null])
  return { table: { sheet: "Начисления", columns, rows }, fileBase: `nachisleniya-${run.period}-v${run.version}` }
}

export async function readingsTable(
  filter: { period: Period; buildingId?: string },
  db: Db = defaultPrisma,
): Promise<{ table: ExportTable; fileBase: string }> {
  const readings = await db.meterReading.findMany({
    where: { period: filter.period, ...(filter.buildingId ? { meter: { buildingId: filter.buildingId } } : {}) },
    include: {
      meter: { select: { serialNumber: true, resource: true, unit: true, building: { select: { name: true } }, premise: { select: { number: true } } } },
      submittedBy: { select: { firstName: true, lastName: true } },
      reviewedBy: { select: { firstName: true, lastName: true } },
    },
    orderBy: [{ meter: { serialNumber: "asc" } }, { readAt: "asc" }, { version: "asc" }],
  })
  const columns = [
    "Здание", "Помещение", "Прибор", "Ресурс", "Ед.", "Период", "Вид", "Дата снятия", "Показание", "Статус",
    "Версия", "Действующая", "Внёс", "Источник", "Проверил", "Причина возврата", "Основание исправления",
  ]
  const rows = readings.map((reading) => [
    reading.meter.building.name, reading.meter.premise?.number ?? null, reading.meter.serialNumber,
    getMeterTypeLabel(reading.meter.resource), reading.meter.unit, formatPeriodRu(reading.period),
    reading.kind === "BOUNDARY" ? "на смену тарифа" : "за период", formatDateRu(toIsoDate(reading.readAt)),
    numberCell(dec(reading.value)), READING_STATUS_LABELS[reading.status], reading.version, reading.activeKey ? "да" : "нет",
    personName(reading.submittedBy), reading.source === "TENANT" ? "арендатор" : reading.source === "IMPORT" ? "перенос" : "сотрудник",
    personName(reading.reviewedBy), reading.returnReason, reading.correctionReason,
  ])
  return { table: { sheet: "Показания", columns, rows }, fileBase: `pokazaniya-${filter.period}` }
}
