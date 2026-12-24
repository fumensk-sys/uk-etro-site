import { getRequestCategoryLabel, getRequestStatusLabel } from "@/lib/labels"
import { formatRequestNumber } from "@/lib/requests/number"
import { TZDate } from "@date-fns/tz"

export const REPORT_TIME_ZONE = "Asia/Novosibirsk"
// Full reports are intentionally bounded. The API reads one extra sentinel row and
// rejects an oversized result instead of returning a partial table or XLSX file.
export const REPORT_MAX_ROWS = 1_000

export const reportCategoryValues = [
  "PLUMBING",
  "ELECTRICAL",
  "CONSTRUCTION",
  "CLEANING",
  "SECURITY",
  "VENTILATION",
  "GENERAL",
  "DOCUMENTS",
  "INSPECTION",
  "MAINTENANCE",
] as const

export const reportStatusValues = [
  "NEW",
  "IN_PROGRESS",
  "CLARIFICATION",
  "DONE",
  "REJECTED",
] as const

export const reportSortValues = [
  "createdAt",
  "slaDeadline",
  "completedAt",
  "rating",
  "status",
  "type",
  "subject",
] as const

export type ReportCategory = (typeof reportCategoryValues)[number]
export type ReportStatus = (typeof reportStatusValues)[number]
export type ReportSortBy = (typeof reportSortValues)[number]
export type ReportRatingFilter = "all" | "rated" | "unrated"
export type ReportSortOrder = "asc" | "desc"

export type ReportFilters = {
  dateFrom: string | null
  dateTo: string | null
  category: ReportCategory | null
  status: ReportStatus | null
  assigneeId: string | null
  tenantId: string | null
  rating: ReportRatingFilter
  sortBy: ReportSortBy
  sortOrder: ReportSortOrder
}

export const defaultReportFilters: ReportFilters = {
  dateFrom: null,
  dateTo: null,
  category: null,
  status: null,
  assigneeId: null,
  tenantId: null,
  rating: "all",
  sortBy: "createdAt",
  sortOrder: "desc",
}

export type ReportMetricSource = {
  status: string
  createdAt: Date
  completedAt: Date | null
  slaDeadline: Date
  rating: number | null
}

export type ReportMetrics = {
  accepted: number
  closed: number
  rejected: number
  slaCompliancePercent: number
  averageCloseHours: number
  averageRating: number
  overdue: number
}

export type ReportRow = {
  id: string
  number?: number | null
  subject: string
  category: string
  status: string
  createdAt: string
  completedAt: string | null
  slaDeadline: string
  rating: number | null
  author: { id: string; name: string }
  assignee: { id: string; name: string } | null
  property: { id: string; label: string }
}

export type ReportDatasets = {
  byCategory: Array<{ name: string; count: number }>
  byDay: Array<{ day: string; count: number }>
  byStatus: Array<{ name: string; count: number }>
}

export type ReportSelectOptions = {
  categories: Array<{ value: string; label: string }>
  statuses: Array<{ value: string; label: string }>
  assignees: Array<{ value: string; label: string }>
  tenants: Array<{ value: string; label: string }>
}

const terminalStatuses = new Set(["DONE", "REJECTED"])
const identifierPattern = /^[A-Za-z0-9_-]{1,191}$/
const reportDayFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: REPORT_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
})
const reportDateTimeFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: REPORT_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
})

function isOneOf<T extends readonly string[]>(value: string | null, allowed: T): value is T[number] {
  return value !== null && allowed.includes(value)
}

function getOptionalParam(params: URLSearchParams, name: string) {
  const value = params.get(name)?.trim()
  return value || null
}

function getDateTimeParts(formatter: Intl.DateTimeFormat, date: Date) {
  const parts = Object.fromEntries(
    formatter
      .formatToParts(date)
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, part.value]),
  )

  if (!parts.year || !parts.month || !parts.day) {
    throw new Error("Не удалось определить календарную дату отчёта.")
  }

  return parts
}

