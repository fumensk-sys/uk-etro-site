/**
 * Хранилище уведомлений на Prisma. Принимает клиент или клиент транзакции
 * (`Prisma.TransactionClient`), поэтому `notify(event, { tx })` пишет в ту же
 * транзакцию, что и бизнес-операция.
 */
import { Prisma, UserRole, type PrismaClient } from "@prisma/client"
import { departmentHeadIds } from "./platform"
import type { RecipientUser } from "./platform"
import type { NotificationStore, NotificationWriter, RequestContext } from "./store"

export type PrismaDb = PrismaClient | Prisma.TransactionClient

const KNOWN_ROLES = new Set<string>(Object.values(UserRole))

const recipientSelect = { id: true, role: true, email: true, firstName: true, lastName: true } as const

function isRootClient(db: PrismaDb): db is PrismaClient {
  return typeof (db as PrismaClient).$transaction === "function"
}

function premiseLabel(premise: { number: string; title: string; building: { name: string } } | null): string | null {
  if (!premise) return null
  const room = premise.title?.trim() ? premise.title.trim() : `помещение ${premise.number}`
  return `${premise.building.name}, ${room}`
}

function writer(db: PrismaDb): NotificationWriter {
  return {
    async insertEvent(event) {
      const result = await db.notificationEvent.createMany({
        data: [
          {
            id: event.id,
            type: event.type,
            entityType: event.entityType,
            entityId: event.entityId,
            actorId: event.actorId,
            idempotencyKey: event.idempotencyKey,
            payload: event.payload as Prisma.InputJsonValue,
            recipients: event.recipients,
            createdAt: event.createdAt,
          },
        ],
        // ON CONFLICT DO NOTHING: дубль ключа не прерывает транзакцию вызывающего кода.
        skipDuplicates: true,
      })
      return result.count === 1
    },
    async insertNotifications(rows) {
      await db.notification.createMany({ data: rows })
    },
    async insertDeliveries(rows) {
      await db.notificationDelivery.createMany({ data: rows })
    },
    async insertOutbox(rows) {
      await db.emailOutbox.createMany({ data: rows })
    },
  }
}

export function createPrismaNotificationStore(db: PrismaDb): NotificationStore {
  return {
    async findRule(eventType) {
      return db.notificationRule.findUnique({
        where: { eventType },
        select: { enabled: true, audiences: true, channels: true, titleTemplate: true, bodyTemplate: true },
      })
    },

    async findRequestContext(requestId): Promise<RequestContext | null> {
      const request = await db.request.findUnique({
        where: { id: requestId },
        select: {
          id: true,
          number: true,
          subject: true,
          authorId: true,
          assignedToId: true,
          departmentId: true,
          slaDeadline: true,
          status: true,
          assignedTo: { select: { firstName: true, lastName: true } },
          premise: { select: { number: true, title: true, building: { select: { name: true } } } },
        },
      })
      if (!request) return null
      const assigneeName = request.assignedTo
        ? `${request.assignedTo.firstName} ${request.assignedTo.lastName}`.trim() || null
        : null
      return {
        id: request.id,
        number: request.number,
        subject: request.subject,
        authorId: request.authorId,
        assigneeId: request.assignedToId,
        assigneeName,
        departmentId: request.departmentId,
        dueAt: request.slaDeadline,
        status: request.status,
        premiseLabel: premiseLabel(request.premise),
      }
    },

    async findUsersByIds(ids): Promise<RecipientUser[]> {
      if (ids.length === 0) return []
      return db.user.findMany({ where: { id: { in: ids }, isActive: true }, select: recipientSelect })
    },

    async findUsersByRoles(roles): Promise<RecipientUser[]> {
      const known = roles.filter((role) => KNOWN_ROLES.has(role)) as UserRole[]
      if (known.length === 0) return []
      return db.user.findMany({
        where: { role: { in: known }, isActive: true },
        select: recipientSelect,
        orderBy: { createdAt: "asc" },
        take: 500,
      })
    },

    findDepartmentHeadIds: (departmentId) => departmentHeadIds(departmentId),

    async transaction(fn) {
      if (isRootClient(db)) {
        return db.$transaction((tx) => fn(writer(tx)))
      }
      return fn(writer(db))
    },
  }
}
