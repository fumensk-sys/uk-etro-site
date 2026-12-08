/**
 * Сквозная порядковая нумерация заявок (начиная с 1001, «№ 1024»).
 * Единая точка форматирования и разбора номеров с обратной совместимостью
 * для прежнего 6-символьного короткого кода CUID («FG536F»).
 */

const NUMERIC_LOOKUP = /^(?:[№#]\s*)?(\d{1,9})$/
const SHORT_CODE_LOOKUP = /^#?([A-Za-z0-9]{6})$/
const MAX_PG_INT4 = 2_147_483_647

export type RequestNumberSource =
  | number
  | string
  | { number?: number | null; id?: string | null }
  | null
  | undefined

/**
 * Значение номера без знака «№»:
 * - для положительного целого `number` → «1024»;
 * - для числовой строки → «1024»;
 * - иначе (резервный режим до загрузки/в старых данных) → последние 6 символов CUID заглавными.
 */
export function formatRequestNumberValue(source: RequestNumberSource, fallbackId?: string | null): string {
  if (typeof source === "number" && Number.isInteger(source) && source > 0) {
    return String(source)
  }
  if (typeof source === "string") {
    const trimmed = source.trim()
    if (/^\d{1,9}$/.test(trimmed)) return trimmed
    return trimmed ? trimmed.slice(-6).toUpperCase() : ""
  }
  if (source && typeof source === "object") {
    if (typeof source.number === "number" && Number.isInteger(source.number) && source.number > 0) {
      return String(source.number)
    }
    const id = source.id ?? fallbackId ?? ""
    return id ? id.slice(-6).toUpperCase() : ""
  }
  if (fallbackId) {
    return fallbackId.slice(-6).toUpperCase()
  }
  return ""
}

/** Отображаемый номер заявки со знаком «№»: «№ 1024» (или «№ FG536F» при отсутствии числового номера). */
export function formatRequestNumber(source: RequestNumberSource, fallbackId?: string | null): string {
  const value = formatRequestNumberValue(source, fallbackId)
  return value ? `№ ${value}` : ""
}

/**
 * Разбирает ввод порядкового номера заявки: «1024», «№ 1024», «#1024» → 1024.
 * Нечисловой ввод, ноль, отрицательные числа и значения вне PostgreSQL INT4 → null.
 */
export function parseRequestNumber(input: string): number | null {
  const match = NUMERIC_LOOKUP.exec(input.trim())
  if (!match) return null
  const value = Number(match[1])
  if (!Number.isSafeInteger(value) || value <= 0 || value > MAX_PG_INT4) return null
  return value
}

export type ParsedRequestLookup = {
  raw: string
  number: number | null
  shortCode: string | null
}

/**
 * Разбирает строку поиска заявки:
 * - числовой номер («1024», «№ 1024», «#1024») → `number`;
 * - 6-символьный короткий код CUID («FG536F», «#fg536f») → `shortCode`;
 * - полный CUID → только `raw`.
 */
export function parseRequestLookup(input: string): ParsedRequestLookup {
  const raw = input.trim()
  const number = parseRequestNumber(raw)
  const shortMatch = SHORT_CODE_LOOKUP.exec(raw)
  const shortCode = shortMatch ? shortMatch[1].toUpperCase() : null
  return { raw, number, shortCode }
}

/**
 * Клиентский поиск по заявкам: поддерживает порядковый номер («1024», «№ 1024», «#1024»),
 * прежний 6-значный код CUID («FG536F»), полный id, тему и описание.
 */
export function matchesRequestSearch(
  request: { id: string; number?: number | null; subject: string; description?: string | null },
  query: string,
): boolean {
  const trimmed = query.trim()
  if (!trimmed) return true
  const lookup = parseRequestLookup(trimmed)
  if (lookup.number !== null && request.number === lookup.number) return true
  if (lookup.shortCode && request.id.toUpperCase().endsWith(lookup.shortCode)) return true
  const lower = trimmed.toLowerCase()
  if (request.id.toLowerCase() === lower) return true
  const strippedDigits = lower.replace(/^[№#]\s*/, "")
  if (request.number != null && /^\d+$/.test(strippedDigits) && String(request.number).includes(strippedDigits)) {
    return true
  }
  if (request.subject.toLowerCase().includes(lower)) return true
  if (request.description && request.description.toLowerCase().includes(lower)) return true
  return false
}
