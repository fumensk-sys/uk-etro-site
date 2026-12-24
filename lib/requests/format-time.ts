/**
 * Единое форматирование дат и времени в карточке заявки (строго Asia/Novosibirsk, UTC+7).
 * Без сторонних зависимостей: используется на сервере (история) и в браузере (компоненты).
 */

export const REQUEST_TIME_ZONE = "Asia/Novosibirsk"

const dateFormatter = new Intl.DateTimeFormat("ru-RU", {
  timeZone: REQUEST_TIME_ZONE,
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
})

const timeFormatter = new Intl.DateTimeFormat("ru-RU", {
  timeZone: REQUEST_TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
})

function toValidDate(value: string | Date | null | undefined): Date | null {
  if (!value) return null
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

/** Дата в формате «24.12.2026» (Asia/Novosibirsk). */
export function formatRequestDate(value: string | Date | null | undefined): string {
  const date = toValidDate(value)
  if (!date) return "—"
  return dateFormatter.format(date)
}

/** Дата и время в формате «24.12.2026 в 15:35» (Asia/Novosibirsk). */
export function formatRequestDateTime(value: string | Date | null | undefined): string {
  const date = toValidDate(value)
  if (!date) return "—"
  return `${dateFormatter.format(date)} в ${timeFormatter.format(date)}`
}

/** Компактные дата и время в формате «25.12.2026 17:00» (для сроков и метаданных). */
export function formatRequestDateTimeShort(value: string | Date | null | undefined): string {
  const date = toValidDate(value)
  if (!date) return "—"
  return `${dateFormatter.format(date)} ${timeFormatter.format(date)}`
}
