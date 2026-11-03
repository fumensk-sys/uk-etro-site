/**
 * Минимальный cron (5 полей: минута час день месяц день-недели) в часовом
 * поясе Заказчика. Поддерживаются `*`, числа, диапазоны `a-b`, шаг `*\/n` и
 * `a-b/n`, списки через запятую и сокращения `@hourly`, `@daily`, `@weekly`,
 * `@monthly`. День недели 0–7 (0 и 7 — воскресенье). Если ограничены и день
 * месяца, и день недели, срабатывает любой из них — как в классическом cron.
 */
import { TZDate } from "@date-fns/tz"

export type CronFields = {
  minutes: Set<number>
  hours: Set<number>
  days: Set<number>
  months: Set<number>
  weekdays: Set<number>
  daysRestricted: boolean
  weekdaysRestricted: boolean
}

export class CronParseError extends Error {
  constructor(expression: string, reason: string) {
    super(`Некорректное cron-выражение «${expression}»: ${reason}`)
    this.name = "CronParseError"
  }
}

const MACROS: Record<string, string> = {
  "@hourly": "0 * * * *",
  "@daily": "0 0 * * *",
  "@weekly": "0 0 * * 0",
  "@monthly": "0 0 1 * *",
}

function parseField(expression: string, field: string, min: number, max: number): Set<number> {
  const values = new Set<number>()
  for (const part of field.split(",")) {
    const match = /^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/.exec(part)
    if (!match) throw new CronParseError(expression, `часть «${part}»`)
    const [, range, stepRaw] = match
    const step = stepRaw === undefined ? 1 : Number(stepRaw)
    if (!Number.isInteger(step) || step < 1) throw new CronParseError(expression, `шаг «${part}»`)
    let from = min
    let to = max
    if (range !== "*") {
      const [a, b] = range.split("-").map(Number)
      from = a
      to = b === undefined ? (stepRaw === undefined ? a : max) : b
    }
    if (from < min || to > max || from > to) throw new CronParseError(expression, `диапазон «${part}»`)
    for (let value = from; value <= to; value += step) values.add(value)
  }
  return values
}

export function parseCron(expression: string): CronFields {
  const normalized = MACROS[expression.trim()] ?? expression.trim()
  const parts = normalized.split(/\s+/)
  if (parts.length !== 5) throw new CronParseError(expression, "нужно 5 полей")
  const weekdays = parseField(expression, parts[4], 0, 7)
  if (weekdays.has(7)) {
    weekdays.delete(7)
    weekdays.add(0)
  }
  return {
    minutes: parseField(expression, parts[0], 0, 59),
    hours: parseField(expression, parts[1], 0, 23),
    days: parseField(expression, parts[2], 1, 31),
    months: parseField(expression, parts[3], 1, 12),
    weekdays,
    daysRestricted: parts[2] !== "*",
    weekdaysRestricted: parts[4] !== "*",
  }
}

function dayMatches(fields: CronFields, day: number, weekday: number): boolean {
  const byDay = fields.days.has(day)
  const byWeekday = fields.weekdays.has(weekday)
  if (fields.daysRestricted && fields.weekdaysRestricted) return byDay || byWeekday
  return byDay && byWeekday
}

const MAX_STEPS = 200_000

/** Последнее срабатывание не позже `now` (с точностью до минуты) или null. */
export function latestCronOccurrence(fields: CronFields, now: Date, timeZone: string): Date | null {
  let t = new TZDate(Math.floor(now.getTime() / 60_000) * 60_000, timeZone)
  // Время только убывает: при переходе на летнее время несуществующий час
  // нормализуется вперёд — тогда шагаем на минуту назад.
  const back = (next: TZDate) => (next.getTime() < t.getTime() ? next : new TZDate(t.getTime() - 60_000, timeZone))
  for (let step = 0; step < MAX_STEPS; step += 1) {
    const year = t.getFullYear()
    const month = t.getMonth()
    const day = t.getDate()
    const hour = t.getHours()
    if (!fields.months.has(month + 1)) {
      t = back(new TZDate(year, month, 0, 23, 59, timeZone))
      continue
    }
    if (!dayMatches(fields, day, t.getDay())) {
      t = back(new TZDate(year, month, day - 1, 23, 59, timeZone))
      continue
    }
    if (!fields.hours.has(hour)) {
      t = back(new TZDate(year, month, day, hour - 1, 59, timeZone))
      continue
    }
    if (!fields.minutes.has(t.getMinutes())) {
      t = new TZDate(t.getTime() - 60_000, timeZone)
      continue
    }
    return new Date(t.getTime())
  }
  return null
}
