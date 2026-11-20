// Чтение табличных файлов выгрузки: XLSX, CSV, JSON (массив или ответ OData).
// Результат — строки как массивы значений ячеек; строку заголовков выбирает dataset.ts,
// смысл колонок определяет columns.ts.
import { readFileSync } from "node:fs"
import { extname } from "node:path"
import * as XLSX from "xlsx"
import { type CellValue, excelSerialToIso } from "./normalize"

export type RawTable = {
  matrix: CellValue[][]
  // Номер строки в исходном файле для каждой строки matrix (для отчёта)
  lineNumbers: number[]
  sheetName?: string
  // Заголовки только в первой строке (JSON: ключи объектов)
  fixedHeader?: boolean
}

export type Table = {
  headers: string[]
  rows: CellValue[][]
  lineNumbers: number[]
  sheetName?: string
  // Строк, где значений больше, чем заголовков (лишние значения не читаются)
  extraCellRows: number
}

export type TableFormat = "xlsx" | "csv" | "json" | "xml"

// Ошибка с текстом без содержимого файла (только формат и номер строки): её можно показать в сводке
// без ПДн. Тексты остальных исключений (JSON.parse, SheetJS) цитируют файл и идут только в полный отчёт.
export class SafeReadError extends Error {}

export class UnsupportedFormatError extends SafeReadError {}

const FORMAT_BY_EXTENSION: Record<string, TableFormat> = {
  ".xlsx": "xlsx",
  ".xlsm": "xlsx",
  ".xls": "xlsx",
  ".csv": "csv",
  ".json": "json",
  ".xml": "xml",
}

// Формат по расширению файла; формат из реестра — только для неизвестного расширения (.txt и др.):
// ошибка в выпадающем списке реестра не должна делать читаемый файл «Ошибкой формата»
export function detectFormat(filePath: string, declared?: string): TableFormat | null {
  const extension = extname(filePath).toLowerCase()
  const byExtension = FORMAT_BY_EXTENSION[extension]
  if (byExtension) return byExtension
  const label = (declared ?? "").toLowerCase()
  if (label.includes("xlsx")) return "xlsx"
  if (label.includes("csv")) return "csv"
  if (label.includes("json")) return "json"
  if (label.includes("xml")) return "xml"
  return extension === ".txt" ? "csv" : null
}

// Кодировка: метка BOM, затем строгий UTF-8, затем Windows-1251. Заявленная в реестре 1251
// не мешает прочитать файл, сохранённый в UTF-8 без BOM: русский текст в 1251 почти никогда
// не бывает корректным UTF-8.
export function decodeText(bytes: Uint8Array, encoding?: string): string {
  const label = (encoding ?? "").toLowerCase().replace(/[\s_-]/g, "")
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder("utf-8").decode(bytes.subarray(3))
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes.subarray(2))
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes.subarray(2))
  if (label.includes("utf16") || label.includes("unicode")) return new TextDecoder("utf-16le").decode(bytes)
  const utf16 = utf16WithoutBom(bytes)
  if (utf16) return new TextDecoder(utf16).decode(bytes)
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder("windows-1251").decode(bytes)
  }
}

// UTF-16 без BOM: в кириллице и ASCII старший байт каждого символа — 0x00 или 0x04,
// а в UTF-8 и Windows-1251 таких байтов в тексте не бывает
function utf16WithoutBom(bytes: Uint8Array): "utf-16le" | "utf-16be" | null {
  const length = Math.min(bytes.length - (bytes.length % 2), 4000)
  if (length < 4) return null
  const high = (byte: number) => byte === 0x00 || byte === 0x04
  let le = 0
  let be = 0
  for (let index = 0; index < length; index += 2) {
    if (high(bytes[index + 1]) && bytes[index] !== 0) le += 1
    if (high(bytes[index]) && bytes[index + 1] !== 0) be += 1
  }
  const pairs = length / 2
  if (le >= pairs * 0.95) return "utf-16le"
  if (be >= pairs * 0.95) return "utf-16be"
  return null
}

