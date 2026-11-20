/**
 * Задачи планировщика модуля уведомлений.
 * Напоминания о сроках и эскалации (ТЗ 3.3.3) добавляются сюда же в Н3.
 */
import type { PrismaClient } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { registerJob } from "@/lib/scheduler/registry"
import { getOutboxRuntime } from "./email"
import { getPushRuntime } from "./push"
import { notify } from "./index"
import { runDeadlineCheck } from "./deadlines/job"
import { createPrismaDeadlineSource } from "./deadlines/prisma-source"
import { loadDeadlineSettings } from "./deadlines/settings"
import { notificationsLog } from "./log"

const DAY_MS = 86_400_000
/** Журнал писем хранится 180 дней (ТЗ 3.3.6: журнал ошибок). */
export const OUTBOX_RETENTION_MS = 180 * DAY_MS

export async function pruneEmailOutbox(db: PrismaClient, now: Date): Promise<number> {
  const result = await db.emailOutbox.deleteMany({
    where: {
      status: { in: ["SENT", "FAILED", "SKIPPED", "EXPIRED"] },
      createdAt: { lt: new Date(now.getTime() - OUTBOX_RETENTION_MS) },
    },
  })
  return result.count
}

export function registerNotificationJobs() {
  registerJob({
    key: "notifications.email-outbox",
    description: "Отправка писем из очереди с повторами и ограничениями отправки",
    schedule: { every: "30s" },
    timeoutMs: 4 * 60_000,
    async run({ signal }) {
      return { ...(await getOutboxRuntime().processBatch({ signal })) }
    },
  })
  registerJob({
    key: "notifications.deadlines",
    description: "Напоминания о сроке, эскалация непринятых и просроченных заявок (ТЗ 3.3.3)",
    schedule: { every: "1m" },
    timeoutMs: 4 * 60_000,
    async run({ now, signal }) {
      return {
        ...(await runDeadlineCheck(
          { source: createPrismaDeadlineSource(prisma), notify, settings: () => loadDeadlineSettings(prisma), logger: notificationsLog },
          now,
          signal,
        )),
      }
    },
  })
  registerJob({
    key: "notifications.push",
    description: "Отправка веб-уведомлений на действующие подписки",
    schedule: { every: "30s" },
    timeoutMs: 4 * 60_000,
    async run({ signal }) {
      return { ...(await getPushRuntime().processBatch({ signal })) }
    },
  })
  registerJob({
    key: "notifications.cleanup",
    description: "Удаление записей журнала писем старше 180 дней",
    schedule: { cron: "40 3 * * *" },
    async run({ now }) {
      return { deleted: await pruneEmailOutbox(prisma, now) }
    },
  })
}
