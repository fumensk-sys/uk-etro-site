'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { ArrowLeft, Clock, RotateCw, TriangleAlert, User } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { StatusBadge, priorityTone, requestStatusKey, type StatusKey, type StatusTone } from '@/components/ui/status-badge'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import { getRequestCategoryLabel } from '@/lib/labels'
import { getUserInitials } from '@/lib/user-initials'
import { PAID_WORK_STATUS_LABELS, type PaidWorkStatusValue } from '@/lib/paid-works/status'
import { requestStatusView } from '@/lib/requests/status-view'
import { RequestCommentFeed } from '@/components/dashboard/request-comment-feed'
import { AttachmentUpload } from '@/components/requests/attachment-upload'
import { CancelRequest } from '@/components/requests/cancel-request'
import { RequestAttachments, type RequestAttachmentItem } from '@/components/requests/request-attachments'
import { RequestHistory, type RequestHistoryEntry } from '@/components/requests/request-history'
import { RequestResult, type RequestResultView } from '@/components/requests/request-result'
import { Reveal } from '@/components/ui/motion'
import { StickyHeader } from '@/components/tenant/sticky-header'
import { requestNumber } from '@/components/tenant/request-number'

type RequestCommentItem = {
  id: string
  comment: string
  createdAt: string
  userId: string
  userName: string
  userRole?: string | null
}

// Карточка заявки арендатора (ТЗ 3.1.4, сценарий приёмки 2): статус, история, результат,
// оценка, вложения, комментарии и отмена. Данные и доступные действия — из GET /api/requests/[id].
type RequestDetail = {
  id: string
  number?: number | null
  subject: string
  description: string
  category: string
  priority: 'high' | 'medium' | 'low'
  status: string
  createdAt: string
  slaDeadline: string
  assignedToId: string | null
  assignedToName: string | null
  premise: {
    title: string
    address: string
  } | null
  externalAddress?: string
  externalAddressNote?: string
  completedAt: string | null
  rating: number | null
  ratingComment: string | null
  ratedAt: string | null
  comments: RequestCommentItem[]
  attachments: RequestAttachmentItem[]
  history?: RequestHistoryEntry[]
  result?: RequestResultView | null
  permissions?: { canCancel: boolean; canRate: boolean }
  /** Решение по платным работам без сумм и файлов (п. 5.7 handoff). */
  paidWorkSummary?: {
    status: PaidWorkStatusValue
    decisionNote: string | null
    terms: string
    decidedAt: string | null
  } | null
}

const PAID_WORK_BADGE: Record<PaidWorkStatusValue, { status?: StatusKey; tone?: StatusTone }> = {
  NOT_REQUIRED: { status: 'not_required' },
  PENDING: { status: 'pending' },
  AWAITING_PAYMENT: { status: 'awaiting_pay' },
  APPROVED_PAID: { status: 'paid' },
  APPROVED_BEFORE_PAYMENT: { status: 'allowed_unpaid' },
  DECLINED: { tone: 'danger' },
}

const priorityConfig = {
  high: { label: 'Высокий', color: 'bg-destructive/10 text-destructive' },
  medium: { label: 'Средний', color: 'bg-info/10 text-info' },
  low: { label: 'Низкий', color: 'bg-muted text-muted-foreground' },
}

const formatDate = (value: string) => new Date(value).toLocaleDateString('ru-RU')

function CardSkeleton() {
  return (
    <div className="space-y-6" role="status" aria-busy="true" aria-label="Загрузка заявки">
      <Skeleton variant="shimmer" className="h-24 w-full rounded-xl" />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Skeleton variant="shimmer" className="h-64 rounded-xl" />
          <Skeleton variant="shimmer" className="h-56 rounded-xl" />
        </div>
        <Skeleton variant="shimmer" className="h-72 rounded-xl" />
      </div>
    </div>
  )
}