// Разделитель — тот, которого больше всего в одной из первых строк (над таблицей бывает строка-заголовок отчёта)
function detectDelimiter(head: string[]): string {
  const counts = [";", "\t", ","].map((delimiter) => ({
    delimiter,
    count: Math.max(0, ...head.map((line) => line.split(delimiter).length - 1)),
  }))
  counts.sort((left, right) => right.count - left.count)
  return counts[0].count > 0 ? counts[0].delimiter : ";"
}

// CSV по RFC 4180: кавычки, удвоенные кавычки, переводы строк внутри кавычек.
export function parseCsv(text: string, delimiter?: string): { rows: string[][]; lineNumbers: number[] } {
  const body = text.replace(/^﻿/, "")
  const sep = delimiter ?? detectDelimiter(body.split(/\r?\n/, 5))
  const rows: string[][] = []
  const lineNumbers: number[] = []
  let row: string[] = []
  let field = ""
  let inQuotes = false
  let quoteLine = 0
  let line = 1
  let rowStartLine = 1
  for (let index = 0; index < body.length; index += 1) {
    const char = body[index]
    if (inQuotes) {
      if (char === '"') {
        if (body[index + 1] === '"') {
          field += '"'
          index += 1
        } else {
          inQuotes = false
        }
      } else {
        if (char === "\n") line += 1
        field += char
      }
      continue
    }
    if (char === '"' && field === "") {
      inQuotes = true
      quoteLine = line
    } else if (char === sep) {
      row.push(field)
      field = ""
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && body[index + 1] === "\n") index += 1
      row.push(field)
      if (row.some((value) => value.trim() !== "")) {
        rows.push(row)
        lineNumbers.push(rowStartLine)
      }
      row = []
      field = ""
      line += 1
      rowStartLine = line
    } else {
      field += char
    }
  }
  // Незакрытая кавычка проглотила бы остаток файла: такой файл не читаем
  if (inQuotes) throw new SafeReadError(`Незакрытая кавычка, начатая в строке ${quoteLine}`)
  if (field !== "" || row.length > 0) {
    row.push(field)
    if (row.some((value) => value.trim() !== "")) {
      rows.push(row)
      lineNumbers.push(rowStartLine)
    }
  }
  return { rows, lineNumbers }
}

function isEmptyCell(cell: CellValue | undefined) {
  return cell === null || cell === undefined || (typeof cell === "string" && cell.trim() === "")
}

export function isEmptyRow(row: CellValue[]) {
  return row.every(isEmptyCell)
}

// Таблица с заголовками в строке headerIndex (по умолчанию — первая непустая)
export function tableAt(raw: RawTable, headerIndex?: number): Table {
  const { matrix, lineNumbers } = raw
  let index = headerIndex ?? 0
  if (headerIndex === undefined) while (index < matrix.length && isEmptyRow(matrix[index])) index += 1
  const headers = (matrix[index] ?? []).map((cell) => (cell === null || cell === undefined ? "" : String(cell).trim()))
  const rows: CellValue[][] = []
  const lines: number[] = []
  let extraCellRows = 0
  for (let rowIndex = index + 1; rowIndex < matrix.length; rowIndex += 1) {
    const row = matrix[rowIndex]
    if (isEmptyRow(row)) continue
    if (row.slice(headers.length).some((cell) => !isEmptyCell(cell))) extraCellRows += 1
    rows.push(headers.map((_, column) => (row[column] === undefined ? null : row[column])))
    lines.push(lineNumbers[rowIndex])
  }
  return { headers, rows, lineNumbers: lines, sheetName: raw.sheetName, extraCellRows }
}

// Книга XLSX. cellDates: false — ячейка даты приходит серийным номером, а dateCellsToText переводит
// её в "ГГГГ-ММ-ДД" без часового пояса. С cellDates: true SheetJS 0.18.5 в поясах МСК и НСК отдаёт
// 20.10.2026 как 19.10.2026 23:59:43, и дата съезжает на день назад.
export function readWorkbook(bytes: Uint8Array): XLSX.WorkBook {
  const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes)
  const workbook = XLSX.read(buffer, { type: "buffer", cellDates: false, cellNF: true, cellFormula: false, cellHTML: false })
  const date1904 = Boolean(workbook.Workbook?.WBProps?.date1904)
  for (const name of workbook.SheetNames) dateCellsToText(workbook.Sheets[name], date1904)
  return workbook
}

