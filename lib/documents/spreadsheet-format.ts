/**
 * Чистые помощники форматирования ячеек таблиц (XLSX/XLS/CSV) в русском деловом формате
 * для встроенного просмотрщика документов (`InlineDocumentViewer`).
 */

export type SpreadsheetCellLike = {
  t?: string
  v?: unknown
  w?: string
  z?: string | number
}

const NUMERIC_DISPLAY_RE = /^[+-]?\s*\d[\d\s\u00A0]*(?:[.,]\d+)?\s*(?:%|₽|руб\.?)?$/i
const PLAIN_DOT_NUMBER_RE = /^[+-]?\d+\.\d{1,6}$/
const DATE_LIKE_RE = /^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?$/

const RU_DATE_FORMAT = new Intl.DateTimeFormat("ru-RU", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
})

function formatRuNumber(value: number, options?: Intl.NumberFormatOptions): string {
  // Длинные целые идентификаторы (ИНН 10–12 цифр, ОГРН 13–15 цифр) не разбиваем пробелами.
  if (Number.isInteger(value) && Math.abs(value) >= 1_000_000_000) {
    return String(value)
  }
  return value.toLocaleString("ru-RU", {
    maximumFractionDigits: 4,
    ...options,
  })
}

/** Проверяет, отображает ли ячейка числовое значение (для выравнивания по правому краю и tabular-nums). */
export function isNumericCellDisplay(value: string): boolean {
  const trimmed = value.trim()
  return trimmed.length > 0 && NUMERIC_DISPLAY_RE.test(trimmed)
}

/** Короткие значения и числа не переносим на несколько строк (например, «Корпус 1», «Пом. 100», даты, суммы). */
export function isCompactCellDisplay(value: string): boolean {
  const trimmed = value.trim()
  if (!trimmed) return true
  if (isNumericCellDisplay(trimmed) || DATE_LIKE_RE.test(trimmed)) return true
  return trimmed.length <= 16
}

/** Форматирует ячейку SheetJS в читаемый русский вид (`234,32`, `12 345,67`, `Да`/`Нет`, даты `dd.mm.yyyy`). */
export function formatSpreadsheetCell(cell: SpreadsheetCellLike | null | undefined): string {
  if (!cell) return ""

  if (cell.t === "b") {
    return cell.v ? "Да" : "Нет"
  }

  if (cell.t === "d" && cell.v instanceof Date && !Number.isNaN(cell.v.getTime())) {
    return RU_DATE_FORMAT.format(cell.v)
  }

  if (cell.t === "n" && typeof cell.v === "number" && Number.isFinite(cell.v)) {
    const formatted = typeof cell.w === "string" ? cell.w.trim() : ""
    if (formatted.includes("%")) {
      return `${formatRuNumber(cell.v * 100, { maximumFractionDigits: 2 })}\u00A0%`
    }
    if (formatted && (DATE_LIKE_RE.test(formatted) || formatted.includes(":"))) {
      return formatted
    }
    if (formatted && /(?:₽|руб)/i.test(formatted)) {
      return `${formatRuNumber(cell.v, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}\u00A0₽`
    }
    return formatRuNumber(cell.v)
  }

  const rawText = typeof cell.w === "string" ? cell.w : cell.v == null ? "" : String(cell.v)
  const trimmed = rawText.trim()
  if (PLAIN_DOT_NUMBER_RE.test(trimmed)) {
    const parsed = Number(trimmed)
    if (Number.isFinite(parsed)) {
      return formatRuNumber(parsed)
    }
  }
  return rawText
}
