/**
 * Проверки показаний и событий замены прибора (ТЗ 3.5.2) — чистые функции.
 *
 * Обязательные поля, повтор записи за период, показание меньше предыдущего, дата
 * снятия вне периода, будущая дата, показание до установки прибора. Сравнение идёт
 * по фактическим датам с учётом оформленных замен и обнулений: после замены
 * следующее показание сравнивается с начальным показанием нового прибора.
 */

import { Rational, type DecimalInput } from "./decimal"
import type { MeterEventKind, ReadingKind, ReadingStatus } from "./calc"
import {
  addDays,
  formatDateRu,
  formatPeriodRu,
  isIsoDate,
  cycleEnd,
  cyclePeriodOf,
  cycleStart,
  isPeriod,
  type IsoDate,
  type Period,
} from "./period"

/** Показания и начальные значения: Decimal(18, 4). */
export const READING_SCALE = 4
export const READING_MAX_INTEGER_DIGITS = 14
/** Коэффициент прибора: Decimal(12, 4). */
export const COEFFICIENT_SCALE = 4
export const COEFFICIENT_MAX_INTEGER_DIGITS = 8
/** Показание за месяц можно снять до 10-го числа следующего месяца включительно. */
export const READING_GRACE_DAYS = 10

export const READING_STATUS_LABELS: Record<ReadingStatus, string> = {
  SUBMITTED: "на проверке",
  CONFIRMED: "подтверждено",
  RETURNED: "возвращено на исправление",
}

export type ReadingCheckCode =
  | "INVALID_VALUE"
  | "INVALID_DATE"
  | "INVALID_PERIOD"
  | "INVALID_COEFFICIENT"
  | "COEFFICIENT_ON_RESET"
  | "PHOTO_REQUIRED"
  | "METER_ARCHIVED"
  | "BEFORE_INSTALLATION"
  | "FUTURE_DATE"
  | "DATE_OUTSIDE_PERIOD"
  | "DUPLICATE_PERIOD"
  | "DUPLICATE_DATE"
  | "DUPLICATE_EVENT"
  | "SAME_DAY_AS_EVENT"
  | "ORDER_CONFLICT"
  | "LESS_THAN_PREVIOUS"
  | "GREATER_THAN_NEXT"
  | "FINAL_LESS_THAN_PREVIOUS"
  | "INITIAL_GREATER_THAN_NEXT"

export type CheckFailure = {
  ok: false
  code: ReadingCheckCode
  message: string
  details?: Record<string, string>
}

function failure(code: ReadingCheckCode, message: string, details?: Record<string, string>): CheckFailure {
  return details ? { ok: false, code, message, details } : { ok: false, code, message }
}

export type MeterState = {
  installedAt: IsoDate
  initialValue: DecimalInput
  isArchived: boolean
  /** День начала расчётного периода (1 — календарный месяц). */
  periodStartDay?: number
}

/** Действующая версия показания прибора. */
export type ExistingReading = {
  id: string
  kind: ReadingKind
  period: Period
  readAt: IsoDate
  value: DecimalInput
  status: ReadingStatus
}

/** Действующее (не отменённое) событие замены или обнуления. */
export type ExistingEvent = {
  id: string
  occurredAt: IsoDate
  finalValue: DecimalInput
  initialValue: DecimalInput
}

/** Неотрицательное число с ограничением знаков; null — если не подходит. */
export function parseMeasurement(
  raw: DecimalInput,
  limits: { scale: number; maxIntegerDigits: number } = {
    scale: READING_SCALE,
    maxIntegerDigits: READING_MAX_INTEGER_DIGITS,
  },
): Rational | null {
  const value = Rational.tryParse(raw)
  if (!value || value.isNegative()) return null
  const places = value.decimalPlaces()
  if (places === null || places > limits.scale) return null
  if (value.floor().toString().length > limits.maxIntegerDigits) return null
  return value
}

