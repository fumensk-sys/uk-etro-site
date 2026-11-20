/**
 * Очередь писем на Prisma. Захват — сравнение с обменом по (статус, попытка),
 * без сырого SQL: даты сравнивает Prisma, часовой пояс сервера БД не влияет.
 */
import type { PrismaClient } from "@prisma/client"
import type { ClaimedEmail, OutboxStore } from "./outbox"

const SCRUBBED_TEXT = "[текст удалён после отправки: письмо содержало ссылку-ключ]"

const claimedSelect = {
  id: true,
  category: true,
  to: true,
  subject: true,
  text: true,
  html: true,
  sensitive: true,
  attempts: true,
  maxAttempts: true,
  expiresAt: true,
  deliveryId: true,
} as const

export function createPrismaOutboxStore(db: PrismaClient): OutboxStore {
  async function claim(
    candidate: { id: string; status: "PENDING" | "SENDING"; attempts: number },
    now: Date,
    lockUntil: Date,
  ): Promise<ClaimedEmail | null> {
    const updated = await db.emailOutbox.updateMany({
      where: { id: candidate.id, status: candidate.status, attempts: candidate.attempts },
      data: { status: "SENDING", attempts: { increment: 1 }, lockedUntil: lockUntil, lastAttemptAt: now },
    })
    if (updated.count !== 1) return null
    return db.emailOutbox.findUnique({ where: { id: candidate.id }, select: claimedSelect })
  }

  const dueWhere = (now: Date) => ({
    OR: [
      { status: "PENDING" as const, nextAttemptAt: { lte: now } },
      { status: "SENDING" as const, lockedUntil: { lt: now } },
    ],
  })

  return {
    countSentSince(since) {
      return db.emailOutbox.count({ where: { status: "SENT", sentAt: { gte: since } } })
    },

    async claimDue(now, limit, lockUntil) {
      const candidates = await db.emailOutbox.findMany({
        where: dueWhere(now),
        orderBy: { nextAttemptAt: "asc" },
        take: limit,
        select: { id: true, status: true, attempts: true },
      })
      const claimed: ClaimedEmail[] = []
      for (const candidate of candidates) {
        if (candidate.status !== "PENDING" && candidate.status !== "SENDING") continue
        const email = await claim({ id: candidate.id, status: candidate.status, attempts: candidate.attempts }, now, lockUntil)
        if (email) claimed.push(email)
      }
      return claimed
    },

    async claimById(id, now, lockUntil) {
      const candidate = await db.emailOutbox.findFirst({
        where: { id, ...dueWhere(now) },
        select: { id: true, status: true, attempts: true },
      })
      if (!candidate || (candidate.status !== "PENDING" && candidate.status !== "SENDING")) return null
      return claim({ id: candidate.id, status: candidate.status, attempts: candidate.attempts }, now, lockUntil)
    },

    async finish(email, update) {
      const final = update.status !== "PENDING"
      const scrub = final && email.sensitive
      await db.$transaction(async (tx) => {
        await tx.emailOutbox.update({
          where: { id: email.id },
          data: {
            status: update.status,
            lastError: update.error,
            lockedUntil: null,
            nextAttemptAt: update.nextAttemptAt ?? undefined,
            sentAt: update.status === "SENT" ? update.now : undefined,
            ...(scrub ? { text: SCRUBBED_TEXT, html: null } : {}),
          },
        })
        if (email.deliveryId) {
          await tx.notificationDelivery.update({
            where: { id: email.deliveryId },
            data: {
              status: update.delivery,
              error: update.status === "SENT" ? null : update.error,
              attempts: email.attempts,
              sentAt: update.status === "SENT" ? update.now : undefined,
            },
          })
        }
      })
    },

    async findLeased(id, lease) {
      return db.emailOutbox.findFirst({ where: { id, status: "SENDING", attempts: lease }, select: claimedSelect })
    },

    async finishLeased(email, update) {
      const final = update.status !== "PENDING"
      const scrub = final && email.sensitive
      return db.$transaction(async (tx) => {
        const changed = await tx.emailOutbox.updateMany({
          where: { id: email.id, status: "SENDING", attempts: email.attempts },
          data: {
            status: update.status,
            lastError: update.error,
            lockedUntil: null,
            nextAttemptAt: update.nextAttemptAt ?? undefined,
            sentAt: update.status === "SENT" ? update.now : undefined,
            ...(scrub ? { text: SCRUBBED_TEXT, html: null } : {}),
          },
        })
        if (changed.count !== 1) return false
        if (email.deliveryId) {
          await tx.notificationDelivery.update({
            where: { id: email.deliveryId },
            data: {
              status: update.delivery,
              error: update.status === "SENT" ? null : update.error,
              attempts: email.attempts,
              sentAt: update.status === "SENT" ? update.now : undefined,
            },
          })
        }
        return true
      })
    },

    async skipAllPending(now, reason) {
      const pending = await db.emailOutbox.findMany({
        where: dueWhere(now),
        select: { id: true, deliveryId: true, sensitive: true },
        take: 500,
      })
      if (pending.length === 0) return 0
      const ids = pending.map((row) => row.id)
      const sensitiveIds = pending.filter((row) => row.sensitive).map((row) => row.id)
      const deliveryIds = pending.map((row) => row.deliveryId).filter((value): value is string => Boolean(value))
      await db.$transaction([
        db.emailOutbox.updateMany({
          where: { id: { in: ids }, status: { in: ["PENDING", "SENDING"] } },
          data: { status: "SKIPPED", lastError: reason, lockedUntil: null },
        }),
        db.emailOutbox.updateMany({ where: { id: { in: sensitiveIds } }, data: { text: SCRUBBED_TEXT, html: null } }),
        db.notificationDelivery.updateMany({
          where: { id: { in: deliveryIds }, status: "CREATED" },
          data: { status: "SKIPPED", error: reason },
        }),
      ])
      return ids.length
    },
  }
}
