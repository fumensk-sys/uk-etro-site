/**
 * Запуск планировщика в процессе Next.js (`instrumentation.ts`).
 *
 * `UKETRO_SCHEDULER=inprocess` — включить; любое другое значение или его
 * отсутствие — выключен (как флаги возможностей: без явного включения ничего
 * не запускается). В production оба слота (blue и green) могут быть включены
 * одновременно: задачи выполняет один из них благодаря аренде в БД.
 * `SCHEDULER_TICK_SECONDS` — период такта (5–300 с, по умолчанию 15).
 */
import { prisma } from "@/lib/prisma"
import { errorCode, notificationsLog } from "@/lib/notifications/log"
import { registerAllJobs } from "./jobs"
import { createPrismaSchedulerStore } from "./prisma-store"
import { getRegisteredJobs } from "./registry"
import { createScheduler, type Scheduler } from "./run"

type Env = NodeJS.ProcessEnv | Record<string, string | undefined>

export type SchedulerMode = "inprocess" | "off"

export function getSchedulerMode(env: Env = process.env): SchedulerMode {
  return env.UKETRO_SCHEDULER === "inprocess" ? "inprocess" : "off"
}

export function getTickMs(env: Env = process.env): number {
  const raw = Number(env.SCHEDULER_TICK_SECONDS)
  if (!Number.isInteger(raw) || raw < 5 || raw > 300) return 15_000
  return raw * 1000
}

const GLOBAL_KEY = Symbol.for("uketro.scheduler")
type SchedulerHolder = { [GLOBAL_KEY]?: Scheduler }

/** Запускает планировщик один раз на процесс; никогда не бросает исключение. */
export function startSchedulerFromEnv(env: Env = process.env): Scheduler | null {
  try {
    if (getSchedulerMode(env) !== "inprocess") return null
    if (!env.DATABASE_URL?.trim()) {
      notificationsLog.warn("scheduler.noDatabase")
      return null
    }
    const holder = globalThis as SchedulerHolder
    const existing = holder[GLOBAL_KEY]
    if (existing) return existing
    registerAllJobs()
    const scheduler = createScheduler({
      store: createPrismaSchedulerStore(prisma),
      jobs: getRegisteredJobs,
      logger: notificationsLog,
      tickMs: getTickMs(env),
    })
    holder[GLOBAL_KEY] = scheduler
    scheduler.start()
    return scheduler
  } catch (error) {
    notificationsLog.error("scheduler.startFailed", { code: errorCode(error) })
    return null
  }
}
