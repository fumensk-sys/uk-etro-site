/** Подписи реестра контрагентов и договоров из 1С (ТЗ 3.8). */

export const COUNTERPARTY_KIND_LABELS: Record<string, string> = {
  LEGAL: "Юридическое лицо",
  IP: "Индивидуальный предприниматель",
  PERSON: "Физическое лицо",
}

export const EXTERNAL_SYSTEM_LABELS: Record<string, string> = {
  PORTAL: "Портал",
  ONE_C_BUH: "1С: Бухгалтерия",
  ONE_C_DOC: "1С: Документооборот",
  EXCHANGE: "Корпоративная почта",
  SBIS: "СБИС",
}

export const CONTRACT_STATUS_LABELS: Record<string, string> = {
  ACTIVE: "Действует",
  EXPIRED: "Срок истёк",
  TERMINATED: "Расторгнут",
  ARCHIVED: "В архиве",
}

export const CONTRACT_STATUS_PILL: Record<string, string> = {
  ACTIVE: "bg-[#e0ede3] text-[#2a6439]",
  EXPIRED: "bg-[#f6e6dc] text-[#9a431c]",
  TERMINATED: "bg-[#f8e3e0] text-[#a8231b]",
  ARCHIVED: "bg-[#e9e6dc] text-[#4d5348]",
}

export const SIGNING_LABELS: Record<string, string> = {
  NONE: "Подписание не ведётся",
  DRAFT: "Черновик",
  SENT: "Отправлен на подпись",
  SIGNED: "Подписан",
  REJECTED: "Подписание отклонено",
}

export const DOCUMENT_KIND_LABELS: Record<string, string> = {
  contract: "Договор",
  amendment: "Допсоглашение",
  act: "Акт",
  invoice: "Счёт",
  other: "Документ",
}

/** Дата ГГГГ-ММ-ДД из API в вид ДД.ММ.ГГГГ без сдвига часовых поясов. */
export function isoDay(value: string | null | undefined): string {
  if (!value) return "—"
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value)
  return match ? `${match[3]}.${match[2]}.${match[1]}` : "—"
}

/** Сумма-строка с точкой из API в вид «45 000,00 руб.». */
export function rubles(value: string | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—"
  const number = Number(value)
  return Number.isFinite(number) ? `${number.toLocaleString("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} руб.` : value
}
