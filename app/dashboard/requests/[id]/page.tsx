'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { ArrowLeft, Clock, AlertTriangle, User } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Separator } from '@/components/ui/separator'
import { getRequestCategoryLabel } from '@/lib/labels'
import { requestStatusView } from '@/lib/requests/status-view'
import { RequestCommentFeed } from '@/components/dashboard/request-comment-feed'
import { AttachmentUpload } from '@/components/requests/attachment-upload'
import { CancelRequest } from '@/components/requests/cancel-request'
import { RequestAttachments, type RequestAttachmentItem } from '@/components/requests/request-attachments'
import { RequestHistory, type RequestHistoryEntry } from '@/components/requests/request-history'
import { RequestResult, type RequestResultView } from '@/components/requests/request-result'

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
}

const priorityConfig = {
  high: { label: 'Высокий', color: 'bg-destructive/10 text-destructive' },
  medium: { label: 'Средний', color: 'bg-info/10 text-info' },
  low: { label: 'Низкий', color: 'bg-muted text-muted-foreground' },
}

export default function RequestDetailPage() {
  const params = useParams<{ id: string }>()
  const requestId = params.id
  const [request, setRequest] = useState<RequestDetail | null>(null)
  const [comment, setComment] = useState('')
  const [isSending, setIsSending] = useState(false)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState('')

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
    return <div className="py-16 text-center text-muted-foreground">Загрузка...</div>
  }

  if (!request) {
    return (
      <div className="flex flex-col items-center justify-center py-16">
        <p className="text-muted-foreground">{error || 'Заявка не найдена'}</p>
        <Button variant="outline" className="mt-4" asChild>
          <Link href="/dashboard/requests">Вернуться к заявкам</Link>
        </Button>
      </div>
    )
  }

  const status = requestStatusView(request.status)
  const isOverdue = new Date(request.slaDeadline) < new Date() && !status.closed
  const permissions = request.permissions ?? { canCancel: false, canRate: false }

  return (
    <div className="space-y-6">
      <div>
        <Link
          href="/dashboard/requests"
          className="inline-flex items-center text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="mr-2 h-4 w-4" />
          Вернуться к заявкам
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
                <div className="min-w-0">
                  <CardTitle className="text-xl break-words">{request.subject}</CardTitle>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {[request.premise?.title || request.externalAddress, getRequestCategoryLabel(request.category)]
                      .filter(Boolean)
                      .join(' • ')}
                  </p>
                </div>
                <Badge className={`${status.className} border`} data-testid="request-status">
                  {status.label}
                </Badge>
              </div>
            </CardHeader>
            <CardContent>
              <p className="whitespace-pre-line text-muted-foreground leading-relaxed">
                {request.description}
              </p>

              <RequestAttachments attachments={request.attachments} />
              {!status.closed ? (
                <AttachmentUpload
                  requestId={request.id}
                  onUploaded={(attachment) =>
                    setRequest((prev) => (prev ? { ...prev, attachments: [...prev.attachments, attachment] } : prev))
                  }
                />
              ) : null}
            </CardContent>
          </Card>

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
                <span className="text-sm text-muted-foreground">Статус</span>
                <Badge className={status.className}>{status.label}</Badge>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-sm text-muted-foreground">Приоритет</span>
                <Badge className={priorityConfig[request.priority].color}>
                  {priorityConfig[request.priority].label}
                </Badge>
              </div>
              <Separator />
              <div className="flex items-center justify-between">
                <span className="text-sm text-muted-foreground">Создана</span>
                <span className="text-sm">{new Date(request.createdAt).toLocaleDateString('ru-RU')}</span>
              </div>
              {!status.closed ? (
                <div className="flex items-center justify-between">
                  <span className="text-sm text-muted-foreground">Срок выполнения</span>
                  <div className={`flex items-center gap-1 text-sm ${isOverdue ? 'text-red-600' : ''}`}>
                    {isOverdue ? <AlertTriangle className="h-4 w-4" /> : <Clock className="h-4 w-4" />}
                    {new Date(request.slaDeadline).toLocaleDateString('ru-RU')}
                  </div>
                </div>
              ) : null}
              {request.assignedToId && (
                <>
                  <Separator />
                  <div className="space-y-2">
                    <span className="text-sm text-muted-foreground">Исполнитель</span>
                    <div className="flex items-center gap-2">
                      <Avatar className="h-8 w-8">
                        <AvatarFallback>
                          <User className="h-4 w-4" />
                        </AvatarFallback>
                      </Avatar>
                      <span className="text-sm">{request.assignedToName || 'Назначен'}</span>
                    </div>
                  </div>
                </>
              )}
            </CardContent>
          </Card>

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
