/**
 * Задачи всех модулей. Модуль регистрирует свои задачи функцией в своём
 * файле (`registerBillingJobs()` в `lib/billing/jobs.ts`) и добавляет сюда
 * одну строку с её вызовом — других таймеров в приложении нет (ТЗ 3.3.3).
 */
import { prisma } from "@/lib/prisma"
import { registerBillingJobs } from "@/lib/billing/jobs"
import { registerNotificationJobs } from "@/lib/notifications/jobs"
import { registerPremiseJobs } from "@/lib/premises/jobs"
import { registerRequestJobs } from "@/lib/requests/jobs"
import { registerMachineJobs } from "@/lib/api/machine-jobs"
import { registerMailJobs } from "@/lib/mail/read/jobs"
import { registerEdoJobs } from "@/lib/edo/sbis/jobs"
import { createPrismaSchedulerMaintenance, type SchedulerMaintenanceStore } from "./prisma-store"
import { getRegisteredJobs, registerJob, type RegisteredJob } from "./registry"

const DAY_MS = 86_400_000
/** Журнал запусков хранится 90 дней. */
export const RUN_RETENTION_MS = 90 * DAY_MS
/** Успешные запуски частых задач (чаще раза в час) — сутки. */
export const FREQUENT_RUN_RETENTION_MS = DAY_MS
const FREQUENT_INTERVAL_MS = 3_600_000

export async function runHousekeeping(store: SchedulerMaintenanceStore, jobs: RegisteredJob[], now: Date) {
  let abandoned = 0
  for (const job of jobs) {
    abandoned += await store.markAbandoned({
      jobKey: job.key,
      startedBefore: new Date(now.getTime() - job.timeoutMs * 2),
      now,
    })
  }
  // Задачи, которых больше нет в коде.
  abandoned += await store.markAbandoned({
    jobKey: null,
    startedBefore: new Date(now.getTime() - DAY_MS),
    now,
    exceptKeys: jobs.map((job) => job.key),
  })
  const pruned = await store.pruneRuns({
    before: new Date(now.getTime() - RUN_RETENTION_MS),
    frequentKeys: jobs.filter((job) => job.intervalMs !== null && job.intervalMs < FREQUENT_INTERVAL_MS).map((job) => job.key),
    frequentBefore: new Date(now.getTime() - FREQUENT_RUN_RETENTION_MS),
  })
  return { abandoned, pruned }
}

export function registerSchedulerJobs(maintenance: () => SchedulerMaintenanceStore = () => createPrismaSchedulerMaintenance(prisma)) {
  registerJob({
    key: "scheduler.housekeeping",
    description: "Журнал запусков: зависшие запуски и записи старше срока хранения",
    schedule: { cron: "15 * * * *" },
    run: ({ now }) => runHousekeeping(maintenance(), getRegisteredJobs(), now),
  })
}

/** Повторный вызов безопасен: задача с тем же ключом заменяется. */
export function registerAllJobs() {
  registerSchedulerJobs()
  registerNotificationJobs()
  registerBillingJobs()
  registerPremiseJobs()
  registerRequestJobs()
  registerMachineJobs()
  registerMailJobs()
  registerEdoJobs()
}
