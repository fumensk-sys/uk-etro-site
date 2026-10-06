/**
 * Почта Этапа 1 (ТЗ 5.3, п. 1.4 ДС): прежние функции и сигнатуры.
 *
 * - Флаг `notifications` выключен (production по умолчанию) — прежняя прямая
 *   отправка через SMTP без очереди, поведение Этапа 1 не меняется
 *   (`lib/notifications/email/direct.ts`).
 * - Флаг включён — письма идут через очередь `EmailOutbox`: повторы, журнал
 *   ошибок, лимиты, разрешённый отправитель (`lib/notifications/email/legacy.ts`).
 *   Включать флаг — только после миграций модуля (docs/SMTP-ACTIVATION.md).
 *
 * Новый код уведомляет через `notify()` из `@/lib/notifications`.
 *
 * SMTP-реквизиты Заказчика задаются переменными окружения:
 *   SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM, SMTP_SECURE
 */
import { getCapability } from "@/lib/capabilities"
import { createDirectMailer, isDirectSmtpConfigured } from "@/lib/notifications/email/direct"
import type { MailDeliveryResult, MailMessage, MailOptions } from "@/lib/notifications/email/legacy"

export type { MailDeliveryResult, MailMessage, MailOptions } from "@/lib/notifications/email/legacy"

/** SMTP считается настроенным при `SMTP_HOST` и `SMTP_FROM` (как на Этапе 1). */
export const isSmtpConfigured = isDirectSmtpConfigured

const direct = createDirectMailer()

function queueEnabled() {
  return getCapability("notifications").enabled
}

async function queued() {
  return (await import("@/lib/notifications/email/queued-mailer")).queuedMailer
}

/** Отправляет письмо, не прерывая основную бизнес-операцию. */
export async function sendMailSafe(message: MailMessage, options: MailOptions = {}): Promise<MailDeliveryResult> {
  if (!queueEnabled()) return direct.sendMailSafe(message)
  return (await queued()).sendMailSafe(message, options)
}

export async function sendPasswordResetMail(input: { to: string; resetLink: string }) {
  if (!queueEnabled()) return direct.sendPasswordResetMail(input)
  return (await queued()).sendPasswordResetMail(input)
}

/** Письмо без ожидания отправки. */
export function sendMailBackground(message: MailMessage, options: MailOptions = {}) {
  if (!queueEnabled()) {
    direct.sendMailBackground(message)
    return
  }
  void queued()
    .then((mailer) => mailer.sendMailBackground(message, options))
    .catch(() => console.error("[mailer] queue unavailable"))
}

/** Email всех активных администраторов — для уведомлений о новых заявках. */
export async function getAdminEmails(): Promise<string[]> {
  try {
    const { prisma } = await import("@/lib/prisma")
    const admins = await prisma.user.findMany({
      where: { role: "ADMIN", isActive: true },
      select: { email: true },
    })
    return admins.map((admin) => admin.email)
  } catch (error) {
    console.error("[mailer] getAdminEmails failed", error)
    return []
  }
}
