"use client"

import { useState } from "react"
import Link from "next/link"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { StatusBadge, priorityTone, requestStatusKey } from "@/components/ui/status-badge"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { MoreHorizontal, Clock, AlertCircle, ArrowRight, UserPlus, AlarmClock, CalendarClock, Repeat } from "lucide-react"
import { cn } from "@/lib/utils"
import { getUserInitials } from "@/lib/user-initials"
import { EmptyState } from "@/components/EmptyState"
import {
  getPriorityLabel,
  getRequestCategoryLabel,
  getRecurrenceLabel,
  getRequestStatusLabel,
} from "@/lib/labels"
import { requestStatusGroup, requestStatusView, type RequestStatusGroup } from "@/lib/requests/status-view"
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
}

interface KanbanBoardProps {
  requests: KanbanRequest[]
  onStatusChange?: (
    requestId: string,
    newStatus: RequestStatusGroup
  ) => void | Promise<void>
  onAssign?: (requestId: string) => void
  detailBase?: string
}

/** ТЗ 4.3: визуальная индикация просрочки SLA */
function isOverdue(request: KanbanRequest) {
  if (!request.slaDeadline) return false
  if (requestStatusView(request.status).closed) return false
  return new Date(request.slaDeadline).getTime() < Date.now()
}

const columns: { id: RequestStatusGroup; title: string; color: string }[] = [
  { id: "new", title: "Новые", color: "bg-info" },
  { id: "in_progress", title: "В работе", color: "bg-warning" },
  { id: "clarification", title: "Уточнение", color: "bg-brass" },
  { id: "done", title: "Завершенные", color: "bg-success" },
  { id: "rejected", title: "Отклоненные", color: "bg-muted-foreground/60" },
]