export default function RequestDetailPage() {
  const params = useParams<{ id: string }>()
  const requestId = params.id
  const [request, setRequest] = useState<RequestDetail | null>(null)
  const [comment, setComment] = useState('')
  const [isSending, setIsSending] = useState(false)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState('')
  const [notFound, setNotFound] = useState(false)

  const loadRequest = useCallback(async () => {
    try {
      setIsLoading(true)
      setError('')
      setNotFound(false)
      const response = await fetch(`/api/requests/${requestId}`, { cache: 'no-store' })
      const data = await response.json().catch(() => ({}))

      if (!response.ok) {
        setNotFound(response.status === 404 || response.status === 403)
        setError(data.error || 'Не удалось загрузить заявку')
        return
      }

      setRequest(data.request)
    } catch {
      setError('Не удалось загрузить заявку. Проверьте соединение.')
    } finally {
      setIsLoading(false)
    }
  }, [requestId])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- заявка загружается при открытии страницы
    if (requestId) void loadRequest()
  }, [requestId, loadRequest])

  const handleSendComment = async () => {
    if (!comment.trim()) return

    try {
      setIsSending(true)
      const response = await fetch(`/api/requests/${requestId}/comments`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ comment }),
      })
      const data = await response.json()

      if (!response.ok) {
        setError(data.error || 'Не удалось добавить комментарий')
        return
      }

      setRequest((prev) =>
        prev
          ? {
              ...prev,
              comments: [...prev.comments, data.comment],
            }
          : prev
      )
      setComment('')
    } catch {
      setError('Не удалось добавить комментарий')
    } finally {
      setIsSending(false)
    }
  }

  if (isLoading) {
    return <CardSkeleton />
  }

  if (!request) {
    return (
      <div className="flex flex-col items-center justify-center gap-4 py-16 text-center" role="alert">
        <p className="text-muted-foreground">{error || 'Заявка не найдена'}</p>
        <div className="flex flex-col gap-3 sm:flex-row">
          {!notFound ? (
            <Button variant="outline" size="lg" onClick={() => void loadRequest()}>
              <RotateCw /> Повторить
            </Button>
          ) : null}
          <Button variant="outline" size="lg" asChild>
            <Link href="/dashboard/requests">Вернуться к заявкам</Link>
          </Button>
        </div>
      </div>
    )
  }

  const status = requestStatusView(request.status)
  const isOverdue = new Date(request.slaDeadline) < new Date() && !status.closed
  const permissions = request.permissions ?? { canCancel: false, canRate: false }

  return (
    <div className="space-y-6">
      <StickyHeader>
        <div className="flex items-center justify-between gap-3">
          <Link
            href="/dashboard/requests"
            className="inline-flex min-h-11 items-center text-sm text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="mr-2 h-4 w-4" />
            Вернуться к заявкам
          </Link>
          <StatusBadge
            status={requestStatusKey(request.status)}
            className="shrink-0"
            data-testid="request-status"
          >
            {status.label}
          </StatusBadge>
        </div>
        <h1 className="line-clamp-2 break-words text-xl font-semibold leading-tight tracking-tight sm:text-2xl" title={request.subject}>
          {request.subject}
        </h1>
      </StickyHeader>

      <p className="-mt-3 text-sm text-muted-foreground">
        <span data-testid="request-number">Заявка № <span className="font-mono tabular-nums">{requestNumber(request.number, request.id)}</span></span>
        {' · '}
        {[request.premise?.title || request.externalAddress, getRequestCategoryLabel(request.category)]
          .filter(Boolean)
          .join(' • ')}
      </p>

      {error && (
        <div className="rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-sm text-destructive" role="alert">
          {error}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2 space-y-6">
          <Reveal trigger="mount">
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Описание</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="whitespace-pre-line break-words leading-relaxed text-muted-foreground">
                  {request.description}
                </p>

                <RequestAttachments attachments={request.attachments} />
                {!status.closed ? (
                  <AttachmentUpload
                    requestId={request.id}
                    existingCount={request.attachments.length}
                    onUploaded={(attachment) =>
                      setRequest((prev) => (prev ? { ...prev, attachments: [...prev.attachments, attachment] } : prev))
                    }
                  />
                ) : null}
              </CardContent>
            </Card>
          </Reveal>

          {request.result ? (
            <RequestResult<RequestDetail>
              requestId={request.id}
              result={request.result}
              rating={request.rating}
              ratingComment={request.ratingComment}
              canRate={permissions.canRate}
              onRated={(updated) => setRequest(updated)}
            />
          ) : null}

          <RequestHistory createdAt={request.createdAt} items={request.history ?? []} />

          <RequestCommentFeed
            comments={request.comments}
            value={comment}
            sending={isSending}
            onChange={setComment}
            onSubmit={() => void handleSendComment()}
          />
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Информация</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm text-muted-foreground">Приоритет</span>
                <StatusBadge tone={priorityTone(request.priority)}>
                  {priorityConfig[request.priority].label}
                </StatusBadge>
              </div>
              <Separator />
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm text-muted-foreground">Создана</span>
                <span className="text-sm tabular-nums">{formatDate(request.createdAt)}</span>
              </div>
              {!status.closed ? (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm text-muted-foreground">Срок выполнения</span>
                  <div className={`flex items-center gap-1 text-sm tabular-nums ${isOverdue ? 'font-medium text-destructive' : ''}`}>
                    {isOverdue ? <TriangleAlert className="h-4 w-4" aria-hidden="true" /> : <Clock className="h-4 w-4" aria-hidden="true" />}
                    {formatDate(request.slaDeadline)}
                    {isOverdue ? <span className="font-sans"> · просрочено</span> : null}
                  </div>
                </div>
              ) : null}
              {request.completedAt ? (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm text-muted-foreground">Выполнена</span>
                  <span className="text-sm tabular-nums">{formatDate(request.completedAt)}</span>
                </div>
              ) : null}
              {request.assignedToId && (
                <>
                  <Separator />
                  <div className="space-y-2">
                    <span className="text-sm text-muted-foreground">Исполнитель</span>
                    <div className="flex items-center gap-2">
                      <Avatar className="h-8 w-8">
                        <AvatarFallback className="text-xs">
                          {request.assignedToName ? getUserInitials(request.assignedToName) : <User className="h-4 w-4" />}
                        </AvatarFallback>
                      </Avatar>
                      <span className="text-sm">{request.assignedToName || 'Назначен'}</span>
                    </div>
                  </div>
                </>
              )}
            </CardContent>
          </Card>

          {request.paidWorkSummary ? (
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Дополнительные работы</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <StatusBadge
                  {...PAID_WORK_BADGE[request.paidWorkSummary.status]}
                  icon={request.paidWorkSummary.status === 'DECLINED' ? TriangleAlert : undefined}
                >
                  {PAID_WORK_STATUS_LABELS[request.paidWorkSummary.status]}
                </StatusBadge>
                {request.paidWorkSummary.terms ? (
                  <p className="whitespace-pre-line break-words text-sm text-muted-foreground">{request.paidWorkSummary.terms}</p>
                ) : null}
                {request.paidWorkSummary.decisionNote ? (
                  <p className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm">
                    Решение договорного отдела: {request.paidWorkSummary.decisionNote}
                  </p>
                ) : null}
                {request.paidWorkSummary.decidedAt ? (
                  <p className="text-sm text-muted-foreground tabular-nums">
                    Решение от {formatDate(request.paidWorkSummary.decidedAt)}
                  </p>
                ) : null}
                <p className="text-xs text-muted-foreground">
                  Суммы и документы по работам арендатору в карточке не показываются.
                </p>
              </CardContent>
            </Card>
          ) : null}

          {!request.premise && request.externalAddress ? (
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Объект</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="font-medium">{request.externalAddress}</p>
                {request.externalAddressNote ? (
                  <p className="mt-1 text-sm text-muted-foreground">{request.externalAddressNote}</p>
                ) : null}
              </CardContent>
            </Card>
          ) : null}

          {request.premise && (
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Объект</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="font-medium">{request.premise.title}</p>
                <p className="mt-1 text-sm text-muted-foreground">{request.premise.address}</p>
              </CardContent>
            </Card>
          )}

          {permissions.canCancel ? (
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Действия</CardTitle>
              </CardHeader>
              <CardContent>
                <CancelRequest<RequestDetail> requestId={request.id} onCancelled={(updated) => setRequest(updated)} />
              </CardContent>
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  )
}