function parseReportDay(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error("Недопустимая дата отчёта.")
  }

  const [year, month, day] = value.split("-").map(Number)
  const instant = new Date(TZDate.tz(REPORT_TIME_ZONE, year, month - 1, day).getTime())

  if (getReportDayKey(instant) !== value) {
    throw new Error("Недопустимая дата отчёта.")
  }

  return { year, month, day }
}

export function getReportDayKey(value: Date | string) {
  const date = typeof value === "string" ? new Date(value) : value
  if (Number.isNaN(date.getTime())) return ""

  const parts = getDateTimeParts(reportDayFormatter, date)
  return `${parts.year}-${parts.month}-${parts.day}`
}

export function getReportDayRange(value: string) {
  const { year, month, day } = parseReportDay(value)
  const start = new Date(TZDate.tz(REPORT_TIME_ZONE, year, month - 1, day, 0, 0, 0, 0).getTime())
  const end = new Date(TZDate.tz(REPORT_TIME_ZONE, year, month - 1, day, 23, 59, 59, 999).getTime())

  return { start, end }
}

export function formatReportDateTime(value: Date | string | null) {
  if (!value) return ""

  const date = typeof value === "string" ? new Date(value) : value
  if (Number.isNaN(date.getTime())) return ""

  const parts = getDateTimeParts(reportDateTimeFormatter, date)
  return `${parts.day}.${parts.month}.${parts.year} ${parts.hour ?? "00"}:${parts.minute ?? "00"}`
}

function parseDateParam(params: URLSearchParams, name: "dateFrom" | "dateTo") {
  const value = getOptionalParam(params, name)

  if (!value) return null
  try {
    getReportDayRange(value)
  } catch {
    throw new Error(`Недопустимый фильтр ${name}.`)
  }

  return value
}

function parseIdentifierParam(params: URLSearchParams, name: "assigneeId" | "tenantId") {
  const value = getOptionalParam(params, name)

  if (!value) return null
  if (!identifierPattern.test(value)) {
    throw new Error(`Недопустимый фильтр ${name}.`)
  }

  return value
}

function roundMetric(value: number) {
  return Math.round(value * 10) / 10
}

export function parseReportFilters(params: URLSearchParams): ReportFilters {
  const dateFrom = parseDateParam(params, "dateFrom")
  const dateTo = parseDateParam(params, "dateTo")

  if (dateFrom && dateTo && dateFrom > dateTo) {
    throw new Error("Дата начала не может быть позже даты окончания.")
  }

  const categoryValue = getOptionalParam(params, "category")
  let category: ReportCategory | null = null
  if (categoryValue) {
    if (!isOneOf(categoryValue, reportCategoryValues)) {
      throw new Error("Недопустимый фильтр category.")
    }
    category = categoryValue
  }

  const statusValue = getOptionalParam(params, "status")
  let status: ReportStatus | null = null
  if (statusValue) {
    if (!isOneOf(statusValue, reportStatusValues)) {
      throw new Error("Недопустимый фильтр status.")
    }
    status = statusValue
  }

  const rating = getOptionalParam(params, "rating") ?? defaultReportFilters.rating
  if (rating !== "all" && rating !== "rated" && rating !== "unrated") {
    throw new Error("Недопустимый фильтр rating.")
  }

  const sortBy = getOptionalParam(params, "sortBy") ?? defaultReportFilters.sortBy
  if (!isOneOf(sortBy, reportSortValues)) {
    throw new Error("Недопустимый фильтр sortBy.")
  }

  const sortOrder = getOptionalParam(params, "sortOrder") ?? defaultReportFilters.sortOrder
  if (sortOrder !== "asc" && sortOrder !== "desc") {
    throw new Error("Недопустимый фильтр sortOrder.")
  }

  return {
    dateFrom,
    dateTo,
    category,
    status,
    assigneeId: parseIdentifierParam(params, "assigneeId"),
    tenantId: parseIdentifierParam(params, "tenantId"),
    rating,
    sortBy,
    sortOrder,
  }
}