function dateCellsToText(worksheet: XLSX.WorkSheet | undefined, date1904: boolean) {
  if (!worksheet) return
  for (const address of Object.keys(worksheet)) {
    if (address.startsWith("!")) continue
    const cell = worksheet[address] as XLSX.CellObject
    if (cell.t !== "n" || typeof cell.v !== "number" || !cell.z || !XLSX.SSF.is_date(String(cell.z))) continue
    const iso = excelSerialToIso(cell.v, date1904)
    if (!iso) continue
    cell.t = "s"
    cell.v = iso
  }
}

export function readXlsxRaw(bytes: Uint8Array, sheet?: string): RawTable {
  const workbook = readWorkbook(bytes)
  const sheetName = sheet && workbook.SheetNames.includes(sheet) ? sheet : workbook.SheetNames[0]
  const worksheet = workbook.Sheets[sheetName]
  if (!worksheet) return { matrix: [], lineNumbers: [], sheetName }
  const matrix = XLSX.utils.sheet_to_json<CellValue[]>(worksheet, { header: 1, raw: true, defval: null, blankrows: true })
  const range = XLSX.utils.decode_range(worksheet["!ref"] ?? "A1")
  return { matrix, lineNumbers: matrix.map((_, index) => range.s.r + index + 1), sheetName }
}

export function readCsvRaw(bytes: Uint8Array, encoding?: string): RawTable {
  const { rows, lineNumbers } = parseCsv(decodeText(bytes, encoding))
  return { matrix: rows, lineNumbers }
}

function jsonCell(value: unknown): CellValue {
  if (value === null || value === undefined) return null
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value
  if (Array.isArray(value)) {
    const parts = value.filter((item) => typeof item === "string" || typeof item === "number").map(String)
    return parts.length ? parts.join(";") : null
  }
  return null
}

export function readJsonRaw(bytes: Uint8Array, encoding?: string): RawTable {
  let parsed: unknown
  try {
    parsed = JSON.parse(decodeText(bytes, encoding).replace(/^\uFEFF/, ""))
  } catch (error) {
    // Сообщение JSON.parse цитирует кусок файла: наружу — только факт ошибки
    throw Object.assign(new SafeReadError("Неверный JSON"), { cause: error })
  }
  const list = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === "object" && Array.isArray((parsed as { value?: unknown }).value)
      ? (parsed as { value: unknown[] }).value
      : null
  if (!list) throw new SafeReadError("JSON должен быть массивом объектов или ответом OData с полем value")
  const headers: string[] = []
  for (const item of list) {
    if (item && typeof item === "object" && !Array.isArray(item)) {
      for (const key of Object.keys(item)) if (!headers.includes(key)) headers.push(key)
    }
  }
  const rows = list.map((item) =>
    headers.map((key) => jsonCell(item && typeof item === "object" ? (item as Record<string, unknown>)[key] : null)),
  )
  return { matrix: [headers, ...rows], lineNumbers: [0, ...rows.map((_, index) => index + 1)], fixedHeader: true }
}

export function readRaw(filePath: string, options: { format?: string; encoding?: string } = {}): RawTable {
  const format = detectFormat(filePath, options.format)
  if (format === "xml") {
    throw new UnsupportedFormatError("XML, в том числе EnterpriseData, загрузчик не читает: выгрузите XLSX, CSV или JSON (docs/MIGRATION-FORMAT.md)")
  }
  if (!format) throw new UnsupportedFormatError("Формат файла не поддерживается: нужен XLSX, CSV или JSON")
  const bytes = readFileSync(filePath)
  if (format === "xlsx") return readXlsxRaw(bytes)
  if (format === "csv") return readCsvRaw(bytes, options.encoding)
  return readJsonRaw(bytes, options.encoding)
}

export function readTable(filePath: string, options: { format?: string; encoding?: string } = {}): Table {
  return tableAt(readRaw(filePath, options))
}
