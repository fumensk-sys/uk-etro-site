'use client'

import { useEffect, useMemo, useState } from 'react'
import { Search, Filter, Eye, Clock } from 'lucide-react'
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
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { EmptyState } from '@/components/EmptyState'
import { StatusLegend } from '@/components/StatusLegend'

type RequestItem = {
  id: string
  subject: string
  description: string
  category: string
  status: 'new' | 'in_progress' | 'done' | 'clarification' | 'rejected'
  createdAt: string
  premise: {
    title: string
  } | null
}

const statusConfig = {
  new: { label: 'Новая', color: 'bg-blue-500/10 text-blue-600' },
  in_progress: { label: 'В работе', color: 'bg-yellow-500/10 text-yellow-600' },
  done: { label: 'Выполнена', color: 'bg-green-500/10 text-green-600' },
  clarification: { label: 'Уточнение', color: 'bg-orange-500/10 text-orange-600' },
  rejected: { label: 'Отклонена', color: 'bg-red-500/10 text-red-600' },
}

export default function LandlordRequestsPage() {
  const [requests, setRequests] = useState<RequestItem[]>([])
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    const loadRequests = async () => {
      try {
        setIsLoading(true)
        setError('')
        const response = await fetch('/api/requests', { cache: 'no-store' })
        const data = await response.json()

        if (!response.ok) {
          setError(data.error || 'Не удалось загрузить заявки')
          return
        }

        setRequests(data.requests || [])
      } catch {
        setError('Не удалось загрузить заявки')
      } finally {
        setIsLoading(false)
      }
    }

    loadRequests()
  }, [])

  const filteredRequests = useMemo(() => {
    return requests.filter((request) => {
      const matchesSearch =
        request.subject.toLowerCase().includes(search.toLowerCase()) ||
        (request.premise?.title || '').toLowerCase().includes(search.toLowerCase())
      const matchesStatus = statusFilter === 'all' || request.status === statusFilter
      return matchesSearch && matchesStatus
    })
  }, [requests, search, statusFilter])

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Заявки по объектам</h1>
        <p className="mt-1 text-muted-foreground">
          Просмотр заявок на обслуживание по вашим объектам
        </p>
      </div>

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
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="w-full sm:w-[160px]">
                <SelectValue placeholder="Статус" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Все статусы</SelectItem>
                {Object.entries(statusConfig).map(([key, { label }]) => (
                  <SelectItem key={key} value={key}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </CardContent>
      </Card>

      <StatusLegend />

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">
            Все заявки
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
              icon={Search}
              title="Заявки не найдены"
              description="По выбранным фильтрам пока нет обращений."
            />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Заявка</TableHead>
                    <TableHead>Объект</TableHead>
                    <TableHead>Категория</TableHead>
                    <TableHead>Статус</TableHead>
                    <TableHead>Дата</TableHead>
                    <TableHead className="text-right">Действия</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredRequests.map((request) => (
                    <TableRow key={request.id}>
                      <TableCell>
                        <p className="font-medium">{request.subject}</p>
                        <p className="text-sm text-muted-foreground truncate max-w-[200px]">
                          {request.description}
                        </p>
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {request.premise?.title || '—'}
                      </TableCell>
                      <TableCell className="text-muted-foreground">{request.category}</TableCell>
                      <TableCell>
                        <Badge className={statusConfig[request.status].color}>
                          {statusConfig[request.status].label}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {new Date(request.createdAt).toLocaleDateString('ru-RU')}
                      </TableCell>
                      <TableCell className="text-right">
                        <Dialog>
                          <DialogTrigger asChild>
                            <Button variant="ghost" size="icon">
                              <Eye className="h-4 w-4" />
                            </Button>
                          </DialogTrigger>
                          <DialogContent>
                            <DialogHeader>
                              <DialogTitle>{request.subject}</DialogTitle>
                            </DialogHeader>
                            <div className="space-y-4 pt-4">
                              <div>
                                <p className="text-sm text-muted-foreground">Объект</p>
                                <p className="font-medium">{request.premise?.title}</p>
                              </div>
                              <div>
                                <p className="text-sm text-muted-foreground">Категория</p>
                                <p className="font-medium">{request.category}</p>
                              </div>
                              <div>
                                <p className="text-sm text-muted-foreground">Статус</p>
                                <Badge className={statusConfig[request.status].color}>
                                  {statusConfig[request.status].label}
                                </Badge>
                              </div>
                              <div>
                                <p className="text-sm text-muted-foreground">Описание</p>
                                <p className="text-sm">{request.description}</p>
                              </div>
                              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                                <Clock className="h-4 w-4" />
                                Создана: {new Date(request.createdAt).toLocaleString('ru-RU')}
                              </div>
                            </div>
                          </DialogContent>
                        </Dialog>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>

              {filteredRequests.length === 0 && (
                <div className="flex flex-col items-center justify-center py-12 text-center">
                  <Filter className="h-10 w-10 text-muted-foreground/50" />
                  <p className="mt-2 text-sm text-muted-foreground">Заявки не найдены</p>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
