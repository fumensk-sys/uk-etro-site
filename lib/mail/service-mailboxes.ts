/**
 * Официальные служебные почтовые ящики и настраиваемые теги УК «ЭТРО».
 *
 * Используются для:
 * - исключения адресов и алиасов УК (включая uk_zayavka@eag.su) из автоподбора контрагента —
 *   точное совпадение адреса из списка алиасов УК ВСЕГДА имеет приоритет над сопоставлением по домену;
 * - определения направления письма (INBOUND / OUTBOUND / INTERNAL) при приёме;
 * - защиты публикации писем арендатору (алиасы УК не считаются посторонним доменом);
 * - динамических фильтров и цветных бейджей ящиков в очереди разбора почты.
 */

export type MailDirectionKind = "INBOUND" | "OUTBOUND" | "INTERNAL" | "UNKNOWN"

export type MailParticipantRoleKind = "FROM" | "TO" | "CC" | "REPLY_TO"

export type MailMailboxParticipant = {
  role: MailParticipantRoleKind
  address: string
  name?: string | null
}

/** Утверждённые тона из палитры DESIGN.md / StatusBadge (строго без жёлтого). */
export const MAILBOX_TAG_TONES = [
  "payment",
  "info",
  "progress",
  "approval",
  "neutral",
  "success",
  "warning",
  "external",
] as const

export type MailboxTagTone = (typeof MAILBOX_TAG_TONES)[number]

/** Пять визуально различимых тонов для редактора тегов ящиков (без сливового и пар-дублей). */
export const MAILBOX_TAG_EDITOR_TONES = [
  "payment",
  "info",
  "success",
  "warning",
  "neutral",
] as const

export const MAILBOX_TAG_TONE_LABELS: Record<MailboxTagTone, string> = {
  payment: "Латунь",
  info: "Стальной синий",
  progress: "Лесной зелёный",
  approval: "Стальной синий",
  neutral: "Графит",
  success: "Лесной зелёный",
  warning: "Терракот",
  external: "Стальной синий",
}

export const MAILBOX_TAG_ICONS = ["building", "wrench", "mail", "bell", "inbox", "file"] as const
export type MailboxTagIcon = (typeof MAILBOX_TAG_ICONS)[number]

export type MailboxTagConfig = {
  id: string
  /** Короткое название тега (например: «Аренда», «Заявки», «Приёмная»). */
  label: string
  /** Полная подпись ящика (для карточки письма и подсказок). */
  fullLabel: string
  /** Цветовой тон из утверждённой палитры DESIGN.md (без жёлтого). */
  tone: MailboxTagTone
  /** Иконка Lucide для бейджа и чипа фильтра. */
  icon: MailboxTagIcon
  /** Список привязанных email-адресов и алиасов в нижнем регистре. */
  aliases: string[]
}

export type UkServiceMailbox = {
  id: string
  address: string
  /** Полная подпись ящика (для карточки письма и списка участников). */
  label: string
  /** Короткая подпись ящика для компактного бейджа в списке писем и фильтре. */
  shortLabel: string
  tone: MailboxTagTone
  icon: MailboxTagIcon
  aliases: readonly string[]
}

export type MailServiceMailboxPreview = {
  address: string
  /** Короткая метка для списка: «Аренда», «Заявки», «Приёмная» и т. п. */
  label: string
}

export type MailRecipientPreview = {
  address: string
  /** Короткое имя/фамилия или адрес первого внутреннего получателя УК. */
  label: string
  /** Количество остальных внутренних получателей УК кроме первого (для суффикса «+N»). */
  extraCount: number
  /** Все внутренние адреса УК без технических архивных ящиков (для title). */
  addresses: string[]
}

export type MailMailboxPreview = {
  serviceMailbox: MailServiceMailboxPreview | null
  recipientPreview: MailRecipientPreview | null
}

/**
 * Дефолтный реестр тегов ящиков и их алиасов (fallback, если в БД нет записи SiteSetting).
 * Для тега «Заявки» по умолчанию сразу привязаны uk_zayavka@uketro.ru и uk_zayavka@eag.su.
 */
