import { formatRequestNumberValue, type RequestNumberSource } from "@/lib/requests/number"

/**
 * Порядковый номер заявки для кабинета арендатора («1024»).
 * Если числовой номер ещё не передан (резервный режим), показывает последние 6 символов id.
 */
export function requestNumber(source: RequestNumberSource, fallbackId?: string | null): string {
  return formatRequestNumberValue(source, fallbackId)
}
