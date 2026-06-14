"use client"

import { useState } from "react"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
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
import { EmptyState } from "@/components/EmptyState"
import {
  getPriorityClass,
  getPriorityLabel,
  getRequestCategoryLabel,
  getRecurrenceLabel,
} from "@/lib/labels"

interface KanbanRequest {
  id: string
  subject: string
  description: string
  category: string
  priority: "high" | "medium" | "low"
  status: "new" | "in_progress" | "done" | "clarification" | "rejected"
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
    newStatus: KanbanRequest["status"]
  ) => void | Promise<void>
  onAssign?: (requestId: string) => void
}

/** ТЗ 4.3: визуальная индикация просрочки SLA */
function isOverdue(request: KanbanRequest) {
  if (!request.slaDeadline) return false
  if (request.status === "done" || request.status === "rejected") return false
  return new Date(request.slaDeadline).getTime() < Date.now()
}

const columns: { id: KanbanRequest["status"]; title: string; color: string }[] = [
  { id: "new", title: "Новые", color: "bg-info" },
  { id: "in_progress", title: "В работе", color: "bg-warning" },
  { id: "clarification", title: "Уточнение", color: "bg-brass" },
  { id: "done", title: "Завершенные", color: "bg-success" },
  { id: "rejected", title: "Отклоненные", color: "bg-muted-foreground/60" },
]

export function KanbanBoard({ requests, onStatusChange, onAssign }: KanbanBoardProps) {
  const [draggedItem, setDraggedItem] = useState<string | null>(null)

  const handleDragStart = (e: React.DragEvent, requestId: string) => {
    setDraggedItem(requestId)
    e.dataTransfer.effectAllowed = "move"
  }

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault()
    e.dataTransfer.dropEffect = "move"
  }

  const handleDrop = (e: React.DragEvent, status: KanbanRequest["status"]) => {
    e.preventDefault()
    if (draggedItem && onStatusChange) {
      void onStatusChange(draggedItem, status)
    }
    setDraggedItem(null)
  }

  return (
    <div className="flex gap-4 overflow-x-auto pb-4">
      {columns.map((column) => {
        const columnRequests = requests.filter((request) => request.status === column.id)

        return (
          <div
            key={column.id}
            className="w-80 flex-shrink-0"
            onDragOver={handleDragOver}
            onDrop={(e) => handleDrop(e, column.id)}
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
                  draggable
                  onDragStart={(e) => handleDragStart(e, request.id)}
                  onDragEnd={() => setDraggedItem(null)}
                  className={cn(
                    "cursor-grab gap-0 py-0 transition-all hover:shadow-md active:cursor-grabbing",
                    draggedItem === request.id && "opacity-50"
                  )}
                >
                  <CardContent className="p-4">
                    <div className="mb-3 flex items-start justify-between">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant="outline" className={getPriorityClass(request.priority)}>
                          {getPriorityLabel(request.priority)}
                        </Badge>
                        {isOverdue(request) && (
                          <Badge variant="outline" className="bg-destructive/10 text-destructive border-destructive/20">
                            <AlarmClock className="h-3 w-3" />
                            Просрочена
                          </Badge>
                        )}
                        {request.isPlanned && (
                          <Badge variant="outline" className="border-brass/30 bg-brass/10 text-brass">
                            {request.recurrence && request.recurrence !== "NONE" ? (
                              <Repeat className="h-3 w-3" />
                            ) : (
                              <CalendarClock className="h-3 w-3" />
                            )}
                            {request.recurrence && request.recurrence !== "NONE"
                              ? getRecurrenceLabel(request.recurrence)
                              : "Плановая"}
                          </Badge>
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
                        {/* Дублирует drag-and-drop: работает с клавиатуры и на тач-устройствах */}
                        <DropdownMenuContent align="end">
                          <DropdownMenuLabel>Перевести в статус</DropdownMenuLabel>
                          <DropdownMenuSeparator />
                          {columns
                            .filter((target) => target.id !== request.status)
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
                                Назначить / дедлайн
                              </DropdownMenuItem>
                            </>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>

                    <h4 className="mb-2 line-clamp-2 font-medium text-foreground">
                      {request.subject}
                    </h4>

                    <p className="mb-3 line-clamp-2 text-sm text-muted-foreground">
                      {request.description}
                    </p>

                    <div className="mb-3 flex items-center gap-2 text-xs text-muted-foreground">
                      <AlertCircle className="h-3.5 w-3.5" />
                      <span>{getRequestCategoryLabel(request.category)}</span>
                    </div>

                    <div className="flex items-center justify-between border-t border-border/60 pt-3">
                      <div className="flex items-center gap-2">
                        <Avatar className="h-6 w-6">
                          <AvatarFallback className="bg-accent text-xs text-accent-foreground">
                            {(request.authorName || "U").slice(0, 2).toUpperCase()}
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
  )
}
