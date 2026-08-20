"use client"

import { useEffect, useMemo, useState } from "react"
import { utils, writeFileXLSX } from "xlsx"
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import { Download, RefreshCw, SlidersHorizontal } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import {
  defaultReportFilters,
  reportCategoryValues,
  reportStatusValues,
  toReportExportRows,
  type ReportDatasets,
  type ReportFilters,
  type ReportMetrics,
  type ReportRow,
  type ReportSelectOptions,
  type ReportSortBy,
} from "@/lib/admin-reporting"
import { getRequestCategoryLabel, getRequestStatusLabel } from "@/lib/labels"

type ReportResponse = {
  filters: ReportFilters
  metrics: ReportMetrics
  rows: ReportRow[]
  datasets: ReportDatasets
  selectOptions: ReportSelectOptions
}

const initialOptions: ReportSelectOptions = {
  categories: reportCategoryValues.map((value) => ({ value, label: getRequestCategoryLabel(value) })),
  statuses: reportStatusValues.map((value) => ({ value, label: getRequestStatusLabel(value) })),
  assignees: [],
  tenants: [],
}

const chartColors = ["#315fdf", "#0f9d76", "#d97706", "#7c3aed", "#db2777"]

const sortLabels: Record<ReportSortBy, string> = {
  createdAt: "Создана",
  slaDeadline: "Срок SLA",
  completedAt: "Завершена",
  rating: "Оценка",
  status: "Статус",
  type: "Категория",
  subject: "Тема",
}

function toQueryString(filters: ReportFilters) {
  const params = new URLSearchParams()
  const optionalValues = [
    ["dateFrom", filters.dateFrom],
    ["dateTo", filters.dateTo],
    ["category", filters.category],
    ["status", filters.status],
    ["assigneeId", filters.assigneeId],
    ["tenantId", filters.tenantId],
  ] as const

  for (const [name, value] of optionalValues) {
    if (value) params.set(name, value)
  }

  if (filters.rating !== "all") params.set("rating", filters.rating)
  params.set("sortBy", filters.sortBy)
  params.set("sortOrder", filters.sortOrder)
  return params.toString()
}

function formatDateTime(value: string | null) {
  if (!value) return "—"
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return "—"
  return new Intl.DateTimeFormat("ru-RU", {
    dateStyle: "short",
    timeStyle: "short",
  }).format(date)
}

function MetricTile({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <Card>
      <CardContent className="pt-6">
        <p className="text-sm text-muted-foreground">{label}</p>
        <p className="mt-2 font-display text-3xl text-foreground">{value}</p>
        <p className="mt-1 text-xs text-muted-foreground">{note}</p>
      </CardContent>
    </Card>
  )
}

function EmptyChart({ message }: { message: string }) {
  return <p className="flex h-[260px] items-center justify-center text-sm text-muted-foreground">{message}</p>
}

