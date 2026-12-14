/**
 * Общая защита публикаций писем арендатору (клиент и сервер).
 *
 * Проверяет три класса рисков перед публикацией в кабинет арендатора:
 * 1. Вложения в карантине, заражённые, отклонённые или не прошедшие проверку (жёсткий блок).
 * 2. Чужие почтовые домены/адреса в переписке, не совпадающие с доменами УК и адресами выбранного контрагента
 *    (требуют явного подтверждения allowForeignDomain).
 * 3. Денежные суммы и служебные маркеры («внутреннее», «ДСП», «конфиденциально») в тексте/теме
 *    (явные предупреждения перед отправкой).
 */

import { DEFAULT_MAILBOX_TAGS, isUkServiceMailbox, type MailboxTagConfig } from "./service-mailboxes"

export type PublishGuardParticipant = {
  role: string
  address: string
  name?: string | null
}

export type PublishGuardAttachment = {
  id: string
  fileName: string
  state: string
  scanStatus: string
  reason?: string | null
}

export type PublishGuardWarningCode = "MONETARY_AMOUNT" | "INTERNAL_MARKER" | "FOREIGN_DOMAIN"

export type PublishGuardWarning = {
  code: PublishGuardWarningCode
  severity: "warning" | "blocking"
  title: string
  detail: string
  matches: string[]
}

export type BlockedPublishAttachment = {
  id: string
  fileName: string
  state: string
  scanStatus: string
  reason: string
}

export type PublishGuardInput = {
  participants: PublishGuardParticipant[]
  fromAddress?: string | null
  subject?: string | null
  bodyText?: string | null
  includeBody: boolean
  customExcerpt?: string | null
  attachments: PublishGuardAttachment[]
  selectedAttachmentIds: string[]
  ownDomains: string[]
  counterpartyEmails: string[]
  allowForeignDomain?: boolean
  /** Настроенные теги/алиасы служебных ящиков УК (по умолчанию DEFAULT_MAILBOX_TAGS). */
  serviceMailboxTags?: readonly MailboxTagConfig[]
}

export type PublishGuardResult = {
  /** Все жёсткие и подтверждаемые проверки пройдены — публикация разрешена. */
  canPublish: boolean
  /** Вложения в карантине / на проверке / отклонённые: жёсткий запрет без обхода. */
  blockedAttachments: BlockedPublishAttachment[]
  /** Посторонние домены/адреса, не принадлежащие УК и выбранному контрагенту. */
  foreignDomains: string[]
  foreignAddresses: string[]
  /** Требуется явная отметка подтверждения чужого домена. */
  requiresForeignDomainConfirmation: boolean
  monetaryMatches: string[]
  internalMarkers: string[]
  warnings: PublishGuardWarning[]
}

/**
 * Популярные публичные почтовые домены: если адрес контрагента находится на таком сервисе,
 * доверенным считается только конкретный адрес, а не весь публичный домен целиком.
 */
const PUBLIC_EMAIL_DOMAINS = new Set([
  "mail.ru",
  "bk.ru",
  "inbox.ru",
  "list.ru",
  "internet.ru",
  "yandex.ru",
  "ya.ru",
  "yandex.com",
  "gmail.com",
  "googlemail.com",
  "rambler.ru",
  "lenta.ru",
  "autorambler.ru",
  "myrambler.ru",
  "ro.ru",
  "icloud.com",
  "me.com",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "yahoo.com",
  "proton.me",
  "protonmail.com",
])

export function isAttachmentPublishable(attachment: Pick<PublishGuardAttachment, "state" | "scanStatus">): boolean {
  return attachment.state === "STORED" && attachment.scanStatus === "CLEAN"
}

export function normalizeEmail(raw: string | null | undefined): string | null {
  if (!raw) return null
  const clean = raw.trim().toLowerCase()
  const at = clean.lastIndexOf("@")
  if (at <= 0 || at === clean.length - 1) return null
  return clean
}

export function emailDomain(address: string): string | null {
  const clean = normalizeEmail(address)
  if (!clean) return null
  return clean.slice(clean.lastIndexOf("@") + 1)
}

function matchesDomainList(domain: string, domains: string[]): boolean {
  return domains.some((allowed) => {
    const clean = allowed.trim().toLowerCase()
    return Boolean(clean) && (domain === clean || domain.endsWith(`.${clean}`))
  })
}

function blockedReasonRu(attachment: PublishGuardAttachment): string {
  if (attachment.state === "QUARANTINED" || attachment.scanStatus === "INFECTED") {
    return "файл в карантине (обнаружена угроза)"
  }
  if (attachment.state === "REJECTED") {
    return "файл отклонён политикой безопасности"
  }
  if (attachment.scanStatus === "ERROR") {
    return "антивирусная проверка завершилась ошибкой"
  }
  if (attachment.state === "AWAITING_UPLOAD") {
    return "файл ещё загружается и не проверен"
  }
  return "файл ещё не прошёл антивирусную проверку"
}

