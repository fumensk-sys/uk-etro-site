"use client"

import { useEffect, useMemo, useRef, useState } from "react"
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
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { PageHeader } from "@/components/ui/page-header"
import { StatusBadge, requestStatusKey } from "@/components/ui/status-badge"
import {
  createReportRequestKey,
  defaultReportFilters,
  formatReportDateTime,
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
import { formatRequestNumber } from "@/lib/requests/number"

type ReportResponse = {
  filters: ReportFilters
  metrics: ReportMetrics
  rows: ReportRow[]
  datasets: ReportDatasets
  selectOptions: ReportSelectOptions
}

type ReportError = {
  requestKey: string
  message: string
}

type StoredReport = {
  requestKey: string
  value: ReportResponse
}

const initialOptions: ReportSelectOptions = {
  categories: reportCategoryValues.map((value) => ({ value, label: getRequestCategoryLabel(value) })),
  statuses: reportStatusValues.map((value) => ({ value, label: getRequestStatusLabel(value) })),
  assignees: [],
  tenants: [],
}

// Фирменная палитра графиков из app/globals.css (--chart-1..5), без жёлтого и кислотных цветов.
const chartColors = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--chart-5)"]

const sortLabels: Record<ReportSortBy, string> = {
  createdAt: "Создана",
  slaDeadline: "Нормативный срок",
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
  return formatReportDateTime(value) || "—"
}

