/**
 * SMTP-транспорт (nodemailer). Единственное место, где подключается
 * nodemailer: остальной код шлёт письма только через очередь `EmailOutbox`.
 */
import type { SmtpConfig } from "./config"

export type OutgoingMail = {
  to: string
  subject: string
  text: string
  html: string | null
  /** id записи очереди — попадает в Message-ID для поиска в журнале почтового сервера. */
  outboxId: string
}

export interface MailTransport {
  send(mail: OutgoingMail): Promise<void>
  close(): void
}

export type MailTransportFactory = () => Promise<MailTransport | null>

export async function createSmtpTransport(config: SmtpConfig): Promise<MailTransport> {
  const nodemailer = await import("nodemailer")
  const transporter = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: config.user ? { user: config.user, pass: config.password ?? "" } : undefined,
    connectionTimeout: config.timeoutMs,
    greetingTimeout: config.timeoutMs,
    socketTimeout: config.timeoutMs,
  })
  const domain = config.fromAddress.split("@")[1] ?? "uketro.local"
  return {
    async send(mail) {
      await transporter.sendMail({
        // Разрешённый отправитель (ТЗ 3.3.6): адрес «От» и envelope только из SMTP_FROM.
        from: config.from,
        envelope: { from: config.fromAddress, to: mail.to },
        to: mail.to,
        replyTo: config.replyTo ?? undefined,
        subject: mail.subject,
        text: mail.text,
        html: mail.html ?? undefined,
        messageId: `<${mail.outboxId}@${domain}>`,
        headers: {
          // RFC 3834: автоответы и «нет на месте» на уведомления не отправляются.
          "Auto-Submitted": "auto-generated",
          "X-Auto-Response-Suppress": "All",
        },
      })
    },
    close() {
      transporter.close()
    },
  }
}

export type SendFailure = { permanent: boolean; code: string; message: string }

const TRANSIENT_CODES = new Set(["ECONNECTION", "ETIMEDOUT", "ESOCKET", "EDNS", "EAUTH", "ECONNRESET", "ECONNREFUSED", "EPROTOCOL"])
const PERMANENT_CODES = new Set(["EENVELOPE", "EMESSAGE"])

function maskEmails(value: string): string {
  return value.replace(/[^\s<>@"',;:]+@[^\s<>@"',;:]+/g, "<адрес>")
}

/**
 * 5xx ответа SMTP (адрес не существует, отклонено политикой) — окончательная
 * ошибка; сеть, тайм-аут, 4xx и ошибка входа — повтор позже. Текст ошибки
 * сохраняется в журнал без адресов.
 */
export function classifySendError(error: unknown): SendFailure {
  const record = (error && typeof error === "object" ? error : {}) as {
    code?: unknown
    responseCode?: unknown
    response?: unknown
    message?: unknown
  }
  const responseCode = typeof record.responseCode === "number" ? record.responseCode : null
  const code = typeof record.code === "string" ? record.code : responseCode ? `SMTP_${responseCode}` : "SEND_FAILED"
  const raw = typeof record.response === "string" ? record.response : typeof record.message === "string" ? record.message : ""
  const message = maskEmails(raw).replace(/\s+/g, " ").trim().slice(0, 300)
  let permanent = false
  // Ошибка входа (535) — настройка, а не адресат: письмо ждёт исправления реквизитов.
  if (TRANSIENT_CODES.has(code)) permanent = false
  else if (responseCode !== null) permanent = responseCode >= 500 && responseCode < 600
  else permanent = PERMANENT_CODES.has(code)
  return { permanent, code, message }
}
