/** Типы ответов /api/mail/* и подписи переписки (ТЗ 3.6.4–3.6.8). Права и данные — только с сервера. */

import type { StatusTone } from "@/components/ui/status-badge"
import {
  DEFAULT_MAILBOX_TAGS,
  findMailboxTagByAddress,
  ukServiceMailboxLabel,
  type MailboxTagConfig,
  type MailboxTagIcon,
  type MailboxTagTone,
  type MailRecipientPreview,
  type MailServiceMailboxPreview,
} from "@/lib/mail/service-mailboxes"

export { DEFAULT_MAILBOX_TAGS }
export type { MailboxTagConfig, MailboxTagIcon, MailboxTagTone, MailRecipientPreview, MailServiceMailboxPreview }

export type MailDirection = "INBOUND" | "OUTBOUND" | "INTERNAL" | "UNKNOWN"
export type MailTriage = "PENDING" | "MATCHED" | "AMBIGUOUS" | "UNMATCHED" | "DISMISSED"

export type MailStaffLink = {
  id: string
  firstName: string
  lastName: string
  email: string
  role: string
  department?: { id: string; name: string } | null
}

export type MailDepartmentLink = {
  id: string
  name: string
  kind: string
  email?: string | null
}

export type MailCounterpartyLink = {
  id: string
  name: string
  inn: string | null
  emails?: string[]
  phones?: string[]
  hasActivePortalAccount?: boolean
  portalAccountEmail?: string | null
}

export type MailLinkView = {
  id: string
  method: "AUTO" | "MANUAL"
  autolinkDomain?: string | null
  createdAt: string
  counterparty: MailCounterpartyLink | null
  request: { id: string; number?: number | null; subject: string; status: string } | null
  staffUser?: MailStaffLink | null
  department?: MailDepartmentLink | null
}

export type MailListItem = {
  id: string
  /** Ключ цепочки, вычисленный сервером (п. 5.4 handoff). */
  threadKey?: string
  subject: string
  fromAddress: string
  fromName: string | null
  sentAt: string | null
  receivedAt: string
  direction: MailDirection
  triageStatus: MailTriage
  snippet: string
  attachmentsCount: number
  links: MailLinkView[]
  /** Служебный ящик УК, на который пришло письмо (или с которого отправлено при OUTBOUND). */
  serviceMailbox?: MailServiceMailboxPreview | null
  /** Первый внутренний сотрудник УК из To/Cc (или отправитель при OUTBOUND), если служебного ящика нет. */
  recipientPreview?: MailRecipientPreview | null
}

export type MailParticipant = { role: "FROM" | "TO" | "CC" | "REPLY_TO"; address: string; name: string | null }

export type MailAttachment = {
  id: string
  fileName: string
  size: number
  detectedType: string | null
  declaredType: string
  mimeType?: string | null
  inline: boolean
  state: "AWAITING_UPLOAD" | "STORED" | "QUARANTINED" | "REJECTED"
  scanStatus: "CLEAN" | "INFECTED" | "ERROR" | "NOT_SCANNED"
  reason: string | null
  downloadable: boolean
  downloadUrl: string | null
}

export type MailDetail = {
  id: string
  messageId: string | null
  subject: string
  fromAddress: string
  fromName: string | null
  sentAt: string | null
  receivedAt: string
  direction: MailDirection
  text: string
  html: string | null
  externalImagesBlocked: boolean
  triageStatus: MailTriage
  participants: MailParticipant[]
  attachments: MailAttachment[]
  links: MailLinkView[]
  canManageTenantAccounts?: boolean
  ownDomains?: string[]
  mailboxTags?: MailboxTagConfig[]
  suggestedCounterparties?: Array<{ id: string; name: string; inn: string | null }>
  suggestedStaff?: MailStaffLink[]
  suggestedDepartments?: MailDepartmentLink[]
  thread: Array<{ id: string; subject: string; fromAddress: string; sentAt: string | null; direction: MailDirection }>
}

export type MailPublicationView = {
  id: string
  counterpartyId: string
  counterpartyName: string
  requestId: string | null
  includeBody: boolean
  hasExcerpt: boolean
  comment: string | null
  attachmentIds: string[]
  publishedAt: string
  revokedAt: string | null
}

export const DIRECTION_LABELS: Record<MailDirection, string> = {
  INBOUND: "Входящее",
  OUTBOUND: "Исходящее",
  INTERNAL: "Внутри УК",
  UNKNOWN: "Направление не определено",
}

export const TRIAGE_LABELS: Record<MailTriage, string> = {
  PENDING: "Ещё не разобрано",
  MATCHED: "Связано с контрагентом",
  AMBIGUOUS: "Неоднозначное совпадение",
  UNMATCHED: "Без привязки",
  DISMISSED: "Отклонено",
}

