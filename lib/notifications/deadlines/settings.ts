/**
 * Параметры контроля сроков (ТЗ 3.3.3). Источники по возрастанию приоритета:
 *  1. значения по умолчанию — протокол настройки: рабочее время 08:00–17:00 пн–пт, порог эскалации
 *     непринятой заявки 120 рабочих минут, напоминание за 2 часа до срока, пояс Asia/Novosibirsk;
 *  2. переменные окружения (для эксплуатации и тестовых стендов):
 *       NOTIFY_REMINDER_LEAD_MINUTES   за сколько до срока напомнить исполнителю (120)
 *       NOTIFY_UNACCEPTED_MINUTES      порог эскалации непринятой заявки, рабочие минуты (120)
 *       NOTIFY_WORK_HOURS              рабочее время, «08:00-17:00»
 *       NOTIFY_WORK_DAYS               рабочие дни недели, 1 — понедельник … 7 — воскресенье («1-5»)
 *       NOTIFY_OVERDUE_REPEAT_HOURS    повтор уведомления о просрочке, часы; 0 — один раз (0)
 *       NOTIFY_OVERDUE_LOOKBACK_HOURS  просрочки старше этого окна не уведомляются — при первом
 *                                      включении задачи не будет рассылки по старым заявкам (24)
 *       NOTIFY_TIMEZONE                часовой пояс (Asia/Novosibirsk)
 *  3. SiteSetting «notifications.deadlines» — правит администратор (протокол настройки), пишется в журнал.
 *
 * Задача планировщика перечитывает настройки из БД каждую минуту; синхронные потребители берут
 * последний прочитанный снимок (getDeadlineSettings).
 */
import { Prisma, type PrismaClient } from "@prisma/client"
import { z } from "zod"
import { audit } from "@/lib/audit/log"
import { prisma as defaultPrisma } from "@/lib/prisma"
import { getNotificationTimezone } from "../format"

type Env = NodeJS.ProcessEnv | Record<string, string | undefined>
type Db = PrismaClient | Prisma.TransactionClient

export const DEADLINE_SETTINGS_KEY = "notifications.deadlines"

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
  unacceptedWorkingMinutes: 120,
  workStartMinute: 8 * 60,
  workEndMinute: 17 * 60,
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

function validTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone })
    return true
  } catch {
    return false
  }
}

/** Значения по умолчанию с переопределением переменными окружения. */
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

// ---------- SiteSetting «notifications.deadlines» ----------

/** Хранимый вид: минуты, часы и «ЧЧ:ММ-ЧЧ:ММ» — как в протоколе настройки. */
export const deadlineSettingsSchema = z
  .object({
    reminderLeadMinutes: z.number().int().min(5).max(7 * 24 * 60),
    unacceptedMinutes: z.number().int().min(5).max(7 * 24 * 60),
    workHours: z.string().refine((value) => parseWorkHours(value) !== null, { message: "Рабочее время — «ЧЧ:ММ-ЧЧ:ММ», начало раньше конца." }),
    workDays: z.array(z.number().int().min(1).max(7)).min(1).max(7),
    overdueRepeatHours: z.number().int().min(0).max(24 * 30),
    overdueLookbackHours: z.number().int().min(1).max(24 * 90),
    timeZone: z.string().min(1).max(64).refine(validTimeZone, { message: "Неизвестный часовой пояс." }),
  })
  .partial()
  .strict()

export type StoredDeadlineSettings = z.infer<typeof deadlineSettingsSchema>

function pad(value: number) {
  return String(value).padStart(2, "0")
}

export function toStoredDeadlineSettings(settings: DeadlineSettings): Required<StoredDeadlineSettings> {
  const hhmm = (minute: number) => `${pad(Math.floor(minute / 60))}:${pad(minute % 60)}`
  return {
    reminderLeadMinutes: Math.round(settings.reminderLeadMs / 60_000),
    unacceptedMinutes: settings.unacceptedWorkingMinutes,
    workHours: `${hhmm(settings.workStartMinute)}-${hhmm(settings.workEndMinute)}`,
    workDays: [...settings.workDays].sort((a, b) => a - b),
    overdueRepeatHours: Math.round(settings.overdueRepeatMs / 3_600_000),
    overdueLookbackHours: Math.round(settings.overdueLookbackMs / 3_600_000),
    timeZone: settings.timeZone,
  }
}

