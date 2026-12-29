/**
 * Расчёт расхода и начисления по прибору учёта за период (ТЗ 3.5.3–3.5.4).
 *
 * Чистые функции без Prisma и ввода-вывода: на вход — прибор, действующие версии
 * показаний, события замены и обнуления, тарифы и правила расчёта; на выход —
 * расход, сумма и детализация либо причина, по которой расчёт невозможен.
 * Нулевое начисление при отсутствии данных не подставляется.
 *
 * Правила (подробно — docs/BILLING.md):
 * - показания упорядочиваются по фактической дате снятия; показание и замену одной
 *   датой внести нельзя (lib/billing/readings.ts), а в импортированных данных замена
 *   считается произошедшей до показаний того же дня;
 * - расход = сумма разностей по отрезкам между показаниями и событиями замены,
 *   умноженная на коэффициент прибора, действовавший на отрезке;
 * - отрезок, на котором сменился тариф, делится подтверждённым показанием на границе;
 *   без него — пропорционально дням (правило PROPORTIONAL_DAYS) либо расчёт
 *   останавливается с причиной (BOUNDARY_ONLY);
 * - пропущенный период: расход считается от последнего подтверждённого показания
 *   (CARRY_OVER) либо расчёт требует показание за предыдущий период (REQUIRE_PREVIOUS);
 * - денежный итог округляется до копеек один раз, строки по тарифам и доли
 *   помещений распределяются методом наибольших остатков и в сумме дают итог.
 */

import { Rational, allocate, type DecimalInput } from "./decimal"
import {
  dayNumber,
  formatDateRu,
  formatPeriodRu,
  fromDayNumber,
  isIsoDate,
  cycleEnd,
  cyclePeriodOf,
  isPeriod,
  periodsBetween,
  previousPeriod,
  type IsoDate,
  type Period,
} from "./period"

/** Денежный итог — до копеек. */
export const MONEY_SCALE = 2
/** Расход — до 6 знаков: показания и коэффициент хранятся с 4 знаками. */
export const CONSUMPTION_SCALE = 6

export type ReadingStatus = "SUBMITTED" | "CONFIRMED" | "RETURNED"
export type ReadingKind = "REGULAR" | "BOUNDARY"
export type MeterEventKind = "REPLACEMENT" | "RESET"

export type TariffSplitRule = "PROPORTIONAL_DAYS" | "BOUNDARY_ONLY"
export type MissingPeriodRule = "CARRY_OVER" | "REQUIRE_PREVIOUS"

export type PriceBasis = "GROSS" | "NET"

export type BillingRules = {
  /**
   * Смена тарифа внутри отрезка. Основной способ (ТЗ 3.5.3) — подтверждённое показание на дату смены:
   * BOUNDARY_ONLY без него останавливает расчёт с причиной; PROPORTIONAL_DAYS (включается настройкой)
   * делит расход пропорционально дням, если показания на границе нет.
   */
  tariffSplit: TariffSplitRule
  /** Нет подтверждённого показания за предыдущий период. */
  missingPeriod: MissingPeriodRule
  /** Цена тарифа в расчёте: GROSS — с НДС за единицу (как в уведомлении о ценах), NET — без НДС. */
  priceBasis: PriceBasis
}

/** Правила по умолчанию до утверждения Заказчиком (ТЗ 3.5.3, протокол настройки). */
export const DEFAULT_BILLING_RULES: BillingRules = {
  tariffSplit: "BOUNDARY_ONLY",
  missingPeriod: "CARRY_OVER",
  priceBasis: "GROSS",
}

export type CalcMeter = {
  id: string
  unit: string
  /** Текущий коэффициент прибора (после последней замены). */
  coefficient: DecimalInput
  installedAt: IsoDate
  initialValue: DecimalInput
  /** День начала расчётного периода (1 — календарный месяц; тепло 26, вода 22). */
  periodStartDay?: number
}

