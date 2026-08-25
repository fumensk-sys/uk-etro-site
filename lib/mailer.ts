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
  html?: string
}

export type MailDeliveryResult =
  | { delivered: true }
  | { delivered: false; reason: "not-configured" | "failed" }

export function isSmtpConfigured(env: NodeJS.ProcessEnv = process.env) {
  return Boolean(env.SMTP_HOST?.trim() && env.SMTP_FROM?.trim())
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
    console.info("[mailer] SMTP skip (not configured)")
    return { delivered: false, reason: "not-configured" }
  }

  try {
    const transport = await createTransport()
    await transport.sendMail({
      from: process.env.SMTP_FROM,
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html ?? `<p>${message.text.replace(/\n/g, "<br/>")}</p>`,
    })
    console.info("[mailer] sent")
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


export async function sendPasswordResetMail(input: { to: string; resetLink: string }) {
  const result = await sendMailSafe({
    to: input.to,
    subject: "Восстановление доступа УК ЭТРО",
    text: `Чтобы задать новый пароль, откройте ссылку:\n${input.resetLink}\n\nСсылка действует 30 минут.`,
  })
  if (!result.delivered) {
    throw new Error(result.reason === "not-configured" ? "SMTP_NOT_CONFIGURED" : "SMTP_TRANSPORT_FAILED")
  }
}

export function sendMailBackground(message: MailMessage) {
  if (!isSmtpConfigured()) {
    console.info("[mailer] SMTP skip (not configured)")
    return
  }
  void Promise.race([
    sendMailSafe(message),
    new Promise<MailDeliveryResult>((resolve) => {
      setTimeout(() => resolve({ delivered: false, reason: "failed" }), 2000)
    }),
  ]).catch(() => {})
}
