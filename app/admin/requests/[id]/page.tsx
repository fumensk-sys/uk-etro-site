'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { ArrowLeft, Clock, AlertTriangle, RotateCw, User } from 'lucide-react'
import { toast } from 'sonner'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { StatusBadge, priorityTone, requestStatusKey } from '@/components/ui/status-badge'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import { DeleteEntityButton } from '@/components/admin/delete-entity-button'
import { getRequestCategoryLabel } from '@/lib/labels'
import { getUserInitials } from '@/lib/user-initials'
import { formatRequestDateTime, formatRequestDateTimeShort } from '@/lib/requests/format-time'
import { formatRequestNumber } from '@/lib/requests/number'
import { requestStatusView } from '@/lib/requests/status-view'
import type { RequestMailLinkItem, RequestPaidWorkDocumentItem, RequestPhotoReport } from '@/lib/requests/card'
import { RequestCommentFeed } from '@/components/dashboard/request-comment-feed'
import { AttachmentUpload } from '@/components/requests/attachment-upload'
import { CancelRequest } from '@/components/requests/cancel-request'
import { RequestAttachments, type RequestAttachmentItem } from '@/components/requests/request-attachments'
import { RequestHistory, type RequestHistoryEntry } from '@/components/requests/request-history'
import { RequestPhotoReportCard } from '@/components/requests/request-photo-report'
import { RequestResult, type RequestResultView } from '@/components/requests/request-result'
import { AssignRequestDialog } from '@/components/requests/assign-dialog'

type RequestCommentItem = {
  id: string
  comment: string
  createdAt: string
  userId: string
  userName: string
  userRole?: string | null
}

type RequestDetail = {
  id: string
  number?: number | null
  subject: string
  description: string
  category: string
  priority: 'high' | 'medium' | 'low'
  // Статус в нижнем регистре, включая статусы машины состояний Этапа 2 (lib/requests/status-view.ts)
  status: string
  createdAt: string
  slaDeadline: string
  authorName?: string | null
  assignedToId: string | null
  assignedToName: string | null
  premise: {
    title: string
    address: string
  } | null
  externalAddress?: string
  externalAddressNote?: string
  comments: RequestCommentItem[]
  attachments: RequestAttachmentItem[]
  photoReport?: RequestPhotoReport | null
  paidWorkDocuments?: RequestPaidWorkDocumentItem[]
  mailLinks?: RequestMailLinkItem[]
  rating: number | null
  ratingComment: string | null
  history?: RequestHistoryEntry[]
  result?: RequestResultView | null
  permissions?: {
    canCancel: boolean
    canRate: boolean
    canManagePaidWork?: boolean
    canUploadAttachment?: boolean
    canViewMail?: boolean
  }
  paidWork?: { status: string; label: string; awaitingDecision: boolean } | null
}

const priorityConfig = {
  high: { label: 'Высокий' },
  medium: { label: 'Средний' },
  low: { label: 'Низкий' },
}

function AdminRequestCardSkeleton() {
  return (
    <div className="space-y-6" role="status" aria-busy="true" aria-label="Загрузка карточки заявки">
      <Skeleton variant="shimmer" className="h-9 w-36 rounded-lg" />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Skeleton variant="shimmer" className="h-44 rounded-xl" />
          <Skeleton variant="shimmer" className="h-52 rounded-xl" />
          <Skeleton variant="shimmer" className="h-60 rounded-xl" />
          <Skeleton variant="shimmer" className="h-64 rounded-xl" />
        </div>
        <div className="space-y-6">
          <Skeleton variant="shimmer" className="h-72 rounded-xl" />
          <Skeleton variant="shimmer" className="h-32 rounded-xl" />
        </div>
      </div>
    </div>
  )
}