function MetricTile({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <Card>
      <CardContent className="pt-6">
        <p className="text-sm text-muted-foreground" title="Статистика считается за выбранный период">{label}</p>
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
  const [report, setReport] = useState<StoredReport | null>(null)
  const [error, setError] = useState<ReportError | null>(null)
  const [requestGeneration, setRequestGeneration] = useState(0)
  const latestRequestId = useRef(0)
  const queryString = useMemo(() => toQueryString(filters), [filters])
  const requestKey = createReportRequestKey(queryString, requestGeneration)
  const currentReport = report?.requestKey === requestKey ? report.value : null
  const currentError = error?.requestKey === requestKey ? error.message : null
  const isLoading = !currentReport && !currentError
  const options = currentReport?.selectOptions ?? initialOptions

  useEffect(() => {
    const requestId = latestRequestId.current + 1
    latestRequestId.current = requestId
    const controller = new AbortController()

    async function loadReport() {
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

        if (controller.signal.aborted || latestRequestId.current !== requestId) return

        const nextReport = payload as ReportResponse
        if (toQueryString(nextReport.filters) !== queryString) {
          throw new Error("Сервер вернул данные для другого набора фильтров.")
        }

        setReport({ requestKey, value: nextReport })
      } catch (loadError) {
        if (controller.signal.aborted || latestRequestId.current !== requestId) return
        setError({
          requestKey,
          message: loadError instanceof Error ? loadError.message : "Не удалось загрузить отчёт.",
        })
      }
    }

    void loadReport()
    return () => controller.abort()
  }, [queryString, requestKey])

  function updateOptionalFilter(
    key: "dateFrom" | "dateTo" | "category" | "status" | "assigneeId" | "tenantId",
    value: string,
  ) {
    setFilters((current) => ({ ...current, [key]: value || null }) as ReportFilters)
    setRequestGeneration((current) => current + 1)
  }

  function changeSort(sortBy: ReportSortBy) {
    setFilters((current) => ({
      ...current,
      sortBy,
      sortOrder: current.sortBy === sortBy && current.sortOrder === "desc" ? "asc" : "desc",
    }))
    setRequestGeneration((current) => current + 1)
  }

  function updateRatingFilter(value: string) {
    setFilters((current) => ({ ...current, rating: value as ReportFilters["rating"] }))
    setRequestGeneration((current) => current + 1)
  }

  function resetFilters() {
    setFilters(defaultReportFilters)
    setRequestGeneration((current) => current + 1)
  }

  function downloadExport() {
    if (!currentReport || currentReport.rows.length === 0) return
    const worksheet = utils.json_to_sheet(toReportExportRows(currentReport.rows))
    const workbook = utils.book_new()
    utils.book_append_sheet(workbook, worksheet, "Заявки")
    writeFileXLSX(workbook, `УК-ЭТРО_заявки_${new Date().toLocaleDateString("sv-SE")}.xlsx`)
  }

  const metricTiles = currentReport
    ? [
        { label: "Принято", value: String(currentReport.metrics.accepted), note: "заявок по фильтру" },
        { label: "Закрыто", value: String(currentReport.metrics.closed), note: "со статусом «Завершена»" },
        { label: "Отклонено", value: String(currentReport.metrics.rejected), note: "по фильтру" },
        { label: "Срок соблюдён", value: `${currentReport.metrics.slaCompliancePercent}%`, note: "среди всех закрытых" },
        { label: "Среднее закрытие", value: `${currentReport.metrics.averageCloseHours} ч`, note: "от создания до завершения" },
        { label: "Средняя оценка", value: currentReport.metrics.averageRating ? String(currentReport.metrics.averageRating) : "—", note: "по оценённым заявкам" },
        { label: "Просрочено", value: String(currentReport.metrics.overdue), note: "незавершённые заявки" },
      ]
    : []

  return (
    <div className="space-y-6">
      <PageHeader
        title="Отчёты по заявкам"
        description="Нормативные сроки, исполнение и оценки арендаторов"
        actions={
          <Button variant="outline" onClick={downloadExport} disabled={!currentReport || currentReport.rows.length === 0}>
            <Download className="h-4 w-4" />
            Выгрузить в Excel
          </Button>
        }
      />

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <SlidersHorizontal className="h-4 w-4" />
            Фильтры
          </CardTitle>
          <CardDescription>Отчёт и экспорт используют один набор отфильтрованных заявок в часовом поясе Новосибирска.</CardDescription>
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
              onChange={(event) => updateRatingFilter(event.target.value)}
            >
              <option value="all">Все заявки</option>
              <option value="rated">Только с оценкой</option>
              <option value="unrated">Без оценки</option>
            </select>
          </label>
          <div className="flex items-end">
            <Button variant="ghost" onClick={resetFilters}>
              <RefreshCw className="h-4 w-4" />
              Сбросить фильтры
            </Button>
          </div>
        </CardContent>
      </Card>

      {currentError ? (
        <Card className="border-destructive/40">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 pt-6 text-destructive">
            <span>{currentError}</span>
            <Button variant="outline" onClick={() => setRequestGeneration((current) => current + 1)}>
              <RefreshCw className="h-4 w-4" />
              Повторить загрузку
            </Button>
          </CardContent>
        </Card>
      ) : null}

      {isLoading && !currentReport ? (
        <Card><CardContent className="pt-6 text-sm text-muted-foreground">Загружаем отчёт…</CardContent></Card>
      ) : null}

      {currentReport ? (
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
                {currentReport.datasets.byCategory.length === 0 ? <EmptyChart message="Нет данных по выбранным фильтрам." /> : (
                  <ResponsiveContainer width="100%" height={260}>
                    <BarChart data={currentReport.datasets.byCategory} margin={{ left: -20 }}>
                      <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
                      <XAxis dataKey="name" tick={{ fontSize: 11 }} interval={0} angle={-20} textAnchor="end" height={60} />
                      <YAxis allowDecimals={false} />
                      <Tooltip />
                      <Bar dataKey="count" name="Заявки" fill={chartColors[0]} radius={[4, 4, 0, 0]} isAnimationActive={false} />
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
                {currentReport.datasets.byDay.length === 0 ? <EmptyChart message="Нет данных по выбранным фильтрам." /> : (
                  <ResponsiveContainer width="100%" height={260}>
                    <AreaChart data={currentReport.datasets.byDay} margin={{ left: -20 }}>
                      <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
                      <XAxis dataKey="day" tick={{ fontSize: 11 }} />
                      <YAxis allowDecimals={false} />
                      <Tooltip />
                      <Area type="monotone" dataKey="count" name="Заявки" stroke={chartColors[1]} fill={chartColors[1]} fillOpacity={0.2} isAnimationActive={false} />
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
                {currentReport.datasets.byStatus.length === 0 ? <EmptyChart message="Нет данных по выбранным фильтрам." /> : (
                  <ResponsiveContainer width="100%" height={260}>
                    <PieChart>
                      <Pie
                        data={currentReport.datasets.byStatus}
                        dataKey="count"
                        nameKey="name"
                        cx="50%"
                        cy="40%"
                        innerRadius={38}
                        outerRadius={66}
                        paddingAngle={2}
                        stroke="var(--card)"
                        strokeWidth={2}
                        isAnimationActive={false}
                      >
                        {currentReport.datasets.byStatus.map((entry, index) => <Cell key={entry.name} fill={chartColors[index % chartColors.length]} />)}
                      </Pie>
                      <Tooltip />
                      <Legend wrapperStyle={{ fontSize: "12px", lineHeight: "1.45" }} />
                    </PieChart>
                  </ResponsiveContainer>
                )}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Заявки ({currentReport.rows.length})</CardTitle>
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
                    {currentReport.rows.map((row) => (
                      <tr key={row.id} className="border-b last:border-0">
                        <td className="max-w-56 p-2 whitespace-normal">
                          <span className="block font-mono text-xs tabular-nums text-muted-foreground">
                            {formatRequestNumber(row.number, row.id)}
                          </span>
                          <span className="font-medium">{row.subject}</span>
                        </td>
                        <td className="p-2">{getRequestCategoryLabel(row.category)}</td>
                        <td className="p-2"><StatusBadge status={requestStatusKey(row.status)}>{getRequestStatusLabel(row.status)}</StatusBadge></td>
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
              {currentReport.rows.length === 0 ? <p className="py-8 text-center text-sm text-muted-foreground">Заявки по выбранным фильтрам не найдены.</p> : null}
            </CardContent>
          </Card>
        </>
      ) : null}
    </div>
  )
}