export const DEFAULT_MAILBOX_TAGS: readonly MailboxTagConfig[] = [
  {
    id: "arenda",
    label: "Аренда",
    fullLabel: "Отдел аренды УК",
    tone: "payment",
    icon: "building",
    aliases: ["arenda@uketro.ru"],
  },
  {
    id: "zayavka",
    label: "Заявки",
    fullLabel: "Приём заявок УК",
    tone: "info",
    icon: "wrench",
    aliases: ["uk_zayavka@uketro.ru", "uk_zayavka@eag.su"],
  },
  {
    id: "reception",
    label: "Приёмная",
    fullLabel: "Приёмная УК",
    tone: "success",
    icon: "mail",
    aliases: ["51@uketro.ru"],
  },
  {
    id: "info",
    label: "Общая почта",
    fullLabel: "Общая почта УК",
    tone: "info",
    icon: "inbox",
    aliases: ["info@uketro.ru"],
  },
  {
    id: "noreply",
    label: "Уведомления",
    fullLabel: "Уведомления УК",
    tone: "neutral",
    icon: "bell",
    aliases: ["noreply@uketro.ru"],
  },
]

export const UK_SERVICE_MAILBOXES: readonly UkServiceMailbox[] = DEFAULT_MAILBOX_TAGS.flatMap((tag) =>
  tag.aliases.map((address) => ({
    id: tag.id,
    address,
    label: tag.fullLabel || tag.label,
    shortLabel: tag.label,
    tone: tag.tone,
    icon: tag.icon,
    aliases: tag.aliases,
  })),
)

export const UK_SERVICE_MAILBOX_BY_ADDRESS: ReadonlyMap<string, UkServiceMailbox> = new Map(
  UK_SERVICE_MAILBOXES.map((item) => [item.address, item]),
)

/** Технические ящики коннектора / журналирования, которые не показываются пользователю как ящик назначения. */
export const EXCLUDED_TECHNICAL_MAILBOXES: ReadonlySet<string> = new Set([
  "connector-archive@uketro.ru",
  "connector-copy@uketro.ru",
])

export function normalizeMailAddress(raw: string | null | undefined): string | null {
  if (!raw) return null
  const clean = raw.trim().toLowerCase()
  const at = clean.lastIndexOf("@")
  if (at <= 0 || at === clean.length - 1) return null
  return clean
}

export function isExcludedTechnicalMailbox(address: string | null | undefined): boolean {
  const clean = normalizeMailAddress(address)
  return clean !== null && EXCLUDED_TECHNICAL_MAILBOXES.has(clean)
}

export function findMailboxTagByAddress(
  address: string | null | undefined,
  tags: readonly MailboxTagConfig[] = DEFAULT_MAILBOX_TAGS,
): MailboxTagConfig | null {
  const clean = normalizeMailAddress(address)
  if (!clean) return null
  for (const tag of tags) {
    for (const alias of tag.aliases) {
      if (normalizeMailAddress(alias) === clean) return tag
    }
  }
  return null
}

export function findMailboxTagById(
  id: string | null | undefined,
  tags: readonly MailboxTagConfig[] = DEFAULT_MAILBOX_TAGS,
): MailboxTagConfig | null {
  const clean = id?.trim().toLowerCase()
  if (!clean) return null
  return tags.find((tag) => tag.id.toLowerCase() === clean) ?? null
}

export function getUkServiceMailbox(
  address: string | null | undefined,
  tags: readonly MailboxTagConfig[] = DEFAULT_MAILBOX_TAGS,
): UkServiceMailbox | null {
  const clean = normalizeMailAddress(address)
  if (!clean) return null
  if (tags === DEFAULT_MAILBOX_TAGS) {
    return UK_SERVICE_MAILBOX_BY_ADDRESS.get(clean) ?? null
  }
  const tag = findMailboxTagByAddress(clean, tags)
  if (!tag) return null
  return {
    id: tag.id,
    address: clean,
    label: tag.fullLabel || tag.label,
    shortLabel: tag.label,
    tone: tag.tone,
    icon: tag.icon,
    aliases: tag.aliases,
  }
}

export function isUkServiceMailbox(
  address: string | null | undefined,
  tags: readonly MailboxTagConfig[] = DEFAULT_MAILBOX_TAGS,
): boolean {
  return getUkServiceMailbox(address, tags) !== null
}

export function ukServiceMailboxLabel(
  address: string | null | undefined,
  tags: readonly MailboxTagConfig[] = DEFAULT_MAILBOX_TAGS,
): string | null {
  return getUkServiceMailbox(address, tags)?.label ?? null
}

export function ukServiceMailboxShortLabel(
  address: string | null | undefined,
  tags: readonly MailboxTagConfig[] = DEFAULT_MAILBOX_TAGS,
): string | null {
  return getUkServiceMailbox(address, tags)?.shortLabel ?? null
}