export function parseCoefficient(raw: DecimalInput): Rational | null {
  const value = parseMeasurement(raw, { scale: COEFFICIENT_SCALE, maxIntegerDigits: COEFFICIENT_MAX_INTEGER_DIGITS })
  return value && value.isPositive() ? value : null
}

/** Ключ действующей версии: за период — `<прибор>:<YYYY-MM>`, на границе тарифов — `<прибор>:B:<дата>`. */
export function readingSlotKey(meterId: string, kind: ReadingKind, period: Period, readAt: IsoDate): string {
  return kind === "REGULAR" ? `${meterId}:${period}` : `${meterId}:B:${readAt}`
}

const RANK_INSTALLATION = 0
const RANK_EVENT = 1
const RANK_READING = 2

type TimelinePoint = { date: IsoDate; rank: number; valueIn: Rational; valueOut: Rational }

function timeline(meter: MeterState, readings: ExistingReading[], events: ExistingEvent[]): TimelinePoint[] {
  const initialValue = Rational.parse(meter.initialValue)
  const points: TimelinePoint[] = [
    { date: meter.installedAt, rank: RANK_INSTALLATION, valueIn: initialValue, valueOut: initialValue },
  ]
  for (const event of events) {
    points.push({
      date: event.occurredAt,
      rank: RANK_EVENT,
      valueIn: Rational.parse(event.finalValue),
      valueOut: Rational.parse(event.initialValue),
    })
  }
  for (const reading of readings) {
    if (reading.status === "RETURNED") continue
    const value = Rational.parse(reading.value)
    points.push({ date: reading.readAt, rank: RANK_READING, valueIn: value, valueOut: value })
  }
  return points
}

function compare(a: { date: IsoDate; rank: number }, b: { date: IsoDate; rank: number }): number {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1
  return a.rank - b.rank
}

function neighbours(points: TimelinePoint[], at: { date: IsoDate; rank: number }) {
  let previous: TimelinePoint | null = null
  let next: TimelinePoint | null = null
  for (const point of points) {
    const order = compare(point, at)
    if (order < 0 && (!previous || compare(point, previous) >= 0)) previous = point
    if (order > 0 && (!next || compare(point, next) < 0)) next = point
  }
  return { previous, next }
}

export type ReadingDraft = {
  kind: ReadingKind
  /** Для показания за период; у показания на границе тарифов период — месяц даты снятия. */
  period?: string | null
  readAt: string
  value: DecimalInput
  photoFileId?: string | null
}

export type ReadingCheckSuccess = {
  ok: true
  kind: ReadingKind
  period: Period
  readAt: IsoDate
  value: Rational
}

