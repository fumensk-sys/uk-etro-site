/**
 * Разбор очереди писем `EmailOutbox` (ТЗ 3.3.6, п. 1.4 ДС).
 *
 * - Запись захватывается сравнением с обменом (статус + номер попытки), поэтому
 *   два слота не отправят одно письмо дважды.
 * - Ошибка сети, тайм-аут, 4xx, ошибка входа — повтор с нарастающей паузой;
 *   5xx (адрес не существует, отказ политики) или исчерпание попыток — FAILED.
 * - SMTP не настроен — SKIPPED «SMTP_NOT_CONFIGURED»: не доставлено и не ошибка.
 * - Лимиты в минуту и в час считаются по отправленным записям в БД.
 * - Письма со ссылкой-ключом (`sensitive`) после отправки или истечения
 *   теряют текст: в журнале остаются адресат, тема и статус.
 */
import { silentLog, type NotificationLogger } from "../log"
import type { DeliveryStatus, OutboxStatus } from "../store"
import { isRecipientAllowed, type OutboxLimits } from "./config"
import { classifySendError, type MailTransport, type MailTransportFactory } from "./transport"

export type ClaimedEmail = {
  id: string
  category: string
  to: string
  subject: string
  text: string
  html: string | null
  sensitive: boolean
  attempts: number
  maxAttempts: number
  expiresAt: Date | null
  deliveryId: string | null
}

export type OutboxUpdate = {
  status: Exclude<OutboxStatus, "SENDING">
  now: Date
  error: string | null
  nextAttemptAt?: Date
  /** Статус записи доставки уведомления (если письмо из `notify()`). */
  delivery: DeliveryStatus
}

export interface OutboxStore {
  countSentSince(since: Date): Promise<number>
  /** Захват записей, готовых к отправке: PENDING со сроком ≤ now или SENDING с истёкшей блокировкой. */
  claimDue(now: Date, limit: number, lockUntil: Date): Promise<ClaimedEmail[]>
  claimById(id: string, now: Date, lockUntil: Date): Promise<ClaimedEmail | null>
  finish(email: ClaimedEmail, update: OutboxUpdate): Promise<void>
  /** Захваченная запись по аренде (номеру попытки) для relay; null — аренда устарела или запись не в SENDING. */
  findLeased?(id: string, lease: number): Promise<ClaimedEmail | null>
  /** Завершение только при совпадении аренды; false — запись уже переарендована или завершена. */
  finishLeased?(email: ClaimedEmail, update: OutboxUpdate): Promise<boolean>
  /** SMTP не настроен: все ожидающие письма → SKIPPED. */
  skipAllPending(now: Date, reason: string): Promise<number>
}

/** Пауза перед попыткой n+1 после n-й неудачной: 1, 2, 5, 10, 30 мин, 1, 2, 4 ч. */
const BACKOFF_MS = [60_000, 120_000, 300_000, 600_000, 1_800_000, 3_600_000, 7_200_000, 14_400_000]
const LOCK_MS = 5 * 60_000

export function retryDelayMs(attempt: number, random: () => number = Math.random): number {
  const base = BACKOFF_MS[Math.min(Math.max(attempt, 1), BACKOFF_MS.length) - 1]
  const jitter = 1 + (random() * 0.2 - 0.1)
  return Math.round(base * jitter)
}

export type DeliverOutcome = "SENT" | "RETRY" | "FAILED" | "SKIPPED" | "EXPIRED" | "BUSY" | "RATE_LIMITED" | "QUEUED"

export type BatchReport = {
  sent: number
  retried: number
  failed: number
  skipped: number
  expired: number
  rateLimited: boolean
  smtpConfigured: boolean
  /** connector_relay: письма отправляет LAN-шлюз, обработчик их не трогает. */
  relay?: boolean
}

export type OutboxProcessorDeps = {
  store: OutboxStore
  /** null — SMTP не настроен. */
  transport: MailTransportFactory
  limits: () => OutboxLimits
  clock?: () => Date
  random?: () => number
  logger?: NotificationLogger
  /** connector_relay — очередь разбирает шлюз через /api/connector/v1/email-outbox. */
  relayMode?: () => { enabled: boolean; senderConfigured: boolean }
}

