'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { ArrowLeft, Clock, AlertTriangle, Paperclip, Star, User } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Separator } from '@/components/ui/separator'
import { getRequestCategoryLabel } from '@/lib/labels'
import { RequestCommentFeed } from '@/components/dashboard/request-comment-feed'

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
  subject: string
  description: string
  category: string
  priority: 'high' | 'medium' | 'low'
  status: 'new' | 'in_progress' | 'done' | 'clarification' | 'rejected'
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
  attachments: { id: string; fileUrl: string; fileName: string }[]
}

const statusConfig = {
  new: { label: 'Новая', color: 'bg-info/10 text-info border-info/20' },
  in_progress: { label: 'В работе', color: 'bg-warning/10 text-warning border-warning/20' },
  done: { label: 'Выполнена', color: 'bg-success/10 text-success border-success/20' },
  clarification: { label: 'Уточнение', color: 'bg-brass/10 text-brass border-brass/20' },
  rejected: { label: 'Отклонена', color: 'bg-destructive/10 text-destructive border-destructive/20' },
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
  const [lightbox, setLightbox] = useState<string | null>(null)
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

  const isOverdue =
    new Date(request.slaDeadline) < new Date() &&
    !['done', 'rejected'].includes(request.status)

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
                <div>
                  <CardTitle className="text-xl">{request.subject}</CardTitle>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {[request.premise?.title || request.externalAddress, getRequestCategoryLabel(request.category)]
                      .filter(Boolean)
                      .join(' • ')}
                  </p>
                </div>
                <Badge className={`${statusConfig[request.status].color} border`}>
                  {statusConfig[request.status].label}
                </Badge>
              </div>
            </CardHeader>
            <CardContent>
              <p className="whitespace-pre-line text-muted-foreground leading-relaxed">
                {request.description}
              </p>

              {request.attachments.length > 0 && (
                <div className="mt-6">
                  <p className="mb-3 flex items-center gap-2 text-sm font-medium">
                    <Paperclip className="h-4 w-4 text-muted-foreground" />
                    Фотографии ({request.attachments.length})
                  </p>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                    {request.attachments.map((attachment) => (
                      <button
                        type="button"
                        key={attachment.id}
                        className="group relative block aspect-square overflow-hidden rounded-xl border bg-muted"
                        title={attachment.fileName}
                        onClick={() => setLightbox(attachment.fileUrl)}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={attachment.fileUrl}
                          alt={attachment.fileName}
                          className="h-full w-full object-cover transition-transform group-hover:scale-105"
                          loading="lazy"
                        />
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          {request.status === 'done' && (
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Результат</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                <p>
                  Заявка выполнена
                  {request.completedAt ? ` ${new Date(request.completedAt).toLocaleString('ru-RU')}` : ''}.
                </p>
                {request.rating ? (
                  <div className="space-y-1">
                    <p className="flex items-center gap-1" aria-label={`Ваша оценка: ${request.rating} из 5`}>
                      <span className="mr-1 text-muted-foreground">Ваша оценка:</span>
                      {[1, 2, 3, 4, 5].map((value) => (
                        <Star
                          key={value}
                          aria-hidden="true"
                          className={`h-4 w-4 ${value <= (request.rating ?? 0) ? 'fill-primary text-primary' : 'text-muted-foreground'}`}
                        />
                      ))}
                    </p>
                    {request.ratingComment ? (
                      <p className="whitespace-pre-line text-muted-foreground">{request.ratingComment}</p>
                    ) : null}
                  </div>
                ) : (
                  <p className="text-muted-foreground">
                    Оценить выполнение можно по ссылке из письма о завершении заявки.
                  </p>
                )}
              </CardContent>
            </Card>
          )}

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
                <Badge className={statusConfig[request.status].color}>
                  {statusConfig[request.status].label}
                </Badge>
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
              <div className="flex items-center justify-between">
                <span className="text-sm text-muted-foreground">Срок выполнения</span>
                <div className={`flex items-center gap-1 text-sm ${isOverdue ? 'text-red-600' : ''}`}>
                  {isOverdue ? <AlertTriangle className="h-4 w-4" /> : <Clock className="h-4 w-4" />}
                  {new Date(request.slaDeadline).toLocaleDateString('ru-RU')}
                </div>
              </div>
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

          {request.status !== 'done' && request.status !== 'rejected' && (
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Действия</CardTitle>
              </CardHeader>
              <CardContent>
                <Button variant="outline" className="w-full">
                  Отменить заявку
                </Button>
              </CardContent>
            </Card>
          )}
        </div>
      </div>
      {lightbox ? (
        <button type="button" className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={() => setLightbox(null)}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={lightbox} alt="Фото заявки" className="max-h-full max-w-full object-contain" />
        </button>
      ) : null}
    </div>
  )
}