/** Проверка нового показания или исправления (replacingId — исправляемая версия). */
export function checkReading(input: {
  draft: ReadingDraft
  meter: MeterState
  readings: ExistingReading[]
  events: ExistingEvent[]
  today: IsoDate
  requirePhoto: boolean
  replacingId?: string | null
}): ReadingCheckSuccess | CheckFailure {
  const { draft, meter, today } = input
  const value = parseMeasurement(draft.value)
  if (!value) {
    return failure("INVALID_VALUE", "Показание — число не меньше 0, не более 4 знаков после запятой.")
  }
  if (!isIsoDate(draft.readAt)) return failure("INVALID_DATE", "Укажите дату снятия показания.")
  const readAt = draft.readAt
  if (draft.kind !== "REGULAR" && draft.kind !== "BOUNDARY") {
    return failure("INVALID_PERIOD", "Неизвестный вид показания.")
  }
  const startDay = meter.periodStartDay ?? 1
  const period = draft.kind === "REGULAR" ? draft.period : cyclePeriodOf(readAt, startDay)
  if (!isPeriod(period)) return failure("INVALID_PERIOD", "Укажите период показания в формате ГГГГ-ММ.")

  if (meter.isArchived) return failure("METER_ARCHIVED", "Прибор выведен из учёта, показания не принимаются.")
  if (readAt > today) return failure("FUTURE_DATE", "Дата снятия показания не может быть в будущем.")
  if (readAt < meter.installedAt) {
    return failure(
      "BEFORE_INSTALLATION",
      `Прибор установлен ${formatDateRu(meter.installedAt)}, показание не может быть раньше.`,
    )
  }
  if (draft.kind === "REGULAR") {
    const firstDay = cycleStart(period, startDay)
    const lastDay = addDays(cycleEnd(period, startDay), READING_GRACE_DAYS - 1)
    if (readAt < firstDay || readAt > lastDay) {
      return failure(
        "DATE_OUTSIDE_PERIOD",
        `Показание за ${formatPeriodRu(period)} снимается с ${formatDateRu(firstDay)} по ${formatDateRu(lastDay)}.`,
      )
    }
  }
  if (input.requirePhoto && !draft.photoFileId) {
    return failure("PHOTO_REQUIRED", "Приложите фотографию прибора с показанием.")
  }

  const others = input.readings.filter((reading) => reading.id !== input.replacingId)
  if (draft.kind === "REGULAR") {
    const duplicate = others.find((reading) => reading.kind === "REGULAR" && reading.period === period)
    if (duplicate) {
      return failure(
        "DUPLICATE_PERIOD",
        `За ${formatPeriodRu(period)} уже есть показание (${READING_STATUS_LABELS[duplicate.status]}). Исправьте его вместо нового.`,
        { readingId: duplicate.id, status: duplicate.status },
      )
    }
  }
  const sameDate = others.find((reading) => reading.status !== "RETURNED" && reading.readAt === readAt)
  if (sameDate) {
    return failure("DUPLICATE_DATE", `На ${formatDateRu(readAt)} уже есть показание этого прибора.`, {
      readingId: sameDate.id,
    })
  }
  if (input.events.some((event) => event.occurredAt === readAt)) {
    return failure(
      "SAME_DAY_AS_EVENT",
      `${formatDateRu(readAt)} оформлена замена прибора: показание старого прибора указано в замене как конечное, показание нового внесите следующей датой.`,
    )
  }
  if (draft.kind === "REGULAR") {
    const conflict = others.find(
      (reading) =>
        reading.kind === "REGULAR" &&
        ((reading.period < period && reading.readAt >= readAt) || (reading.period > period && reading.readAt <= readAt)),
    )
    if (conflict) {
      return failure(
        "ORDER_CONFLICT",
        `Дата снятия противоречит показанию за ${formatPeriodRu(conflict.period)} от ${formatDateRu(conflict.readAt)}.`,
        { readingId: conflict.id },
      )
    }
  }

  const { previous, next } = neighbours(timeline(meter, others, input.events), { date: readAt, rank: RANK_READING })
  if (previous && value.lt(previous.valueOut)) {
    return failure(
      "LESS_THAN_PREVIOUS",
      `Показание ${value.toString()} меньше предыдущего ${previous.valueOut.toString()} от ${formatDateRu(previous.date)}. Если прибор заменён или обнулён, сначала оформите замену.`,
      { previousValue: previous.valueOut.toString(), previousDate: previous.date },
    )
  }
  if (next && value.gt(next.valueIn)) {
    return failure(
      "GREATER_THAN_NEXT",
      `Показание ${value.toString()} больше следующего ${next.valueIn.toString()} от ${formatDateRu(next.date)}.`,
      { nextValue: next.valueIn.toString(), nextDate: next.date },
    )
  }

  return { ok: true, kind: draft.kind, period, readAt, value }
}

export type MeterEventDraft = {
  kind: MeterEventKind
  occurredAt: string
  finalValue: DecimalInput
  initialValue: DecimalInput
  coefficientAfter?: DecimalInput | null
}

export type MeterEventCheckSuccess = {
  ok: true
  occurredAt: IsoDate
  finalValue: Rational
  initialValue: Rational
  coefficientAfter: Rational | null
}

