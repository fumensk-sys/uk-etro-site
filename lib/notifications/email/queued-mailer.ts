/**
 * Почта Этапа 1 через очередь `EmailOutbox` — действует при включённом флаге
 * `notifications`. Загружается лениво из `lib/mailer.ts`, чтобы при
 * выключенном флаге модуль очереди и Prisma не участвовали в отправке.
 */
import { enqueueEmail, getOutboxRuntime } from "./index"
import { isSmtpConfigured } from "./config"
import { createLegacyMailer } from "./legacy"
import { notificationsLog } from "../log"

export const queuedMailer = createLegacyMailer({
  isConfigured: () => isSmtpConfigured(),
  hasDatabase: () => Boolean(process.env.DATABASE_URL?.trim()),
  enqueue: enqueueEmail,
  deliverNow: (id) => getOutboxRuntime().deliverNow(id),
  logger: notificationsLog,
})