export function buildReportMetrics(rows: ReportMetricSource[], now: Date): ReportMetrics {
  const closedRows = rows.filter((row) => row.status === "DONE")
  const completedRows = closedRows.filter((row) => row.completedAt !== null)
  const ratedRows = rows.filter((row) => row.rating !== null)
  const compliantRows = completedRows.filter(
    (row) => row.completedAt !== null && row.completedAt <= row.slaDeadline,
  )
  const closeHours = completedRows.map(
    (row) => (row.completedAt!.getTime() - row.createdAt.getTime()) / (60 * 60 * 1000),
  )

  return {
    accepted: rows.length,
    closed: closedRows.length,
    rejected: rows.filter((row) => row.status === "REJECTED").length,
    slaCompliancePercent:
      closedRows.length === 0 ? 0 : Math.round((compliantRows.length / closedRows.length) * 100),
    averageCloseHours:
      closeHours.length === 0 ? 0 : roundMetric(closeHours.reduce((sum, hours) => sum + hours, 0) / closeHours.length),
    averageRating:
      ratedRows.length === 0
        ? 0
        : roundMetric(ratedRows.reduce((sum, row) => sum + row.rating!, 0) / ratedRows.length),
    overdue: rows.filter(
      (row) => !terminalStatuses.has(row.status) && row.slaDeadline.getTime() < now.getTime(),
    ).length,
  }
}

export function isReportResultTooLarge(count: number) {
  return count > REPORT_MAX_ROWS
}

export function createReportRequestKey(queryString: string, generation: number) {
  return `${generation}:${queryString}`
}

function buildCountDataset<T>(
  rows: ReportRow[],
  getKey: (row: ReportRow) => string,
  toName: (key: string) => string,
) {
  const counts = new Map<string, number>()

  for (const row of rows) {
    const key = getKey(row)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }

  return [...counts.entries()]
    .map(([key, count]) => ({ name: toName(key), count }))
    .sort((left, right) => right.count - left.count || left.name.localeCompare(right.name, "ru"))
}

export function buildReportDatasets(rows: ReportRow[]): ReportDatasets {
  const byDay = new Map<string, number>()

  for (const row of rows) {
    const day = getReportDayKey(row.createdAt)
    byDay.set(day, (byDay.get(day) ?? 0) + 1)
  }

  return {
    byCategory: buildCountDataset(rows, (row) => row.category, getRequestCategoryLabel),
    byDay: [...byDay.entries()]
      .map(([day, count]) => ({ day, count }))
      .sort((left, right) => left.day.localeCompare(right.day)),
    byStatus: buildCountDataset(rows, (row) => row.status, getRequestStatusLabel),
  }
}

function uniqueOptions(options: Array<{ value: string; label: string }>) {
  const unique = new Map(options.map((option) => [option.value, option]))
  return [...unique.values()].sort((left, right) => left.label.localeCompare(right.label, "ru"))
}

export function buildReportSelectOptions(rows: ReportRow[]): ReportSelectOptions {
  return {
    categories: reportCategoryValues.map((value) => ({ value, label: getRequestCategoryLabel(value) })),
    statuses: reportStatusValues.map((value) => ({ value, label: getRequestStatusLabel(value) })),
    assignees: uniqueOptions(
      rows.flatMap((row) => (row.assignee ? [{ value: row.assignee.id, label: row.assignee.name }] : [])),
    ),
    tenants: uniqueOptions(rows.map((row) => ({ value: row.author.id, label: row.author.name }))),
  }
}

export function toReportExportRows(rows: ReportRow[]) {
  return rows.map((row) => ({
    "Код заявки": typeof row.number === "number" && row.number > 0 ? formatRequestNumber(row.number) : row.id,
    Тема: row.subject,
    Категория: getRequestCategoryLabel(row.category),
    Статус: getRequestStatusLabel(row.status),
    Объект: row.property.label,
    Автор: row.author.name,
    Исполнитель: row.assignee?.name ?? "Не назначен",
    Создана: formatReportDateTime(row.createdAt),
    "Нормативный срок": formatReportDateTime(row.slaDeadline),
    Завершена: formatReportDateTime(row.completedAt),
    Оценка: row.rating ?? "",
  }))
}