const MONEY_PATTERN =
  /(?<![0-9])\d[\d\s\u00A0]{0,14}(?:[.,]\d{1,2})?\s*(?:₽|руб\.?(?=\s|$|[.,;!?)])|рубл(?:ей|я|ь)(?![а-яё])|тыс\.?\s*руб\.?|млн\.?\s*руб\.?|usd(?![a-z])|eur(?![a-z])|\$)/gi

const INTERNAL_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /(?<![а-яёa-z0-9])внутренн(?:ее|яя|ий|ие|ей|его|юю|им|их|ое)?(?![а-яёa-z0-9])/gi, label: "внутреннее" },
  { pattern: /для\s+служебного\s+пользования/gi, label: "для служебного пользования" },
  { pattern: /(?<![а-яёa-z0-9])дсп(?![а-яёa-z0-9])/gi, label: "ДСП" },
  { pattern: /(?<![а-яёa-z0-9])конфиденциальн(?:о|ый|ая|ое|ые|ой|ую)?(?![а-яёa-z0-9])/gi, label: "конфиденциально" },
  { pattern: /не\s+пересылать/gi, label: "не пересылать" },
  { pattern: /не\s+для\s+арендатор(?:а|ов)/gi, label: "не для арендатора" },
  { pattern: /только\s+для\s+сотрудник(?:ов|а)/gi, label: "только для сотрудников" },
  { pattern: /служебн(?:ая|ой|ую|ые)?\s+записк(?:а|и|у|е|ой)?/gi, label: "служебная записка" },
  { pattern: /коммерческ(?:ая|ой|ую)?\s+тайн(?:а|ы|у|ой)?/gi, label: "коммерческая тайна" },
]

export function findMonetaryMatches(text: string): string[] {
  if (!text.trim()) return []
  const matches = new Set<string>()
  for (const hit of text.matchAll(MONEY_PATTERN)) {
    const cleaned = hit[0].replace(/\s+/g, " ").trim()
    if (cleaned) matches.add(cleaned)
    if (matches.size >= 5) break
  }
  return [...matches]
}

export function findInternalMarkers(text: string): string[] {
  if (!text.trim()) return []
  const found: string[] = []
  for (const { pattern, label } of INTERNAL_PATTERNS) {
    pattern.lastIndex = 0
    if (pattern.test(text) && !found.includes(label)) {
      found.push(label)
    }
  }
  return found
}

export function evaluatePublishGuard(input: PublishGuardInput): PublishGuardResult {
  const selectedIds = new Set(input.selectedAttachmentIds)
  const byId = new Map(input.attachments.map((item) => [item.id, item]))
  const blockedAttachments: BlockedPublishAttachment[] = []

  for (const id of selectedIds) {
    const item = byId.get(id)
    if (!item) continue
    if (!isAttachmentPublishable(item)) {
      blockedAttachments.push({
        id: item.id,
        fileName: item.fileName,
        state: item.state,
        scanStatus: item.scanStatus,
        reason: blockedReasonRu(item),
      })
    }
  }

  // Собираем доверенные адреса и корпоративные домены контрагента.
  const trustedExactEmails = new Set<string>()
  const trustedCorporateDomains: string[] = []
  for (const raw of input.counterpartyEmails) {
    const normalized = normalizeEmail(raw)
    if (!normalized) continue
    trustedExactEmails.add(normalized)
    const domain = emailDomain(normalized)
    if (domain && !PUBLIC_EMAIL_DOMAINS.has(domain) && !trustedCorporateDomains.includes(domain)) {
      trustedCorporateDomains.push(domain)
    }
  }

  const allOwnDomains = input.ownDomains.map((domain) => domain.trim().toLowerCase()).filter(Boolean)
  const participantAddresses = new Set<string>()
  if (input.fromAddress) {
    const norm = normalizeEmail(input.fromAddress)
    if (norm) participantAddresses.add(norm)
  }
  for (const participant of input.participants) {
    const norm = normalizeEmail(participant.address)
    if (norm) participantAddresses.add(norm)
  }

  const foreignAddresses: string[] = []
  const foreignDomainsSet = new Set<string>()

  const serviceMailboxTags = input.serviceMailboxTags ?? DEFAULT_MAILBOX_TAGS
  for (const address of participantAddresses) {
    const domain = emailDomain(address)
    if (!domain) continue
    if (isUkServiceMailbox(address, serviceMailboxTags) || matchesDomainList(domain, allOwnDomains)) continue
    if (trustedExactEmails.has(address)) continue
    if (matchesDomainList(domain, trustedCorporateDomains)) continue
    foreignAddresses.push(address)
    foreignDomainsSet.add(domain)
  }

  const foreignDomains = [...foreignDomainsSet]
  const requiresForeignDomainConfirmation = foreignAddresses.length > 0

  // Проверяем текст, который реально увидит арендатор: тема (всегда) + выдержка либо полный текст.
  const excerpt = input.customExcerpt?.trim() || ""
  const publishedTextParts: string[] = []
  if (input.subject?.trim()) publishedTextParts.push(input.subject.trim())
  if (excerpt) publishedTextParts.push(excerpt)
  else if (input.includeBody && input.bodyText?.trim()) publishedTextParts.push(input.bodyText.trim())
  const combinedPublishedText = publishedTextParts.join("\n")

  const monetaryMatches = findMonetaryMatches(combinedPublishedText)
  const internalMarkers = findInternalMarkers(combinedPublishedText)

  const warnings: PublishGuardWarning[] = []
  if (requiresForeignDomainConfirmation) {
    warnings.push({
      code: "FOREIGN_DOMAIN",
      severity: "blocking",
      title: "В переписке обнаружены посторонние адреса",
      detail:
        trustedExactEmails.size === 0
          ? `У выбранного контрагента не указаны e-mail адреса в карточке; участники с доменов ${foreignDomains.join(", ")} не подтверждены.`
          : `Адреса ${foreignAddresses.join(", ")} не совпадают с доменами УК и известными адресами выбранного контрагента.`,
      matches: foreignDomains,
    })
  }
  if (internalMarkers.length > 0) {
    warnings.push({
      code: "INTERNAL_MARKER",
      severity: "warning",
      title: "Обнаружены признаки внутреннего документа",
      detail: `В публикуемом тексте встречаются пометки: ${internalMarkers.join(", ")}. Убедитесь, что эти сведения предназначены для арендатора.`,
      matches: internalMarkers,
    })
  }
  if (monetaryMatches.length > 0) {
    warnings.push({
      code: "MONETARY_AMOUNT",
      severity: "warning",
      title: "В публикуемом тексте указаны денежные суммы",
      detail: `Проверьте, что суммы (${monetaryMatches.join(", ")}) относятся именно к этому арендатору и корректны.`,
      matches: monetaryMatches,
    })
  }

  const canPublish =
    blockedAttachments.length === 0 &&
    (!requiresForeignDomainConfirmation || Boolean(input.allowForeignDomain))

  return {
    canPublish,
    blockedAttachments,
    foreignDomains,
    foreignAddresses,
    requiresForeignDomainConfirmation,
    monetaryMatches,
    internalMarkers,
    warnings,
  }
}