export function createOutboxProcessor(deps: OutboxProcessorDeps) {
  const clock = deps.clock ?? (() => new Date())
  const random = deps.random ?? Math.random
  const log = deps.logger ?? silentLog

  async function allowance(now: Date, limits: OutboxLimits): Promise<number> {
    const lastMinute = await deps.store.countSentSince(new Date(now.getTime() - 60_000))
    const lastHour = await deps.store.countSentSince(new Date(now.getTime() - 3_600_000))
    return Math.max(0, Math.min(limits.batchSize, limits.perMinute - lastMinute, limits.perHour - lastHour))
  }

  async function deliver(email: ClaimedEmail, transport: MailTransport, limits: OutboxLimits): Promise<DeliverOutcome> {
    const now = clock()
    if (email.expiresAt && email.expiresAt.getTime() <= now.getTime()) {
      await deps.store.finish(email, { status: "EXPIRED", now, error: "EXPIRED", delivery: "FAILED" })
      return "EXPIRED"
    }
    if (!isRecipientAllowed(email.to, limits.allowedRecipients)) {
      await deps.store.finish(email, { status: "SKIPPED", now, error: "RECIPIENT_NOT_ALLOWED", delivery: "SKIPPED" })
      return "SKIPPED"
    }
    try {
      await transport.send({ to: email.to, subject: email.subject, text: email.text, html: email.html, outboxId: email.id })
    } catch (error) {
      const failure = classifySendError(error)
      const detail = failure.message ? `${failure.code}: ${failure.message}` : failure.code
      const finishedAt = clock()
      if (failure.permanent || email.attempts >= email.maxAttempts) {
        await deps.store.finish(email, { status: "FAILED", now: finishedAt, error: detail, delivery: "FAILED" })
        log.warn("outbox.failed", { id: email.id, category: email.category, attempts: email.attempts, code: failure.code })
        return "FAILED"
      }
      const nextAttemptAt = new Date(finishedAt.getTime() + retryDelayMs(email.attempts, random))
      await deps.store.finish(email, { status: "PENDING", now: finishedAt, error: detail, nextAttemptAt, delivery: "CREATED" })
      log.info("outbox.retry", { id: email.id, attempts: email.attempts, code: failure.code })
      return "RETRY"
    }
    await deps.store.finish(email, { status: "SENT", now: clock(), error: null, delivery: "SENT" })
    return "SENT"
  }

  /**
   * Один проход очереди: вызывает задача планировщика `notifications.email-outbox`.
   * Ошибка настройки SMTP (неверный `SMTP_FROM`) — исключение: письма ждут исправления.
   */
  async function processBatch(options: { signal?: AbortSignal } = {}): Promise<BatchReport> {
    const report: BatchReport = { sent: 0, retried: 0, failed: 0, skipped: 0, expired: 0, rateLimited: false, smtpConfigured: true }
    const now = clock()
    const relay = deps.relayMode?.()
    if (relay?.enabled) {
      report.relay = true
      if (!relay.senderConfigured) {
        report.smtpConfigured = false
        report.skipped = await deps.store.skipAllPending(now, "SMTP_NOT_CONFIGURED")
      }
      return report
    }
    const transport = await deps.transport()
    if (!transport) {
      report.smtpConfigured = false
      report.skipped = await deps.store.skipAllPending(now, "SMTP_NOT_CONFIGURED")
      return report
    }
    try {
      const limits = deps.limits()
      const limit = await allowance(now, limits)
      if (limit === 0) {
        report.rateLimited = true
        return report
      }
      const claimed = await deps.store.claimDue(now, limit, new Date(now.getTime() + LOCK_MS))
      for (const email of claimed) {
        // Тайм-аут задачи: недоставленные захваченные письма вернутся в работу по истечении блокировки.
        if (options.signal?.aborted) break
        const outcome = await deliver(email, transport, limits)
        if (outcome === "SENT") report.sent += 1
        else if (outcome === "RETRY") report.retried += 1
        else if (outcome === "FAILED") report.failed += 1
        else if (outcome === "SKIPPED") report.skipped += 1
        else if (outcome === "EXPIRED") report.expired += 1
      }
      return report
    } finally {
      transport.close()
    }
  }

  /**
   * Немедленная попытка для одной записи (совместимость с `sendMailSafe`):
   * при неудаче письмо остаётся в очереди и уйдёт повтором.
   */
  async function deliverNow(id: string): Promise<DeliverOutcome> {
    const now = clock()
    if (deps.relayMode?.().enabled) return "QUEUED"
    const transport = await deps.transport()
    if (!transport) {
      await deps.store.skipAllPending(now, "SMTP_NOT_CONFIGURED")
      return "SKIPPED"
    }
    try {
      const limits = deps.limits()
      if ((await allowance(now, { ...limits, batchSize: 1 })) === 0) return "RATE_LIMITED"
      const email = await deps.store.claimById(id, now, new Date(now.getTime() + LOCK_MS))
      if (!email) return "BUSY"
      return await deliver(email, transport, limits)
    } finally {
      transport.close()
    }
  }

  return { processBatch, deliverNow }
}
