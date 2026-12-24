import { CUSTOMER_TIME_ZONE } from "@/lib/billing/period"

export interface ViewingDayOption {
  /** YYYY-MM-DD в часовом поясе Asia/Novosibirsk */
  isoDate: string
  /** Короткая подпись для чипса: «пн, 14 дек» */
  shortLabel: string
  /** Полная подпись для сообщения и aria-label: «понедельник, 14 декабря» */
  fullLabel: string
}

export const VIEWING_TIME_SLOTS = ["08:00–11:00", "11:00–14:00", "14:00–17:00"] as const
export type ViewingTimeSlot = (typeof VIEWING_TIME_SLOTS)[number]

const WEEKDAYS_SHORT = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"] as const
const WEEKDAYS_FULL = [
  "воскресенье",
  "понедельник",
  "вторник",
  "среда",
  "четверг",
  "пятница",
  "суббота",
] as const
const MONTHS_SHORT = [
  "янв",
  "фев",
  "мар",
  "апр",
  "мая",
  "июн",
  "июл",
  "авг",
  "сен",
  "окт",
  "ноя",
  "дек",
] as const
const MONTHS_GENITIVE = [
  "января",
  "февраля",
  "марта",
  "апреля",
  "мая",
  "июня",
  "июля",
  "августа",
  "сентября",
  "октября",
  "ноября",
  "декабря",
] as const

function partsInNovosibirsk(date: Date): { year: number; month: number; day: number; hour: number } {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: CUSTOMER_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  })
  const parts = formatter.formatToParts(date)
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? "0")
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: get("hour"),
  }
}

function pad2(n: number): string {
  return String(n).padStart(2, "0")
}

/**
 * Генерирует ближайшие `count` рабочих дней (пн–пт) в часовом поясе заказчика Asia/Novosibirsk (UTC+7).
 * - Выходные (сб, вс) всегда пропускаются;
 * - Если сейчас пятница после 17:00 по Новосибирску (конец рабочего дня), первый доступный день — понедельник;
 * - Если будний день до 17:00, можно выбрать начиная с сегодняшнего дня.
 */
export function getUpcomingViewingDays(now: Date = new Date(), count = 10): ViewingDayOption[] {
  const local = partsInNovosibirsk(now)
  const cursor = new Date(Date.UTC(local.year, local.month - 1, local.day))
  // После 17:00 по Новосибирску текущий рабочий день закрыт для новых просмотров
  if (local.hour >= 17) {
    cursor.setUTCDate(cursor.getUTCDate() + 1)
  }

  const out: ViewingDayOption[] = []
  let guard = 0
  while (out.length < count && guard < 40) {
    guard += 1
    const dow = cursor.getUTCDay()
    if (dow !== 0 && dow !== 6) {
      const y = cursor.getUTCFullYear()
      const m = cursor.getUTCMonth()
      const d = cursor.getUTCDate()
      out.push({
        isoDate: `${y}-${pad2(m + 1)}-${pad2(d)}`,
        shortLabel: `${WEEKDAYS_SHORT[dow]}, ${d} ${MONTHS_SHORT[m]}`,
        fullLabel: `${WEEKDAYS_FULL[dow]}, ${d} ${MONTHS_GENITIVE[m]}`,
      })
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1)
  }

  return out
}

export function formatViewingPreference(
  day: ViewingDayOption | null,
  slot: ViewingTimeSlot | null,
): string {
  if (!day && !slot) return ""
  if (day && slot) return `Удобное время просмотра: ${day.fullLabel}, ${slot} (Новосибирск).`
  if (day) return `Удобный день просмотра: ${day.fullLabel}.`
  return `Удобный интервал просмотра: ${slot} (Новосибирск).`
}