/** Действующая версия показания; заменённые исправлением версии не передаются. */
export type CalcReading = {
  id: string
  kind: ReadingKind
  period: Period
  readAt: IsoDate
  value: DecimalInput
  status: ReadingStatus
}

/** Действующее событие замены или обнуления; отменённые не передаются. */
export type CalcEvent = {
  id: string
  kind: MeterEventKind
  occurredAt: IsoDate
  /** Последнее показание до замены или обнуления. */
  finalValue: DecimalInput
  /** Первое показание после замены или обнуления. */
  initialValue: DecimalInput
  /** Коэффициент до и после события — если событие его меняет. */
  coefficientBefore?: DecimalInput | null
  coefficientAfter?: DecimalInput | null
}

export type CalcTariff = {
  id: string
  version: number
  unit: string
  price: DecimalInput
  validFrom: IsoDate
  /** Последний день действия включительно; null — без срока. */
  validTo: IsoDate | null
}

export type MeterConsumptionInput = {
  meter: CalcMeter
  period: Period
  readings: CalcReading[]
  events: CalcEvent[]
  rules?: Partial<BillingRules>
}

export type MeterChargeInput = MeterConsumptionInput & { tariffs: CalcTariff[] }

export const CHARGE_ISSUE_MESSAGES = {
  INVALID_INPUT: "Некорректные исходные данные прибора, показаний или тарифа.",
  METER_NOT_INSTALLED: "Прибор установлен после окончания периода.",
  NO_READING: "Нет показания за период.",
  READING_NOT_CONFIRMED: "Показание за период ожидает проверки.",
  READING_RETURNED: "Показание за период возвращено на исправление.",
  DUPLICATE_READING: "За период несколько действующих показаний.",
  NO_PREVIOUS_READING: "Нет подтверждённого показания за предыдущий период.",
  INVALID_ORDER: "Даты показаний противоречат порядку периодов.",
  NEGATIVE_CONSUMPTION: "Показание меньше предыдущего, а замена или обнуление прибора не оформлены.",
  NO_TARIFF: "Нет действующего тарифа на часть периода.",
  TARIFF_OVERLAP: "Сроки действия тарифов пересекаются.",
  TARIFF_UNIT_MISMATCH: "Единица тарифа не совпадает с единицей прибора.",
  NO_BOUNDARY_READING: "Тариф изменился внутри периода: нужно подтверждённое показание на дату смены тарифа.",
  METER_NOT_ASSIGNED: "Прибор не привязан к помещению.",
  SHARES_MISSING: "Для общего прибора не заданы доли помещений.",
  SHARES_INVALID: "Доли помещений заданы неверно.",
} as const

export type ChargeIssueCode = keyof typeof CHARGE_ISSUE_MESSAGES

export type ChargeIssue = {
  code: ChargeIssueCode
  message: string
  details?: Record<string, string | number | string[]>
}

export type PointRef =
  | { type: "INSTALLATION"; date: IsoDate; value: string }
  | { type: "READING"; id: string; kind: ReadingKind; period: Period; date: IsoDate; value: string }
  | { type: "EVENT"; id: string; kind: MeterEventKind; date: IsoDate; finalValue: string; initialValue: string }

/** Отрезок между соседними точками: показаниями, установкой или заменой прибора. */
export type ConsumptionSegment = {
  from: PointRef
  to: PointRef
  /** Разность показаний без коэффициента. */
  difference: string
  coefficient: string
  /** Расход с коэффициентом. */
  consumption: string
}

/** Часть расхода, оплаченная по одному тарифу. */
export type TariffLine = {
  tariffId: string
  tariffVersion: number
  unit: string
  price: string
  /** Сколько дней отрезков пришлось на тариф (для деления по дням). */
  days: number
  consumption: string
  amount: string
}

export type MeterConsumptionSuccess = {
  ok: true
  meterId: string
  period: Period
  /** Расход с коэффициентом, до 6 знаков. */
  consumption: string
  opening: PointRef
  closing: PointRef
  /** Использованные показания: начальное (если это показание), на границах тарифов, за период. */
  readingIds: string[]
  eventIds: string[]
  /** Периоды без показаний, расход которых вошёл в этот период (правило CARRY_OVER). */
  carriedOverPeriods: Period[]
  segments: ConsumptionSegment[]
  rules: BillingRules
}