/**
 * Раскрывает фильтр по тегу ящика (`mailboxTag`) или по конкретному адресу (`mailbox`)
 * в полный список всех привязанных email-алиасов тега.
 * Например, выбор тега «Заявки» (или одного из его адресов) возвращает
 * `["uk_zayavka@uketro.ru", "uk_zayavka@eag.su"]`.
 */
export function resolveMailboxFilterAddresses(
  input: { mailbox?: string | null; mailboxTag?: string | null },
  tags: readonly MailboxTagConfig[] = DEFAULT_MAILBOX_TAGS,
): string[] | null {
  if (input.mailboxTag?.trim()) {
    const tag = findMailboxTagById(input.mailboxTag, tags)
    if (!tag) return []
    return [...new Set(tag.aliases.map((alias) => normalizeMailAddress(alias)).filter((addr): addr is string => addr !== null && !isExcludedTechnicalMailbox(addr)))]
  }

  const normalized = normalizeMailAddress(input.mailbox)
  if (!normalized) return null
  if (isExcludedTechnicalMailbox(normalized)) return []

  const tag = findMailboxTagByAddress(normalized, tags)
  if (tag) {
    return [...new Set(tag.aliases.map((alias) => normalizeMailAddress(alias)).filter((addr): addr is string => addr !== null && !isExcludedTechnicalMailbox(addr)))]
  }
  return [normalized]
}

const RUSSIAN_PATRONYMIC_RE = /(?:ович|евич|ич|овна|евна|ична|инична)$/i

/** Короткая подпись внутреннего сотрудника УК для компактного чипа (фамилия из ФИО/Exchange или адрес). */
export function formatUkStaffShortLabel(name: string | null | undefined, address: string): string {
  const cleanName = name?.replace(/\s+/g, " ").trim() ?? ""
  if (!cleanName) return address

  const commaIndex = cleanName.indexOf(",")
  if (commaIndex > 0) {
    const surname = cleanName.slice(0, commaIndex).trim()
    if (surname) return surname
  }

  const parts = cleanName.split(" ")
  if (parts.length === 3 && RUSSIAN_PATRONYMIC_RE.test(parts[2] ?? "")) {
    return parts[0] ?? cleanName
  }

  return cleanName
}

/**
 * Определяет превью ящика УК для карточки в списке писем:
 * - для INBOUND / INTERNAL / UNKNOWN ищет среди получателей УК (сначала TO, затем CC):
 *   служебный ящик УК (включая алиасы вроде uk_zayavka@eag.su) → serviceMailbox,
 *   иначе первый внутренний сотрудник УК → recipientPreview (+extraCount);
 * - для OUTBOUND проверяет отправителя (fromAddress):
 *   служебный ящик УК → serviceMailbox, иначе внутренний сотрудник УК → recipientPreview;
 * - технические адреса коннектора (connector-archive@uketro.ru и др.) строго исключены.
 */
export function resolveMailMailboxPreview(input: {
  direction: MailDirectionKind
  fromAddress: string | null | undefined
  fromName?: string | null
  participants: readonly MailMailboxParticipant[]
  ownDomains: readonly string[]
  mailboxTags?: readonly MailboxTagConfig[]
}): MailMailboxPreview {
  const tags = input.mailboxTags ?? DEFAULT_MAILBOX_TAGS

  if (input.direction === "OUTBOUND") {
    const fromAddr = normalizeMailAddress(input.fromAddress)
    if (!fromAddr || isExcludedTechnicalMailbox(fromAddr) || !isOwnMailAddress(fromAddr, input.ownDomains, tags)) {
      return { serviceMailbox: null, recipientPreview: null }
    }
    const service = getUkServiceMailbox(fromAddr, tags)
    if (service) {
      return {
        serviceMailbox: { address: service.address, label: service.shortLabel },
        recipientPreview: null,
      }
    }
    const explicitFromName =
      input.fromName?.trim() ||
      input.participants.find((participant) => participant.role === "FROM" && normalizeMailAddress(participant.address) === fromAddr)?.name?.trim() ||
      null
    return {
      serviceMailbox: null,
      recipientPreview: {
        address: fromAddr,
        label: formatUkStaffShortLabel(explicitFromName, fromAddr),
        extraCount: 0,
        addresses: [fromAddr],
      },
    }
  }

  const orderedRecipients = [
    ...input.participants.filter((participant) => participant.role === "TO"),
    ...input.participants.filter((participant) => participant.role === "CC"),
  ]

  const ownRecipients: Array<{ address: string; name: string | null }> = []
  const seen = new Set<string>()

  for (const participant of orderedRecipients) {
    const clean = normalizeMailAddress(participant.address)
    if (!clean || isExcludedTechnicalMailbox(clean)) continue
    if (!isOwnMailAddress(clean, input.ownDomains, tags)) continue
    if (seen.has(clean)) continue
    seen.add(clean)
    ownRecipients.push({ address: clean, name: participant.name?.trim() || null })
  }

  for (const entry of ownRecipients) {
    const service = getUkServiceMailbox(entry.address, tags)
    if (service) {
      return {
        serviceMailbox: { address: service.address, label: service.shortLabel },
        recipientPreview: null,
      }
    }
  }

  const first = ownRecipients[0]
  if (!first) {
    return { serviceMailbox: null, recipientPreview: null }
  }

  return {
    serviceMailbox: null,
    recipientPreview: {
      address: first.address,
      label: formatUkStaffShortLabel(first.name, first.address),
      extraCount: ownRecipients.length - 1,
      addresses: ownRecipients.map((entry) => entry.address),
    },
  }
}

