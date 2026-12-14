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

export type UkServiceMailbox = {
  address: string
  label: string
}

export const UK_SERVICE_MAILBOXES: readonly UkServiceMailbox[] = [
  { address: "arenda@uketro.ru", label: "Отдел аренды УК" },
  { address: "51@uketro.ru", label: "Приёмная УК" },
  { address: "uk_zayavka@uketro.ru", label: "Приём заявок УК" },
  { address: "info@uketro.ru", label: "Общая почта УК" },
  { address: "noreply@uketro.ru", label: "Уведомления УК" },
] as const

export const UK_SERVICE_MAILBOX_BY_ADDRESS: ReadonlyMap<string, UkServiceMailbox> = new Map(
  UK_SERVICE_MAILBOXES.map((item) => [item.address, item]),
)

function normalizeMailAddress(raw: string | null | undefined): string | null {
  if (!raw) return null
  const clean = raw.trim().toLowerCase()
  const at = clean.lastIndexOf("@")
  if (at <= 0 || at === clean.length - 1) return null
  return clean
}

export function isUkServiceMailbox(address: string | null | undefined): boolean {
  const clean = normalizeMailAddress(address)
  return clean !== null && UK_SERVICE_MAILBOX_BY_ADDRESS.has(clean)
}

export function ukServiceMailboxLabel(address: string | null | undefined): string | null {
  const clean = normalizeMailAddress(address)
  if (!clean) return null
  return UK_SERVICE_MAILBOX_BY_ADDRESS.get(clean)?.label ?? null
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