export type MeterChargeSuccess = MeterConsumptionSuccess & {
  /** Начисление, до копеек. */
  amount: string
  /** Расход хотя бы одного отрезка поделён между тарифами пропорционально дням. */
  splitByDays: boolean
  lines: TariffLine[]
}

export type MeterChargeFailure = {
  ok: false
  meterId: string
  period: Period
  issue: ChargeIssue
}

export type MeterConsumptionResult = MeterConsumptionSuccess | MeterChargeFailure
export type MeterChargeResult = MeterChargeSuccess | MeterChargeFailure

class ChargeIssueError extends Error {
  constructor(readonly issue: ChargeIssue) {
    super(issue.message)
    this.name = "ChargeIssueError"
  }
}

function makeIssue(code: ChargeIssueCode, message?: string, details?: ChargeIssue["details"]): ChargeIssue {
  return details
    ? { code, message: message ?? CHARGE_ISSUE_MESSAGES[code], details }
    : { code, message: message ?? CHARGE_ISSUE_MESSAGES[code] }
}

function fail(code: ChargeIssueCode, message?: string, details?: ChargeIssue["details"]): never {
  throw new ChargeIssueError(makeIssue(code, message, details))
}

function parseNumber(value: DecimalInput, field: string): Rational {
  const parsed = Rational.tryParse(value)
  if (!parsed) fail("INVALID_INPUT", `Некорректное число в поле «${field}».`, { field })
  return parsed
}

function parseNonNegative(value: DecimalInput, field: string): Rational {
  const parsed = parseNumber(value, field)
  if (parsed.isNegative()) fail("INVALID_INPUT", `Отрицательное значение в поле «${field}».`, { field })
  return parsed
}

function parsePositive(value: DecimalInput, field: string): Rational {
  const parsed = parseNumber(value, field)
  if (!parsed.isPositive()) fail("INVALID_INPUT", `Значение в поле «${field}» должно быть больше нуля.`, { field })
  return parsed
}

function parseDate(value: string, field: string): IsoDate {
  if (!isIsoDate(value)) fail("INVALID_INPUT", `Некорректная дата в поле «${field}».`, { field })
  return value
}

function sameUnit(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase()
}

const RANK_INSTALLATION = 0
const RANK_EVENT = 1
const RANK_READING = 2

type Point = {
  date: IsoDate
  rank: number
  key: string
  valueIn: Rational
  valueOut: Rational
  coefficientBefore: Rational | null
  coefficientAfter: Rational | null
  ref: PointRef
}

function comparePoints(a: Point, b: Point): number {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1
  if (a.rank !== b.rank) return a.rank - b.rank
  return a.key < b.key ? -1 : a.key > b.key ? 1 : 0
}

type ParsedReading = CalcReading & { point: Point }

function readingPoint(reading: CalcReading): ParsedReading {
  if (reading.kind !== "REGULAR" && reading.kind !== "BOUNDARY") {
    fail("INVALID_INPUT", "Неизвестный вид показания.", { readingId: reading.id })
  }
  if (!isPeriod(reading.period)) fail("INVALID_INPUT", "Некорректный период показания.", { readingId: reading.id })
  const date = parseDate(reading.readAt, "readAt")
  const value = parseNonNegative(reading.value, "value")
  return {
    ...reading,
    point: {
      date,
      rank: RANK_READING,
      key: reading.id,
      valueIn: value,
      valueOut: value,
      coefficientBefore: null,
      coefficientAfter: null,
      ref: { type: "READING", id: reading.id, kind: reading.kind, period: reading.period, date, value: value.toString() },
    },
  }
}