/** Проверка события замены или обнуления: конечное и начальное показания согласованы с соседними. */
export function checkMeterEvent(input: {
  draft: MeterEventDraft
  meter: MeterState
  readings: ExistingReading[]
  events: ExistingEvent[]
  today: IsoDate
}): MeterEventCheckSuccess | CheckFailure {
  const { draft, meter, today } = input
  if (draft.kind !== "REPLACEMENT" && draft.kind !== "RESET") {
    return failure("INVALID_VALUE", "Неизвестный вид события.")
  }
  const finalValue = parseMeasurement(draft.finalValue)
  const initialValue = parseMeasurement(draft.initialValue)
  if (!finalValue || !initialValue) {
    return failure("INVALID_VALUE", "Конечное и начальное показания — числа не меньше 0, не более 4 знаков после запятой.")
  }
  if (!isIsoDate(draft.occurredAt)) return failure("INVALID_DATE", "Укажите дату замены или обнуления.")
  const occurredAt = draft.occurredAt
  let coefficientAfter: Rational | null = null
  if (draft.coefficientAfter !== undefined && draft.coefficientAfter !== null && draft.coefficientAfter !== "") {
    if (draft.kind === "RESET") {
      return failure("COEFFICIENT_ON_RESET", "Коэффициент меняется только при замене прибора.")
    }
    coefficientAfter = parseCoefficient(draft.coefficientAfter)
    if (!coefficientAfter) {
      return failure("INVALID_COEFFICIENT", "Коэффициент — число больше 0, не более 4 знаков после запятой.")
    }
  }

  if (meter.isArchived) return failure("METER_ARCHIVED", "Прибор выведен из учёта.")
  if (occurredAt > today) return failure("FUTURE_DATE", "Дата замены не может быть в будущем.")
  if (occurredAt < meter.installedAt) {
    return failure(
      "BEFORE_INSTALLATION",
      `Прибор установлен ${formatDateRu(meter.installedAt)}, замена не может быть раньше.`,
    )
  }
  if (input.events.some((event) => event.occurredAt === occurredAt)) {
    return failure("DUPLICATE_EVENT", `На ${formatDateRu(occurredAt)} замена или обнуление уже оформлены.`)
  }
  const sameDay = input.readings.find((reading) => reading.status !== "RETURNED" && reading.readAt === occurredAt)
  if (sameDay) {
    return failure(
      "SAME_DAY_AS_EVENT",
      `На ${formatDateRu(occurredAt)} уже внесено показание: укажите его в замене как конечное или выберите дату замены.`,
      { readingId: sameDay.id },
    )
  }

  const { previous, next } = neighbours(timeline(meter, input.readings, input.events), {
    date: occurredAt,
    rank: RANK_EVENT,
  })
  if (previous && finalValue.lt(previous.valueOut)) {
    return failure(
      "FINAL_LESS_THAN_PREVIOUS",
      `Конечное показание ${finalValue.toString()} меньше предыдущего ${previous.valueOut.toString()} от ${formatDateRu(previous.date)}.`,
      { previousValue: previous.valueOut.toString(), previousDate: previous.date },
    )
  }
  if (next && next.valueIn.lt(initialValue)) {
    return failure(
      "INITIAL_GREATER_THAN_NEXT",
      `Начальное показание ${initialValue.toString()} больше следующего показания ${next.valueIn.toString()} от ${formatDateRu(next.date)}.`,
      { nextValue: next.valueIn.toString(), nextDate: next.date },
    )
  }

  return { ok: true, occurredAt, finalValue, initialValue, coefficientAfter }
}

export type ReadingReviewAction = "CONFIRM" | "RETURN" | "CORRECT"

/** Подтвердить или вернуть можно только показание на проверке; исправить — любую действующую версию. */
export function canReviewReading(status: ReadingStatus, action: ReadingReviewAction): boolean {
  if (action === "CORRECT") return true
  return status === "SUBMITTED"
}
