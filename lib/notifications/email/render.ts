/**
 * Письмо уведомления: тема = заголовок, текст = текст уведомления и ссылка
 * в кабинет. В письме только то, что видно в ленте; HTML собирается из
 * экранированного текста, без пользовательской разметки.
 */
import { escapeHtml } from "../templates"

export type RenderedEmail = { subject: string; text: string; html: string }

const FOOTER = "ООО «УК ЭТРО». Это автоматическое уведомление, отвечать на него не нужно."

/** Перевод строки в заголовке письма — путь к подмене заголовков. */
export function sanitizeSubject(value: string): string {
  return value.replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim().slice(0, 200) || "Уведомление ООО «УК ЭТРО»"
}

export function renderNotificationEmail(input: {
  title: string
  body: string
  link: string | null
}): RenderedEmail {
  const subject = sanitizeSubject(input.title)
  const lines = [input.body.trim()]
  if (input.link) lines.push("", `Открыть в личном кабинете: ${input.link}`)
  lines.push("", "—", FOOTER)
  const text = lines.join("\n")

  const paragraphs = input.body
    .trim()
    .split(/\n{2,}/)
    .filter(Boolean)
    .map((part) => `<p style="margin:0 0 12px">${escapeHtml(part).replace(/\n/g, "<br>")}</p>`)
    .join("")
  const button = input.link
    ? `<p style="margin:20px 0"><a href="${escapeHtml(input.link)}" style="display:inline-block;padding:10px 18px;border-radius:6px;background:#1f3a5f;color:#ffffff;text-decoration:none">Открыть в личном кабинете</a></p>`
    : ""
  const html = [
    '<!doctype html><html lang="ru"><body style="margin:0;padding:24px;background:#f5f6f8;font-family:Arial,Helvetica,sans-serif;color:#1d232b">',
    '<div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #dfe3e8;border-radius:8px;padding:24px">',
    `<h1 style="margin:0 0 16px;font-size:18px;line-height:1.4">${escapeHtml(subject)}</h1>`,
    paragraphs,
    button,
    `<p style="margin:24px 0 0;font-size:12px;color:#5b6573">${escapeHtml(FOOTER)}</p>`,
    "</div></body></html>",
  ].join("")
  return { subject, text, html }
}

/** Письмо Этапа 1 без HTML: абзацы из текста, как раньше делал mailer. */
export function plainTextToHtml(text: string): string {
  return `<p>${escapeHtml(text).replace(/\n/g, "<br/>")}</p>`
}
