"use client"

import { useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { KanbanBoard } from "@/components/dashboard/kanban-board"
import { EmptyState } from "@/components/EmptyState"
import { StatusLegend } from "@/components/StatusLegend"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Search, LayoutGrid, List, MoreHorizontal } from "lucide-react"
import {
  getPriorityClass,
  getPriorityLabel,
  getRequestCategoryLabel,
  getRequestStatusClass,
  getRequestStatusLabel,
} from "@/lib/labels"

type RequestItem = {
  id: string
  subject: string
  description: string
  category: string
  priority: "high" | "medium" | "low"
  status: "new" | "in_progress" | "done" | "clarification" | "rejected"
  createdAt: string
  slaDeadline?: string
  authorName: string | null
  assignedToId?: string | null
  assignedToName?: string | null
  premise: { title: string } | null
}

type EmployeeOption = {
  id: string
  name: string
  role: string
}

function toDatetimeLocal(value?: string) {
  if (!value) return ""
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ""
  const offset = date.getTimezoneOffset()
  return new Date(date.getTime() - offset * 60_000).toISOString().slice(0, 16)
}

export default function AdminRequestsPage() {
  const router = useRouter()
  const [requests, setRequests] = useState<RequestItem[]>([])
  const [searchQuery, setSearchQuery] = useState("")
  const [priorityFilter, setPriorityFilter] = useState<string>("all")
  const [categoryFilter, setCategoryFilter] = useState<string>("all")
  const [viewMode, setViewMode] = useState<"kanban" | "table">("kanban")
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState("")

  // Диалог назначения исполнителя и SLA (ТЗ 4.3)
  const [assignRequestId, setAssignRequestId] = useState<string | null>(null)
  const [employees, setEmployees] = useState<EmployeeOption[]>([])
  const [assigneeId, setAssigneeId] = useState<string>("none")
  const [deadline, setDeadline] = useState("")
  const [isAssignSaving, setIsAssignSaving] = useState(false)
  const [assignError, setAssignError] = useState("")

  useEffect(() => {
    const loadRequests = async () => {
      try {
        setIsLoading(true)
        setError("")
        const response = await fetch("/api/requests", { cache: "no-store" })
        const data = await response.json()

        if (!response.ok) {
          setError(data.error || "Не удалось загрузить заявки")
          return
        }

        setRequests(data.requests || [])
      } catch {
        setError("Не удалось загрузить заявки")
      } finally {
        setIsLoading(false)
      }
    }

    void loadRequests()
  }, [])

  const handleStatusChange = async (requestId: string, newStatus: RequestItem["status"]) => {
    const previousRequests = requests
    setError("")
    setRequests((prev) => prev.map((request) => (request.id === requestId ? { ...request, status: newStatus } : request)))

    try {
      const response = await fetch(`/api/requests/${requestId}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: newStatus }),
      })
      const data = await response.json()

      if (!response.ok) {
        setRequests(previousRequests)
        setError(data.error || "Не удалось обновить статус")
        return
      }

      setRequests((prev) => prev.map((request) => (request.id === requestId ? data.request : request)))
    } catch {
      setRequests(previousRequests)
      setError("Не удалось обновить статус")
    }
  }

  const filteredRequests = useMemo(() => {
    return requests.filter((request) => {
      const matchesSearch = request.subject.toLowerCase().includes(searchQuery.toLowerCase())
      const matchesPriority = priorityFilter === "all" || request.priority === priorityFilter
      const matchesCategory = categoryFilter === "all" || request.category === categoryFilter
      return matchesSearch && matchesPriority && matchesCategory
    })
  }, [requests, searchQuery, priorityFilter, categoryFilter])

  const categories = useMemo(() => [...new Set(requests.map((request) => request.category))], [requests])

  const getStatusBadge = (status: string) => (
    <Badge variant="outline" className={getRequestStatusClass(status)}>
      {getRequestStatusLabel(status)}
    </Badge>
  )

  const getPriorityBadge = (priority: string) => (
    <Badge variant="outline" className={getPriorityClass(priority)}>
      {getPriorityLabel(priority)}
    </Badge>
  )

  const openRequest = (requestId: string) => {
    router.push(`/dashboard/requests/${requestId}`)
  }

  const openAssignDialog = async (requestId: string) => {
    const target = requests.find((item) => item.id === requestId)
    setAssignRequestId(requestId)
    setAssigneeId(target?.assignedToId ?? "none")
    setDeadline(toDatetimeLocal(target?.slaDeadline))
    setAssignError("")

    if (employees.length === 0) {
      try {
        const response = await fetch("/api/users", { credentials: "include", cache: "no-store" })
        const data = await response.json().catch(() => ({}))
        const staff = ((data.users ?? []) as { id: string; name: string; role: string; isActive?: boolean }[])
          .filter((item) => (item.role === "ADMIN" || item.role === "EMPLOYEE") && item.isActive !== false)
          .map((item) => ({ id: item.id, name: item.name, role: item.role }))
        setEmployees(staff)
      } catch {
        setAssignError("Не удалось загрузить список сотрудников")
      }
    }
  }

  const handleAssignSave = async () => {
    if (!assignRequestId) return

    try {
      setIsAssignSaving(true)
      setAssignError("")

      const payload: { assignedToId: string | null; slaDeadline?: string } = {
        assignedToId: assigneeId === "none" ? null : assigneeId,
      }

      if (deadline) {
        payload.slaDeadline = new Date(deadline).toISOString()
      }

      const response = await fetch(`/api/requests/${assignRequestId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(payload),
      })

      const data = await response.json().catch(() => ({}))

      if (!response.ok) {
        setAssignError(data.error || "Не удалось сохранить назначение")
        return
      }

      if (data.request) {
        setRequests((prev) =>
          prev.map((item) => (item.id === assignRequestId ? data.request : item)),
        )
      }

      setAssignRequestId(null)
    } catch {
      setAssignError("Не удалось сохранить назначение")
    } finally {
      setIsAssignSaving(false)
    }
  }

  const advanceStatus = (request: RequestItem) => {
    const nextStatus: RequestItem["status"] =
      request.status === "new"
        ? "in_progress"
        : request.status === "in_progress"
          ? "done"
          : request.status === "clarification"
            ? "in_progress"
            : request.status === "rejected"
              ? "new"
              : "in_progress"

    void handleStatusChange(request.id, nextStatus)
  }

  return (
    <div className="p-8">
      <div className="mb-8 flex items-center justify-between">
        <div>
          <h1 className="font-display text-3xl text-foreground">Заявки CRM</h1>
          <p className="mt-1 text-muted-foreground">Управление заявками арендаторов</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant={viewMode === "kanban" ? "default" : "outline"} size="icon" onClick={() => setViewMode("kanban")}>
            <LayoutGrid className="h-4 w-4" />
          </Button>
          <Button variant={viewMode === "table" ? "default" : "outline"} size="icon" onClick={() => setViewMode("table")}>
            <List className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <div className="mb-6 flex flex-col gap-4 sm:flex-row">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground/70" />
          <Input placeholder="Поиск заявок..." value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} className="pl-10" />
        </div>
        <Select value={priorityFilter} onValueChange={setPriorityFilter}>
          <SelectTrigger className="w-[160px]">
            <SelectValue placeholder="Приоритет" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Все приоритеты</SelectItem>
            <SelectItem value="low">Низкий</SelectItem>
            <SelectItem value="medium">Средний</SelectItem>
            <SelectItem value="high">Высокий</SelectItem>
          </SelectContent>
        </Select>
        <Select value={categoryFilter} onValueChange={setCategoryFilter}>
          <SelectTrigger className="w-[180px]">
            <SelectValue placeholder="Категория" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Все категории</SelectItem>
            {categories.map((category) => (
              <SelectItem key={category} value={category}>
                {getRequestCategoryLabel(category)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <StatusLegend />

      {error && (
        <div className="mb-6 rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          {error}
        </div>
      )}

      {isLoading ? (
        <div className="py-12 text-center text-sm text-muted-foreground">Загрузка...</div>
      ) : filteredRequests.length === 0 ? (
        <EmptyState
          icon={Search}
          title="Заявки не найдены"
          description="Попробуйте изменить фильтры или дождитесь новых обращений."
        />
      ) : viewMode === "kanban" ? (
        <KanbanBoard
          requests={filteredRequests}
          onStatusChange={handleStatusChange}
          onAssign={(requestId) => void openAssignDialog(requestId)}
        />
      ) : (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Заявка</TableHead>
                  <TableHead>Категория</TableHead>
                  <TableHead>Приоритет</TableHead>
                  <TableHead>Статус</TableHead>
                  <TableHead>Автор</TableHead>
                  <TableHead>Дата</TableHead>
                  <TableHead className="w-[50px]"></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredRequests.map((request) => (
                  <TableRow key={request.id}>
                    <TableCell>
                      <div>
                        <p className="font-medium text-foreground">{request.subject}</p>
                        <p className="text-sm text-muted-foreground line-clamp-1">{request.description}</p>
                      </div>
                    </TableCell>
                    <TableCell className="text-muted-foreground">{getRequestCategoryLabel(request.category)}</TableCell>
                    <TableCell>{getPriorityBadge(request.priority)}</TableCell>
                    <TableCell>{getStatusBadge(request.status)}</TableCell>
                    <TableCell className="text-muted-foreground">
                      <p>{request.authorName || "—"}</p>
                      {request.assignedToName && (
                        <p className="text-xs">Исп.: {request.assignedToName}</p>
                      )}
                    </TableCell>
                    <TableCell className="text-muted-foreground">{new Date(request.createdAt).toLocaleDateString("ru-RU")}</TableCell>
                    <TableCell>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon">
                            <MoreHorizontal className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onClick={() => openRequest(request.id)}>Просмотр</DropdownMenuItem>
                          <DropdownMenuItem onClick={() => advanceStatus(request)}>Изменить статус</DropdownMenuItem>
                          <DropdownMenuItem onClick={() => void openAssignDialog(request.id)}>
                            Назначить / дедлайн
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {/* ТЗ 4.3: назначение исполнителя из списка сотрудников + установка SLA */}
      <Dialog
        open={assignRequestId !== null}
        onOpenChange={(open) => {
          if (!open) setAssignRequestId(null)
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Назначение и срок исполнения</DialogTitle>
            <DialogDescription>
              Выберите ответственного сотрудника и установите дедлайн (SLA)
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            {assignError && (
              <div className="rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-sm text-destructive">
                {assignError}
              </div>
            )}

            <div className="space-y-2">
              <Label>Исполнитель</Label>
              <Select value={assigneeId} onValueChange={setAssigneeId}>
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Выберите сотрудника" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Не назначен</SelectItem>
                  {employees.map((employee) => (
                    <SelectItem key={employee.id} value={employee.id}>
                      {employee.name}
                      {employee.role === "ADMIN" ? " (админ)" : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="sla-deadline">Дедлайн (SLA)</Label>
              <Input
                id="sla-deadline"
                type="datetime-local"
                value={deadline}
                onChange={(e) => setDeadline(e.target.value)}
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setAssignRequestId(null)}>
              Отмена
            </Button>
            <Button onClick={() => void handleAssignSave()} disabled={isAssignSaving}>
              {isAssignSaving ? "Сохранение…" : "Сохранить"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
