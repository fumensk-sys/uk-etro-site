/**
 * Официальные служебные почтовые ящики УК «ЭТРО».
 *
 * Используются для:
 * - исключения адресов УК из автоподбора контрагента (сам ящик УК никогда не матчится как арендатор);
 * - определения направления письма (INBOUND / OUTBOUND / INTERNAL) при приёме;
 * - защиты публикации писем арендатору (адреса УК не считаются посторонним доменом);
 * - понятного русского отображения служебного адресата в карточке переписки.
 */

export type MailDirectionKind = "INBOUND" | "OUTBOUND" | "INTERNAL" | "UNKNOWN"

export type MailParticipantRoleKind = "FROM" | "TO" | "CC" | "REPLY_TO"

export type MailMailboxParticipant = {
  role: MailParticipantRoleKind
  address: string
  name?: string | null
}

export type UkServiceMailbox = {
  address: string
  /** Полная подпись ящика (для карточки письма и списка участников). */
  label: string
  /** Короткая подпись ящика для компактного бейджа в списке писем и фильтре. */
  shortLabel: string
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

export const UK_SERVICE_MAILBOXES: readonly UkServiceMailbox[] = [
  { address: "arenda@uketro.ru", label: "Отдел аренды УК", shortLabel: "Аренда" },
  { address: "51@uketro.ru", label: "Приёмная УК", shortLabel: "Приёмная" },
  { address: "uk_zayavka@uketro.ru", label: "Приём заявок УК", shortLabel: "Заявки" },
  { address: "info@uketro.ru", label: "Общая почта УК", shortLabel: "Общая почта" },
  { address: "noreply@uketro.ru", label: "Уведомления УК", shortLabel: "Уведомления" },
] as const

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

export function getUkServiceMailbox(address: string | null | undefined): UkServiceMailbox | null {
  const clean = normalizeMailAddress(address)
  if (!clean) return null
  return UK_SERVICE_MAILBOX_BY_ADDRESS.get(clean) ?? null
}

export function isUkServiceMailbox(address: string | null | undefined): boolean {
  return getUkServiceMailbox(address) !== null
}

export function ukServiceMailboxLabel(address: string | null | undefined): string | null {
  return getUkServiceMailbox(address)?.label ?? null
}

export function ukServiceMailboxShortLabel(address: string | null | undefined): string | null {
  return getUkServiceMailbox(address)?.shortLabel ?? null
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
 *   служебный ящик УК → serviceMailbox, иначе первый внутренний сотрудник УК → recipientPreview (+extraCount);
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
}): MailMailboxPreview {
  if (input.direction === "OUTBOUND") {
    const fromAddr = normalizeMailAddress(input.fromAddress)
    if (!fromAddr || isExcludedTechnicalMailbox(fromAddr) || !isOwnMailAddress(fromAddr, input.ownDomains)) {
      return { serviceMailbox: null, recipientPreview: null }
    }
    const service = getUkServiceMailbox(fromAddr)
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
    if (!isOwnMailAddress(clean, input.ownDomains)) continue
    if (seen.has(clean)) continue
    seen.add(clean)
    ownRecipients.push({ address: clean, name: participant.name?.trim() || null })
  }

  for (const entry of ownRecipients) {
    const service = getUkServiceMailbox(entry.address)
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

/** Принадлежит ли адрес УК «ЭТРО» (по доменам MAIL_OWN_DOMAINS или списку служебных ящиков). */
export function isOwnMailAddress(address: string | null | undefined, ownDomains: readonly string[]): boolean {
  const clean = normalizeMailAddress(address)
  if (!clean) return false
  if (UK_SERVICE_MAILBOX_BY_ADDRESS.has(clean)) return true
  const domain = clean.slice(clean.lastIndexOf("@") + 1)
  return ownDomains.some((rawOwn) => {
    const own = rawOwn.trim().toLowerCase()
    return Boolean(own) && (domain === own || domain.endsWith(`.${own}`))
  })
}

/**
 * Определение направления письма по отправителю и получателям с учётом доменов и служебных ящиков УК:
 * - внешний отправитель → служебный ящик / сотрудник УК → INBOUND;
 * - служебный ящик / сотрудник УК → внешний получатель → OUTBOUND;
 * - служебный ящик / сотрудник УК ↔ служебный ящик / сотрудник УК → INTERNAL.
 * Если ни один участник не относится к своим доменам/ящикам, сохраняется declaredDirection.
 */
export function classifyMailDirection(input: {
  fromAddress: string | null | undefined
  recipients: readonly string[]
  ownDomains: readonly string[]
  declaredDirection?: MailDirectionKind
}): MailDirectionKind {
  const from = normalizeMailAddress(input.fromAddress)
  const recipients = input.recipients
    .map((item) => normalizeMailAddress(item))
    .filter((item): item is string => item !== null)

  if (!from) return input.declaredDirection ?? "UNKNOWN"

  const fromOwn = isOwnMailAddress(from, input.ownDomains)
  const ownRecipients = recipients.filter((addr) => isOwnMailAddress(addr, input.ownDomains))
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