function eventPoint(event: CalcEvent): Point {
  const date = parseDate(event.occurredAt, "occurredAt")
  const finalValue = parseNonNegative(event.finalValue, "finalValue")
  const initialValue = parseNonNegative(event.initialValue, "initialValue")
  const hasAfter = event.coefficientAfter !== undefined && event.coefficientAfter !== null
  const hasBefore = event.coefficientBefore !== undefined && event.coefficientBefore !== null
  if (hasAfter !== hasBefore) {
    fail("INVALID_INPUT", "У события замены задан только один из коэффициентов «до» и «после».", { eventId: event.id })
  }
  return {
    date,
    rank: RANK_EVENT,
    key: event.id,
    valueIn: finalValue,
    valueOut: initialValue,
    coefficientBefore: hasBefore ? parsePositive(event.coefficientBefore as DecimalInput, "coefficientBefore") : null,
    coefficientAfter: hasAfter ? parsePositive(event.coefficientAfter as DecimalInput, "coefficientAfter") : null,
    ref: {
      type: "EVENT",
      id: event.id,
      kind: event.kind,
      date,
      finalValue: finalValue.toString(),
      initialValue: initialValue.toString(),
    },
  }
}

type ParsedTariff = {
  id: string
  version: number
  unit: string
  price: Rational
  validFrom: IsoDate
  /** Первый день действия и первый день после окончания (исключающая граница). */
  fromDay: number
  toDay: number
}

function parseTariff(tariff: CalcTariff): ParsedTariff {
  const validFrom = parseDate(tariff.validFrom, "validFrom")
  const validTo = tariff.validTo === null ? null : parseDate(tariff.validTo, "validTo")
  if (validTo !== null && validTo < validFrom) {
    fail("INVALID_INPUT", "Тариф заканчивается раньше, чем начинается.", { tariffId: tariff.id })
  }
  return {
    id: tariff.id,
    version: tariff.version,
    unit: tariff.unit,
    price: parseNonNegative(tariff.price, "price"),
    validFrom,
    fromDay: dayNumber(validFrom),
    toDay: validTo === null ? Number.POSITIVE_INFINITY : dayNumber(validTo) + 1,
  }
}

type PricedPiece = { tariff: ParsedTariff; days: number; consumption: Rational }

function priceSegment(
  from: IsoDate,
  to: IsoDate,
  consumption: Rational,
  tariffs: ParsedTariff[],
  rules: BillingRules,
): { pieces: PricedPiece[]; split: boolean } {
  const fromDay = dayNumber(from)
  const toDay = dayNumber(to)

  if (toDay === fromDay) {
    const tariff = tariffs.find((item) => item.fromDay <= fromDay && fromDay < item.toDay)
    if (!tariff) fail("NO_TARIFF", `Нет действующего тарифа на ${formatDateRu(from)}.`, { date: from })
    return { pieces: [{ tariff, days: 0, consumption }], split: false }
  }

  const covered: Array<{ tariff: ParsedTariff; start: number; days: number }> = []
  let cursor = fromDay
  for (const tariff of tariffs) {
    if (tariff.toDay <= cursor || tariff.fromDay >= toDay) continue
    if (tariff.fromDay > cursor) break
    const end = Math.min(tariff.toDay, toDay)
    covered.push({ tariff, start: cursor, days: end - cursor })
    cursor = end
    if (cursor >= toDay) break
  }
  if (cursor < toDay) {
    const gap = fromDayNumber(cursor)
    fail("NO_TARIFF", `Нет действующего тарифа на ${formatDateRu(gap)}.`, { date: gap })
  }

  if (covered.length === 1) {
    return { pieces: [{ tariff: covered[0].tariff, days: covered[0].days, consumption }], split: false }
  }

  if (rules.tariffSplit === "BOUNDARY_ONLY") {
    const change = fromDayNumber(covered[1].start)
    fail(
      "NO_BOUNDARY_READING",
      `Тариф изменился ${formatDateRu(change)}: нужно подтверждённое показание на эту дату.`,
      { date: change },
    )
  }

  const totalDays = toDay - fromDay
  return {
    pieces: covered.map((part) => ({
      tariff: part.tariff,
      days: part.days,
      consumption: consumption.mul(part.days).div(totalDays),
    })),
    split: true,
  }
}

