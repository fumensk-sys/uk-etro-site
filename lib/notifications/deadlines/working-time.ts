/**
 * Рабочее время в часовом поясе Заказчика (ТЗ 3.3.3): порог эскалации
 * непринятой заявки считается в рабочих минутах — ночь и выходные не в счёт.
 */
import { TZDate } from "@date-fns/tz"
import type { DeadlineSettings } from "./settings"

type WorkCalendar = Pick<DeadlineSettings, "workStartMinute" | "workEndMinute" | "workDays" | "timeZone">

/** ISO-день недели: 1 — понедельник … 7 — воскресенье. */
function isoWeekday(date: TZDate) {
  return date.getDay() === 0 ? 7 : date.getDay()
}

/** Рабочие минуты в интервале [from, to). */
export function workingMinutesBetween(from: Date, to: Date, calendar: WorkCalendar): number {
  if (to.getTime() <= from.getTime()) return 0
  let total = 0
  const first = new TZDate(from.getTime(), calendar.timeZone)
  // Перебор по календарным дням пояса: от полуночи дня начала до конца интервала.
  for (let offset = 0; ; offset += 1) {
    const dayStart = new TZDate(first.getFullYear(), first.getMonth(), first.getDate() + offset, 0, 0, calendar.timeZone)
    if (dayStart.getTime() >= to.getTime()) break
    if (offset > 400) break
    if (!calendar.workDays.has(isoWeekday(dayStart))) continue
    const workStart = new TZDate(
      dayStart.getFullYear(),
      dayStart.getMonth(),
      dayStart.getDate(),
      Math.floor(calendar.workStartMinute / 60),
      calendar.workStartMinute % 60,
      calendar.timeZone,
    ).getTime()
    const workEnd = new TZDate(
      dayStart.getFullYear(),
      dayStart.getMonth(),
      dayStart.getDate(),
      Math.floor(calendar.workEndMinute / 60),
      calendar.workEndMinute % 60,
      calendar.timeZone,
    ).getTime()
    const start = Math.max(workStart, from.getTime())
    const end = Math.min(workEnd, to.getTime())
    if (end > start) total += (end - start) / 60_000
  }
  return Math.floor(total)
}

/** Сейчас рабочее время? */
export function isWorkingTime(at: Date, calendar: WorkCalendar): boolean {
  const local = new TZDate(at.getTime(), calendar.timeZone)
  if (!calendar.workDays.has(isoWeekday(local))) return false
  const minute = local.getHours() * 60 + local.getMinutes()
  return minute >= calendar.workStartMinute && minute < calendar.workEndMinute
}