export function ReportsClient() {
  const [filters, setFilters] = useState<ReportFilters>(defaultReportFilters)
  const [report, setReport] = useState<ReportResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const queryString = useMemo(() => toQueryString(filters), [filters])
  const options = report?.selectOptions ?? initialOptions

  useEffect(() => {
    const controller = new AbortController()

    async function loadReport() {
      setIsLoading(true)
      setError(null)

      try {
        const response = await fetch(`/api/admin/reports?${queryString}`, {
          signal: controller.signal,
          cache: "no-store",
        })
        const payload = (await response.json().catch(() => null)) as
          | ReportResponse
          | { error?: string }
          | null

        if (!response.ok) {
          throw new Error(payload && "error" in payload ? payload.error : "Не удалось загрузить отчёт.")
        }

        setReport(payload as ReportResponse)
      } catch (loadError) {
        if (controller.signal.aborted) return
        setReport(null)
        setError(loadError instanceof Error ? loadError.message : "Не удалось загрузить отчёт.")
      } finally {
        if (!controller.signal.aborted) setIsLoading(false)
      }
    }

    void loadReport()
    return () => controller.abort()
  }, [queryString])

  function updateOptionalFilter(
    key: "dateFrom" | "dateTo" | "category" | "status" | "assigneeId" | "tenantId",
    value: string,
  ) {
    setFilters((current) => ({ ...current, [key]: value || null }) as ReportFilters)
  }

  function changeSort(sortBy: ReportSortBy) {
    setFilters((current) => ({
      ...current,
      sortBy,
      sortOrder: current.sortBy === sortBy && current.sortOrder === "desc" ? "asc" : "desc",
    }))
  }

  function downloadExport() {
    if (!report || report.rows.length === 0) return
    const worksheet = utils.json_to_sheet(toReportExportRows(report.rows))
    const workbook = utils.book_new()
    utils.book_append_sheet(workbook, worksheet, "Заявки")
    writeFileXLSX(workbook, "uk-etro-helpdesk-report.xlsx")
  }

  const metricTiles = report
    ? [
        { label: "Принято", value: String(report.metrics.accepted), note: "заявок по фильтру" },
        { label: "Закрыто", value: String(report.metrics.closed), note: "со статусом «Завершена»" },
        { label: "Отклонено", value: String(report.metrics.rejected), note: "по фильтру" },
        { label: "SLA выполнен", value: `${report.metrics.slaCompliancePercent}%`, note: "среди закрытых с датой" },
        { label: "Среднее закрытие", value: `${report.metrics.averageCloseHours} ч`, note: "от создания до завершения" },
        { label: "Средняя оценка", value: report.metrics.averageRating ? String(report.metrics.averageRating) : "—", note: "по оценённым заявкам" },
        { label: "Просрочено", value: String(report.metrics.overdue), note: "незавершённые заявки" },
      ]
    : []

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="font-display text-3xl tracking-tight text-foreground">Отчёты по заявкам</h1>
          <p className="mt-1 text-muted-foreground">SLA, сроки исполнения и оценки арендаторов</p>
        </div>
        <Button variant="outline" onClick={downloadExport} disabled={!report || report.rows.length === 0}>
          <Download className="h-4 w-4" />
          Скачать XLSX
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <SlidersHorizontal className="h-4 w-4" />
            Фильтры
          </CardTitle>
          <CardDescription>Отчёт и экспорт всегда используют один и тот же набор отфильтрованных заявок.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <label className="space-y-1 text-sm">
            <span className="text-muted-foreground">Дата от</span>
            <input
              className="border-input bg-background h-10 w-full rounded-lg border px-3 text-sm"
              type="date"
              value={filters.dateFrom ?? ""}
              onChange={(event) => updateOptionalFilter("dateFrom", event.target.value)}
            />
          </label>
          <label className="space-y-1 text-sm">
            <span className="text-muted-foreground">Дата до</span>
            <input
              className="border-input bg-background h-10 w-full rounded-lg border px-3 text-sm"
              type="date"
              value={filters.dateTo ?? ""}
              onChange={(event) => updateOptionalFilter("dateTo", event.target.value)}
            />
          </label>
          <label className="space-y-1 text-sm">
            <span className="text-muted-foreground">Категория</span>
            <select
              className="border-input bg-background h-10 w-full rounded-lg border px-3 text-sm"
              value={filters.category ?? ""}
              onChange={(event) => updateOptionalFilter("category", event.target.value)}
            >
              <option value="">Все категории</option>
              {options.categories.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-sm">
            <span className="text-muted-foreground">Статус</span>
            <select
              className="border-input bg-background h-10 w-full rounded-lg border px-3 text-sm"
              value={filters.status ?? ""}
              onChange={(event) => updateOptionalFilter("status", event.target.value)}
            >
              <option value="">Все статусы</option>
              {options.statuses.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-sm">
            <span className="text-muted-foreground">Исполнитель</span>
            <select
              className="border-input bg-background h-10 w-full rounded-lg border px-3 text-sm"
              value={filters.assigneeId ?? ""}
              onChange={(event) => updateOptionalFilter("assigneeId", event.target.value)}
            >
              <option value="">Все исполнители</option>
              {options.assignees.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-sm">
            <span className="text-muted-foreground">Автор / арендатор</span>
            <select
              className="border-input bg-background h-10 w-full rounded-lg border px-3 text-sm"
              value={filters.tenantId ?? ""}
              onChange={(event) => updateOptionalFilter("tenantId", event.target.value)}
            >
              <option value="">Все авторы</option>
              {options.tenants.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-sm">
            <span className="text-muted-foreground">Оценка</span>
            <select
              className="border-input bg-background h-10 w-full rounded-lg border px-3 text-sm"
              value={filters.rating}
              onChange={(event) => setFilters((current) => ({ ...current, rating: event.target.value as ReportFilters["rating"] }))}
            >
              <option value="all">Все заявки</option>
              <option value="rated">Только с оценкой</option>
              <option value="unrated">Без оценки</option>
            </select>
          </label>
          <div className="flex items-end">
            <Button variant="ghost" onClick={() => setFilters(defaultReportFilters)}>
              <RefreshCw className="h-4 w-4" />
              Сбросить
            </Button>
          </div>
        </CardContent>
      </Card>

      {error ? (
        <Card className="border-destructive/40">
          <CardContent className="pt-6 text-destructive">{error}</CardContent>
        </Card>
      ) : null}

      {isLoading && !report ? (
        <Card><CardContent className="pt-6 text-sm text-muted-foreground">Загружаем отчёт…</CardContent></Card>
      ) : null}

      {report ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {metricTiles.map((tile) => <MetricTile key={tile.label} {...tile} />)}
          </div>

          <div className="grid gap-6 xl:grid-cols-3">
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">По категориям</CardTitle>
              </CardHeader>
              <CardContent>
                {report.datasets.byCategory.length === 0 ? <EmptyChart message="Нет данных по выбранным фильтрам." /> : (
                  <ResponsiveContainer width="100%" height={260}>
                    <BarChart data={report.datasets.byCategory} margin={{ left: -20 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} />
                      <XAxis dataKey="name" tick={{ fontSize: 11 }} interval={0} angle={-20} textAnchor="end" height={60} />
                      <YAxis allowDecimals={false} />
                      <Tooltip />
                      <Bar dataKey="count" name="Заявки" fill={chartColors[0]} radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Динамика по дням</CardTitle>
              </CardHeader>
              <CardContent>
                {report.datasets.byDay.length === 0 ? <EmptyChart message="Нет данных по выбранным фильтрам." /> : (
                  <ResponsiveContainer width="100%" height={260}>
                    <AreaChart data={report.datasets.byDay} margin={{ left: -20 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} />
                      <XAxis dataKey="day" tick={{ fontSize: 11 }} />
                      <YAxis allowDecimals={false} />
                      <Tooltip />
                      <Area type="monotone" dataKey="count" name="Заявки" stroke={chartColors[1]} fill={chartColors[1]} fillOpacity={0.2} />
                    </AreaChart>
                  </ResponsiveContainer>
                )}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">По статусам</CardTitle>
              </CardHeader>
              <CardContent>
                {report.datasets.byStatus.length === 0 ? <EmptyChart message="Нет данных по выбранным фильтрам." /> : (
                  <ResponsiveContainer width="100%" height={260}>
                    <PieChart>
                      <Pie data={report.datasets.byStatus} dataKey="count" nameKey="name" outerRadius={85} label>
                        {report.datasets.byStatus.map((entry, index) => <Cell key={entry.name} fill={chartColors[index % chartColors.length]} />)}
                      </Pie>
                      <Tooltip />
                      <Legend />
                    </PieChart>
                  </ResponsiveContainer>
                )}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Заявки ({report.rows.length})</CardTitle>
              <CardDescription>Нажмите на заголовок столбца, чтобы изменить серверную сортировку.</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[1080px] text-sm">
                  <thead className="border-b text-left text-muted-foreground">
                    <tr>
                      {(["subject", "type", "status", "slaDeadline", "completedAt", "rating", "createdAt"] as ReportSortBy[]).map((field) => (
                        <th key={field} className="p-2 font-medium">
                          <button className="hover:text-foreground" onClick={() => changeSort(field)}>
                            {sortLabels[field]}{filters.sortBy === field ? (filters.sortOrder === "asc" ? " ↑" : " ↓") : ""}
                          </button>
                        </th>
                      ))}
                      <th className="p-2 font-medium">Объект</th>
                      <th className="p-2 font-medium">Автор</th>
                      <th className="p-2 font-medium">Исполнитель</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.rows.map((row) => (
                      <tr key={row.id} className="border-b last:border-0">
                        <td className="max-w-56 p-2 font-medium whitespace-normal">{row.subject}</td>
                        <td className="p-2">{getRequestCategoryLabel(row.category)}</td>
                        <td className="p-2"><Badge variant="outline">{getRequestStatusLabel(row.status)}</Badge></td>
                        <td className="p-2">{formatDateTime(row.slaDeadline)}</td>
                        <td className="p-2">{formatDateTime(row.completedAt)}</td>
                        <td className="p-2">{row.rating ?? "—"}</td>
                        <td className="p-2">{formatDateTime(row.createdAt)}</td>
                        <td className="p-2 whitespace-normal">{row.property.label}</td>
                        <td className="p-2">{row.author.name}</td>
                        <td className="p-2">{row.assignee?.name ?? "Не назначен"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {report.rows.length === 0 ? <p className="py-8 text-center text-sm text-muted-foreground">Заявки по выбранным фильтрам не найдены.</p> : null}
            </CardContent>
          </Card>
        </>
      ) : null}
    </div>
  )
}