export const DEPARTMENT_KIND_LABELS: Record<string, string> = {
  MAINTENANCE: "Эксплуатация",
  CONTRACTS: "Договорной отдел",
  CLEANING: "Клининг",
  SECURITY: "Охрана",
  IT: "Интернет и связь",
  MANAGEMENT: "Руководство",
  OTHER: "Другое",
}

export function staffFullName(staff: Pick<MailStaffLink, "firstName" | "lastName" | "email">): string {
  const full = `${staff.firstName} ${staff.lastName}`.trim()
  return full || staff.email
}

export function hasInternalUkLink(links: readonly MailLinkView[] | undefined): boolean {
  return Boolean(links?.some((link) => Boolean(link.staffUser || link.department)))
}

export function hasCounterpartyLink(links: readonly MailLinkView[] | undefined): boolean {
  return Boolean(links?.some((link) => Boolean(link.counterparty)))
}

export function resolveTriageBadge(
  status: MailTriage,
  links?: readonly MailLinkView[],
): { statusKey: "mail_unsorted" | "mail_linked" | "mail_staff_linked" | "mail_ambiguous" | "mail_unmatched" | "cancelled"; label: string } {
  if (status === "MATCHED") {
    if (!hasCounterpartyLink(links) && hasInternalUkLink(links)) {
      return { statusKey: "mail_staff_linked", label: "Привязано в УК" }
    }
    return { statusKey: "mail_linked", label: TRIAGE_LABELS.MATCHED }
  }
  if (status === "AMBIGUOUS") return { statusKey: "mail_ambiguous", label: TRIAGE_LABELS.AMBIGUOUS }
  if (status === "UNMATCHED") return { statusKey: "mail_unmatched", label: TRIAGE_LABELS.UNMATCHED }
  if (status === "DISMISSED") return { statusKey: "cancelled", label: TRIAGE_LABELS.DISMISSED }
  return { statusKey: "mail_unsorted", label: TRIAGE_LABELS.PENDING }
}

export type ResolvedMailboxBadge = {
  kind: "service" | "staff"
  prefix: "Кому" | "От"
  label: string
  extraCount: number
  address: string
  title: string
  tone: StatusTone
  icon?: MailboxTagIcon
  variant?: "outline"
}

export function resolveMailboxBadge(
  item: Pick<MailListItem, "direction" | "serviceMailbox" | "recipientPreview">,
  tags: readonly MailboxTagConfig[] = DEFAULT_MAILBOX_TAGS,
): ResolvedMailboxBadge | null {
  const outbound = item.direction === "OUTBOUND"
  const prefix: "Кому" | "От" = outbound ? "От" : "Кому"

  if (item.serviceMailbox) {
    const address = item.serviceMailbox.address.trim().toLowerCase()
    const tag = findMailboxTagByAddress(address, tags)
    const fullLabel = tag ? tag.fullLabel || tag.label : ukServiceMailboxLabel(address, tags)
    const tone: StatusTone = tag?.tone ?? "info"
    const variant: "outline" | undefined = tone === "neutral" ? "outline" : undefined
    const targetText = fullLabel ? `${fullLabel} (${address})` : address
    return {
      kind: "service",
      prefix,
      label: tag?.label ?? item.serviceMailbox.label,
      extraCount: 0,
      address,
      title: outbound ? `Отправлено с ящика: ${targetText}` : `Письмо на ящик: ${targetText}`,
      tone,
      icon: tag?.icon,
      variant,
    }
  }

  if (item.recipientPreview) {
    const addresses =
      item.recipientPreview.addresses && item.recipientPreview.addresses.length > 0
        ? item.recipientPreview.addresses
        : [item.recipientPreview.address]
    const addressList = addresses.join(", ")
    return {
      kind: "staff",
      prefix,
      label: item.recipientPreview.label,
      extraCount: Math.max(0, item.recipientPreview.extraCount),
      address: item.recipientPreview.address,
      title: outbound ? `Отправлено с ящика: ${addressList}` : `Получатели УК: ${addressList}`,
      tone: "neutral",
      variant: "outline",
    }
  }

  return null
}

export const TRIAGE_PILL: Record<MailTriage, string> = {
  PENDING: "bg-[#e6eef3] text-[#2f5a75]",
  MATCHED: "bg-[#e0ede3] text-[#2a6439]",
  AMBIGUOUS: "bg-[#f6e6dc] text-[#9a431c]",
  UNMATCHED: "bg-[#e9e6dc] text-[#4d5348]",
  DISMISSED: "bg-muted text-muted-foreground",
}

export const PARTICIPANT_LABELS: Record<MailParticipant["role"], string> = {
  FROM: "От",
  TO: "Кому",
  CC: "Копия",
  REPLY_TO: "Ответить на",
}

