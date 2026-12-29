import type { WorkSheet } from "xlsx"

export const MAX_INLINE_OFFICE_BYTES = 8 * 1024 * 1024
export const MAX_SPREADSHEET_ROWS = 500
export const MAX_SPREADSHEET_COLS = 50

export function exceedsInlineOfficeLimit(byteLength: number | null | undefined): boolean {
  return typeof byteLength === "number" && Number.isFinite(byteLength) && byteLength > MAX_INLINE_OFFICE_BYTES
}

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

export type ParsedSpreadsheetSheet = {
  name: string
  rows: string[][]
  totalRows: number
  totalCols: number
  truncatedRows: boolean
  truncatedCols: boolean
}

type SheetJsLike = {
  read: (data: unknown, opts?: Record<string, unknown>) => {
    SheetNames: string[]
    Sheets: Record<string, WorkSheet | undefined>
  }
  utils: {
    decode_range: (ref: string) => { s: { r: number; c: number }; e: { r: number; c: number } }
    encode_cell: (cell: { r: number; c: number }) => string
    sheet_to_json: <T = unknown[]>(sheet: WorkSheet, opts?: Record<string, unknown>) => T[]
  }
}

/**
 * Безопасный разбор книги таблиц для встроенного просмотра (SEC-06):
 * передаёт `sheetRows: MAX_SPREADSHEET_ROWS + 1` в `XLSX.read`, ограничивает обход диапазона
 * и прерывает цикл строк сразу при `nonEmptyRows.length >= MAX_SPREADSHEET_ROWS`.
 */
export function parseSpreadsheetPreview(
  XLSX: SheetJsLike,
  input: { kind: "csv"; text: string } | { kind: "binary"; bytes: Uint8Array },
): ParsedSpreadsheetSheet[] {
  const workbook =
    input.kind === "csv"
      ? XLSX.read(input.text, { type: "string", raw: false, sheetRows: MAX_SPREADSHEET_ROWS + 1 })
      : XLSX.read(input.bytes, {
          type: "array",
          cellDates: true,
          cellNF: true,
          sheetRows: MAX_SPREADSHEET_ROWS + 1,
        })

  return workbook.SheetNames.map((sheetName) => {
    const sheet = workbook.Sheets[sheetName]
    if (!sheet) {
      return { name: sheetName, rows: [], totalRows: 0, totalCols: 0, truncatedRows: false, truncatedCols: false }
    }
    const ref = typeof sheet["!ref"] === "string" ? sheet["!ref"] : null
    if (ref) {
      const range = XLSX.utils.decode_range(ref)
      const rawSheet = sheet as Record<string, unknown>
      const fullRef = typeof rawSheet["!fullref"] === "string" ? (rawSheet["!fullref"] as string) : null
      const fullRange = fullRef ? XLSX.utils.decode_range(fullRef) : range
      const totalCols = Math.max(0, range.e.c - range.s.c + 1, fullRange.e.c - fullRange.s.c + 1)
      const colLimit = Math.min(totalCols, MAX_SPREADSHEET_COLS)
      const maxScanRow = Math.min(range.e.r, range.s.r + MAX_SPREADSHEET_ROWS * 5)
      const nonEmptyRows: string[][] = []
      let totalRows = 0
      let stoppedEarly = false

      for (let r = range.s.r; r <= maxScanRow; r += 1) {
        const rowValues: string[] = []
        let hasContent = false
        for (let c = 0; c < colLimit; c += 1) {
          const addr = XLSX.utils.encode_cell({ r, c: range.s.c + c })
          const cell = sheet[addr] as SpreadsheetCellLike | undefined
          const text = formatSpreadsheetCell(cell)
          if (text.trim().length > 0) hasContent = true
          rowValues.push(text)
        }
        if (hasContent) {
          totalRows += 1
          nonEmptyRows.push(rowValues)
          if (nonEmptyRows.length >= MAX_SPREADSHEET_ROWS) {
            stoppedEarly = r < range.e.r || fullRange.e.r > range.e.r
            break
          }
        }
      }

      const truncatedRows = totalRows > MAX_SPREADSHEET_ROWS || stoppedEarly || fullRange.e.r > maxScanRow
      const reportedTotalRows =
        truncatedRows && fullRange.e.r - fullRange.s.r + 1 > totalRows
          ? fullRange.e.r - fullRange.s.r + 1
          : truncatedRows && totalRows <= MAX_SPREADSHEET_ROWS
            ? MAX_SPREADSHEET_ROWS + 1
            : totalRows

      return {
        name: sheetName,
        rows: nonEmptyRows,
        totalRows: reportedTotalRows,
        totalCols,
        truncatedRows,
        truncatedCols: totalCols > MAX_SPREADSHEET_COLS,
      }
    }

    const rawRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      raw: false,
      defval: "",
      blankrows: false,
    })
    const totalRows = rawRows.length
    const slicedRows = rawRows.slice(0, MAX_SPREADSHEET_ROWS)
    let totalCols = 0
    for (const row of slicedRows) {
      if (Array.isArray(row) && row.length > totalCols) totalCols = row.length
    }
    const colLimit = Math.min(totalCols, MAX_SPREADSHEET_COLS)
    const normalizedRows = slicedRows.map((row) => {
      const cells = Array.isArray(row) ? row : []
      const out: string[] = []
      for (let col = 0; col < colLimit; col += 1) {
        const cell = cells[col]
        out.push(formatSpreadsheetCell({ t: "s", v: cell == null ? "" : String(cell) }))
      }
      return out
    })
    return {
      name: sheetName,
      rows: normalizedRows,
      totalRows,
      totalCols,
      truncatedRows: totalRows > MAX_SPREADSHEET_ROWS,
      truncatedCols: totalCols > MAX_SPREADSHEET_COLS,
    }
  })
}
