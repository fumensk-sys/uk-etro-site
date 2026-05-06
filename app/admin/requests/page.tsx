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
import { Search, LayoutGrid, List, MoreHorizontal } from "lucide-react"

type RequestItem = {
  id: string
  subject: string
  description: string
  category: string
  priority: "high" | "medium" | "low"
  status: "new" | "in_progress" | "done" | "clarification" | "rejected"
  createdAt: string
  authorName: string | null
  premise: { title: string } | null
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

  const getStatusBadge = (status: string) => {
    const styles: Record<string, string> = {
      new: "bg-blue-100 text-blue-700",
      in_progress: "bg-amber-100 text-amber-700",
      done: "bg-emerald-100 text-emerald-700",
      clarification: "bg-orange-100 text-orange-700",
      rejected: "bg-red-100 text-red-700",
    }
    const labels: Record<string, string> = {
      new: "Новая",
      in_progress: "В работе",
      done: "Завершена",
      clarification: "Уточнение",
      rejected: "Отклонена",
    }
    return <Badge className={styles[status]}>{labels[status]}</Badge>
  }

  const getPriorityBadge = (priority: string) => {
    const styles: Record<string, string> = {
      low: "bg-gray-100 text-gray-600",
      medium: "bg-blue-100 text-blue-600",
      high: "bg-orange-100 text-orange-600",
    }
    const labels: Record<string, string> = {
      low: "Низкий",
      medium: "Средний",
      high: "Высокий",
    }
    return <Badge variant="outline" className={styles[priority]}>{labels[priority]}</Badge>
  }

  const openRequest = (requestId: string) => {
    router.push(`/dashboard/requests/${requestId}`)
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
          <h1 className="text-2xl font-semibold text-gray-900">Заявки CRM</h1>
          <p className="mt-1 text-gray-500">Управление заявками арендаторов</p>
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
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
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
                {category}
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
        <KanbanBoard requests={filteredRequests} onStatusChange={handleStatusChange} />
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
                        <p className="font-medium text-gray-900">{request.subject}</p>
                        <p className="text-sm text-gray-500 line-clamp-1">{request.description}</p>
                      </div>
                    </TableCell>
                    <TableCell className="text-gray-600">{request.category}</TableCell>
                    <TableCell>{getPriorityBadge(request.priority)}</TableCell>
                    <TableCell>{getStatusBadge(request.status)}</TableCell>
                    <TableCell className="text-gray-600">{request.authorName || "—"}</TableCell>
                    <TableCell className="text-gray-500">{new Date(request.createdAt).toLocaleDateString("ru-RU")}</TableCell>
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
                          <DropdownMenuItem onClick={() => openRequest(request.id)}>Назначить</DropdownMenuItem>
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
    </div>
  )
}
