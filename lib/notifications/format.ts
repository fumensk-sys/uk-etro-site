/**
 * Даты в текстах уведомлений показываются в часовом поясе Заказчика
 * (Новосибирск, UTC+7; ТЗ 3.3.3), хранятся в UTC.
 */
export const DEFAULT_TIMEZONE = "Asia/Novosibirsk"

export function getNotificationTimezone(env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env) {
  const value = env.NOTIFY_TIMEZONE?.trim()
  if (!value) return DEFAULT_TIMEZONE
  try {
    new Intl.DateTimeFormat("ru-RU", { timeZone: value })
    return value
  } catch {
    return DEFAULT_TIMEZONE
  }
}

/** «07.10.2026, 15:00» */
export function formatDateTime(value: Date, timeZone: string = DEFAULT_TIMEZONE): string {
  return new Intl.DateTimeFormat("ru-RU", {
    timeZone,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(value)
}

/** «07.10.2026» */
export function formatDate(value: Date, timeZone: string = DEFAULT_TIMEZONE): string {
  return new Intl.DateTimeFormat("ru-RU", {
    timeZone,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(value)
}

const MONTHS = [
  "январь", "февраль", "март", "апрель", "май", "июнь",
  "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь",
]

/** `2026-10` → «октябрь 2026»; иначе ключ периода как есть. */
export function formatPeriod(periodKey: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(periodKey)
  if (!match) return periodKey
  const month = Number(match[2])
  if (month < 1 || month > 12) return periodKey
  return `${MONTHS[month - 1]} ${match[1]}`
}