function formatQuantity(value: Rational): string {
  return value.round(CONSUMPTION_SCALE).toString()
}

function resolveRules(rules: Partial<BillingRules> | undefined): BillingRules {
  const resolved = { ...DEFAULT_BILLING_RULES, ...rules }
  if (resolved.tariffSplit !== "PROPORTIONAL_DAYS" && resolved.tariffSplit !== "BOUNDARY_ONLY") {
    fail("INVALID_INPUT", "Неизвестное правило смены тарифа.", { field: "tariffSplit" })
  }
  if (resolved.priceBasis !== "GROSS" && resolved.priceBasis !== "NET") {
    fail("INVALID_INPUT", "Неизвестная база цены тарифа.", { field: "priceBasis" })
  }
  if (resolved.missingPeriod !== "CARRY_OVER" && resolved.missingPeriod !== "REQUIRE_PREVIOUS") {
    fail("INVALID_INPUT", "Неизвестное правило пропуска периода.", { field: "missingPeriod" })
  }
  return resolved
}

type ComputedSegment = { from: Point; to: Point; difference: Rational; coefficient: Rational; consumption: Rational }

type ComputedConsumption = {
  rules: BillingRules
  opening: Point
  closing: Point
  chain: Point[]
  segments: ComputedSegment[]
  total: Rational
  carriedOverPeriods: Period[]
}

