/**
 * Параметры контроля сроков (ТЗ 3.3.3). Значения по умолчанию — до протокола
 * настройки; меняются переменными окружения без правки кода:
 *
 *   NOTIFY_REMINDER_LEAD_MINUTES   за сколько до срока напомнить исполнителю (120)
 *   NOTIFY_UNACCEPTED_MINUTES      порог эскалации непринятой заявки, рабочие минуты (60)
 *   NOTIFY_WORK_HOURS              рабочее время, «09:00-18:00»
 *   NOTIFY_WORK_DAYS               рабочие дни недели, 1 — понедельник … 7 — воскресенье («1-5»)
 *   NOTIFY_OVERDUE_REPEAT_HOURS    повтор уведомления о просрочке, часы; 0 — один раз (0)
 *   NOTIFY_OVERDUE_LOOKBACK_HOURS  просрочки старше этого окна не уведомляются — при первом
 *                                  включении модуля не будет рассылки по давним заявкам (24)
 *   NOTIFY_TIMEZONE                часовой пояс (Asia/Novosibirsk)
 */
import { getNotificationTimezone } from "../format"

type Env = NodeJS.ProcessEnv | Record<string, string | undefined>

export type DeadlineSettings = {
  reminderLeadMs: number
  unacceptedWorkingMinutes: number
  /** Минуты от начала суток: [начало, конец). */
  workStartMinute: number
  workEndMinute: number
  /** 1 — понедельник … 7 — воскресенье. */
  workDays: Set<number>
  overdueRepeatMs: number
  overdueLookbackMs: number
  timeZone: string
}

export const DEFAULT_DEADLINE_SETTINGS: DeadlineSettings = {
  reminderLeadMs: 120 * 60_000,
  unacceptedWorkingMinutes: 60,
  workStartMinute: 9 * 60,
  workEndMinute: 18 * 60,
  workDays: new Set([1, 2, 3, 4, 5]),
  overdueRepeatMs: 0,
  overdueLookbackMs: 24 * 3_600_000,
  timeZone: "Asia/Novosibirsk",
}

function intInRange(value: string | undefined, fallback: number, min: number, max: number) {
  if (value === undefined || value.trim() === "") return fallback
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : fallback
}

function parseWorkHours(value: string | undefined): [number, number] | null {
  const match = /^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/.exec(value?.trim() ?? "")
  if (!match) return null
  const start = Number(match[1]) * 60 + Number(match[2])
  const end = Number(match[3]) * 60 + Number(match[4])
  if (Number(match[2]) > 59 || Number(match[4]) > 59 || start >= end || end > 24 * 60) return null
  return [start, end]
}

function parseWorkDays(value: string | undefined): Set<number> | null {
  const text = value?.trim()
  if (!text) return null
  const days = new Set<number>()
  for (const part of text.split(",")) {
    const range = /^([1-7])(?:-([1-7]))?$/.exec(part.trim())
    if (!range) return null
    const from = Number(range[1])
    const to = range[2] ? Number(range[2]) : from
    if (from > to) return null
    for (let day = from; day <= to; day += 1) days.add(day)
  }
  return days
}

export function readDeadlineSettings(env: Env = process.env): DeadlineSettings {
  const defaults = DEFAULT_DEADLINE_SETTINGS
  const hours = parseWorkHours(env.NOTIFY_WORK_HOURS)
  return {
    reminderLeadMs: intInRange(env.NOTIFY_REMINDER_LEAD_MINUTES, 120, 5, 7 * 24 * 60) * 60_000,
    unacceptedWorkingMinutes: intInRange(env.NOTIFY_UNACCEPTED_MINUTES, defaults.unacceptedWorkingMinutes, 5, 7 * 24 * 60),
    workStartMinute: hours ? hours[0] : defaults.workStartMinute,
    workEndMinute: hours ? hours[1] : defaults.workEndMinute,
    workDays: parseWorkDays(env.NOTIFY_WORK_DAYS) ?? new Set(defaults.workDays),
    overdueRepeatMs: intInRange(env.NOTIFY_OVERDUE_REPEAT_HOURS, 0, 0, 24 * 30) * 3_600_000,
    overdueLookbackMs: intInRange(env.NOTIFY_OVERDUE_LOOKBACK_HOURS, 24, 1, 24 * 90) * 3_600_000,
    timeZone: getNotificationTimezone(env),
  }
}
