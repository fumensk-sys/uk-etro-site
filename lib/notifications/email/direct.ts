/**
 * Прямая отправка писем Этапа 1 — поведение `lib/mailer.ts` до модуля
 * уведомлений, без изменений. Действует, пока флаг `notifications` выключен:
 * production не переходит на очередь `EmailOutbox`, пока её не включат явно
 * (порядок развёртывания — docs/SMTP-ACTIVATION.md).
 *
 * SMTP-реквизиты предоставляет заказчик через переменные окружения:
 *   SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM
 * Пока реквизитов нет, отправка деградирует в console.info — бизнес-операции
 * не блокируются и не падают из-за недоступной почты.
 */
import type { MailDeliveryResult, MailMessage } from "./legacy"

type Env = NodeJS.ProcessEnv | Record<string, string | undefined>

type SendMail = (mail: { from?: string; to: string; subject: string; text: string; html: string }) => Promise<unknown>

export type DirectMailerDeps = {
  env?: () => Env
  /** Транспорт SMTP; по умолчанию nodemailer по переменным окружения. */
  createTransport?: (env: Env) => Promise<{ sendMail: SendMail }>
  setTimeout?: (callback: () => void, ms: number) => unknown
}

export function isDirectSmtpConfigured(env: Env = process.env) {
  return Boolean(env.SMTP_HOST?.trim() && env.SMTP_FROM?.trim())
}

async function createNodemailerTransport(env: Env) {
  const nodemailer = await import("nodemailer")

  return nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: Number(env.SMTP_PORT ?? 587),
    secure: env.SMTP_SECURE === "true",
    auth: env.SMTP_USER
      ? { user: env.SMTP_USER, pass: env.SMTP_PASS }
      : undefined,
  })
}

export function createDirectMailer(deps: DirectMailerDeps = {}) {
  const readEnv = deps.env ?? (() => process.env)
  const createTransport = deps.createTransport ?? createNodemailerTransport
  const schedule = deps.setTimeout ?? ((callback: () => void, ms: number) => setTimeout(callback, ms))

  /**
   * Отправляет письмо, не прерывая основную бизнес-операцию.
   *
   * Результат обязателен для наблюдаемости: отсутствие SMTP не выдается за
   * доставку, а ошибка транспорта не теряется за логом.
   */
  async function sendMailSafe(message: MailMessage): Promise<MailDeliveryResult> {
    if (!message.to.trim()) {
      console.error("[mailer] send failed: recipient is empty")
      return { delivered: false, reason: "failed" }
    }

    const env = readEnv()
    if (!isDirectSmtpConfigured(env)) {
      console.info("[mailer] SMTP skip (not configured)")
      return { delivered: false, reason: "not-configured" }
    }

    try {
      const transport = await createTransport(env)
      await transport.sendMail({
        from: env.SMTP_FROM,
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

  async function sendPasswordResetMail(input: { to: string; resetLink: string }) {
    const result = await sendMailSafe({
      to: input.to,
      subject: "Восстановление доступа ООО «УК ЭТРО»",
      text: `Чтобы задать новый пароль, откройте ссылку:\n${input.resetLink}\n\nСсылка действует 30 минут.`,
    })
    if (!result.delivered) {
      throw new Error(result.reason === "not-configured" ? "SMTP_NOT_CONFIGURED" : "SMTP_TRANSPORT_FAILED")
    }
  }

  function sendMailBackground(message: MailMessage) {
    if (!isDirectSmtpConfigured(readEnv())) {
      console.info("[mailer] SMTP skip (not configured)")
      return
    }
    void Promise.race([
      sendMailSafe(message),
      new Promise<MailDeliveryResult>((resolve) => {
        schedule(() => resolve({ delivered: false, reason: "failed" }), 2000)
      }),
    ]).catch(() => {})
  }

  return { sendMailSafe, sendPasswordResetMail, sendMailBackground }
}
