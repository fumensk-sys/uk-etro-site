/**
 * Внутренняя лента уведомлений пользователя (ТЗ 3.3.1, 3.3.5). Лента
 * работает без push и без почты; прочтение отмечается отдельно от передачи
 * каналу (`NotificationDelivery`).
 */
import type { PrismaClient } from "@prisma/client"

export type FeedItem = {
  id: string
  eventType: string
  title: string
  body: string
  link: string | null
  createdAt: Date
  readAt: Date | null
  isRead: boolean
}

export type MarkReadTarget = { ids: string[] } | { all: true }

export interface FeedStore {
  list(
    userId: string,
    options: { unreadOnly: boolean; readOnly?: boolean; skip: number; take: number },
  ): Promise<{ items: FeedItem[]; total: number }>
  countUnread(userId: string): Promise<number>
  /** Отмечает прочитанными только уведомления этого пользователя; возвращает число изменённых. */
  markRead(userId: string, target: MarkReadTarget, now: Date): Promise<number>
}

const itemSelect = {
  id: true,
  eventType: true,
  title: true,
  body: true,
  link: true,
  createdAt: true,
  readAt: true,
  isRead: true,
} as const

export function createPrismaFeedStore(db: PrismaClient): FeedStore {
  return {
    async list(userId, { unreadOnly, readOnly, skip, take }) {
      const where = { userId, ...(unreadOnly ? { isRead: false } : {}), ...(readOnly ? { isRead: true } : {}) }
      const [items, total] = await Promise.all([
        db.notification.findMany({
          where,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          skip,
          take,
          select: itemSelect,
        }),
        db.notification.count({ where }),
      ])
      return { items, total }
    },

    countUnread(userId) {
      return db.notification.count({ where: { userId, isRead: false } })
    },

    async markRead(userId, target, now) {
      const result = await db.notification.updateMany({
        where: { userId, isRead: false, ...("ids" in target ? { id: { in: target.ids } } : {}) },
        data: { isRead: true, readAt: now },
      })
      return result.count
    },
  }
}
