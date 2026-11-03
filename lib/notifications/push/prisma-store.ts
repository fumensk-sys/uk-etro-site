/** Хранилище отправки push на Prisma: доставки канала PUSH и подписки. */
import type { PrismaClient } from "@prisma/client"
import type { PushDelivery, PushStore, SubscriptionCheck } from "./sender"

export function createPrismaPushStore(db: PrismaClient): PushStore {
  return {
    async claimDue(_now, limit) {
      const candidates = await db.notificationDelivery.findMany({
        where: { channel: "PUSH", status: "CREATED" },
        orderBy: { createdAt: "asc" },
        take: limit,
        select: {
          id: true,
          attempts: true,
          notification: { select: { id: true, userId: true, eventType: true, link: true, createdAt: true } },
        },
      })
      const claimed: PushDelivery[] = []
      for (const row of candidates) {
        // Сравнение с обменом: второй экземпляр ту же доставку не захватит.
        const taken = await db.notificationDelivery.updateMany({
          where: { id: row.id, status: "CREATED", attempts: row.attempts },
          data: { attempts: { increment: 1 } },
        })
        if (taken.count !== 1) continue
        claimed.push({
          id: row.id,
          userId: row.notification.userId,
          eventType: row.notification.eventType,
          link: row.notification.link,
          notificationId: row.notification.id,
          createdAt: row.notification.createdAt,
          attempts: row.attempts + 1,
        })
      }
      return claimed
    },

    async subscriptionsFor(userId, now): Promise<SubscriptionCheck> {
      const subscriptions = await db.pushSubscription.findMany({
        where: { userId, revokedAt: null },
        select: { id: true, endpoint: true, p256dh: true, auth: true, sessionId: true },
      })
      if (subscriptions.length === 0) return { active: [], revoked: [] }
      const [user, sessions] = await Promise.all([
        db.user.findUnique({ where: { id: userId }, select: { isActive: true, sessionVersion: true } }),
        db.authSession.findMany({
          where: { id: { in: [...new Set(subscriptions.map((item) => item.sessionId))] } },
          select: { id: true, revokedAt: true, expiresAt: true, sessionVersion: true },
        }),
      ])
      const sessionById = new Map(sessions.map((session) => [session.id, session]))
      const check: SubscriptionCheck = { active: [], revoked: [] }
      for (const item of subscriptions) {
        const session = sessionById.get(item.sessionId)
        let reason: string | null = null
        if (!user || !user.isActive) reason = "USER_BLOCKED"
        else if (!session || session.revokedAt) reason = "SESSION_ENDED"
        else if (session.expiresAt.getTime() <= now.getTime()) reason = "SESSION_EXPIRED"
        else if (session.sessionVersion !== user.sessionVersion) reason = "SESSION_ENDED"
        if (reason) check.revoked.push({ id: item.id, reason })
        else check.active.push({ id: item.id, endpoint: item.endpoint, p256dh: item.p256dh, auth: item.auth })
      }
      return check
    },

    async revoke(ids, reason, now) {
      if (ids.length === 0) return
      await db.pushSubscription.updateMany({
        where: { id: { in: ids }, revokedAt: null },
        data: { revokedAt: now, revokeReason: reason },
      })
    },

    async recordSuccess(id, now) {
      await db.pushSubscription.update({ where: { id }, data: { lastSuccessAt: now, failures: 0 } })
    },

    async recordFailure(id) {
      await db.pushSubscription.update({ where: { id }, data: { failures: { increment: 1 } } })
    },

    async finish(deliveryId, status, error, now) {
      await db.notificationDelivery.update({
        where: { id: deliveryId },
        data: { status, error, ...(status === "SENT" ? { sentAt: now } : {}) },
      })
    },
  }
}