export default function RequestDetailPage() {
  const params = useParams<{ id: string }>()
  const requestId = params.id
  const [request, setRequest] = useState<RequestDetail | null>(null)
  const [role, setRole] = useState('')
  const [comment, setComment] = useState('')
  const [isSending, setIsSending] = useState(false)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState('')
  const [notFound, setNotFound] = useState(false)
  const [assignOpen, setAssignOpen] = useState(false)

  const fetchRequest = useCallback(
    async (options: { silent?: boolean } = {}) => {
      if (!requestId) return
      try {
        if (!options.silent) {
          setIsLoading(true)
          setError('')
          setNotFound(false)
        }
        const response = await fetch(`/api/requests/${requestId}`, { cache: 'no-store' })
        const data = (await response.json().catch(() => ({}))) as { request?: RequestDetail; error?: string }

        if (!response.ok || !data.request) {
          if (!options.silent) {
            setNotFound(response.status === 404 || response.status === 403)
            setError(data.error || 'Не удалось загрузить заявку')
          }
          return
        }

        setRequest(data.request)
      } catch {
        if (!options.silent) {
          setError('Не удалось загрузить заявку. Проверьте соединение.')
        }
      } finally {
        if (!options.silent) setIsLoading(false)
      }
    },
    [requestId],
  )

  useEffect(() => {
    let cancelled = false
    void (async () => {
      if (!requestId || cancelled) return
      await fetchRequest()
    })()
    return () => {
      cancelled = true
    }
  }, [fetchRequest, requestId])

  useEffect(() => {
    let active = true
    void (async () => {
      try {
        const response = await fetch('/api/users/me', { cache: 'no-store' })
        if (!response.ok) return
        const data = (await response.json()) as { user?: { role?: string }; role?: string }
        if (active) setRole(data.user?.role ?? data.role ?? '')
      } catch {
        // роль не критична: кнопка удаления просто не показывается
      }
    })()
    return () => {
      active = false
    }
  }, [])

  const handleSendComment = async () => {
    if (!comment.trim()) return

    try {
      setIsSending(true)
      setError('')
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
          : prev,
      )
      setComment('')
      toast.success('Комментарий добавлен')
    } catch {
      setError('Не удалось добавить комментарий')
    } finally {
      setIsSending(false)
    }
  }

  if (isLoading) {
    return <AdminRequestCardSkeleton />
  }

  if (!request) {
    return (
      <div className="flex flex-col items-center justify-center gap-4 py-16 text-center" role="alert">
        <p className="text-muted-foreground">{error || 'Заявка не найдена'}</p>
        <div className="flex flex-wrap justify-center gap-3">
          {!notFound ? (
            <Button variant="outline" size="lg" onClick={() => void fetchRequest()}>
              <RotateCw className="size-4" aria-hidden="true" /> Повторить
            </Button>
          ) : null}
          <Button variant="outline" size="lg" asChild>
            <Link href="/admin/requests">К канбану</Link>
          </Button>
        </div>
      </div>
    )
  }

  const status = requestStatusView(request.status)
  const isOverdue = new Date(request.slaDeadline) < new Date() && !status.closed
  const canUpload = Boolean(request.permissions?.canUploadAttachment)

  return (
    <div className="space-y-6">
      <div>
        <Link
          href="/admin/requests"
          className="inline-flex min-h-11 items-center text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="mr-2 h-4 w-4" aria-hidden="true" />
          К канбану
        </Link>
      </div>

      {error && (
        <div className="rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-sm text-destructive" role="alert">
          {error}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="min-w-0 space-y-6 lg:col-span-2">
          <Card>
            <CardHeader>
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-muted-foreground" data-testid="request-number">
                    Заявка <span className="font-mono tabular-nums">{formatRequestNumber(request.number, request.id)}</span>
                  </p>
                  <h1
                    data-slot="card-title"
                    className="mt-1 break-words [overflow-wrap:anywhere] text-xl font-semibold leading-snug text-foreground sm:text-2xl"
                  >
                    {request.subject}
                  </h1>
                  <p className="mt-1 break-words text-sm text-muted-foreground">
                    {[request.premise?.title || request.externalAddress, getRequestCategoryLabel(request.category)]
                      .filter(Boolean)
                      .join(' • ')}
                  </p>
                </div>
                <StatusBadge status={requestStatusKey(request.status)} className="shrink-0 self-start" data-testid="request-status">
                  {status.label}
                </StatusBadge>
              </div>
            </CardHeader>
            <CardContent>
              <p className="whitespace-pre-line break-words text-base leading-relaxed text-foreground/90">
                {request.description}
              </p>
            </CardContent>
          </Card>

          <RequestAttachments
            asCard
            showMetadata
            attachments={request.attachments}
            paidWorkDocuments={request.paidWorkDocuments}
            mailLinks={request.mailLinks}
            emptyMessage="К заявке пока не прикреплены файлы или документы."
            uploadSlot={
              canUpload ? (
                <AttachmentUpload
                  requestId={request.id}
                  existingCount={request.attachments.length}
                  onUploaded={(attachment) => {
                    setRequest((prev) =>
                      prev ? { ...prev, attachments: [...prev.attachments, attachment] } : prev,
                    )
                    toast.success('Файл добавлен')
                    void fetchRequest({ silent: true })
                  }}
                />
              ) : null
            }
          />

          {request.photoReport ? <RequestPhotoReportCard report={request.photoReport} /> : null}

          {request.result ? (
            <RequestResult<RequestDetail>
              requestId={request.id}
              result={request.result}
              rating={request.rating}
              ratingComment={request.ratingComment}
              canRate={false}
              ratingHint="Арендатор ещё не оценил выполнение."
              onRated={(updated) => setRequest(updated)}
            />
          ) : null}

          <RequestHistory title="История действий" createdAt={request.createdAt} items={request.history ?? []} />

          <RequestCommentFeed
            comments={request.comments}
            value={comment}
            sending={isSending}
            onChange={setComment}
            onSubmit={() => void handleSendComment()}
          />
        </div>

        <div className="min-w-0 space-y-6">
          <Card>
            <CardHeader>
              <h2 data-slot="card-title" className="text-lg font-semibold leading-snug">Информация</h2>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm text-muted-foreground">Статус</span>
                <StatusBadge status={requestStatusKey(request.status)}>{status.label}</StatusBadge>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm text-muted-foreground">Приоритет</span>
                <StatusBadge tone={priorityTone(request.priority)}>
                  {priorityConfig[request.priority].label}
                </StatusBadge>
              </div>
              <Separator />
              {request.authorName ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm text-muted-foreground">Автор</span>
                  <span className="text-right text-sm font-medium text-foreground">{request.authorName}</span>
                </div>
              ) : null}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm text-muted-foreground">Создана</span>
                <time dateTime={request.createdAt} className="text-sm tabular-nums text-foreground">
                  {formatRequestDateTime(request.createdAt)}
                </time>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm text-muted-foreground">Срок выполнения</span>
                <div className={`flex items-center gap-1.5 text-sm tabular-nums ${isOverdue ? 'font-medium text-destructive' : 'text-foreground'}`}>
                  {isOverdue ? <AlertTriangle className="size-4 shrink-0" aria-hidden="true" /> : <Clock className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
                  <time dateTime={request.slaDeadline}>{formatRequestDateTimeShort(request.slaDeadline)}</time>
                </div>
              </div>
              <Separator />
              <div className="space-y-2">
                <span className="text-sm text-muted-foreground">Исполнитель</span>
                <div className="flex items-center gap-2">
                  <Avatar className="h-8 w-8">
                    <AvatarFallback className="text-xs">
                      {request.assignedToName ? getUserInitials(request.assignedToName) : <User className="h-4 w-4" aria-hidden="true" />}
                    </AvatarFallback>
                  </Avatar>
                  <span className="min-w-0 break-words text-sm font-medium text-foreground" data-testid="request-assignee">
                    {request.assignedToId ? request.assignedToName || 'Назначен' : 'Не назначен'}
                  </span>
                </div>
                {role === 'ADMIN' || role === 'DEPT_HEAD' ? (
                  <Button variant="outline" size="lg" className="w-full" onClick={() => setAssignOpen(true)}>
                    Назначить / срок
                  </Button>
                ) : null}
              </div>
            </CardContent>
          </Card>

          <AssignRequestDialog<RequestDetail>
            requestId={request.id}
            assignedToId={request.assignedToId}
            slaDeadline={request.slaDeadline}
            open={assignOpen}
            onOpenChange={setAssignOpen}
            onSaved={(updated) => {
              setRequest(updated)
              toast.success('Исполнитель и срок обновлены')
            }}
          />

          {request.premise ? (
            <Card>
              <CardHeader>
                <h2 data-slot="card-title" className="text-lg font-semibold leading-snug">Объект</h2>
              </CardHeader>
              <CardContent>
                <p className="break-words font-medium">{request.premise.title}</p>
                <p className="mt-1 break-words text-sm text-muted-foreground">{request.premise.address}</p>
              </CardContent>
            </Card>
          ) : request.externalAddress ? (
            <Card>
              <CardHeader>
                <h2 data-slot="card-title" className="text-lg font-semibold leading-snug">Объект</h2>
              </CardHeader>
              <CardContent>
                <p className="break-words font-medium">{request.externalAddress}</p>
                {request.externalAddressNote ? (
                  <p className="mt-1 break-words text-sm text-muted-foreground">{request.externalAddressNote}</p>
                ) : null}
              </CardContent>
            </Card>
          ) : null}

          {request.paidWork ? (
            <Card data-testid="request-paid-work">
              <CardHeader>
                <h2 data-slot="card-title" className="text-lg font-semibold leading-snug">Платные работы</h2>
              </CardHeader>
              <CardContent className="space-y-3">
                <p className={`text-sm ${request.paidWork.awaitingDecision ? 'font-medium text-foreground' : 'text-muted-foreground'}`}>
                  {request.paidWork.label}
                </p>
                <Button variant="outline" size="lg" className="h-auto min-h-11 w-full whitespace-normal py-2.5 text-center leading-snug" asChild>
                  <Link href={`/admin/paid-works?request=${encodeURIComponent(request.id)}`}>
                    {request.paidWork.awaitingDecision ? 'Принять решение' : 'Открыть в «Платных работах»'}
                  </Link>
                </Button>
              </CardContent>
            </Card>
          ) : null}

          {role === 'ADMIN' ? (
            <Card>
              <CardHeader>
                <h2 data-slot="card-title" className="text-lg font-semibold leading-snug">Удаление</h2>
              </CardHeader>
              <CardContent className="space-y-3">
                <p className="text-sm text-muted-foreground">
                  Полное удаление тестовой или ошибочной заявки: комментарии, вложения, фото и история будут удалены.
                </p>
                <DeleteEntityButton
                  endpoint={`/api/requests/${request.id}`}
                  entityLabel={`Заявка «${request.subject}»`}
                  triggerLabel="Удалить заявку"
                  redirectTo="/admin/requests"
                  data-testid="request-delete"
                  className="w-full text-destructive"
                />
              </CardContent>
            </Card>
          ) : null}

          {request.permissions?.canCancel ? (
            <Card>
              <CardHeader>
                <h2 data-slot="card-title" className="text-lg font-semibold leading-snug">Действия</h2>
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
