/**
 * Чистые помощники экранов приборов и начислений (без React): подписи расчётных периодов, составляющие тарифов,
 * проверка долей и подсказка периода показания. Покрыты tests/meters-format.test.ts.
 */

import { Rational } from "@/lib/billing/decimal"
import {
  addDays,
  cycleEnd,
  cyclePeriodOf,
  cycleStart,
  formatDateRu,
  isIsoDate,
  isPeriodStartDay,
  previousPeriod,
  type IsoDate,
  type Period,
} from "@/lib/billing/period"
import { READING_GRACE_DAYS } from "@/lib/billing/readings"

/** «26.09» из 2026-09-26. */
export function shortDate(date: string | null | undefined) {
  return date && isIsoDate(date) ? `${date.slice(8, 10)}.${date.slice(5, 7)}` : "-"
}

/** «26.09 - 25.10»: расчётный период прибора с учётом дня начала. */
export function cycleRangeShort(period: Period, startDay = 1) {
  const day = isPeriodStartDay(startDay) ? startDay : 1
  return `${shortDate(cycleStart(period, day))} - ${shortDate(addDays(cycleEnd(period, day), -1))}`
}

/** Период, в который попадает сегодняшняя дата, для прибора с заданным днём начала. */
export function currentCycle(today: IsoDate, startDay = 1) {
  const day = isPeriodStartDay(startDay) ? startDay : 1
  const period = cyclePeriodOf(today, day)
  return { period, label: cycleRangeShort(period, day), start: cycleStart(period, day), end: addDays(cycleEnd(period, day), -1) }
}

/** Последний день приёма показания за период: 10-й день после его конца. */
export function readingDeadline(period: Period, startDay = 1) {
  return addDays(cycleEnd(period, isPeriodStartDay(startDay) ? startDay : 1), READING_GRACE_DAYS - 1)
}

type ReadingLike = { kind: string; period: string; status: string; isCurrent?: boolean }

/**
 * Период, за который сейчас ждут показание: самый ранний из текущего и предыдущего, где ещё не внесено
 * действующее показание, а срок приёма не истёк. Иначе - текущий период.
 */
export function suggestReadingPeriod(today: IsoDate, startDay: number, readings: ReadingLike[]) {
  const day = isPeriodStartDay(startDay) ? startDay : 1
  const current = cyclePeriodOf(today, day)
  const previous = previousPeriod(current)
  const has = (period: Period) => readings.some((item) => item.kind === "REGULAR" && item.period === period && item.isCurrent !== false)
  if (!has(previous) && today <= readingDeadline(previous, day)) return previous
  return current
}

export const COMPONENT_LABELS: Record<string, string> = {
  water: "Питьевая вода",
  wastewater: "Водоотведение",
}

/** Составляющая тарифа для человека; пустая - единственная, без подписи. */
export function componentLabel(component: string | null | undefined) {
  if (!component) return ""
  return COMPONENT_LABELS[component] ?? component
}

export type ShareRow = { premiseId: string; percent: string }

/** Проверка долей общего прибора: помещения без повторов, доли больше 0, сумма ровно 100. */
export function sharesProblem(rows: ShareRow[]): string | null {
  const filled = rows.filter((row) => row.premiseId || row.percent.trim())
  if (filled.length === 0) return null
  const seen = new Set<string>()
  let sum = Rational.ZERO
  for (const row of filled) {
    if (!row.premiseId) return "Выберите помещение в каждой строке."
    if (seen.has(row.premiseId)) return "Помещение указано дважды."
    seen.add(row.premiseId)
    const percent = Rational.tryParse(row.percent.replace(/\s+/g, "").replace(",", "."))
    if (!percent || !percent.isPositive()) return "Доля помещения должна быть больше 0."
    if (percent.gt(Rational.HUNDRED)) return "Доля не может быть больше 100%."
    sum = sum.add(percent)
  }
  return sum.eq(Rational.HUNDRED) ? null : `Сумма долей ${Number(sum.toFixed(4))}% вместо 100%.`
}

export function sharesTotal(rows: ShareRow[]) {
  const sum = rows.reduce((total, row) => {
    const value = Rational.tryParse(row.percent.replace(/\s+/g, "").replace(",", "."))
    return value && !value.isNegative() ? total.add(value) : total
  }, Rational.ZERO)
  return Number(sum.toFixed(4))
}

/** Дата «01.10.2026» из текста сообщения сервера в ISO; нужна, чтобы подставить дату границы в форму показания. */
export function dateFromMessage(message: string | null | undefined): IsoDate | null {
  const match = message ? /(\d{2})\.(\d{2})\.(\d{4})/.exec(message) : null
  if (!match) return null
  const iso = `${match[3]}-${match[2]}-${match[1]}`
  return isIsoDate(iso) ? iso : null
}

export { formatDateRu }
