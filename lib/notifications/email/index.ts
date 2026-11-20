/**
 * Очередь писем в рабочем окружении: Prisma + SMTP из переменных окружения.
 * Другие модули письма напрямую не шлют — только `notify()` или (для старых
 * вызовов Этапа 1) `sendMailSafe` из `lib/mailer.ts`, который тоже идёт через очередь.
 */
import { prisma } from "@/lib/prisma"
import { notificationsLog } from "../log"
import { isSmtpConfigured, isValidEmailAddress, readEmailTransport, readOutboxLimits, readSmtpConfig } from "./config"
import { createOutboxProcessor } from "./outbox"
import { createPrismaOutboxStore } from "./prisma-outbox-store"
import { createRelayService } from "./relay"
import { sanitizeSubject } from "./render"
import { createSmtpTransport, type MailTransport } from "./transport"

/**
 * null — SMTP не настроен (письма помечаются «пропущено»). Неверные реквизиты
 * (`SMTP_FROM`, `SMTP_PORT`) — исключение `SmtpConfigError`: письма остаются
 * в очереди, ошибка видна в журнале запусков планировщика.
 */
export async function smtpTransportFromEnv(): Promise<MailTransport | null> {
  const config = readSmtpConfig()
  return config ? createSmtpTransport(config) : null
}

export function createOutboxRuntime() {
  return createOutboxProcessor({
    store: createPrismaOutboxStore(prisma),
    transport: smtpTransportFromEnv,
    limits: () => readOutboxLimits(),
    logger: notificationsLog,
    relayMode: () => ({ enabled: readEmailTransport() === "connector_relay", senderConfigured: isSmtpConfigured() }),
  })
}

let relayService: ReturnType<typeof createRelayService> | null = null

/** Relay через LAN-шлюз (EMAIL_TRANSPORT=connector_relay). */
export function getRelayService() {
  return (relayService ??= createRelayService({ store: createPrismaOutboxStore(prisma), logger: notificationsLog }))
}

let runtime: ReturnType<typeof createOutboxRuntime> | null = null

/** Общий обработчик очереди процесса (планировщик и `sendMailSafe`). */
export function getOutboxRuntime() {
  return (runtime ??= createOutboxRuntime())
}

export type EnqueueEmailInput = {
  to: string
  subject: string
  text: string
  html?: string | null
  /** Источник письма для журнала: `auth.password-reset`, `legacy`, … */
  category: string
  sensitive?: boolean
  expiresAt?: Date | null
  dedupKey?: string | null
  /** SKIPPED с причиной — запись только для журнала, отправки не будет. */
  skippedReason?: string | null
}

/** Ставит письмо в очередь; возвращает id записи `EmailOutbox`. */
export async function enqueueEmail(input: EnqueueEmailInput): Promise<string> {
  const to = input.to.trim().toLowerCase()
  const skip = input.skippedReason ?? (isValidEmailAddress(to) ? null : "INVALID_RECIPIENT")
  const row = await prisma.emailOutbox.create({
    data: {
      category: input.category.slice(0, 100),
      to: to.slice(0, 254),
      subject: sanitizeSubject(input.subject),
      text: input.text,
      html: input.html ?? null,
      sensitive: input.sensitive ?? false,
      status: skip ? "SKIPPED" : "PENDING",
      lastError: skip,
      maxAttempts: readOutboxLimits().maxAttempts,
      expiresAt: input.expiresAt ?? null,
      dedupKey: input.dedupKey ?? null,
      ...(skip && input.sensitive ? { text: "[текст не сохраняется: письмо содержало ссылку-ключ]", html: null } : {}),
    },
    select: { id: true },
  })
  return row.id
}
