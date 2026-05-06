'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { ArrowLeft, Clock, AlertTriangle, Paperclip, Send, User } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Textarea } from '@/components/ui/textarea'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Separator } from '@/components/ui/separator'

type RequestCommentItem = {
  id: string
  comment: string
  createdAt: string
  userId: string
  userName: string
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
  comments: RequestCommentItem[]
}

const statusConfig = {
  new: { label: 'Новая', color: 'bg-blue-500/10 text-blue-600 border-blue-500/20' },
  in_progress: { label: 'В работе', color: 'bg-yellow-500/10 text-yellow-600 border-yellow-500/20' },
  done: { label: 'Выполнена', color: 'bg-green-500/10 text-green-600 border-green-500/20' },
  clarification: { label: 'Уточнение', color: 'bg-orange-500/10 text-orange-600 border-orange-500/20' },
  rejected: { label: 'Отклонена', color: 'bg-red-500/10 text-red-600 border-red-500/20' },
}

const priorityConfig = {
  high: { label: 'Высокий', color: 'bg-red-500/10 text-red-600' },
  medium: { label: 'Средний', color: 'bg-yellow-500/10 text-yellow-600' },
  low: { label: 'Низкий', color: 'bg-gray-500/10 text-gray-600' },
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
                    {request.premise?.title} • {request.category}
                  </p>
                </div>
                <Badge className={`${statusConfig[request.status].color} border`}>
                  {statusConfig[request.status].label}
                </Badge>
              </div>
            </CardHeader>
            <CardContent>
              <p className="text-muted-foreground leading-relaxed">{request.description}</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Комментарии</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-4">
                {request.comments.map((item) => (
                  <div key={item.id} className="flex gap-3">
                    <Avatar className="h-9 w-9">
                      <AvatarFallback>
                        {item.userName
                          .split(' ')
                          .map((part) => part[0])
                          .join('')
                          .slice(0, 2)}
                      </AvatarFallback>
                    </Avatar>
                    <div className="flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-sm">{item.userName}</span>
                        <span className="text-xs text-muted-foreground">
                          {new Date(item.createdAt).toLocaleString('ru-RU', {
                            day: 'numeric',
                            month: 'short',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>
                      <p className="mt-1 text-sm text-muted-foreground">{item.comment}</p>
                    </div>
                  </div>
                ))}

                {request.comments.length === 0 && (
                  <p className="text-sm text-muted-foreground text-center py-4">
                    Комментариев пока нет
                  </p>
                )}
              </div>

              <Separator />

              <div className="space-y-3">
                <Textarea
                  placeholder="Напишите комментарий..."
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  rows={3}
                />
                <div className="flex items-center justify-between">
                  <Button variant="outline" size="sm">
                    <Paperclip className="mr-2 h-4 w-4" />
                    Прикрепить файл
                  </Button>
                  <Button size="sm" onClick={handleSendComment} disabled={!comment.trim() || isSending}>
                    <Send className="mr-2 h-4 w-4" />
                    {isSending ? 'Отправка...' : 'Отправить'}
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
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
    </div>
  )
}
