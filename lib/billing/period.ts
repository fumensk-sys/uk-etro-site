/**
 * Календарные даты и расчётные периоды учёта показаний (ТЗ 3.5).
 *
 * Дата без времени — строка YYYY-MM-DD (в БД `@db.Date`, Prisma отдаёт полночь UTC).
 * Расчётный период — календарный месяц YYYY-MM. Часовой пояс заказчика нужен только
 * для «сегодня»: показание нельзя внести будущей датой.
 */

export type IsoDate = string
export type Period = string

export const CUSTOMER_TIME_ZONE = "Asia/Novosibirsk"

const DAY_MS = 86_400_000
const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/
const PERIOD_PATTERN = /^(\d{4})-(\d{2})$/

function pad(value: number, length = 2): string {
  return String(value).padStart(length, "0")
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

function isSupportedYear(year: number): boolean {
  return year >= 1900 && year <= 2999
}

export function isIsoDate(value: unknown): value is IsoDate {
  if (typeof value !== "string") return false
  const match = ISO_DATE_PATTERN.exec(value)
  if (!match) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  return isSupportedYear(year) && month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month)
}

export function isPeriod(value: unknown): value is Period {
  if (typeof value !== "string") return false
  const match = PERIOD_PATTERN.exec(value)
  if (!match) return false
  const month = Number(match[2])
  return isSupportedYear(Number(match[1])) && month >= 1 && month <= 12
}

function assertIsoDate(value: string): void {
  if (!isIsoDate(value)) throw new RangeError(`Некорректная дата: «${value}»`)
}

function assertPeriod(value: string): void {
  if (!isPeriod(value)) throw new RangeError(`Некорректный период: «${value}»`)
}

/** Номер дня от 1970-01-01. */
export function dayNumber(date: IsoDate): number {
  assertIsoDate(date)
  return Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10))) / DAY_MS
}

export function fromDayNumber(day: number): IsoDate {
  const value = new Date(day * DAY_MS)
  return `${pad(value.getUTCFullYear(), 4)}-${pad(value.getUTCMonth() + 1)}-${pad(value.getUTCDate())}`
}

export function addDays(date: IsoDate, days: number): IsoDate {
  return fromDayNumber(dayNumber(date) + days)
}

/** Число дней от from до to (to − from). */
export function daysBetween(from: IsoDate, to: IsoDate): number {
  return dayNumber(to) - dayNumber(from)
}

export function periodOf(date: IsoDate): Period {
  assertIsoDate(date)
  return date.slice(0, 7)
}

export function nextPeriod(period: Period): Period {
  assertPeriod(period)
  const year = Number(period.slice(0, 4))
  const month = Number(period.slice(5, 7))
  return month === 12 ? `${pad(year + 1, 4)}-01` : `${pad(year, 4)}-${pad(month + 1)}`
}

export function previousPeriod(period: Period): Period {
  assertPeriod(period)
  const year = Number(period.slice(0, 4))
  const month = Number(period.slice(5, 7))
  return month === 1 ? `${pad(year - 1, 4)}-12` : `${pad(year, 4)}-${pad(month - 1)}`
}

/** Первый день периода. */
export function periodStart(period: Period): IsoDate {
  assertPeriod(period)
  return `${period}-01`
}

/** Первый день следующего периода — исключающая граница. */
export function periodEnd(period: Period): IsoDate {
  return periodStart(nextPeriod(period))
}

/** Периоды строго между from и to, по возрастанию. */
export function periodsBetween(from: Period, to: Period): Period[] {
  const result: Period[] = []
  for (let period = nextPeriod(from); period < to; period = nextPeriod(period)) {
    result.push(period)
  }
  return result
}

// ===== Некалендарные расчётные периоды (ТЗ 3.5; «Счётчики осень 2026»: тепло 26–25, вода 22–21) =====
// День начала периода d (1…28) у прибора: период «YYYY-MM» = [d-е предыдущего месяца, d-е месяца MM).
// d = 1 — календарный месяц, функции совпадают с periodStart/periodEnd/periodOf.

