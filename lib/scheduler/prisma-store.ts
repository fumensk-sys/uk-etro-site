/**
 * Хранилище планировщика на Prisma: аренда ведущего экземпляра и журнал
 * запусков. Все захваты — сравнение с обменом (`updateMany` с условием на
 * прежнее состояние) или вставка с уникальным ключом, без сырого SQL.
 */
import { Prisma, type PrismaClient } from "@prisma/client"
import type { SchedulerStore } from "./run"

function isUniqueViolation(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && (error as { code?: unknown }).code === "P2002")
}

export function createPrismaSchedulerStore(db: PrismaClient): SchedulerStore {
  return {
    async tryAcquireLease({ name, holderId, holderStartedAt, now, ttlMs }) {
      const expiresAt = new Date(now.getTime() + ttlMs)
      const current = await db.schedulerLease.findUnique({ where: { name } })
      if (!current) {
        try {
          await db.schedulerLease.create({ data: { name, holderId, holderStartedAt, acquiredAt: now, expiresAt } })
          return true
        } catch (error) {
          if (isUniqueViolation(error)) return false
          throw error
        }
      }
      if (current.holderId === holderId) {
        const renewed = await db.schedulerLease.updateMany({ where: { name, holderId }, data: { expiresAt } })
        return renewed.count === 1
      }
      const expired = current.expiresAt.getTime() <= now.getTime()
      // Новый релиз (запущен позже) забирает аренду у слота отката сразу.
      const newer = holderStartedAt.getTime() > current.holderStartedAt.getTime()
      if (!expired && !newer) return false
      const taken = await db.schedulerLease.updateMany({
        where: { name, holderId: current.holderId, expiresAt: current.expiresAt },
        data: { holderId, holderStartedAt, acquiredAt: now, expiresAt },
      })
      return taken.count === 1
    },

    async releaseLease(name, holderId) {
      await db.schedulerLease.deleteMany({ where: { name, holderId } })
    },

    async claimRun({ jobKey, scheduledFor, instanceId, now, staleBefore, retryBefore, maxAttempts }) {
      // ON CONFLICT DO NOTHING: слот уже занят другим экземпляром или тактом.
      const created = await db.scheduledJobRun.createManyAndReturn({
        data: [{ jobKey, scheduledFor, instanceId, startedAt: now, status: "RUNNING", attempt: 1 }],
        skipDuplicates: true,
        select: { id: true },
      })
      if (created.length === 1) return created[0].id

      const reclaimed = await db.scheduledJobRun.updateMany({
        where: {
          jobKey,
          scheduledFor,
          attempt: { lt: maxAttempts },
          OR: [
            { status: "FAILED", finishedAt: { lt: retryBefore } },
            { status: "RUNNING", startedAt: { lt: staleBefore } },
          ],
        },
        data: { status: "RUNNING", instanceId, startedAt: now, finishedAt: null, attempt: { increment: 1 } },
      })
      if (reclaimed.count !== 1) return null
      const run = await db.scheduledJobRun.findUnique({
        where: { jobKey_scheduledFor: { jobKey, scheduledFor } },
        select: { id: true, instanceId: true },
      })
      return run && run.instanceId === instanceId ? run.id : null
    },

    async finishRun({ id, status, finishedAt, error, result }) {
      await db.scheduledJobRun.update({
        where: { id },
        data: {
          status,
          finishedAt,
          error,
          result: result === null ? Prisma.DbNull : (result as Prisma.InputJsonValue),
        },
      })
    },
  }
}

export type SchedulerMaintenanceStore = {
  /** RUNNING дольше порога: процесс упал — запуск помечается FAILED «JOB_ABANDONED». */
  markAbandoned(input: { jobKey: string | null; startedBefore: Date; now: Date; exceptKeys?: string[] }): Promise<number>
  /** Удаляет журнал запусков старше порога; для частых задач — успешные раньше. */
  pruneRuns(input: { before: Date; frequentKeys: string[]; frequentBefore: Date }): Promise<number>
}

export function createPrismaSchedulerMaintenance(db: PrismaClient): SchedulerMaintenanceStore {
  return {
    async markAbandoned({ jobKey, startedBefore, now, exceptKeys = [] }) {
      const result = await db.scheduledJobRun.updateMany({
        where: {
          status: "RUNNING",
          startedAt: { lt: startedBefore },
          ...(jobKey ? { jobKey } : { jobKey: { notIn: exceptKeys } }),
        },
        data: { status: "FAILED", finishedAt: now, error: "JOB_ABANDONED" },
      })
      return result.count
    },

    async pruneRuns({ before, frequentKeys, frequentBefore }) {
      const old = await db.scheduledJobRun.deleteMany({
        where: { scheduledFor: { lt: before }, status: { not: "RUNNING" } },
      })
      const frequent =
        frequentKeys.length > 0
          ? await db.scheduledJobRun.deleteMany({
              where: { jobKey: { in: frequentKeys }, status: "SUCCEEDED", scheduledFor: { lt: frequentBefore } },
            })
          : { count: 0 }
      return old.count + frequent.count
    },
  }
}