/** Наложение сохранённых значений на базу; некорректное поле пропускается, остальные действуют. */
export function applyStoredDeadlineSettings(base: DeadlineSettings, stored: unknown): DeadlineSettings {
  const result: DeadlineSettings = { ...base, workDays: new Set(base.workDays) }
  if (!stored || typeof stored !== "object") return result
  const shape = deadlineSettingsSchema.shape
  const raw = stored as Record<string, unknown>
  const field = <K extends keyof typeof shape>(key: K) => {
    const parsed = shape[key].safeParse(raw[key])
    return parsed.success ? (parsed.data as z.infer<(typeof shape)[K]>) : undefined
  }
  const lead = field("reminderLeadMinutes")
  if (lead !== undefined) result.reminderLeadMs = lead * 60_000
  const unaccepted = field("unacceptedMinutes")
  if (unaccepted !== undefined) result.unacceptedWorkingMinutes = unaccepted
  const hours = parseWorkHours(field("workHours"))
  if (hours) [result.workStartMinute, result.workEndMinute] = hours
  const days = field("workDays")
  if (days) result.workDays = new Set(days)
  const repeat = field("overdueRepeatHours")
  if (repeat !== undefined) result.overdueRepeatMs = repeat * 3_600_000
  const lookback = field("overdueLookbackHours")
  if (lookback !== undefined) result.overdueLookbackMs = lookback * 3_600_000
  const zone = field("timeZone")
  if (zone) result.timeZone = zone
  return result
}

let snapshot: DeadlineSettings | null = null

/** Последний прочитанный из БД снимок; до первого чтения — значения по умолчанию и окружение. */
export function getDeadlineSettings(): DeadlineSettings {
  return snapshot ?? readDeadlineSettings()
}

export async function loadDeadlineSettings(db: Db = defaultPrisma, env: Env = process.env): Promise<DeadlineSettings> {
  const row = await db.siteSetting.findUnique({ where: { key: DEADLINE_SETTINGS_KEY }, select: { value: true } })
  const settings = applyStoredDeadlineSettings(readDeadlineSettings(env), row?.value)
  snapshot = settings
  return settings
}

export async function writeDeadlineSettings(
  actor: { id: string },
  patch: StoredDeadlineSettings,
  meta: { ip?: string | null; userAgent?: string | null } = {},
  client: PrismaClient = defaultPrisma,
): Promise<Required<StoredDeadlineSettings>> {
  const checked = deadlineSettingsSchema.parse(patch)
  const next = await client.$transaction(async (tx) => {
    const row = await tx.siteSetting.findUnique({ where: { key: DEADLINE_SETTINGS_KEY }, select: { value: true } })
    const before = toStoredDeadlineSettings(applyStoredDeadlineSettings(readDeadlineSettings(), row?.value))
    const merged = toStoredDeadlineSettings(applyStoredDeadlineSettings(readDeadlineSettings(), { ...before, ...checked }))
    await tx.siteSetting.upsert({
      where: { key: DEADLINE_SETTINGS_KEY },
      create: { key: DEADLINE_SETTINGS_KEY, value: merged as unknown as Prisma.InputJsonValue, updatedById: actor.id },
      update: { value: merged as unknown as Prisma.InputJsonValue, updatedById: actor.id },
    })
    await audit(
      { actorId: actor.id, action: "siteSetting.update", entity: "SiteSetting", entityId: DEADLINE_SETTINGS_KEY, before, after: merged, meta },
      tx,
    )
    return merged
  })
  snapshot = applyStoredDeadlineSettings(readDeadlineSettings(), next)
  return next
}
