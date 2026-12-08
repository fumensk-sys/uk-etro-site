'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { ArrowLeft, Clock, AlertTriangle, User } from 'lucide-react'
import { toast } from 'sonner'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { StatusBadge, priorityTone, requestStatusKey } from '@/components/ui/status-badge'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Separator } from '@/components/ui/separator'
import { DeleteEntityButton } from '@/components/admin/delete-entity-button'
import { getRequestCategoryLabel } from '@/lib/labels'
import { getUserInitials } from '@/lib/user-initials'
import { formatRequestNumber } from '@/lib/requests/number'
import { requestStatusView } from '@/lib/requests/status-view'
import { RequestCommentFeed } from '@/components/dashboard/request-comment-feed'
import { CancelRequest } from '@/components/requests/cancel-request'
import { RequestAttachments, type RequestAttachmentItem } from '@/components/requests/request-attachments'
import { RequestHistory, type RequestHistoryEntry } from '@/components/requests/request-history'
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
  assignedToId: string | null
  assignedToName: string | null
  premise: {
    title: string
    address: string
  } | null
  externalAddress?: string
  comments: RequestCommentItem[]
  attachments: RequestAttachmentItem[]
  rating: number | null
  ratingComment: string | null
  history?: RequestHistoryEntry[]
  result?: RequestResultView | null
  permissions?: { canCancel: boolean; canRate: boolean; canManagePaidWork?: boolean }
  paidWork?: { status: string; label: string; awaitingDecision: boolean } | null
}

const priorityConfig = {
  high: { label: 'Высокий', color: 'bg-destructive/10 text-destructive' },
  medium: { label: 'Средний', color: 'bg-info/10 text-info' },
  low: { label: 'Низкий', color: 'bg-muted text-muted-foreground' },
}

export default function RequestDetailPage() {
  const params = useParams<{ id: string }>()
  const router = useRouter()
  const requestId = params.id
  const [request, setRequest] = useState<RequestDetail | null>(null)
  const [role, setRole] = useState('')
  const [comment, setComment] = useState('')
  const [isSending, setIsSending] = useState(false)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState('')
  const [assignOpen, setAssignOpen] = useState(false)

  useEffect(() => {
    const loadRequest = async () => {
      try {
        setIsLoading(true)
        setError('')
        const response = await fetch(`/api/requests/${requestId}`, { cache: 'no-store' })
        const data = await response.json()

        if (!response.ok) {
          setError(data.error || 'Не удалось загрузить заявку')
          return
        }

        setRequest(data.request)
      } catch {
        setError('Не удалось загрузить заявку')
      } finally {
        setIsLoading(false)
      }
    }

    if (requestId) {
      loadRequest()
    }
  }, [requestId])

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
      toast.success('Комментарий добавлен')
    } catch {
      setError('Не удалось добавить комментарий')
    } finally {
      setIsSending(false)
    }
  }

  if (isLoading) {
    return <div className="py-16 text-center text-muted-foreground">Загрузка...</div>
  }

  if (!request) {
    return (
      <div className="flex flex-col items-center justify-center py-16">
        <p className="text-muted-foreground">{error || 'Заявка не найдена'}</p>
        <Button variant="outline" className="mt-4" asChild>
          <Link href="/admin/requests">К канбану</Link>
        </Button>
      </div>
    )
  }

  const status = requestStatusView(request.status)
  const isOverdue = new Date(request.slaDeadline) < new Date() && !status.closed

  return (
    <div className="space-y-6">
      <div>
        <Link
          href="/admin/requests"
          className="inline-flex items-center text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="mr-2 h-4 w-4" />
          К канбану
        </Link>
      </div>

      {error && (
        <div className="rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          {error}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2 space-y-6">
          <Card>
            <CardHeader>
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <p className="text-sm text-muted-foreground" data-testid="request-number">
                    Заявка <span className="font-mono tabular-nums">{formatRequestNumber(request.number, request.id)}</span>
                  </p>
                  <CardTitle className="mt-1 text-xl">{request.subject}</CardTitle>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {[request.premise?.title || request.externalAddress, getRequestCategoryLabel(request.category)]
                      .filter(Boolean)
                      .join(' • ')}
                  </p>
                </div>
                <StatusBadge status={requestStatusKey(request.status)} data-testid="request-status">
                  {status.label}
                </StatusBadge>
              </div>
            </CardHeader>
            <CardContent>
              <p className="whitespace-pre-line text-muted-foreground leading-relaxed">
                {request.description}
              </p>

              <RequestAttachments attachments={request.attachments} />
            </CardContent>
          </Card>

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
              <div className="flex items-center justify-between">
                <span className="text-sm text-muted-foreground">Статус</span>
                <StatusBadge status={requestStatusKey(request.status)}>{status.label}</StatusBadge>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-sm text-muted-foreground">Приоритет</span>
                <StatusBadge tone={priorityTone(request.priority)}>
                  {priorityConfig[request.priority].label}
                </StatusBadge>
              </div>
              <Separator />
              <div className="flex items-center justify-between">
                <span className="text-sm text-muted-foreground">Создана</span>
                <span className="text-sm">{new Date(request.createdAt).toLocaleDateString('ru-RU')}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-sm text-muted-foreground">Срок выполнения</span>
                <div className={`flex items-center gap-1 text-sm ${isOverdue ? 'text-red-600' : ''}`}>
                  {isOverdue ? <AlertTriangle className="h-4 w-4" /> : <Clock className="h-4 w-4" />}
                  {new Date(request.slaDeadline).toLocaleDateString('ru-RU')}
                </div>
              </div>
              <Separator />
              <div className="space-y-2">
                <span className="text-sm text-muted-foreground">Исполнитель</span>
                <div className="flex items-center gap-2">
                  <Avatar className="h-8 w-8">
                    <AvatarFallback className="text-xs">
                      {request.assignedToName ? getUserInitials(request.assignedToName) : <User className="h-4 w-4" />}
                    </AvatarFallback>
                  </Avatar>
                  <span className="text-sm" data-testid="request-assignee">
                    {request.assignedToId ? request.assignedToName || 'Назначен' : 'Не назначен'}
                  </span>
                </div>
                {role === 'ADMIN' || role === 'DEPT_HEAD' ? (
                  <Button variant="outline" className="w-full" onClick={() => setAssignOpen(true)}>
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

          {request.paidWork ? (
            <Card data-testid="request-paid-work">
              <CardHeader>
                <CardTitle className="text-lg">Платные работы</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <p className={`text-sm ${request.paidWork.awaitingDecision ? 'font-medium' : 'text-muted-foreground'}`}>
                  {request.paidWork.label}
                </p>
                <Button variant="outline" className="w-full" asChild>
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
                <CardTitle className="text-lg">Удаление</CardTitle>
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