function computeConsumption(input: MeterConsumptionInput): ComputedConsumption {
  const { meter, period } = input
  const rules = resolveRules(input.rules)
  if (!isPeriod(period)) fail("INVALID_INPUT", "Некорректный расчётный период.", { field: "period" })

  const installedAt = parseDate(meter.installedAt, "installedAt")
  const initialValue = parseNonNegative(meter.initialValue, "initialValue")
  const currentCoefficient = parsePositive(meter.coefficient, "coefficient")
  const startDay = meter.periodStartDay ?? 1
  if (installedAt >= cycleEnd(period, startDay)) {
    fail("METER_NOT_INSTALLED", `Прибор установлен ${formatDateRu(installedAt)}, после окончания периода.`)
  }

  const readings = input.readings.map(readingPoint)
  const events = input.events.map(eventPoint)

  // Показание за период — конец расчёта.
  const regular = readings.filter((reading) => reading.kind === "REGULAR" && reading.period === period)
  if (regular.length > 1) {
    fail("DUPLICATE_READING", undefined, { readingIds: regular.map((reading) => reading.id) })
  }
  if (regular.length === 0) fail("NO_READING", `Нет показания за ${formatPeriodRu(period)}.`)
  const current = regular[0]
  if (current.status === "SUBMITTED") {
    fail("READING_NOT_CONFIRMED", `Показание за ${formatPeriodRu(period)} ожидает проверки.`, { readingId: current.id })
  }
  if (current.status === "RETURNED") {
    fail("READING_RETURNED", `Показание за ${formatPeriodRu(period)} возвращено на исправление.`, {
      readingId: current.id,
    })
  }
  if (current.status !== "CONFIRMED") fail("INVALID_INPUT", "Неизвестный статус показания.", { readingId: current.id })
  const closing = current.point

  // Начало расчёта — последнее подтверждённое показание прошлых периодов или установка прибора.
  const installation: Point = {
    date: installedAt,
    rank: RANK_INSTALLATION,
    key: "",
    valueIn: initialValue,
    valueOut: initialValue,
    coefficientBefore: null,
    coefficientAfter: null,
    ref: { type: "INSTALLATION", date: installedAt, value: initialValue.toString() },
  }
  const confirmedBefore = readings.filter(
    (reading) => reading.kind === "REGULAR" && reading.status === "CONFIRMED" && reading.period < period,
  )
  const latestPeriod = confirmedBefore.reduce<Period | null>(
    (latest, reading) => (latest === null || reading.period > latest ? reading.period : latest),
    null,
  )
  const latest = confirmedBefore.filter((reading) => reading.period === latestPeriod)
  if (latest.length > 1) {
    fail("DUPLICATE_READING", `За ${formatPeriodRu(latestPeriod ?? "")} несколько действующих показаний.`, {
      readingIds: latest.map((reading) => reading.id),
    })
  }
  const opening = latest.length === 1 && comparePoints(latest[0].point, installation) > 0 ? latest[0].point : installation

  if (comparePoints(closing, opening) <= 0) {
    fail(
      "INVALID_ORDER",
      `Показание за ${formatPeriodRu(period)} снято ${formatDateRu(closing.date)}, не позже предыдущего (${formatDateRu(opening.date)}).`,
    )
  }
  const strayRegular = readings.find(
    (reading) =>
      reading.kind === "REGULAR" &&
      reading.status === "CONFIRMED" &&
      reading.point !== opening &&
      reading.point !== closing &&
      comparePoints(reading.point, opening) > 0 &&
      comparePoints(reading.point, closing) < 0,
  )
  if (strayRegular) {
    fail(
      "INVALID_ORDER",
      `Показание за ${formatPeriodRu(strayRegular.period)} снято ${formatDateRu(strayRegular.readAt)} — между показаниями другого периода.`,
      { readingId: strayRegular.id },
    )
  }

  const startPeriod = opening.ref.type === "READING" ? opening.ref.period : null
  const carriedOverPeriods =
    startPeriod !== null
      ? periodsBetween(startPeriod, period)
      : cyclePeriodOf(installedAt, startDay) < period
        ? [cyclePeriodOf(installedAt, startDay), ...periodsBetween(cyclePeriodOf(installedAt, startDay), period)]
        : []
  if (rules.missingPeriod === "REQUIRE_PREVIOUS" && carriedOverPeriods.length > 0) {
    fail(
      "NO_PREVIOUS_READING",
      `Нет подтверждённого показания за ${formatPeriodRu(previousPeriod(period))}.`,
      { missingPeriods: carriedOverPeriods },
    )
  }

  // Точки внутри: подтверждённые показания на границах тарифов и события замены.
  const inner = [
    ...readings
      .filter((reading) => reading.kind === "BOUNDARY" && reading.status === "CONFIRMED")
      .map((reading) => reading.point),
    ...events,
  ]
    .filter((point) => comparePoints(point, opening) > 0 && comparePoints(point, closing) < 0)
    .sort(comparePoints)
  const chain = [opening, ...inner, closing]

  // Коэффициент на начале расчёта: «до» первого последующего события, меняющего коэффициент.
  const nextChange = events
    .filter((event) => event.coefficientAfter !== null && comparePoints(event, opening) > 0)
    .sort(comparePoints)[0]
  let coefficient = nextChange?.coefficientBefore ?? currentCoefficient

  const segments: ComputedSegment[] = []
  let total = Rational.ZERO
  for (let index = 0; index < chain.length - 1; index += 1) {
    const from = chain[index]
    const to = chain[index + 1]
    const difference = to.valueIn.sub(from.valueOut)
    if (difference.isNegative()) {
      fail(
        "NEGATIVE_CONSUMPTION",
        `Показание ${to.valueIn.toString()} на ${formatDateRu(to.date)} меньше предыдущего ${from.valueOut.toString()} на ${formatDateRu(from.date)}; замена или обнуление прибора не оформлены.`,
        { from: from.date, to: to.date },
      )
    }
    const consumption = difference.mul(coefficient)
    segments.push({ from, to, difference, coefficient, consumption })
    total = total.add(consumption)
    if (to.coefficientAfter) coefficient = to.coefficientAfter
  }

  return { rules, opening, closing, chain, segments, total, carriedOverPeriods }
}

