"use client"

import { useState } from "react"
import Link from "next/link"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { StatusBadge, priorityTone, requestStatusKey } from "@/components/ui/status-badge"
import { NumberedCode } from "@/components/ui/typography-helpers"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  MoreHorizontal,
  Clock,
  AlertCircle,
  ArrowRight,
  UserPlus,
  AlarmClock,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  Repeat,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { getUserInitials } from "@/lib/user-initials"
import { EmptyState } from "@/components/EmptyState"
import {
  getPriorityLabel,
  getRequestCategoryLabel,
  getRecurrenceLabel,
  getRequestStatusLabel,
} from "@/lib/labels"
import {
  requestStatusGroup,
  requestStatusView,
  type RequestStatusGroup,
} from "@/lib/requests/status-view"
import { formatRequestNumber } from "@/lib/requests/number"

interface KanbanRequest {
  id: string
  number?: number | null
  subject: string
  description: string
  category: string
  priority: "high" | "medium" | "low"
  // Статус в нижнем регистре; колонка — группа статуса (lib/requests/status-view.ts)
  status: string
  createdAt: string
  slaDeadline?: string
  isPlanned?: boolean
  recurrence?: "NONE" | "WEEKLY" | "MONTHLY"
  authorName: string | null
  assignedToName?: string | null
  departmentId?: string | null
  departmentName?: string | null
}

interface KanbanBoardProps {
  requests: KanbanRequest[]
  onStatusChange?: (requestId: string, newStatus: RequestStatusGroup) => void | Promise<void>
  onAssign?: (requestId: string) => void
  detailBase?: string
}

/** ТЗ 4.3: визуальная индикация просрочки срока исполнения */
function isOverdue(request: KanbanRequest) {
  if (!request.slaDeadline) return false
  if (requestStatusView(request.status).closed) return false
  return new Date(request.slaDeadline).getTime() < Date.now()
}

const columns: { id: RequestStatusGroup; title: string; color: string; closed?: boolean }[] = [
  { id: "new", title: "Новые", color: "bg-info" },
  { id: "in_progress", title: "В работе", color: "bg-warning" },
  { id: "clarification", title: "Уточнение", color: "bg-brass" },
  { id: "done", title: "Завершённые", color: "bg-success", closed: true },
  { id: "rejected", title: "Отклонённые", color: "bg-muted-foreground/60", closed: true },
]

// Базовые статусы, чьё название полностью совпадает с заголовком колонки — не дублируем их бейджем внутри карточки.
const BASE_COLUMN_STATUSES = new Set(["new", "in_progress", "clarification", "done", "rejected"])

