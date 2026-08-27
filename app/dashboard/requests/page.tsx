'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { Plus, Search, Clock, AlertTriangle } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { EmptyState } from '@/components/EmptyState'
import { filterHelpdeskHistory, HELPDESK_STATUS_FILTERS } from '@/lib/helpdesk-history'
import { siteConfig } from '@/lib/site-config'
import { StatusLegend } from '@/components/StatusLegend'

type RequestItem = {
  id: string
  subject: string
  description: string
  category: string
  priority: 'high' | 'medium' | 'low'
  status: 'new' | 'in_progress' | 'done' | 'clarification' | 'rejected'
  createdAt: string
  slaDeadline: string
  premise: {
    title: string
  } | null
}

const statusConfig = {
  new: { label: 'Новая', color: 'bg-info/10 text-info' },
  in_progress: { label: 'В работе', color: 'bg-warning/10 text-warning' },
  done: { label: 'Выполнена', color: 'bg-success/10 text-success' },
  clarification: { label: 'Уточнение', color: 'bg-brass/10 text-brass' },
  rejected: { label: 'Отклонена', color: 'bg-destructive/10 text-destructive' },
}

const priorityConfig = {
  high: { label: 'Высокий', color: 'bg-destructive/10 text-destructive' },
  medium: { label: 'Средний', color: 'bg-info/10 text-info' },
  low: { label: 'Низкий', color: 'bg-muted text-muted-foreground' },
}

export default function RequestsPage() {
  const [requests, setRequests] = useState<RequestItem[]>([])
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [categoryFilter, setCategoryFilter] = useState('all')
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState('')
  const [hasPremise, setHasPremise] = useState(true)

  useEffect(() => {
    const loadRequests = async () => {
      try {
        setIsLoading(true)
        setError('')

        const [response, premisesRes] = await Promise.all([
          fetch('/api/requests', { cache: 'no-store' }),
          fetch('/api/helpdesk/premises', { cache: 'no-store' }),
        ])
        const data = await response.json()

        if (!response.ok) {
          setError(data.error || 'Не удалось загрузить заявки')
          return
        }

        setRequests(data.requests || [])
        const premisesData = await premisesRes.json().catch(() => ({})) as { premises?: unknown[] }
        setHasPremise((premisesData.premises || []).length > 0)
      } catch {
        setError('Не удалось загрузить заявки')
      } finally {
        setIsLoading(false)
      }
    }

    loadRequests()
  }, [])

  const categories = useMemo(
    () => [...new Set(requests.map((request) => request.category))],
    [requests]
  )

  const filteredRequests = useMemo(() => {
    return filterHelpdeskHistory(requests, statusFilter).filter((request) => {
      const matchesSearch =
        request.subject.toLowerCase().includes(search.toLowerCase()) ||
        request.description.toLowerCase().includes(search.toLowerCase())
      const matchesCategory = categoryFilter === 'all' || request.category === categoryFilter
      return matchesSearch && matchesCategory
    })
  }, [requests, search, statusFilter, categoryFilter])

  const isOverdue = (deadline: string, status: string) => {
    return new Date(deadline) < new Date() && !['done', 'rejected'].includes(status)
  }

  const getTimeRemaining = (deadline: string) => {
    const now = new Date()
    const deadlineDate = new Date(deadline)
    const diff = deadlineDate.getTime() - now.getTime()

    if (diff < 0) {
      const hours = Math.abs(Math.floor(diff / (1000 * 60 * 60)))
      return `Просрочено на ${hours}ч`
    }

    const hours = Math.floor(diff / (1000 * 60 * 60))
    if (hours < 24) return `${hours}ч до срока`
    return `${Math.floor(hours / 24)}д до срока`
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">История заявок</h1>
          <p className="mt-1 text-muted-foreground">Все обращения с фильтром по статусу</p>
        </div>
        <Button asChild>
          <Link href="/dashboard/requests/new">
            <Plus className="mr-2 h-4 w-4" />
            Создать заявку
          </Link>
        </Button>
      </div>

      {!hasPremise ? (
        <p className="rounded-xl border border-border px-4 py-3 text-sm text-muted-foreground">
          Помещение не привязано — обратитесь к администратору: {siteConfig.phone}
        </p>
      ) : null}
      <StatusLegend />

      <Card>
        <CardContent className="pt-6">
          <div className="flex flex-col gap-4 sm:flex-row">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                placeholder="Поиск по заявкам..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-9"
              />
            </div>
            <div className="flex w-full flex-wrap gap-2 sm:w-auto">
              {HELPDESK_STATUS_FILTERS.map((item) => (
                <Button
                  key={item.value}
                  type="button"
                  variant={statusFilter === item.value ? "default" : "outline"}
                  size="sm"
                  onClick={() => setStatusFilter(item.value)}
                >
                  {item.label}
                </Button>
              ))}
            </div>
            <Select value={categoryFilter} onValueChange={setCategoryFilter}>
              <SelectTrigger className="w-full sm:w-[180px]">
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
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">
            История заявок
            <Badge variant="secondary" className="ml-2">
              {filteredRequests.length}
            </Badge>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {error && (
            <div className="mb-4 rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-sm text-destructive">
              {error}
            </div>
          )}

          {isLoading ? (
            <div className="py-12 text-center text-sm text-muted-foreground">Загрузка...</div>
          ) : filteredRequests.length === 0 ? (
            <EmptyState
              icon={Plus}
              title="Заявок пока нет"
              description="Создайте первую заявку, чтобы начать обработку обращения."
              actionLabel="Создать заявку"
              onAction={() => {
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
                window.location.href = "/dashboard/requests/new"
              }}
            />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Заявка</TableHead>
                    <TableHead>Категория</TableHead>
                    <TableHead>Приоритет</TableHead>
                    <TableHead>Статус</TableHead>
                    <TableHead>Срок</TableHead>
                    <TableHead>Дата</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredRequests.map((request) => {
                    const overdue = isOverdue(request.slaDeadline, request.status)

                    return (
                      <TableRow key={request.id} className="group">
                        <TableCell>
                          <Link href={`/dashboard/requests/${request.id}`} className="block">
                            <p className="font-medium group-hover:text-primary transition-colors">
                              {request.subject}
                            </p>
                            <p className="text-sm text-muted-foreground truncate max-w-[300px]">
                              {request.premise?.title || 'Помещение'}
                            </p>
                          </Link>
                        </TableCell>
                        <TableCell className="text-muted-foreground">{request.category}</TableCell>
                        <TableCell>
                          <Badge className={priorityConfig[request.priority].color}>
                            {priorityConfig[request.priority].label}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <Badge className={statusConfig[request.status].color}>
                            {statusConfig[request.status].label}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          {request.status !== 'done' && request.status !== 'rejected' && (
                            <div
                              className={`flex items-center gap-1 text-sm ${
                                overdue ? 'text-red-600' : 'text-muted-foreground'
                              }`}
                            >
                              {overdue ? (
                                <AlertTriangle className="h-4 w-4" />
                              ) : (
                                <Clock className="h-4 w-4" />
                              )}
                              <span>{getTimeRemaining(request.slaDeadline)}</span>
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="text-muted-foreground">
                          {new Date(request.createdAt).toLocaleDateString('ru-RU')}
                        </TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
