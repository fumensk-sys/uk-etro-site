/**
 * Чистые вспомогательные функции для создания заявки из письма («Разбор почты»).
 * Используются одновременно в UI диалога и в серверном сервисе.
 */
import { resolveMailAttachmentMime } from "./attachment-mime"

export const MAIL_REQUEST_CATEGORIES = [
  { id: "GENERAL", label: "Общие вопросы" },
  { id: "PLUMBING", label: "Сантехника" },
  { id: "ELECTRICAL", label: "Электрика" },
  { id: "VENTILATION", label: "Вентиляция" },
  { id: "CLEANING", label: "Клининг" },
  { id: "SECURITY", label: "Охрана" },
  { id: "DOCUMENTS", label: "Документы" },
  { id: "MAINTENANCE", label: "Регламентное ТО" },
  { id: "INSPECTION", label: "Обход объекта" },
  { id: "OTHER", label: "Прочее" },
] as const

export type MailRequestCategory = (typeof MAIL_REQUEST_CATEGORIES)[number]["id"]

export const MAIL_REQUEST_CATEGORY_IDS = MAIL_REQUEST_CATEGORIES.map((item) => item.id) as [
  MailRequestCategory,
  ...MailRequestCategory[],
]

export const MAIL_REQUEST_PRIORITIES = [
  { id: "LOW", label: "Низкий" },
  { id: "MEDIUM", label: "Средний" },
  { id: "HIGH", label: "Высокий" },
] as const

export type MailRequestPriority = (typeof MAIL_REQUEST_PRIORITIES)[number]["id"]

const COPYABLE_REQUEST_MIMES = new Set([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "text/csv",
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
])

const SUBJECT_PREFIX_RE = /^(?:(?:re|fwd?|aw|sv|отв|пересл|на)(?:\[\d+\])?\s*:\s*)+/i

/** Убирает повторяющиеся префиксы RE:/FWD:/Отв:/Пересл: из темы письма для заголовка заявки. */
export function stripMailSubjectPrefixes(raw: string | null | undefined): string {
  const normalized = (raw ?? "").replace(/\s+/g, " ").trim()
  if (!normalized) return "Заявка по письму"
  const cleaned = normalized.replace(SUBJECT_PREFIX_RE, "").trim()
  return cleaned || normalized
}

/** Подготавливает чистый текст письма для поля «Описание заявки». */
export function cleanMailDescriptionText(raw: string | null | undefined, fallbackSubject?: string): string {
  const normalized = (raw ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/g, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
  if (normalized) return normalized.slice(0, 10_000)
  const fallback = stripMailSubjectPrefixes(fallbackSubject)
  return fallback || "Заявка создана из входящего письма."
}

/** Можно ли безопасно скопировать вложение письма в заявку (только STORED + CLEAN и допустимый формат). */
export function isAttachmentCopyableToRequest(attachment: {
  state: string
  scanStatus: string
  fileName: string
  detectedType?: string | null
  declaredType?: string | null
  mimeType?: string | null
}): boolean {
  if (attachment.state !== "STORED" || attachment.scanStatus !== "CLEAN") return false
  const mime = (
    attachment.mimeType?.trim() ||
    resolveMailAttachmentMime({
      detectedType: attachment.detectedType,
      declaredType: attachment.declaredType,
      fileName: attachment.fileName,
    })
  )
    .split(";")[0]!
    .trim()
    .toLowerCase()
  return COPYABLE_REQUEST_MIMES.has(mime)
}