export function KanbanBoard({
  requests,
  onStatusChange,
  onAssign,
  detailBase,
}: KanbanBoardProps) {
  // На телефоне колонки не выезжают за край экрана: виден один статус, остальные — переключателем.
  const [mobileColumn, setMobileColumn] = useState<RequestStatusGroup>("new")
  // На десктопе закрытые колонки («Завершённые», «Отклонённые») свёрнуты в узкие столбцы со счётчиком до клика.
  const [expandedClosed, setExpandedClosed] = useState<Record<string, boolean>>({})
  const countOf = (id: RequestStatusGroup) =>
    requests.filter((request) => requestStatusGroup(request.status) === id).length

  return (
    <div>
      <div
        role="tablist"
        aria-label="Статусы заявок"
        className="scroll-fade-x mb-4 flex gap-2 pb-1 md:hidden"
      >
        {columns.map((column) => (
          <button
            key={column.id}
            type="button"
            role="tab"
            aria-selected={mobileColumn === column.id}
            onClick={() => setMobileColumn(column.id)}
            className={cn(
              "inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full border px-4 text-sm font-medium transition-[background-color,border-color,color] duration-150",
              mobileColumn === column.id
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-card text-foreground",
            )}
          >
            {column.title}
            <span className="tabular-nums opacity-80">{countOf(column.id)}</span>
          </button>
        ))}
      </div>

      {/* Горизонтальные дорожки на десктопе (md+): активные колонки по ≥17.5rem, закрытые — сворачиваемые */}
      <div
        role="region"
        aria-label="Доска заявок"
        tabIndex={0}
        className="grid grid-cols-1 gap-3 md:grid-cols-none md:grid-flow-col md:auto-cols-[minmax(17.5rem,1fr)] md:overflow-x-auto md:snap-x md:pb-2"
      >
        {columns.map((column) => {
          const columnRequests = requests.filter(
            (request) => requestStatusGroup(request.status) === column.id,
          )
          const isCollapsedDesktop = Boolean(column.closed && !expandedClosed[column.id])

          return (
            <section
              key={column.id}
              aria-label={`Колонка: ${column.title}`}
              className={cn(
                "kanban-column min-w-0 md:snap-start",
                mobileColumn === column.id ? "block" : "hidden",
                "md:block",
                isCollapsedDesktop && "md:w-[13.5rem]",
              )}
            >
              <div className="mb-2.5 flex items-center gap-2 px-1">
                <span className={cn("h-2.5 w-2.5 shrink-0 rounded-full", column.color)} aria-hidden="true" />
                <h3 className="text-sm font-semibold text-foreground">{column.title}</h3>
                <Badge variant="secondary" className="ml-auto tabular-nums">
                  {columnRequests.length}
                </Badge>
                {column.closed ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="hidden md:inline-flex"
                    aria-expanded={!isCollapsedDesktop}
                    aria-label={isCollapsedDesktop ? `Развернуть колонку «${column.title}»` : `Свернуть колонку «${column.title}»`}
                    onClick={() =>
                      setExpandedClosed((prev) => ({ ...prev, [column.id]: !prev[column.id] }))
                    }
                  >
                    {isCollapsedDesktop ? (
                      <ChevronRight className="size-4" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="size-4" aria-hidden="true" />
                    )}
                  </Button>
                ) : null}
              </div>

              {isCollapsedDesktop ? (
                <div className="hidden rounded-2xl border border-dashed border-border/80 bg-surface-sunken/70 p-3 text-sm text-muted-foreground md:block">
                  <p className="tabular-nums">
                    {columnRequests.length === 0
                      ? "Заявок нет"
                      : `Свёрнуто заявок: ${columnRequests.length}`}
                  </p>
                  {columnRequests.length > 0 ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="mt-2.5 w-full"
                      onClick={() =>
                        setExpandedClosed((prev) => ({ ...prev, [column.id]: true }))
                      }
                    >
                      Показать
                    </Button>
                  ) : null}
                </div>
              ) : null}

              <div
                className={cn(
                  "min-h-[160px] space-y-2.5 rounded-2xl bg-surface-sunken/85 p-2.5",
                  isCollapsedDesktop && "md:hidden",
                )}
              >
                {columnRequests.map((request) => {
                  const normalizedStatus = request.status.trim().toLowerCase()
                  const showSubStatus = !BASE_COLUMN_STATUSES.has(normalizedStatus)
                  const overdue = isOverdue(request)

                  return (
                    <Card
                      key={request.id}
                      className="surface-3 gap-0 border-border py-0 transition-[box-shadow,border-color] duration-150 hover:border-primary/35 hover:shadow-md"
                    >
                      <CardContent className="space-y-2 p-3.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                            <StatusBadge tone={priorityTone(request.priority)}>
                              {getPriorityLabel(request.priority)}
                            </StatusBadge>
                            {overdue ? (
                              <StatusBadge status="overdue" icon={AlarmClock}>
                                Просрочена
                              </StatusBadge>
                            ) : showSubStatus ? (
                              <StatusBadge status={requestStatusKey(request.status)}>
                                {getRequestStatusLabel(request.status)}
                              </StatusBadge>
                            ) : null}
                          </div>

                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="-mr-2 -mt-2 shrink-0 rounded-full"
                                aria-label="Действия с заявкой"
                              >
                                <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuLabel>Перевести в статус</DropdownMenuLabel>
                              <DropdownMenuSeparator />
                              {columns
                                .filter((target) => target.id !== requestStatusGroup(request.status))
                                .map((target) => (
                                  <DropdownMenuItem
                                    key={target.id}
                                    onSelect={() => onStatusChange?.(request.id, target.id)}
                                  >
                                    <ArrowRight className="mr-2 h-4 w-4" aria-hidden="true" />
                                    {target.title}
                                  </DropdownMenuItem>
                                ))}
                              {onAssign ? (
                                <>
                                  <DropdownMenuSeparator />
                                  <DropdownMenuItem onSelect={() => onAssign(request.id)}>
                                    <UserPlus className="mr-2 h-4 w-4" aria-hidden="true" />
                                    Назначить / срок
                                  </DropdownMenuItem>
                                </>
                              ) : null}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm text-muted-foreground">
                          <span data-testid="kanban-request-number">
                            <NumberedCode value={formatRequestNumber(request.number, request.id)} />
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="truncate">{getRequestCategoryLabel(request.category)}</span>
                          {request.departmentName ? (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="truncate" title={request.departmentName}>
                                {request.departmentName}
                              </span>
                            </>
                          ) : null}
                          {request.isPlanned ? (
                            <span className="inline-flex items-center gap-1 font-medium text-brass">
                              {request.recurrence && request.recurrence !== "NONE" ? (
                                <Repeat className="h-3.5 w-3.5" aria-hidden="true" />
                              ) : (
                                <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
                              )}
                              {request.recurrence && request.recurrence !== "NONE"
                                ? getRecurrenceLabel(request.recurrence)
                                : "Плановая"}
                            </span>
                          ) : null}
                        </div>

                        <h4 className="line-clamp-2 text-[15px] font-semibold leading-snug text-foreground">
                          {detailBase ? (
                            <Link
                              href={`${detailBase}/${request.id}`}
                              className="hover:text-primary hover:underline"
                              title={request.subject}
                            >
                              {request.subject}
                            </Link>
                          ) : (
                            request.subject
                          )}
                        </h4>

                        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                          <span
                            className="min-w-0 truncate text-muted-foreground"
                            data-testid="kanban-assignee"
                            title={request.assignedToName ?? undefined}
                          >
                            {request.assignedToName
                              ? `Исп.: ${request.assignedToName}`
                              : "Исполнитель не назначен"}
                          </span>
                          {onAssign && !request.assignedToName ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              data-testid="kanban-assign-btn"
                              className="shrink-0 gap-1.5 rounded-full"
                              onClick={(event) => {
                                event.stopPropagation()
                                onAssign(request.id)
                              }}
                            >
                              <UserPlus className="h-4 w-4" aria-hidden="true" />
                              Назначить
                            </Button>
                          ) : null}
                        </div>

                        <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2">
                          <div className="flex min-w-0 items-center gap-2">
                            <Avatar className="h-6 w-6 shrink-0">
                              <AvatarFallback className="bg-accent text-xs text-accent-foreground">
                                {getUserInitials(request.authorName)}
                              </AvatarFallback>
                            </Avatar>
                            <span className="truncate text-sm text-muted-foreground">
                              {request.authorName || "Автор"}
                            </span>
                          </div>
                          <div
                            className="flex shrink-0 items-center gap-1 text-sm tabular-nums text-muted-foreground"
                            title={
                              request.slaDeadline
                                ? `Срок: ${new Date(request.slaDeadline).toLocaleString("ru-RU")}`
                                : undefined
                            }
                          >
                            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                            {request.slaDeadline
                              ? new Date(request.slaDeadline).toLocaleDateString("ru-RU")
                              : new Date(request.createdAt).toLocaleDateString("ru-RU")}
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  )
                })}

                {columnRequests.length === 0 ? (
                  <EmptyState
                    icon={AlertCircle}
                    title="Нет заявок"
                    description="В этом статусе пока нет обращений."
                  />
                ) : null}
              </div>
            </section>
          )
        })}
      </div>
    </div>
  )
}
