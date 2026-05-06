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
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { MoreHorizontal, Clock, AlertCircle } from "lucide-react"
import { cn } from "@/lib/utils"
import { EmptyState } from "@/components/EmptyState"

interface KanbanRequest {
  id: string
  subject: string
  description: string
  category: string
  priority: "high" | "medium" | "low"
  status: "new" | "in_progress" | "done" | "clarification" | "rejected"
  createdAt: string
  authorName: string | null
}

interface KanbanBoardProps {
  requests: KanbanRequest[]
  onStatusChange?: (
    requestId: string,
    newStatus: KanbanRequest["status"]
  ) => void | Promise<void>
}

const columns: { id: KanbanRequest["status"]; title: string; color: string }[] = [
  { id: "new", title: "Новые", color: "bg-blue-500" },
  { id: "in_progress", title: "В работе", color: "bg-amber-500" },
  { id: "clarification", title: "Уточнение", color: "bg-orange-500" },
  { id: "done", title: "Завершенные", color: "bg-emerald-500" },
  { id: "rejected", title: "Отклоненные", color: "bg-gray-400" },
]

export function KanbanBoard({ requests, onStatusChange }: KanbanBoardProps) {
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

  const getPriorityColor = (priority: KanbanRequest["priority"]) => {
    const colors: Record<KanbanRequest["priority"], string> = {
      low: "bg-gray-100 text-gray-600",
      medium: "bg-blue-100 text-blue-600",
      high: "bg-orange-100 text-orange-600",
    }
    return colors[priority]
  }

  const getPriorityLabel = (priority: KanbanRequest["priority"]) => {
    const labels: Record<KanbanRequest["priority"], string> = {
      low: "Низкий",
      medium: "Средний",
      high: "Высокий",
    }
    return labels[priority]
  }

  return (
    <div className="flex gap-4 overflow-x-auto pb-4">
      {columns.map((column) => {
        const columnRequests = requests.filter((request) => request.status === column.id)

        return (
          <div
            key={column.id}
            className="flex-shrink-0 w-80"
            onDragOver={handleDragOver}
            onDrop={(e) => handleDrop(e, column.id)}
          >
            <div className="flex items-center gap-2 mb-4">
              <div className={cn("w-3 h-3 rounded-full", column.color)} />
              <h3 className="font-medium text-gray-900">{column.title}</h3>
              <Badge variant="secondary" className="ml-auto">
                {columnRequests.length}
              </Badge>
            </div>

            <div className="space-y-3 min-h-[500px] p-2 bg-gray-50 rounded-lg">
              {columnRequests.map((request) => (
                <Card
                  key={request.id}
                  draggable
                  onDragStart={(e) => handleDragStart(e, request.id)}
                  onDragEnd={() => setDraggedItem(null)}
                  className={cn(
                    "cursor-grab active:cursor-grabbing transition-all hover:shadow-md",
                    draggedItem === request.id && "opacity-50"
                  )}
                >
                  <CardContent className="p-4">
                    <div className="flex items-start justify-between mb-3">
                      <Badge className={getPriorityColor(request.priority)}>
                        {getPriorityLabel(request.priority)}
                      </Badge>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" className="h-6 w-6">
                            <MoreHorizontal className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem>Просмотр</DropdownMenuItem>
                          <DropdownMenuItem>Назначить</DropdownMenuItem>
                          <DropdownMenuItem>Редактировать</DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>

                    <h4 className="font-medium text-gray-900 mb-2 line-clamp-2">
                      {request.subject}
                    </h4>

                    <p className="text-sm text-gray-500 mb-3 line-clamp-2">
                      {request.description}
                    </p>

                    <div className="flex items-center gap-2 text-xs text-gray-500 mb-3">
                      <AlertCircle className="h-3.5 w-3.5" />
                      <span>{request.category}</span>
                    </div>

                    <div className="flex items-center justify-between pt-3 border-t border-gray-100">
                      <div className="flex items-center gap-2">
                        <Avatar className="h-6 w-6">
                          <AvatarFallback className="text-xs bg-gray-100">
                            {(request.authorName || "U").slice(0, 2).toUpperCase()}
                          </AvatarFallback>
                        </Avatar>
                        <span className="text-xs text-gray-500">{request.authorName || "Автор"}</span>
                      </div>
                      <div className="flex items-center gap-1 text-xs text-gray-500">
                        <Clock className="h-3.5 w-3.5" />
                        {new Date(request.createdAt).toLocaleDateString("ru-RU")}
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
