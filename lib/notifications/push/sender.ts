/**
 * Отправка веб-уведомлений (ТЗ 3.3.4, 3.3.5). Задача планировщика
 * `notifications.push` берёт доставки канала PUSH в статусе CREATED и
 * отправляет на действующие подписки получателя.
 *
 * - Текст внешнего уведомления нейтральный (`EVENT_DEFINITIONS[тип].push`):
 *   без содержания писем, документов, финансов и персональных подробностей.
 *   Подробности — в ленте после входа по ссылке.
 * - Подписка действует, пока жив сеанс, в котором она создана, и пользователь
 *   активен; иначе она отзывается до отправки (выход, блокировка, истечение).
 * - Ответ 404/410 — подписка больше не существует, отзывается.
 * - «Передано» = push-сервис принял сообщение (SENT); это не «прочитано».
 */
import { EVENT_DEFINITIONS, isNotificationEventType } from "../events"
import { errorCode, silentLog, type NotificationLogger } from "../log"
import { PUSH_MAX_AGE_MS, PUSH_MAX_ATTEMPTS } from "./config"

export type PushDelivery = {
  id: string
  userId: string
  eventType: string
  link: string | null
  notificationId: string
  createdAt: Date
  /** Номер попытки после захвата. */
  attempts: number
}

export type PushTarget = {
  id: string
  endpoint: string
  p256dh: string
  auth: string
}

export type PushPayload = {
  title: string
  body: string
  url: string
  tag: string
}

export type SubscriptionCheck = { active: PushTarget[]; revoked: Array<{ id: string; reason: string }> }

export interface PushStore {
  /** Захват доставок CREATED (сравнение с обменом по номеру попытки). */
  claimDue(now: Date, limit: number): Promise<PushDelivery[]>
  /** Подписки пользователя: действующие и те, что пора отозвать (сеанс завершён, пользователь заблокирован). */
  subscriptionsFor(userId: string, now: Date): Promise<SubscriptionCheck>
  revoke(ids: string[], reason: string, now: Date): Promise<void>
  recordSuccess(id: string, now: Date): Promise<void>
  recordFailure(id: string): Promise<void>
  finish(deliveryId: string, status: "SENT" | "FAILED" | "SKIPPED" | "CREATED", error: string | null, now: Date): Promise<void>
}

export class PushSendError extends Error {
  constructor(
    readonly statusCode: number | null,
    readonly code: string,
  ) {
    super(code)
    this.name = "PushSendError"
  }
}

/** Отправка одного сообщения на подписку; бросает `PushSendError`. */
export type PushSender = (target: PushTarget, payload: PushPayload) => Promise<void>

export type PushReport = { sent: number; skipped: number; failed: number; retried: number; revoked: number; configured: boolean }

export type PushProcessorDeps = {
  store: PushStore
  /** null — VAPID не настроен. */
  sender: () => PushSender | null
  clock?: () => Date
  logger?: NotificationLogger
  batchSize?: number
}

export function pushPayload(delivery: Pick<PushDelivery, "eventType" | "link" | "notificationId">): PushPayload {
  const text = isNotificationEventType(delivery.eventType)
    ? EVENT_DEFINITIONS[delivery.eventType].push
    : "Новое уведомление"
  return {
    title: "ООО «УК ЭТРО»",
    body: text,
    // Ссылка внутренняя; открытие требует входа (ТЗ 3.3.2).
    url: delivery.link && delivery.link.startsWith("/") && !delivery.link.startsWith("//") ? delivery.link : "/",
    tag: delivery.notificationId,
  }
}

function isGone(error: unknown) {
  return error instanceof PushSendError && (error.statusCode === 404 || error.statusCode === 410)
}

function isPermanent(error: unknown) {
  // 400 — неверный запрос, 403 — ключи VAPID не совпадают, 413 — слишком большой.
  return error instanceof PushSendError && error.statusCode !== null && [400, 403, 413].includes(error.statusCode)
}

export function createPushProcessor(deps: PushProcessorDeps) {
  const clock = deps.clock ?? (() => new Date())
  const log = deps.logger ?? silentLog
  const batchSize = deps.batchSize ?? 50

  async function deliver(delivery: PushDelivery, send: PushSender, report: PushReport) {
    const now = clock()
    if (now.getTime() - delivery.createdAt.getTime() > PUSH_MAX_AGE_MS) {
      await deps.store.finish(delivery.id, "FAILED", "PUSH_EXPIRED", now)
      report.failed += 1
      return
    }
    // Захвачена сверх лимита (процесс падал во время отправки) — не повторяем бесконечно.
    if (delivery.attempts > PUSH_MAX_ATTEMPTS) {
      await deps.store.finish(delivery.id, "FAILED", "PUSH_ATTEMPTS_EXHAUSTED", now)
      report.failed += 1
      return
    }
    const { active, revoked } = await deps.store.subscriptionsFor(delivery.userId, now)
    for (const item of revoked) {
      await deps.store.revoke([item.id], item.reason, now)
      report.revoked += 1
    }
    if (active.length === 0) {
      await deps.store.finish(delivery.id, "SKIPPED", "NO_SUBSCRIPTION", now)
      report.skipped += 1
      return
    }
    const payload = pushPayload(delivery)
    let accepted = 0
    let transient: string | null = null
    let permanent: string | null = null
    for (const target of active) {
      try {
        await send(target, payload)
        accepted += 1
        await deps.store.recordSuccess(target.id, clock())
      } catch (error) {
        const code = error instanceof PushSendError ? error.code : errorCode(error)
        if (isGone(error)) {
          await deps.store.revoke([target.id], "GONE", clock())
          report.revoked += 1
        } else {
          await deps.store.recordFailure(target.id)
          if (isPermanent(error)) permanent = code
          else transient = code
        }
      }
    }
    const finishedAt = clock()
    if (accepted > 0) {
      await deps.store.finish(delivery.id, "SENT", null, finishedAt)
      report.sent += 1
    } else if (transient && delivery.attempts < PUSH_MAX_ATTEMPTS) {
      await deps.store.finish(delivery.id, "CREATED", transient, finishedAt)
      report.retried += 1
    } else if (transient || permanent) {
      await deps.store.finish(delivery.id, "FAILED", transient ?? permanent, finishedAt)
      report.failed += 1
      log.warn("push.failed", { deliveryId: delivery.id, code: transient ?? permanent })
    } else {
      // Все подписки оказались недействительными (404/410).
      await deps.store.finish(delivery.id, "SKIPPED", "NO_SUBSCRIPTION", finishedAt)
      report.skipped += 1
    }
  }

  async function processBatch(options: { signal?: AbortSignal } = {}): Promise<PushReport> {
    const report: PushReport = { sent: 0, skipped: 0, failed: 0, retried: 0, revoked: 0, configured: true }
    const now = clock()
    const send = deps.sender()
    const claimed = await deps.store.claimDue(now, batchSize)
    for (const delivery of claimed) {
      if (options.signal?.aborted) break
      if (!send) {
        report.configured = false
        await deps.store.finish(delivery.id, "SKIPPED", "PUSH_NOT_CONFIGURED", clock())
        report.skipped += 1
        continue
      }
      await deliver(delivery, send, report)
    }
    return report
  }

  return { processBatch }
}
