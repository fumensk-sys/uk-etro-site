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

function isSmtpConfigured() {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_FROM)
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

/** Отправка письма; ошибки логируются, но не пробрасываются. */
export async function sendMailSafe(message: MailMessage): Promise<void> {
  if (!message.to) return

  if (!isSmtpConfigured()) {
    console.info("[mailer] SMTP не настроен, письмо не отправлено:", {
      to: message.to,
      subject: message.subject,
    })
    return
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
  } catch (error) {
    console.error("[mailer] send failed", error)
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