export function KanbanBoard({ requests, onStatusChange, onAssign, detailBase }: KanbanBoardProps) {
  // На телефоне колонки не выезжают за край экрана: виден один статус, остальные — переключателем.
  const [mobileColumn, setMobileColumn] = useState<RequestStatusGroup>("new")
  const countOf = (id: RequestStatusGroup) => requests.filter((request) => requestStatusGroup(request.status) === id).length

  return (
    <div>
      <div role="tablist" aria-label="Статусы заявок" className="mb-4 flex gap-2 overflow-x-auto pb-1 md:hidden">
        {columns.map((column) => (
          <button
            key={column.id}
            type="button"
            role="tab"
            aria-selected={mobileColumn === column.id}
            onClick={() => setMobileColumn(column.id)}
            className={cn(
              "inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full border px-4 text-sm font-medium",
              mobileColumn === column.id ? "border-primary bg-primary text-primary-foreground" : "bg-card text-foreground",
            )}
          >
            {column.title}
            <span className="tabular-nums opacity-80">{countOf(column.id)}</span>
          </button>
        ))}
      </div>
    <div className="md:grid md:auto-cols-[minmax(260px,1fr)] md:grid-flow-col md:gap-4 md:overflow-x-auto md:pb-4">
      {columns.map((column) => {
        const columnRequests = requests.filter((request) => requestStatusGroup(request.status) === column.id)

        return (
          <div
            key={column.id}
            className={cn("min-w-0", mobileColumn === column.id ? "block" : "hidden", "md:block")}
          >
            <div className="mb-4 flex items-center gap-2">
              <div className={cn("h-3 w-3 rounded-full", column.color)} />
              <h3 className="font-medium text-foreground">{column.title}</h3>
              <Badge variant="secondary" className="ml-auto">
                {columnRequests.length}
              </Badge>
            </div>

            <div className="min-h-[500px] space-y-3 rounded-2xl bg-muted/50 p-2">
              {columnRequests.map((request) => (
                <Card
                  key={request.id}
                  className={cn(
                    "cursor-grab gap-0 py-0 transition-all hover:shadow-md active:cursor-grabbing",
                  )}
                >
                  <CardContent className="p-4">
                    <div className="mb-3 flex items-start justify-between">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <StatusBadge tone={priorityTone(request.priority)}>
                          {getPriorityLabel(request.priority)}
                        </StatusBadge>
                        {isOverdue(request) && (
                          <StatusBadge status="overdue" icon={AlarmClock}>
                            Просрочена
                          </StatusBadge>
                        )}
                        {request.isPlanned && (
                          <StatusBadge
                            tone="payment"
                            icon={request.recurrence && request.recurrence !== "NONE" ? Repeat : CalendarClock}
                          >
                            {request.recurrence && request.recurrence !== "NONE"
                              ? getRecurrenceLabel(request.recurrence)
                              : "Плановая"}
                          </StatusBadge>
                        )}
                      </div>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-6 w-6"
                            aria-label="Действия с заявкой"
                          >
                            <MoreHorizontal className="h-4 w-4" />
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
                                <ArrowRight className="mr-2 h-4 w-4" />
                                {target.title}
                              </DropdownMenuItem>
                            ))}
                          {onAssign && (
                            <>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem onSelect={() => onAssign(request.id)}>
                                <UserPlus className="mr-2 h-4 w-4" />
                                Назначить / срок
                              </DropdownMenuItem>
                            </>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>

                    <p className="mb-1 font-mono text-xs tabular-nums text-muted-foreground" data-testid="kanban-request-number">
                      {formatRequestNumber(request.number, request.id)}
                    </p>
                    <h4 className="mb-2 line-clamp-2 font-medium text-foreground">
                      {detailBase ? (
                        <Link href={`${detailBase}/${request.id}`} className="hover:underline" title={request.subject}>{request.subject}</Link>
                      ) : request.subject}
                    </h4>

                    <p className="mb-3 line-clamp-2 text-sm text-muted-foreground">
                      {request.description}
                    </p>

                    <div className="mb-3 flex items-center gap-2 text-xs text-muted-foreground">
                      <AlertCircle className="h-3.5 w-3.5" />
                      <span>{getRequestCategoryLabel(request.category)}</span>
                    </div>

                    <div className="mb-3 space-y-2 text-xs">
                      <StatusBadge status={requestStatusKey(request.status)}>
                        {getRequestStatusLabel(request.status)}
                      </StatusBadge>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="min-w-0 break-words text-muted-foreground" data-testid="kanban-assignee">
                          {request.assignedToName ? `Исполнитель: ${request.assignedToName}` : "Исполнитель не назначен"}
                        </span>
                        {onAssign ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            data-testid="kanban-assign-btn"
                            className="h-7 shrink-0 gap-1 rounded-full px-2.5 text-xs"
                            onClick={(event) => {
                              event.stopPropagation()
                              onAssign(request.id)
                            }}
                          >
                            <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                            Назначить
                          </Button>
                        ) : null}
                      </div>
                    </div>

                    <div className="flex items-center justify-between border-t border-border/60 pt-3">
                      <div className="flex items-center gap-2">
                        <Avatar className="h-6 w-6">
                          <AvatarFallback className="bg-accent text-xs text-accent-foreground">
                            {getUserInitials(request.authorName)}
                          </AvatarFallback>
                        </Avatar>
                        <span className="text-xs text-muted-foreground">
                          {request.authorName || "Автор"}
                        </span>
                      </div>
                      <div
                        className={cn(
                          "flex items-center gap-1 text-xs",
                          isOverdue(request) ? "font-medium text-destructive" : "text-muted-foreground",
                        )}
                        title={
                          request.slaDeadline
                            ? `Срок: ${new Date(request.slaDeadline).toLocaleString("ru-RU")}`
                            : undefined
                        }
                      >
                        <Clock className="h-3.5 w-3.5" />
                        {request.slaDeadline
                          ? new Date(request.slaDeadline).toLocaleDateString("ru-RU")
                          : new Date(request.createdAt).toLocaleDateString("ru-RU")}
                      </div>
                    </div>
                  </CardContent>
                </Card>
              ))}

              {columnRequests.length === 0 && (
                <EmptyState
                  icon={AlertCircle}
                  title="Нет заявок"
                  description="Перетащите карточку сюда или дождитесь новых обращений."
                />
              )}
            </div>
          </div>
        )
      })}
    </div>
    </div>
  )
}
