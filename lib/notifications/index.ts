/**
 * Публичный интерфейс модуля уведомлений (ТЗ 3.3) для всех модулей платформы.
 *
 *   import { notify, notificationKey } from "@/lib/notifications"
 *
 *   await notify({ type: "request.assigned", requestId, assigneeId, actorId })
 *
 * - Флаг `notifications` выключен — `notify()` возвращает
 *   `{ status: "skipped", reason: "FEATURE_DISABLED" }` и ничего не пишет.
 * - Вне транзакции `notify()` не бросает исключений: сбой уведомления не
 *   ломает бизнес-операцию, результат и код ошибки возвращаются и пишутся в журнал.
 * - Внутри транзакции передайте `{ tx }`: уведомления зафиксируются вместе с
 *   изменением, ошибка БД прервёт транзакцию как обычно.
 * - Повтор с тем же `idempotencyKey` (или тем же `requestEventId`) не создаёт
 *   второго события — так планировщик не дублирует напоминания (ТЗ 3.3.3).
 * - Письма не отправляются в запросе: они встают в очередь `EmailOutbox`,
 *   которую разбирает планировщик с повторами и журналом ошибок (ТЗ 3.3.6).
 */
import type { Prisma } from "@prisma/client"
import { getCapability } from "@/lib/capabilities"
import { prisma } from "@/lib/prisma"
import { getConfiguredPublicOrigin } from "@/lib/public-url"
import { isSmtpConfigured, readOutboxLimits, readSmtpConfig } from "./email/config"
import type { DomainEvent } from "./events"
import { getNotificationTimezone } from "./format"
import { readDeadlineSettings } from "./deadlines/settings"
import { isPushConfigured } from "./push/config"
import { errorCode, notificationsLog } from "./log"
import { createPrismaNotificationStore } from "./prisma-store"
import { createNotifier, type EmailChannelState, type NotifyResult } from "./service"

export {
  EVENT_DEFINITIONS,
  NOTIFICATION_EVENT_TYPES,
  NOTIFICATION_AUDIENCES,
  NOTIFICATION_CHANNELS,
  notificationKey,
  type DomainEvent,
  type NotificationEventType,
  type NotificationAudience,
  type NotificationChannelKey,
} from "./events"
export type { NotifyResult } from "./service"

export type NotifyOptions = {
  /** Клиент транзакции Prisma: уведомления фиксируются вместе с изменением. */
  tx?: Prisma.TransactionClient
}

function emailChannelState(): EmailChannelState {
  const limits = readOutboxLimits()
  let configured = isSmtpConfigured()
  if (configured) {
    try {
      readSmtpConfig()
    } catch {
      configured = false
    }
  }
  return { configured, allowedRecipients: limits.allowedRecipients, maxAttempts: limits.maxAttempts }
}

function publicOrigin(): string | null {
  try {
    return getConfiguredPublicOrigin()
  } catch {
    return null
  }
}

export async function notify(event: DomainEvent, options: NotifyOptions = {}): Promise<NotifyResult> {
  const notifier = createNotifier({
    store: createPrismaNotificationStore(options.tx ?? prisma),
    // Флаг выключен — notify() ничего не пишет: новые таблицы не нужны, пока модуль не включён.
    enabled: () => getCapability("notifications").enabled,
    logger: notificationsLog,
    email: emailChannelState,
    pushConfigured: () => isPushConfigured(),
    reminderLeadMs: () => readDeadlineSettings().reminderLeadMs,
    publicOrigin,
    timezone: () => getNotificationTimezone(),
  })
  if (options.tx) return notifier(event)
  try {
    return await notifier(event)
  } catch (error) {
    const code = errorCode(error)
    notificationsLog.error("notify.failed", {
      type: typeof (event as { type?: unknown }).type === "string" ? (event as { type: string }).type : null,
      code,
    })
    return { status: "failed", code }
  }
}
