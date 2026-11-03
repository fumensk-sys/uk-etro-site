// Чтение табличных файлов выгрузки: XLSX, CSV, JSON (массив или ответ OData).
// Результат — заголовки и строки как массивы значений ячеек; смысл колонок определяет columns.ts.
import { readFileSync } from "node:fs"
import { extname } from "node:path"
import * as XLSX from "xlsx"
import type { CellValue } from "./normalize"

export type Table = {
  headers: string[]
  rows: CellValue[][]
  // Номер строки в исходном файле для каждой строки rows (для отчёта)
  lineNumbers: number[]
  sheetName?: string
}

export type TableFormat = "xlsx" | "csv" | "json"

export function detectFormat(filePath: string, declared?: string): TableFormat | null {
  const label = (declared ?? "").toLowerCase()
  if (label.includes("xlsx")) return "xlsx"
  if (label.includes("csv")) return "csv"
  if (label.includes("json")) return "json"
  switch (extname(filePath).toLowerCase()) {
    case ".xlsx":
    case ".xlsm":
    case ".xls":
      return "xlsx"
    case ".csv":
    case ".txt":
      return "csv"
    case ".json":
      return "json"
    default:
      return null
  }
}

export function decodeText(bytes: Uint8Array, encoding?: string): string {
  const label = (encoding ?? "").toLowerCase().replace(/[\s_]/g, "")
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder("utf-8").decode(bytes.subarray(3))
  }
  if (label.includes("1251") || label.includes("cp1251")) {
    return new TextDecoder("windows-1251").decode(bytes)
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes)
  } catch {
    // Не UTF-8 и кодировка не указана: выгрузки 1С в таком случае почти всегда в Windows-1251.
    return new TextDecoder("windows-1251").decode(bytes)
  }
}

function detectDelimiter(firstLine: string): string {
  const counts = [";", "\t", ","].map((delimiter) => ({ delimiter, count: firstLine.split(delimiter).length - 1 }))
  counts.sort((left, right) => right.count - left.count)
  return counts[0].count > 0 ? counts[0].delimiter : ";"
}

// CSV по RFC 4180: кавычки, удвоенные кавычки, переводы строк внутри кавычек.
export function parseCsv(text: string, delimiter?: string): { rows: string[][]; lineNumbers: number[] } {
  const body = text.replace(/^﻿/, "")
  const sep = delimiter ?? detectDelimiter(body.split(/\r?\n/, 1)[0] ?? "")
  const rows: string[][] = []
  const lineNumbers: number[] = []
  let row: string[] = []
  let field = ""
  let inQuotes = false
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
  if (field !== "" || row.length > 0) {
    row.push(field)
    if (row.some((value) => value.trim() !== "")) {
      rows.push(row)
      lineNumbers.push(rowStartLine)
    }
  }
  return { rows, lineNumbers }
}

function tableFromMatrix(matrix: CellValue[][], lineNumbers: number[], sheetName?: string): Table {
  // Первая непустая строка — заголовки
  let headerIndex = 0
  while (headerIndex < matrix.length && !matrix[headerIndex].some((cell) => cell !== null && String(cell).trim() !== "")) {
    headerIndex += 1
  }
  const headerRow = matrix[headerIndex] ?? []
  const headers = headerRow.map((cell) => (cell === null ? "" : String(cell).trim()))
  const rows: CellValue[][] = []
  const lines: number[] = []
  for (let index = headerIndex + 1; index < matrix.length; index += 1) {
    const row = matrix[index]
    if (!row.some((cell) => cell !== null && cell !== "" && !(typeof cell === "string" && cell.trim() === ""))) continue
    rows.push(headers.map((_, column) => (row[column] === undefined ? null : row[column])))
    lines.push(lineNumbers[index])
  }
  return { headers, rows, lineNumbers: lines, sheetName }
}

export function readXlsx(bytes: Uint8Array, sheet?: string): Table {
  const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes)
  const workbook = XLSX.read(buffer, { type: "buffer", cellDates: true, cellFormula: false, cellHTML: false })
  const sheetName = sheet && workbook.SheetNames.includes(sheet) ? sheet : workbook.SheetNames[0]
  const worksheet = workbook.Sheets[sheetName]
  if (!worksheet) return { headers: [], rows: [], lineNumbers: [], sheetName }
  const matrix = XLSX.utils.sheet_to_json<CellValue[]>(worksheet, {
    header: 1,
    raw: true,
    defval: null,
    blankrows: true,
  })
  const range = XLSX.utils.decode_range(worksheet["!ref"] ?? "A1")
  const lineNumbers = matrix.map((_, index) => range.s.r + index + 1)
  return tableFromMatrix(matrix, lineNumbers, sheetName)
}

export function readCsv(bytes: Uint8Array, encoding?: string): Table {
  const { rows, lineNumbers } = parseCsv(decodeText(bytes, encoding))
  return tableFromMatrix(rows, lineNumbers)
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

export function readJson(bytes: Uint8Array, encoding?: string): Table {
  const parsed: unknown = JSON.parse(decodeText(bytes, encoding))
  const list = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === "object" && Array.isArray((parsed as { value?: unknown }).value)
      ? (parsed as { value: unknown[] }).value
      : null
  if (!list) throw new Error("JSON должен быть массивом объектов или ответом OData с полем value")
  const headers: string[] = []
  for (const item of list) {
    if (item && typeof item === "object" && !Array.isArray(item)) {
      for (const key of Object.keys(item)) if (!headers.includes(key)) headers.push(key)
    }
  }
  const rows = list.map((item) =>
    headers.map((key) => jsonCell(item && typeof item === "object" ? (item as Record<string, unknown>)[key] : null)),
  )
  return { headers, rows, lineNumbers: rows.map((_, index) => index + 1) }
}

export function readTable(filePath: string, options: { format?: string; encoding?: string } = {}): Table {
  const format = detectFormat(filePath, options.format)
  const bytes = readFileSync(filePath)
  switch (format) {
    case "xlsx":
      return readXlsx(bytes)
    case "csv":
      return readCsv(bytes, options.encoding)
    case "json":
      return readJson(bytes, options.encoding)
    default:
      throw new Error(`Формат файла не поддерживается: ${extname(filePath) || "без расширения"}`)
  }
}
