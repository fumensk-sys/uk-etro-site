/**
 * Почта Этапа 1 — совместимая обёртка над очередью писем (ТЗ 3.3.6, п. 1.4 ДС).
 *
 * Новый код уведомляет через `notify()` из `@/lib/notifications`. Здесь
 * остаются прежние функции, чтобы не ломать вызовы; все они идут через
 * `EmailOutbox` (повторы, журнал ошибок, лимиты, разрешённый отправитель).
 *
 * SMTP-реквизиты Заказчика задаются переменными окружения:
 *   SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM, SMTP_SECURE
 * Пока их нет, результат — `not-configured`, а в журнале очереди — «пропущено».
 */
import { prisma } from "@/lib/prisma"
import { isSmtpConfigured } from "@/lib/notifications/email/config"
import { enqueueEmail, getOutboxRuntime } from "@/lib/notifications/email"
import { createLegacyMailer } from "@/lib/notifications/email/legacy"
import { notificationsLog } from "@/lib/notifications/log"

export { isSmtpConfigured }
export type { MailDeliveryResult, MailMessage, MailOptions } from "@/lib/notifications/email/legacy"

const mailer = createLegacyMailer({
  isConfigured: () => isSmtpConfigured(),
  hasDatabase: () => Boolean(process.env.DATABASE_URL?.trim()),
  enqueue: enqueueEmail,
  deliverNow: (id) => getOutboxRuntime().deliverNow(id),
  logger: notificationsLog,
})

/** Письмо через очередь с немедленной попыткой; бизнес-операцию не прерывает. */
export const sendMailSafe = mailer.sendMailSafe

/** Письмо в очередь без ожидания отправки. */
export const sendMailBackground = mailer.sendMailBackground

export const sendPasswordResetMail = mailer.sendPasswordResetMail

/** Email всех активных администраторов. */
export async function getAdminEmails(): Promise<string[]> {
  try {
    const admins = await prisma.user.findMany({
      where: { role: "ADMIN", isActive: true },
      select: { email: true },
    })
    return admins.map((admin) => admin.email)
  } catch {
    notificationsLog.error("mail.adminEmailsFailed")
    return []
  }
}