/**
 * Принадлежит ли адрес УК «ЭТРО».
 *
 * Критичное правило приоритета: точное совпадение адреса в списке алиасов служебных ящиков УК
 * (например, `uk_zayavka@eag.su`) или в списке активных сотрудников УК (`User.email`) ВСЕГДА
 * проверяется раньше домена и распознаётся как свой адрес УК, даже если его домен (`eag.su`)
 * является внешним доменом контрагента.
 */
export function isOwnMailAddress(
  address: string | null | undefined,
  ownDomains: readonly string[],
  tags: readonly MailboxTagConfig[] = DEFAULT_MAILBOX_TAGS,
  ukStaffEmails?: ReadonlySet<string>,
): boolean {
  const clean = normalizeMailAddress(address)
  if (!clean) return false
  if (findMailboxTagByAddress(clean, tags) !== null) return true
  if (ukStaffEmails?.has(clean)) return true
  const domain = clean.slice(clean.lastIndexOf("@") + 1)
  return ownDomains.some((rawOwn) => {
    const own = rawOwn.trim().toLowerCase()
    return Boolean(own) && (domain === own || domain.endsWith(`.${own}`))
  })
}

/**
 * Определение направления письма по отправителю и получателям с учётом доменов, алиасов служебных ящиков
 * и активных email-адресов сотрудников УК:
 * - внешний отправитель (включая сторонний адрес на домене алиаса, напр. sklyarov@eag.su) → алиас/сотрудник УК → INBOUND;
 * - служебный ящик / алиас / сотрудник УК → внешний получатель → OUTBOUND;
 * - служебный ящик / алиас / сотрудник УК ↔ служебный ящик / алиас / сотрудник УК → INTERNAL.
 * Если ни один участник не относится к своим доменам/алиасам/сотрудникам, сохраняется declaredDirection.
 */
export function classifyMailDirection(input: {
  fromAddress: string | null | undefined
  recipients: readonly string[]
  ownDomains: readonly string[]
  declaredDirection?: MailDirectionKind
  mailboxTags?: readonly MailboxTagConfig[]
  ukStaffEmails?: ReadonlySet<string>
}): MailDirectionKind {
  const tags = input.mailboxTags ?? DEFAULT_MAILBOX_TAGS
  const staffEmails = input.ukStaffEmails
  const from = normalizeMailAddress(input.fromAddress)
  const recipients = input.recipients
    .map((item) => normalizeMailAddress(item))
    .filter((item): item is string => item !== null)

  if (!from) return input.declaredDirection ?? "UNKNOWN"

  const fromOwn = isOwnMailAddress(from, input.ownDomains, tags, staffEmails)
  const ownRecipients = recipients.filter((addr) => isOwnMailAddress(addr, input.ownDomains, tags, staffEmails))
  const hasOwnParticipant = fromOwn || ownRecipients.length > 0

  if (!hasOwnParticipant) {
    return input.declaredDirection ?? "UNKNOWN"
  }

  if (!fromOwn) {
    return "INBOUND"
  }

  if (recipients.length > 0 && ownRecipients.length === recipients.length) {
    return "INTERNAL"
  }

  return "OUTBOUND"
}
