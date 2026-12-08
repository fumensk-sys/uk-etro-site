'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { Plus, Search, Clock, TriangleAlert, ClipboardList, RotateCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { StatusBadge, priorityTone, requestStatusKey } from '@/components/ui/status-badge'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { HeroSurface, InteractiveCard, SlidingTabs, StaggerList } from '@/components/ui/motion'
import { filterHelpdeskHistory, HELPDESK_STATUS_FILTERS } from '@/lib/helpdesk-history'
import { getRequestCategoryLabel } from '@/lib/labels'
import { requestStatusView, type RequestStatusGroup } from '@/lib/requests/status-view'
import { siteConfig } from '@/lib/site-config'
import { StatusLegend } from '@/components/StatusLegend'
import { StickyHeader } from '@/components/tenant/sticky-header'
import { requestNumber } from '@/components/tenant/request-number'

type RequestItem = {
  id: string
  subject: string
  description: string
  category: string
  priority: 'high' | 'medium' | 'low'
  // Статус в нижнем регистре, включая статусы машины состояний Этапа 2 (lib/requests/status-view.ts)
  status: string
  createdAt: string
  slaDeadline: string
  premise: {
    title: string
  } | null
  externalAddress?: string
}

const priorityConfig = {
  high: { label: 'Высокий', color: 'bg-destructive/10 text-destructive' },
  medium: { label: 'Средний', color: 'bg-info/10 text-info' },
  low: { label: 'Низкий', color: 'bg-muted text-muted-foreground' },
}

// Статусная полоса слева на карточке: цвет группы статуса, те же токены, что в легенде и пилюле.
const STRIPE: Record<RequestStatusGroup, string> = {
  new: 'border-l-info',
  in_progress: 'border-l-warning',
  clarification: 'border-l-brass',
  done: 'border-l-success',
  rejected: 'border-l-muted-foreground/50',
}

