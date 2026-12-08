/**
 * Хранилище модуля уведомлений. Сервис зависит только от этих интерфейсов,
 * поэтому логика проверяется тестами без БД (как `lib/*-route.ts`), а
 * реализация на Prisma — в `prisma-store.ts`.
 */
import type { NotificationChannelKey } from "./events"
import type { RecipientUser } from "./platform"
import type { StoredRule } from "./rules"

export type DeliveryStatus = "CREATED" | "SENT" | "FAILED" | "SKIPPED"
export type OutboxStatus = "PENDING" | "SENDING" | "SENT" | "FAILED" | "SKIPPED" | "EXPIRED"

export type RequestContext = {
  id: string
  number?: number | null
  subject: string
  authorId: string
  assigneeId: string | null
  assigneeName: string | null
  departmentId: string | null
  dueAt: Date | null
  status: string
  premiseLabel: string | null
}

export type NewEvent = {
  id: string
  type: string
  entityType: string
  entityId: string
  actorId: string | null
  idempotencyKey: string | null
  payload: Record<string, unknown>
  recipients: number
  createdAt: Date
}

export type NewNotification = {
  id: string
  userId: string
  eventId: string
  eventType: string
  title: string
  body: string
  link: string | null
  createdAt: Date
}

export type NewDelivery = {
  id: string
  notificationId: string
  channel: Exclude<NotificationChannelKey, "IN_APP">
  status: DeliveryStatus
  error: string | null
}

export type NewOutboxMessage = {
  id: string
  category: string
  deliveryId: string | null
  to: string
  subject: string
  text: string
  html: string | null
  sensitive: boolean
  status: OutboxStatus
  maxAttempts: number
  nextAttemptAt: Date
  expiresAt: Date | null
  lastError: string | null
  dedupKey: string | null
}

export interface NotificationReader {
  findRule(eventType: string): Promise<StoredRule | null>
  findRequestContext(requestId: string): Promise<RequestContext | null>
  /** Только активные пользователи. */
  findUsersByIds(ids: string[]): Promise<RecipientUser[]>
  /** Только активные пользователи ролей, существующих в enum `UserRole`. */
  findUsersByRoles(roles: string[]): Promise<RecipientUser[]>
  findDepartmentHeadIds(departmentId: string): Promise<string[]>
}

export interface NotificationWriter {
  /** false — событие с этим ключом идемпотентности уже есть. */
  insertEvent(event: NewEvent): Promise<boolean>
  insertNotifications(rows: NewNotification[]): Promise<void>
  insertDeliveries(rows: NewDelivery[]): Promise<void>
  insertOutbox(rows: NewOutboxMessage[]): Promise<void>
}

export interface NotificationStore extends NotificationReader {
  /** Внутри транзакции вызывающего кода (`notify(event, { tx })`) — без вложенной. */
  transaction<T>(fn: (writer: NotificationWriter) => Promise<T>): Promise<T>
}
