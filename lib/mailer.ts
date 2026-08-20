/**
 * Почтовые уведомления (ТЗ 5.3, Nodemailer + SMTP).
 *
 * SMTP-реквизиты предоставляет заказчик через переменные окружения:
 *   SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM
 * Пока реквизитов нет, отправка деградирует в console.info — бизнес-операции
 * не блокируются и не падают из-за недоступной почты.
 */

interface MailMessage {
  to: string
  subject: string
  text: string
}

export type MailDeliveryResult =
  | { delivered: true }
  | { delivered: false; reason: "not-configured" | "failed" }

function isSmtpConfigured() {
  return Boolean(process.env.SMTP_HOST?.trim() && process.env.SMTP_FROM?.trim())
}

async function createTransport() {
  const nodemailer = await import("nodemailer")

  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT ?? 587),
    secure: process.env.SMTP_SECURE === "true",
    auth: process.env.SMTP_USER
      ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
      : undefined,
  })
}

/**
 * Отправляет письмо, не прерывая основную бизнес-операцию.
 *
 * Результат обязателен для наблюдаемости: отсутствие SMTP не выдается за
 * доставку, а ошибка транспорта не теряется за логом.
 */
export async function sendMailSafe(message: MailMessage): Promise<MailDeliveryResult> {
  if (!message.to.trim()) {
    console.error("[mailer] send failed: recipient is empty")
    return { delivered: false, reason: "failed" }
  }

  if (!isSmtpConfigured()) {
    console.info("[mailer] SMTP не настроен, письмо не отправлено:", {
      to: message.to,
      subject: message.subject,
    })
    return { delivered: false, reason: "not-configured" }
  }

  try {
    const transport = await createTransport()
    await transport.sendMail({
      from: process.env.SMTP_FROM,
      to: message.to,
      subject: message.subject,
      text: message.text,
    })
    console.info("[mailer] sent", { to: message.to, subject: message.subject })
    return { delivered: true }
  } catch (error) {
    console.error("[mailer] send failed", error)
    return { delivered: false, reason: "failed" }
  }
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
