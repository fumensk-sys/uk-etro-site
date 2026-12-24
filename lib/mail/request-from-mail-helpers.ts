/**
 * Чистые вспомогательные функции для создания заявки из письма («Разбор почты»).
 * Используются одновременно в UI диалога и в серверном сервисе.
 */
import { resolveMailAttachmentMime } from "./attachment-mime"

export const MAIL_REQUEST_CATEGORIES = [
  { id: "GENERAL", label: "Общие вопросы" },
  { id: "PLUMBING", label: "Сантехника" },
  { id: "ELECTRICAL", label: "Электрика" },
  { id: "CONSTRUCTION", label: "Строительные работы" },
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
const INLINE_CID_MARKER_RE = /(?:\[\s*cid:[^\]]+\]|<\s*cid:[^>]+>)/gi
const QUOTE_DIVIDER_RE =
  /^(?:[-_]{2,}\s*(?:original message|исходное сообщение|forwarded message|пересылаемое сообщение)[\s-_]*$|on\s+.+\s+wrote:\s*$|\d{1,2}[./-]\d{1,2}[./-]\d{2,4}.+написал(?:\(а\))?:\s*$)/i
const QUOTE_HEADER_START_RE = /^(?:from|от)\s*:\s*\S/i
const QUOTE_HEADER_CONT_RE = /^(?:sent|date|to|cc|subject|отправлено|дата|кому|копия|тема)\s*:/i
const SIGNATURE_SEPARATOR_RE = /^--\s*$/

/**
 * Форматирует подпись помещения для выпадающих списков без «undefined».
 * Поддерживает оба формата ответов API: HelpdeskPremise (`title`, `address`)
 * и помещения контрагента (`number`, `building.name`).
 */
export function formatPremiseLabel(input: {
  number?: string | null
  title?: string | null
  building?: { name?: string | null } | null
  address?: string | null
}): string {
  const number = input.number?.trim() || ""
  const title = input.title?.trim() || ""
  const building = input.building?.name?.trim() || ""
  const address = input.address?.trim() || ""

  if (building && number) {
    if (title && !title.includes(number)) return `${building}, пом. ${number} (${title})`
    return `${building}, пом. ${number}`
  }
  if (building && title) {
    return title.startsWith(building) ? title : `${building} · ${title}`
  }
  if (number) {
    if (title && !title.includes(number)) return `Помещение ${number} (${title})`
    return `Помещение ${number}`
  }
  if (title) return title
  if (building) return building
  if (address) return address
  return "Помещение без номера"
}

/** Убирает префиксы RE:/FWD:/Отв:/Пересл: и заменяет подчёркивания на пробелы для заголовка заявки. */
export function stripMailSubjectPrefixes(raw: string | null | undefined): string {
  const normalized = (raw ?? "").replace(/\s+/g, " ").trim()
  if (!normalized) return "Заявка по письму"
  const withoutPrefixes = normalized.replace(SUBJECT_PREFIX_RE, "").trim() || normalized
  const readable = withoutPrefixes.replace(/_+/g, " ").replace(/\s+/g, " ").trim()
  return readable || withoutPrefixes
}

/** Отрезает цитируемую цепочку переписки (From:/От:/-----Original Message-----) и стандартную подпись «-- ». */
function trimQuotedThreadAndSignature(lines: string[]): string[] {
  let hasContent = false
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i]!.trim()
    if (hasContent && SIGNATURE_SEPARATOR_RE.test(lines[i]!)) {
      return lines.slice(0, i)
    }
    if (hasContent && QUOTE_DIVIDER_RE.test(trimmed)) {
      return lines.slice(0, i)
    }
    if (hasContent && QUOTE_HEADER_START_RE.test(trimmed)) {
      const lookahead = lines.slice(i + 1, i + 5)
      if (lookahead.some((next) => QUOTE_HEADER_CONT_RE.test(next.trim()))) {
        return lines.slice(0, i)
      }
      // Одиночный заголовок «From: ...» после пустой строки тоже обозначает начало цитаты Outlook/Exchange.
      const prevEmpty = i > 0 && lines[i - 1]!.trim() === ""
      if (prevEmpty) {
        return lines.slice(0, i)
      }
    }
    if (trimmed.length > 0) hasContent = true
  }
  return lines
}

/** Подготавливает чистый текст письма для поля «Описание заявки»: без `[cid:...]`, цитат и подписи. */
export function cleanMailDescriptionText(raw: string | null | undefined, fallbackSubject?: string): string {
  const baseLines = (raw ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(INLINE_CID_MARKER_RE, "")
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/g, ""))

  const trimmed = trimQuotedThreadAndSignature(baseLines)
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()

  if (trimmed) return trimmed.slice(0, 10_000)

  const cleanedAll = baseLines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
  if (cleanedAll) return cleanedAll.slice(0, 10_000)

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