/** Режим публикации текста письма арендатору: взаимоисключающий выбор. */
export type PublishTextMode = "none" | "full" | "excerpt"

export type PublishSelectionInput = {
  textMode: PublishTextMode
  excerpt: string
  selectedAttachmentIds: readonly string[]
}

export type PublishSelectionResult = {
  valid: boolean
  includeBody: boolean
  customExcerpt: string | null
  summary: string
  validationMessage: string | null
}

/**
 * Вычисляет точный состав публикации и итоговую строку для выбранного радио-режима.
 * Гарантирует, что «Текст письма целиком» и «Только выдержка» никогда не смешиваются,
 * а строка итога строго совпадает с отправляемым в API запросом.
 */
export function resolvePublishSelection(input: PublishSelectionInput): PublishSelectionResult {
  const attachmentsCount = input.selectedAttachmentIds.length
  if (input.textMode === "full") {
    return {
      valid: true,
      includeBody: true,
      customExcerpt: null,
      summary: `Будет опубликовано: текст письма целиком, вложений: ${attachmentsCount}.`,
      validationMessage: null,
    }
  }
  if (input.textMode === "excerpt") {
    const trimmed = input.excerpt.trim()
    if (!trimmed) {
      return {
        valid: false,
        includeBody: false,
        customExcerpt: null,
        summary: "Выбран режим «Только выдержка»: введите текст выдержки.",
        validationMessage: "Введите текст выдержки или переключите режим публикации.",
      }
    }
    return {
      valid: true,
      includeBody: false,
      customExcerpt: trimmed,
      summary: `Будет опубликовано: только выдержка, вложений: ${attachmentsCount}.`,
      validationMessage: null,
    }
  }
  if (attachmentsCount === 0) {
    return {
      valid: false,
      includeBody: false,
      customExcerpt: null,
      summary: "Ничего не выбрано: арендатор ничего не увидит.",
      validationMessage: "Выберите текст письма, выдержку или хотя бы одно проверенное вложение.",
    }
  }
  return {
    valid: true,
    includeBody: false,
    customExcerpt: null,
    summary: `Будет опубликовано: без текста, вложений: ${attachmentsCount}.`,
    validationMessage: null,
  }
}

/** Проверяет, находится ли фокус в редактируемом элементе, где горячие клавиши очереди должны молчать. */
export function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== "object") return false
  const element = target as { tagName?: string; isContentEditable?: boolean; closest?: (selector: string) => unknown }
  const tag = element.tagName?.toUpperCase()
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true
  if (element.isContentEditable) return true
  if (typeof element.closest === "function" && element.closest('[contenteditable="true"], [contenteditable=""]')) {
    return true
  }
  return false
}
