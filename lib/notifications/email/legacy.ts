/**
 * Совместимость с почтой Этапа 1 (`lib/mailer.ts`): прежние сигнатуры и
 * результат `MailDeliveryResult`, но письмо всегда проходит через очередь.
 *
 * - SMTP не настроен → `not-configured`; в журнале очереди запись «пропущено»
 *   (HANDOVER.md: пропуск в журнале, не ложный успех).
 * - SMTP настроен → письмо в очереди и сразу одна попытка: `delivered: true`,
 *   только если SMTP принял письмо. При временной ошибке — `failed` с
 *   `queued: true`: письмо уйдёт повтором.
 */
import { errorCode, silentLog, type NotificationLogger } from "../log"
import type { DeliverOutcome } from "./outbox"
import type { EnqueueEmailInput } from "./index"
import { plainTextToHtml } from "./render"

export interface MailMessage {
  to: string
  subject: string
  text: string
  html?: string
}

export type MailDeliveryResult =
  | { delivered: true }
  | { delivered: false; reason: "not-configured" | "failed"; queued?: true }

export type MailOptions = {
  category?: string
  /** Письмо со ссылкой-ключом: текст стирается из журнала после отправки. */
  sensitive?: boolean
  /** После этого момента письмо не отправляется (ссылка всё равно истекла). */
  expiresAt?: Date | null
}

export type LegacyMailerDeps = {
  isConfigured: () => boolean
  /** Есть ли БД для журнала (в unit-тестах её нет). */
  hasDatabase: () => boolean
  enqueue: (input: EnqueueEmailInput) => Promise<string>
  deliverNow: (id: string) => Promise<DeliverOutcome>
  clock?: () => Date
  logger?: NotificationLogger
}

const PASSWORD_RESET_TTL_MS = 30 * 60 * 1000

export function createLegacyMailer(deps: LegacyMailerDeps) {
  const log = deps.logger ?? silentLog
  const clock = deps.clock ?? (() => new Date())

  function toQueueInput(message: MailMessage, options: MailOptions, skippedReason: string | null): EnqueueEmailInput {
    return {
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html ?? plainTextToHtml(message.text),
      category: options.category ?? "legacy",
      sensitive: options.sensitive ?? false,
      expiresAt: options.expiresAt ?? null,
      skippedReason,
    }
  }

  async function journalSkipped(message: MailMessage, options: MailOptions) {
    if (!deps.hasDatabase()) return
    try {
      await deps.enqueue(toQueueInput(message, options, "SMTP_NOT_CONFIGURED"))
    } catch {
      log.warn("mail.journalFailed", { category: options.category ?? "legacy" })
    }
  }

  async function sendMailSafe(message: MailMessage, options: MailOptions = {}): Promise<MailDeliveryResult> {
    if (!message.to.trim()) {
      log.error("mail.emptyRecipient", { category: options.category ?? "legacy" })
      return { delivered: false, reason: "failed" }
    }
    if (!deps.isConfigured()) {
      log.info("mail.skipped", { reason: "SMTP_NOT_CONFIGURED", category: options.category ?? "legacy" })
      await journalSkipped(message, options)
      return { delivered: false, reason: "not-configured" }
    }
    let id: string
    try {
      id = await deps.enqueue(toQueueInput(message, options, null))
    } catch {
      log.error("mail.enqueueFailed", { category: options.category ?? "legacy" })
      return { delivered: false, reason: "failed" }
    }
    let outcome: DeliverOutcome
    try {
      outcome = await deps.deliverNow(id)
    } catch (error) {
      // Неверные реквизиты SMTP или сбой БД: письмо осталось в очереди.
      log.error("mail.deliverFailed", { category: options.category ?? "legacy", code: errorCode(error) })
      outcome = "RETRY"
    }
    if (outcome === "SENT") return { delivered: true }
    if (outcome === "SKIPPED") return { delivered: false, reason: "not-configured" }
    // QUEUED — письмо уже в EmailOutbox: в режиме connector_relay его заберёт LAN-шлюз.
    // Это не отказ доставки: иначе сервис сброса пароля аннулирует ещё живую ссылку.
    if (outcome === "QUEUED" || outcome === "RETRY" || outcome === "BUSY" || outcome === "RATE_LIMITED") {
      return { delivered: false, reason: "failed", queued: true }
    }
    return { delivered: false, reason: "failed" }
  }

  /** Фоновая постановка в очередь без ожидания отправки. */
  function sendMailBackground(message: MailMessage, options: MailOptions = {}) {
    if (!deps.isConfigured()) {
      void journalSkipped(message, options)
      return
    }
    void deps.enqueue(toQueueInput(message, options, null)).catch(() => {
      log.error("mail.enqueueFailed", { category: options.category ?? "legacy" })
    })
  }

  /**
   * Сброс пароля: исключение только если письмо точно не уйдёт — тогда
   * сервис сброса аннулирует ключ. Временная ошибка — письмо уйдёт повтором,
   * пока ссылка действует.
   */
  async function sendPasswordResetMail(input: { to: string; resetLink: string }) {
    const result = await sendMailSafe(
      {
        to: input.to,
        subject: "Восстановление доступа ООО «УК ЭТРО»",
        text: `Чтобы задать новый пароль, откройте ссылку:\n${input.resetLink}\n\nСсылка действует 30 минут.`,
      },
      {
        category: "auth.password-reset",
        sensitive: true,
        expiresAt: new Date(clock().getTime() + PASSWORD_RESET_TTL_MS),
      },
    )
    if (result.delivered) return
    if (result.reason === "not-configured") throw new Error("SMTP_NOT_CONFIGURED")
    if (result.queued) return
    throw new Error("SMTP_TRANSPORT_FAILED")
  }

  return { sendMailSafe, sendMailBackground, sendPasswordResetMail }
}
