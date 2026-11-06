/**
 * Выгрузка показаний, расхода и начислений в XLSX и CSV (ТЗ 3.5.5). CSV — для Excel с
 * русской локалью: UTF-8 с BOM, разделитель «;», десятичная запятая; текст, похожий на
 * формулу, экранируется апострофом.
 */

import * as XLSX from "xlsx"
import { buildContentDisposition } from "@/lib/file-utils"

export type ExportCell = string | number | null
export type ExportTable = { sheet: string; columns: string[]; rows: ExportCell[][] }
export type ExportFormat = "xlsx" | "csv"

/** Число из десятичной строки для ячейки; пусто — null. */
export function numberCell(value: string | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function csvCell(cell: ExportCell): string {
  if (cell === null) return ""
  if (typeof cell === "number") return String(cell).replace(".", ",")
  const guarded = /^[=+\-@\t\r]/.test(cell) ? `'${cell}` : cell
  return /[";\r\n]/.test(guarded) ? `"${guarded.replace(/"/g, '""')}"` : guarded
}

export function toCsv(table: ExportTable): string {
  const lines = [table.columns, ...table.rows].map((row) => row.map(csvCell).join(";"))
  return `﻿${lines.join("\r\n")}\r\n`
}

export function toXlsx(table: ExportTable): Buffer {
  const sheet = XLSX.utils.aoa_to_sheet([table.columns, ...table.rows])
  sheet["!cols"] = table.columns.map((column, index) => ({
    wch: Math.min(40, Math.max(column.length, ...table.rows.map((row) => String(row[index] ?? "").length)) + 2),
  }))
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, sheet, table.sheet.slice(0, 31))
  return XLSX.write(book, { type: "buffer", bookType: "xlsx" }) as Buffer
}

export function exportResponse(table: ExportTable, format: ExportFormat, fileBase: string): Response {
  const fileName = `${fileBase}.${format}`
  const headers = {
    "Content-Disposition": buildContentDisposition(fileName, "attachment", "export"),
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  }
  if (format === "csv") {
    return new Response(toCsv(table), { headers: { ...headers, "Content-Type": "text/csv; charset=utf-8" } })
  }
  return new Response(new Uint8Array(toXlsx(table)), {
    headers: { ...headers, "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
  })
}
