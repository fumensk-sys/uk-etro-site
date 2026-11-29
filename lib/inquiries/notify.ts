import { siteConfig } from "@/lib/site-config"
import type { MailDeliveryResult } from "@/lib/mailer"
import { formatInquiryNumber } from "./labels"

/**
 * Подтверждение регистрации обращения заявителю (ТЗ 3.1.3): номер обращения на
 * указанную электронную почту, если почтовый канал работает.
 *
 * Письмо не повторяет текст из формы: иначе форму можно использовать для рассылки
 * произвольного содержания на чужие адреса. До очереди уведомлений чата 4 письмо
 * уходит через sendMailSafe; после неё — через notify() одной заменой в production.ts.
 */

export type InquiryConfirmationTarget = {
  id: string
  number: number
  email: string | null
  serviceLabel: string
}

export type ConfirmationOutcome = "delivered" | "not-configured" | "failed" | "no-email"

export function buildConfirmationMail(input: { number: number; serviceLabel: string }) {
  const number = formatInquiryNumber(input.number)
  return {
    subject: `Обращение ${number} зарегистрировано — ${siteConfig.shortName}`,
    text: [
      "Здравствуйте!",
      "",
      `Ваше обращение зарегистрировано под номером ${number}.`,
      `Услуга: ${input.serviceLabel}.`,
      "Ответственный сотрудник свяжется с вами по телефону или электронной почте, указанным в обращении.",
      "",
      "Если вы не отправляли обращение, просто не отвечайте на это письмо.",
      "",
      `${siteConfig.legalName}, ${siteConfig.phone}`,
    ].join("\n"),
  }
}

export async function sendInquiryConfirmation(
  deps: {
    sendMail: (message: { to: string; subject: string; text: string }) => Promise<MailDeliveryResult>
    recordConfirmation: (inquiryId: string, outcome: Exclude<ConfirmationOutcome, "no-email">) => Promise<void>
  },
  inquiry: InquiryConfirmationTarget,
): Promise<ConfirmationOutcome> {
  if (!inquiry.email) return "no-email"
  const mail = buildConfirmationMail(inquiry)
  let outcome: Exclude<ConfirmationOutcome, "no-email">
  try {
    const result = await deps.sendMail({ to: inquiry.email, ...mail })
    outcome = result.delivered ? "delivered" : result.reason
  } catch {
    outcome = "failed"
  }
  await deps.recordConfirmation(inquiry.id, outcome)
  return outcome
}