export const MIN_PERIOD_START_DAY = 1
export const MAX_PERIOD_START_DAY = 28

/**
 * День начала по ресурсу для нового прибора, если администратор не указал свой («Счётчики осень 2026»):
 * тепло 26–25, вода 22–21, электроэнергия и прочее — календарный месяц. Значение хранится в приборе.
 */
export const DEFAULT_PERIOD_START_DAYS: Readonly<Record<string, number>> = {
  HEATING: 26,
  COLD_WATER: 22,
  HOT_WATER: 22,
}

export function defaultPeriodStartDay(resource: string): number {
  return DEFAULT_PERIOD_START_DAYS[resource] ?? 1
}

export function isPeriodStartDay(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= MIN_PERIOD_START_DAY && value <= MAX_PERIOD_START_DAY
}

function assertStartDay(startDay: number): void {
  if (!isPeriodStartDay(startDay)) throw new RangeError(`День начала периода — от 1 до 28, получено «${startDay}»`)
}

/** Первый день периода с учётом дня начала. */
export function cycleStart(period: Period, startDay = 1): IsoDate {
  assertStartDay(startDay)
  if (startDay === 1) return periodStart(period)
  return `${previousPeriod(period)}-${pad(startDay)}`
}

/** Исключающая граница периода (первый день следующего). */
export function cycleEnd(period: Period, startDay = 1): IsoDate {
  assertStartDay(startDay)
  if (startDay === 1) return periodEnd(period)
  assertPeriod(period)
  return `${period}-${pad(startDay)}`
}

/** Период, которому принадлежит дата. */
export function cyclePeriodOf(date: IsoDate, startDay = 1): Period {
  assertStartDay(startDay)
  const calendar = periodOf(date)
  if (startDay === 1) return calendar
  return Number(date.slice(8, 10)) >= startDay ? nextPeriod(calendar) : calendar
}

/** «26.09.2026 – 25.10.2026» для подписи периода в интерфейсе и выгрузке. */
export function formatCycleRu(period: Period, startDay = 1): string {
  return `${formatDateRu(cycleStart(period, startDay))} – ${formatDateRu(addDays(cycleEnd(period, startDay), -1))}`
}

/** Дата из `@db.Date` (полночь UTC) в YYYY-MM-DD. */
export function toIsoDate(value: Date): IsoDate {
  return value.toISOString().slice(0, 10)
}

/** YYYY-MM-DD в Date для записи в `@db.Date`. */
export function isoDateToDate(value: IsoDate): Date {
  assertIsoDate(value)
  return new Date(`${value}T00:00:00.000Z`)
}

/** Сегодняшняя дата в часовом поясе заказчика. */
export function todayIn(timeZone: string = CUSTOMER_TIME_ZONE, now: Date = new Date()): IsoDate {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now)
  const part = (type: "year" | "month" | "day") => parts.find((item) => item.type === type)?.value ?? ""
  return `${part("year")}-${part("month")}-${part("day")}`
}

/** 2026-09-15 → 15.09.2026 */
export function formatDateRu(date: IsoDate): string {
  return isIsoDate(date) ? `${date.slice(8, 10)}.${date.slice(5, 7)}.${date.slice(0, 4)}` : date
}

const MONTHS_RU = [
  "январь",
  "февраль",
  "март",
  "апрель",
  "май",
  "июнь",
  "июль",
  "август",
  "сентябрь",
  "октябрь",
  "ноябрь",
  "декабрь",
]

/** 2026-09 → «сентябрь 2026» */
export function formatPeriodRu(period: Period): string {
  if (!isPeriod(period)) return period
  return `${MONTHS_RU[Number(period.slice(5, 7)) - 1]} ${period.slice(0, 4)}`
}
