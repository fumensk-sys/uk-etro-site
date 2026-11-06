import { createHash } from "node:crypto"

// Message-ID сравниваем без угловых скобок и пробелов; локальная часть чувствительна к регистру
// (RFC 5322), поэтому регистр сохраняем, а домен приводим к нижнему.
export function normalizeMessageId(value: string | null | undefined): string | null {
  if (!value) return null
  const trimmed = value.trim().replace(/^<+/, "").replace(/>+$/, "").trim()
  if (!trimmed || /\s/.test(trimmed)) return null
  const at = trimmed.lastIndexOf("@")
  if (at <= 0) return trimmed
  return `${trimmed.slice(0, at)}@${trimmed.slice(at + 1).toLowerCase()}`
}

export function normalizeAddress(value: string): string {
  return value.trim().toLowerCase()
}

export function normalizeSubject(value: string): string {
  return value.replace(/\s+/g, " ").trim()
}

// Отпечаток содержимого: docs/CONNECTOR.md, раздел 5.7. Текст не входит: Exchange может добавить
// к копии подпись или дисклеймер.
export function contentFingerprint(input: {
  messageId: string | null
  date: string | null
  from: string
  subject: string
  attachmentSha256: string[]
}): string {
  const date = input.date ? new Date(input.date).toISOString() : null
  const payload = JSON.stringify([
    input.messageId,
    date,
    normalizeAddress(input.from),
    normalizeSubject(input.subject),
    [...input.attachmentSha256].sort(),
  ])
  return createHash("sha256").update(payload, "utf8").digest("hex")
}