function consumptionResult(input: MeterConsumptionInput, computed: ComputedConsumption): MeterConsumptionSuccess {
  const { chain } = computed
  return {
    ok: true,
    meterId: input.meter.id,
    period: input.period,
    consumption: formatQuantity(computed.total),
    opening: computed.opening.ref,
    closing: computed.closing.ref,
    readingIds: chain.flatMap((point) => (point.ref.type === "READING" ? [point.ref.id] : [])),
    eventIds: chain.flatMap((point) => (point.ref.type === "EVENT" ? [point.ref.id] : [])),
    carriedOverPeriods: computed.carriedOverPeriods,
    segments: computed.segments.map((segment) => ({
      from: segment.from.ref,
      to: segment.to.ref,
      difference: segment.difference.toString(),
      coefficient: segment.coefficient.toString(),
      consumption: formatQuantity(segment.consumption),
    })),
    rules: computed.rules,
  }
}
/** Расход по прибору за период без тарифов — для проверки показаний и выгрузки расхода. */
export function calculateMeterConsumption(input: MeterConsumptionInput): MeterConsumptionResult {
  try {
    return consumptionResult(input, computeConsumption(input))
  } catch (error) {
    if (error instanceof ChargeIssueError) {
      return { ok: false, meterId: input.meter.id, period: input.period, issue: error.issue }
    }
    throw error
  }
}

function computeMeterCharge(input: MeterChargeInput): MeterChargeSuccess {
  const computed = computeConsumption(input)
  const { rules, opening, closing } = computed
  const tariffs = input.tariffs.map(parseTariff).sort((a, b) => a.fromDay - b.fromDay || a.toDay - b.toDay)

  const relevantTariffs = tariffs.filter(
    (tariff) => tariff.fromDay <= dayNumber(closing.date) && tariff.toDay > dayNumber(opening.date),
  )
  let reachedDay = Number.NEGATIVE_INFINITY
  for (const tariff of relevantTariffs) {
    if (tariff.fromDay < reachedDay) {
      fail("TARIFF_OVERLAP", `Тариф с ${formatDateRu(tariff.validFrom)} пересекается с предыдущим тарифом.`, {
        tariffId: tariff.id,
      })
    }
    reachedDay = Math.max(reachedDay, tariff.toDay)
  }

  const pieces: PricedPiece[] = []
  let splitByDays = false
  for (const segment of computed.segments) {
    const priced = priceSegment(segment.from.date, segment.to.date, segment.consumption, relevantTariffs, rules)
    pieces.push(...priced.pieces)
    splitByDays = splitByDays || priced.split
  }

  const unit = input.meter.unit
  const grouped = new Map<string, { tariff: ParsedTariff; days: number; consumption: Rational }>()
  for (const piece of pieces) {
    if (!sameUnit(piece.tariff.unit, unit)) {
      fail(
        "TARIFF_UNIT_MISMATCH",
        `Тариф задан в «${piece.tariff.unit}», а прибор учитывает «${unit}».`,
        { tariffId: piece.tariff.id },
      )
    }
    const line = grouped.get(piece.tariff.id) ?? { tariff: piece.tariff, days: 0, consumption: Rational.ZERO }
    line.days += piece.days
    line.consumption = line.consumption.add(piece.consumption)
    grouped.set(piece.tariff.id, line)
  }
  const groups = [...grouped.values()]

  const exactAmounts = groups.map((group) => group.consumption.mul(group.tariff.price))
  const totalAmount = Rational.sum(exactAmounts)
  const amount = totalAmount.round(MONEY_SCALE)
  const lineAmounts = totalAmount.isZero()
    ? groups.map(() => Rational.ZERO)
    : allocate(amount, exactAmounts, MONEY_SCALE)
  const lineConsumptions = computed.total.isZero()
    ? groups.map(() => Rational.ZERO)
    : allocate(computed.total, groups.map((group) => group.consumption), CONSUMPTION_SCALE)

  return {
    ...consumptionResult(input, computed),
    amount: amount.toFixed(MONEY_SCALE),
    splitByDays,
    lines: groups.map((group, index) => ({
      tariffId: group.tariff.id,
      tariffVersion: group.tariff.version,
      unit: group.tariff.unit,
      price: group.tariff.price.toString(),
      days: group.days,
      consumption: formatQuantity(lineConsumptions[index]),
      amount: lineAmounts[index].toFixed(MONEY_SCALE),
    })),
  }
}