export const ATTACHMENT_REASONS: Record<string, string> = {
  INFECTED: "обнаружена угроза",
  SCAN_FAILED: "проверка не удалась",
  NOT_SCANNED: "не проверен антивирусом",
  ARCHIVE: "архивы не принимаются",
  ENCRYPTED: "файл зашифрован",
  TOO_LARGE: "файл слишком большой",
  TYPE_NOT_ALLOWED: "тип файла не разрешён",
  EMPTY: "пустой файл",
  TYPE_MISMATCH: "тип не совпадает с расширением",
  SIZE_MISMATCH: "размер не совпал с заявленным",
  REJECTED_BY_CONNECTOR: "отклонён почтовым шлюзом",
}

export function reasonText(code: string | null): string {
  if (!code) return ""
  return ATTACHMENT_REASONS[code] ?? "причина не указана"
}

/** Почему вложение нельзя скачать (null — можно). Скачивание только STORED + CLEAN. */
export function attachmentUnavailable(item: Pick<MailAttachment, "state" | "scanStatus" | "reason" | "downloadable">): string | null {
  if (item.downloadable) return null
  if (item.state === "AWAITING_UPLOAD") return "Недоступно: файл на проверке, ещё не загружен"
  if (item.state === "QUARANTINED" || item.scanStatus === "INFECTED") return "Недоступно: карантин, обнаружена угроза"
  if (item.state === "REJECTED") {
    const reason = reasonText(item.reason)
    return `Недоступно: отклонён${reason ? `, ${reason}` : ""}`
  }
  if (item.scanStatus === "ERROR") return "Недоступно: проверка не удалась"
  return "Недоступно: на проверке"
}

export function isImageType(type: string | null | undefined) {
  const clean = (type ?? "").split(";")[0]!.trim().toLowerCase()
  return (
    clean === "image/jpeg" ||
    clean === "image/png" ||
    clean === "image/webp" ||
    clean === "image/gif" ||
    clean === "jpeg" ||
    clean === "jpg" ||
    clean === "png" ||
    clean === "webp" ||
    clean === "gif"
  )
}

export function isPdfType(type: string | null | undefined) {
  const clean = (type ?? "").split(";")[0]!.trim().toLowerCase()
  return clean === "application/pdf" || clean === "pdf"
}

const dateTimeFormat = new Intl.DateTimeFormat("ru-RU", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Asia/Novosibirsk",
})

const dateFormat = new Intl.DateTimeFormat("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Asia/Novosibirsk" })

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—"
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? "—" : dateTimeFormat.format(date)
}

export function formatDateOnly(iso: string | null | undefined): string {
  if (!iso) return "—"
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? "—" : dateFormat.format(date)
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toLocaleString("ru-RU", { maximumFractionDigits: 1 })} КБ`
  return `${(bytes / 1024 / 1024).toLocaleString("ru-RU", { maximumFractionDigits: 1 })} МБ`
}

/** Вставляет невидимую точку переноса после «_», чтобы длинные темы и имена файлов не рвались посреди слова. */
export function formatBreakableText(raw: string): string {
  return raw.includes("_") ? raw.replace(/_/g, "_\u200B") : raw
}

export function senderName(
  item: Pick<MailListItem, "fromName" | "fromAddress">,
  tags: readonly MailboxTagConfig[] = DEFAULT_MAILBOX_TAGS,
): string {
  const explicit = item.fromName?.trim()
  if (explicit) return explicit
  const serviceLabel = ukServiceMailboxLabel(item.fromAddress, tags)
  return serviceLabel ? `${serviceLabel} (${item.fromAddress})` : item.fromAddress
}

export function formatParticipantLabel(
  person: Pick<MailParticipant, "name" | "address">,
  tags: readonly MailboxTagConfig[] = DEFAULT_MAILBOX_TAGS,
): string {
  const explicit = person.name?.trim()
  if (explicit) return `${explicit} <${person.address}>`
  const serviceLabel = ukServiceMailboxLabel(person.address, tags)
  return serviceLabel ? `${serviceLabel} <${person.address}>` : person.address
}

/** Цепочки в списке: ключ приходит с сервера (inReplyTo/references или нормализованная тема). */
export type MailThreadGroup = { key: string; subject: string; items: MailListItem[]; attachments: number; senders: string[] }

export function groupThreads(items: MailListItem[]): MailThreadGroup[] {
  const groups = new Map<string, MailThreadGroup>()
  for (const item of items) {
    const key = item.threadKey?.trim() || item.subject.trim().toLowerCase() || item.id
    const group = groups.get(key) ?? { key, subject: item.subject || "Без темы", items: [], attachments: 0, senders: [] }
    group.items.push(item)
    group.attachments += item.attachmentsCount
    const sender = senderName(item)
    if (!group.senders.includes(sender)) group.senders.push(sender)
    groups.set(key, group)
  }
  return [...groups.values()]
}
