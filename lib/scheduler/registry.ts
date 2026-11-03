/**
 * Реестр задач планировщика (ТЗ 3.3.3). Модули не ставят таймеры сами —
 * они регистрируют задачу, а планировщик запускает её в одном экземпляре
 * на все слоты (blue/green) и пишет журнал `ScheduledJobRun`.
 *
 *   registerJob({
 *     key: "billing.reading-period",
 *     description: "Начало периода передачи показаний",
 *     schedule: { cron: "0 9 * * *" },          // 09:00 по Новосибирску
 *     async run({ scheduledFor, now }) { … notify({ …, idempotencyKey }) … },
 *   })
 *
 * Пара (key, scheduledFor) выполняется один раз; при ошибке слот
 * повторяется до `attempts` раз. Если процесс не работал в плановое время,
 * последний пропущенный слот выполняется при старте. Поэтому задача должна
 * быть идемпотентной: смотреть, что «пора» на момент `now`, и передавать в
 * `notify()` ключ `notificationKey(тип, объект, срок)` — тогда повторный или
 * пропущенный запуск не создаст дубль и не потеряет событие.
 */
import { DEFAULT_TIMEZONE } from "@/lib/notifications/format"
import type { NotificationLogger } from "@/lib/notifications/log"
import { latestCronOccurrence, parseCron, type CronFields } from "./cron"

export type JobSchedule =
  /** Интервал: число миллисекунд или строка `30s`, `5m`, `1h`. Слоты кратны интервалу от начала эпохи (UTC). */
  | { every: number | string }
  /** Cron из 5 полей в часовом поясе Заказчика (по умолчанию Asia/Novosibirsk). */
  | { cron: string; timezone?: string }

export type JobResult = Record<string, string | number | boolean | null> | void

export type JobContext = {
  key: string
  /** Плановое время запуска (слот), а не фактическое. */
  scheduledFor: Date
  /** Фактическое время старта по часам планировщика (в тестах — фиктивное). */
  now: Date
  runId: string
  /** Прерывается по тайм-ауту задачи. */
  signal: AbortSignal
  log: NotificationLogger
}

export type JobDefinition = {
  /** `<модуль>.<задача>` латиницей: `notifications.email-outbox`, `billing.reading-period`. */
  key: string
  description: string
  schedule: JobSchedule
  run: (context: JobContext) => Promise<JobResult>
  /** По умолчанию 5 минут. */
  timeoutMs?: number
  /**
   * Сколько раз пробовать один слот при ошибке. По умолчанию для интервала — 1
   * (следующий слот и так скоро), для cron — 3.
   */
  attempts?: number
  /** Пауза перед повтором слота после ошибки, по умолчанию 5 минут. */
  retryDelayMs?: number
}

export type RegisteredJob = JobDefinition & {
  timeoutMs: number
  attempts: number
  retryDelayMs: number
  /** Интервал в мс для `every`, для cron — null. */
  intervalMs: number | null
  /** Последний слот не позже `now` или null. */
  latestSlot: (now: Date) => Date | null
}

const KEY = /^[a-z][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)+$/
const MIN_INTERVAL_MS = 5_000
const DEFAULT_TIMEOUT_MS = 5 * 60_000
const DEFAULT_RETRY_DELAY_MS = 5 * 60_000
const MAX_ATTEMPTS = 10

export function parseInterval(value: number | string): number {
  if (typeof value === "number") {
    if (!Number.isInteger(value) || value < MIN_INTERVAL_MS) throw new Error(`Интервал задачи меньше ${MIN_INTERVAL_MS} мс`)
    return value
  }
  const match = /^(\d+)\s*(s|m|h|d)$/.exec(value.trim())
  if (!match) throw new Error(`Некорректный интервал «${value}»: ожидается 30s, 5m, 1h или 1d`)
  const unit = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 }[match[2] as "s" | "m" | "h" | "d"]
  return parseInterval(Number(match[1]) * unit)
}

export function compileSchedule(schedule: JobSchedule): (now: Date) => Date | null {
  if ("every" in schedule) {
    const interval = parseInterval(schedule.every)
    return (now) => new Date(Math.floor(now.getTime() / interval) * interval)
  }
  const fields: CronFields = parseCron(schedule.cron)
  const timeZone = schedule.timezone ?? DEFAULT_TIMEZONE
  return (now) => latestCronOccurrence(fields, now, timeZone)
}

export function createJobRegistry() {
  const jobs = new Map<string, RegisteredJob>()
  return {
    /** Повторная регистрация того же ключа заменяет задачу (горячая перезагрузка в dev). */
    register(definition: JobDefinition): RegisteredJob {
      if (!KEY.test(definition.key)) {
        throw new Error(`Ключ задачи «${definition.key}»: ожидается <модуль>.<задача> латиницей`)
      }
      const intervalMs = "every" in definition.schedule ? parseInterval(definition.schedule.every) : null
      const attempts = definition.attempts ?? (intervalMs === null ? 3 : 1)
      if (!Number.isInteger(attempts) || attempts < 1 || attempts > MAX_ATTEMPTS) {
        throw new Error(`Задача «${definition.key}»: attempts от 1 до ${MAX_ATTEMPTS}`)
      }
      const job: RegisteredJob = {
        ...definition,
        timeoutMs: definition.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        attempts,
        retryDelayMs: definition.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS,
        intervalMs,
        latestSlot: compileSchedule(definition.schedule),
      }
      jobs.set(job.key, job)
      return job
    },
    list(): RegisteredJob[] {
      return [...jobs.values()]
    },
    clear() {
      jobs.clear()
    },
  }
}

const registry = createJobRegistry()

export function registerJob(definition: JobDefinition): RegisteredJob {
  return registry.register(definition)
}

export function getRegisteredJobs(): RegisteredJob[] {
  return registry.list()
}