/** Расход и начисление по прибору за период либо причина, почему расчёт невозможен. */
export function calculateMeterCharge(input: MeterChargeInput): MeterChargeResult {
  try {
    return computeMeterCharge(input)
  } catch (error) {
    if (error instanceof ChargeIssueError) {
      return { ok: false, meterId: input.meter.id, period: input.period, issue: error.issue }
    }
    throw error
  }
}

export type ShareInput = { premiseId: string; percent: DecimalInput; isArchived?: boolean }

export type PremiseChargeLine = {
  premiseId: string
  percent: string
  consumption: string
  amount: string
}

export const SHARE_PERCENT_SCALE = 4

/** Проверка долей общего прибора: помещения без повторов, доли > 0, сумма ровно 100% (ТЗ 3.5.4). */
export function validateShares(shares: ShareInput[]): ChargeIssue | null {
  if (shares.length === 0) return makeIssue("SHARES_MISSING")
  const seen = new Set<string>()
  let sum = Rational.ZERO
  for (const share of shares) {
    if (!share.premiseId) return makeIssue("SHARES_INVALID", "Для доли не указано помещение.")
    if (share.isArchived) {
      return makeIssue("SHARES_INVALID", "В долях общего прибора указано архивное помещение.", {
        premiseId: share.premiseId,
      })
    }
    if (seen.has(share.premiseId)) {
      return makeIssue("SHARES_INVALID", "Помещение указано в долях дважды.", { premiseId: share.premiseId })
    }
    seen.add(share.premiseId)
    const percent = Rational.tryParse(share.percent)
    if (!percent || !percent.isPositive() || percent.gt(Rational.HUNDRED)) {
      return makeIssue("SHARES_INVALID", "Доля помещения должна быть больше 0 и не больше 100%.", {
        premiseId: share.premiseId,
      })
    }
    const places = percent.decimalPlaces()
    if (places === null || places > SHARE_PERCENT_SCALE) {
      return makeIssue("SHARES_INVALID", "Доля задаётся с точностью не более 4 знаков после запятой.", {
        premiseId: share.premiseId,
      })
    }
    sum = sum.add(percent)
  }
  if (!sum.eq(Rational.HUNDRED)) {
    return makeIssue("SHARES_INVALID", `Сумма долей ${sum.toString()}% вместо 100%.`, { sum: sum.toString() })
  }
  return null
}

/**
 * Начисление по прибору — на помещения: индивидуальный прибор целиком на своё помещение,
 * общий — по долям; суммы и расход частей в точности складываются в итог прибора.
 */
export function distributeToPremises(
  charge: MeterChargeSuccess,
  target: { premiseId: string | null; isShared: boolean; shares?: ShareInput[] },
): { ok: true; lines: PremiseChargeLine[] } | { ok: false; issue: ChargeIssue } {
  if (!target.isShared) {
    if (!target.premiseId) return { ok: false, issue: makeIssue("METER_NOT_ASSIGNED") }
    return {
      ok: true,
      lines: [{ premiseId: target.premiseId, percent: "100", consumption: charge.consumption, amount: charge.amount }],
    }
  }

  const shares = target.shares ?? []
  const issue = validateShares(shares)
  if (issue) return { ok: false, issue }
  const percents = shares.map((share) => Rational.parse(share.percent))
  const amounts = allocate(charge.amount, percents, MONEY_SCALE)
  const consumption = Rational.parse(charge.consumption)
  const quantities = consumption.isZero()
    ? percents.map(() => Rational.ZERO)
    : allocate(consumption, percents, CONSUMPTION_SCALE)
  return {
    ok: true,
    lines: shares.map((share, index) => ({
      premiseId: share.premiseId,
      percent: percents[index].toString(),
      consumption: quantities[index].toString(),
      amount: amounts[index].toFixed(MONEY_SCALE),
    })),
  }
}