export default function RequestsPage() {
  const [requests, setRequests] = useState<RequestItem[]>([])
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [categoryFilter, setCategoryFilter] = useState('all')
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState('')
  const [hasPremise, setHasPremise] = useState(true)

  const loadRequests = useCallback(async () => {
    try {
      setIsLoading(true)
      setError('')

      const [response, premisesRes] = await Promise.all([
        fetch('/api/requests', { cache: 'no-store' }),
        fetch('/api/helpdesk/premises', { cache: 'no-store' }),
      ])
      const data = await response.json().catch(() => ({}))

      if (!response.ok) {
        setError(data.error || 'Не удалось загрузить заявки')
        return
      }

      setRequests(data.requests || [])
      const premisesData = await premisesRes.json().catch(() => ({})) as { premises?: unknown[] }
      setHasPremise((premisesData.premises || []).length > 0)
    } catch {
      setError('Не удалось загрузить заявки. Проверьте соединение.')
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- список загружается при открытии страницы
    void loadRequests()
  }, [loadRequests])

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
    return new Date(deadline) < new Date() && !requestStatusView(status).closed
  }

  const getTimeRemaining = (deadline: string) => {
    const now = new Date()
    const deadlineDate = new Date(deadline)
    const diff = deadlineDate.getTime() - now.getTime()

    if (diff < 0) {
      const hours = Math.abs(Math.floor(diff / (1000 * 60 * 60)))
      return `Просрочено на ${hours} ч`
    }

    const hours = Math.floor(diff / (1000 * 60 * 60))
    if (hours < 24) return `${hours} ч до срока`
    return `${Math.floor(hours / 24)} д до срока`
  }

  const hasFilters = search !== '' || statusFilter !== 'all' || categoryFilter !== 'all'
  const resetFilters = () => {
    setSearch('')
    setStatusFilter('all')
    setCategoryFilter('all')
  }

  return (
    <div className="space-y-6">
      <StickyHeader>
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">История заявок</h1>
            <p className="hidden text-sm text-muted-foreground sm:block">Все обращения с фильтром по статусу</p>
          </div>
          <Button asChild size="lg" className="shrink-0">
            <Link href="/dashboard/requests/new">
              <Plus />
              Создать заявку
            </Link>
          </Button>
        </div>
      </StickyHeader>

      {!hasPremise ? (
        <p className="rounded-xl border border-border px-4 py-3 text-sm text-muted-foreground">
          Помещение не привязано — обратитесь к администратору: {siteConfig.phone}
        </p>
      ) : null}

      <div className="space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              aria-label="Поиск по заявкам"
              placeholder="Поиск по заявкам..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-12 pl-10 text-base md:text-base"
            />
          </div>
          <Select value={categoryFilter} onValueChange={setCategoryFilter}>
            <SelectTrigger aria-label="Категория" className="h-12 w-full text-base data-[size=default]:h-12 sm:w-[220px]">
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
        <SlidingTabs
          items={HELPDESK_STATUS_FILTERS.map((item) => ({ id: item.value, label: item.label }))}
          activeId={statusFilter}
          onSelect={setStatusFilter}
          className="-mx-4 px-4 pb-1 sm:mx-0 sm:px-0"
        />
      </div>

      <StatusLegend />

      <section aria-label="Заявки">
        <p className="mb-3 text-sm text-muted-foreground">
          Заявок: <Badge variant="secondary" className="tabular-nums">{filteredRequests.length}</Badge>
        </p>

        {error && (
          <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-sm text-destructive" role="alert">
            <span className="min-w-0 flex-1">{error}</span>
            <Button type="button" variant="outline" className="min-h-11" onClick={() => void loadRequests()}>
              <RotateCw /> Повторить
            </Button>
          </div>
        )}

        {isLoading ? (
          <div className="space-y-3" role="status" aria-busy="true" aria-label="Загрузка заявок">
            {[0, 1, 2].map((item) => (
              <Skeleton key={item} variant="shimmer" className="h-28 rounded-xl" />
            ))}
          </div>
        ) : error ? null : requests.length === 0 ? (
          <HeroSurface className="overflow-hidden rounded-2xl px-6 py-12 text-center sm:py-16">
            <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-primary-foreground/10">
              <ClipboardList className="size-6" aria-hidden="true" />
            </span>
            <h2 className="mt-4 text-xl font-semibold">Заявок пока нет</h2>
            <p className="mx-auto mt-2 max-w-md text-sm text-primary-foreground/80">
              Создайте первую заявку, чтобы начать обработку обращения. Фото проблемы можно снять прямо с телефона.
            </p>
            <Button asChild size="lg" variant="secondary" className="mt-6">
              <Link href="/dashboard/requests/new">
                <Plus />
                Создать заявку
              </Link>
            </Button>
          </HeroSurface>
        ) : filteredRequests.length === 0 ? (
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Search />
              </EmptyMedia>
              <EmptyTitle>Ничего не найдено</EmptyTitle>
              <EmptyDescription>По выбранным условиям заявок нет. Измените запрос или сбросьте фильтры.</EmptyDescription>
            </EmptyHeader>
            {hasFilters ? (
              <EmptyContent>
                <Button type="button" variant="outline" size="lg" onClick={resetFilters}>
                  Сбросить фильтры
                </Button>
              </EmptyContent>
            ) : null}
          </Empty>
        ) : (
          <StaggerList as="ul" className="space-y-3" trigger="mount">
            {filteredRequests.map((request) => {
              const overdue = isOverdue(request.slaDeadline, request.status)
              const status = requestStatusView(request.status)

              return (
                <li key={request.id} data-testid="tenant-request-row">
                  <InteractiveCard asChild>
                    <Link
                      href={`/dashboard/requests/${request.id}`}
                      className={`group block rounded-xl border border-l-4 bg-card p-4 shadow-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 ${STRIPE[status.group]}`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
                        <div className="min-w-0 flex-1 basis-60">
                          <p className="break-words font-medium transition-colors group-hover:text-primary">
                            {request.subject}
                          </p>
                          <p className="mt-0.5 truncate text-sm text-muted-foreground">
                            {request.premise?.title || request.externalAddress || 'Помещение'}
                            {' · '}
                            {getRequestCategoryLabel(request.category)}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusBadge
                            status={requestStatusKey(request.status)}
                            data-testid="tenant-request-status"
                          >
                            {status.label}
                          </StatusBadge>
                          <StatusBadge tone={priorityTone(request.priority)}>
                            {priorityConfig[request.priority].label}
                          </StatusBadge>
                        </div>
                      </div>
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs text-muted-foreground tabular-nums">
                        <span>
                          № <span className="font-mono">{requestNumber(request.id)}</span> · создана {new Date(request.createdAt).toLocaleDateString('ru-RU')}
                        </span>
                        {!status.closed && (
                          <span className={`flex items-center gap-1 text-sm ${overdue ? 'font-medium text-destructive' : ''}`}>
                            {overdue ? (
                              <TriangleAlert className="h-4 w-4" aria-hidden="true" />
                            ) : (
                              <Clock className="h-4 w-4" aria-hidden="true" />
                            )}
                            {getTimeRemaining(request.slaDeadline)}
                          </span>
                        )}
                      </div>
                    </Link>
                  </InteractiveCard>
                </li>
              )
            })}
          </StaggerList>
        )}
      </section>
    </div>
  )
}
