/** Web Push в рабочем окружении: Prisma, VAPID из окружения, сеанс из cookie. */
import { readSessionFromRequest } from "@/lib/auth/session-service"
import { prisma } from "@/lib/prisma"
import { requireSameOrigin } from "@/lib/security/request-security"
import { notificationsLog } from "../log"
import { MAX_SUBSCRIPTIONS_PER_USER, readVapidConfig } from "./config"
import { createPrismaPushStore } from "./prisma-store"
import { createPushProcessor } from "./sender"
import { createSubscriptionHandlers, type SubscriptionStore } from "./subscriptions-route"
import { createWebPushSender } from "./web-push-sender"

export function createPrismaSubscriptionStore(db = prisma): SubscriptionStore {
  return {
    async upsert(subscription, now) {
      const data = {
        userId: subscription.userId,
        sessionId: subscription.sessionId,
        p256dh: subscription.p256dh,
        auth: subscription.auth,
        userAgent: subscription.userAgent,
        createdAt: now,
        failures: 0,
        revokedAt: null,
        revokeReason: null,
      }
      await db.pushSubscription.upsert({
        where: { endpoint: subscription.endpoint },
        create: { endpoint: subscription.endpoint, ...data },
        update: data,
      })
    },
    async trim(userId, keep, now) {
      const extra = await db.pushSubscription.findMany({
        where: { userId, revokedAt: null },
        orderBy: { createdAt: "desc" },
        skip: keep,
        select: { id: true },
      })
      if (extra.length === 0) return
      await db.pushSubscription.updateMany({
        where: { id: { in: extra.map((row) => row.id) } },
        data: { revokedAt: now, revokeReason: "LIMIT" },
      })
    },
    async revokeByEndpoint(userId, endpoint, reason, now) {
      const result = await db.pushSubscription.updateMany({
        where: { userId, endpoint, revokedAt: null },
        data: { revokedAt: now, revokeReason: reason },
      })
      return result.count > 0
    },
  }
}

export const pushSubscriptionHandlers = createSubscriptionHandlers({
  getSession: async (request) => {
    const session = await readSessionFromRequest(request)
    return session ? { userId: session.userId, sessionId: session.sessionId } : null
  },
  store: () => createPrismaSubscriptionStore(),
  publicKey: () => readVapidConfig()?.publicKey ?? null,
  requireSameOrigin: (request) => requireSameOrigin(request),
  logger: notificationsLog,
  maxPerUser: MAX_SUBSCRIPTIONS_PER_USER,
})

let runtime: ReturnType<typeof createPushProcessor> | null = null

export function getPushRuntime() {
  return (runtime ??= createPushProcessor({
    store: createPrismaPushStore(prisma),
    sender: () => {
      const config = readVapidConfig()
      return config ? createWebPushSender(config) : null
    },
    logger: notificationsLog,
  }))
}
