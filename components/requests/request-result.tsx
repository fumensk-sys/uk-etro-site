'use client'

import { useState } from 'react'
import { Star } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'

// Результат выполненной заявки (ТЗ 3.2.5 и 3.1.4): приёмка на объекте, комментарий исполнителя
// и оценка автора. Автор оценивает один раз прямо в кабинете (POST /api/requests/[id]/rating).
export type RequestResultView = {
  completedAt: string | null
  acceptanceLabel: string | null
  acceptedByName: string | null
  acceptedAt: string | null
  acceptanceReason: string | null
  comment: string | null
}

function Stars({ value }: { value: number }) {
  return (
    <span className="inline-flex items-center gap-1" aria-hidden="true">
      {[1, 2, 3, 4, 5].map((item) => (
        <Star key={item} className={`h-4 w-4 ${item <= value ? 'fill-primary text-primary' : 'text-muted-foreground'}`} />
      ))}
    </span>
  )
}

function RatingForm<T>({ requestId, onRated }: { requestId: string; onRated: (request: T) => void }) {
  const [rating, setRating] = useState(0)
  const [comment, setComment] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')

  const submit = async () => {
    if (rating < 1) {
      setError('Выберите оценку от 1 до 5.')
      return
    }
    setSending(true)
    setError('')
    try {
      const response = await fetch(`/api/requests/${requestId}/rating`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rating, comment }),
      })
      const data = (await response.json().catch(() => ({}))) as { request?: T; error?: string }
      if (!response.ok || !data.request) {
        setError(data.error || 'Не удалось сохранить оценку.')
        return
      }
      onRated(data.request)
    } catch {
      setError('Не удалось сохранить оценку.')
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="space-y-3" data-testid="request-rating-form">
      <p className="font-medium">Оцените выполнение</p>
      <div className="flex gap-1" role="radiogroup" aria-label="Оценка">
        {[1, 2, 3, 4, 5].map((value) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={rating === value}
            aria-label={`${value} из 5`}
            className="rounded p-1 hover:bg-muted"
            onClick={() => setRating(value)}
            data-testid="request-rating-star"
          >
            <Star className={`h-6 w-6 ${value <= rating ? 'fill-primary text-primary' : 'text-muted-foreground'}`} />
          </button>
        ))}
      </div>
      <div className="space-y-1">
        <Label htmlFor="request-rating-comment">Комментарий к оценке</Label>
        <Textarea
          id="request-rating-comment"
          value={comment}
          maxLength={2000}
          onChange={(event) => setComment(event.target.value)}
          placeholder="Что понравилось или что можно улучшить"
        />
      </div>
      {error ? <p className="text-sm text-destructive" role="alert">{error}</p> : null}
      <Button type="button" onClick={() => void submit()} disabled={sending} data-testid="request-rating-submit">
        {sending ? 'Сохранение…' : 'Оценить'}
      </Button>
    </div>
  )
}

export function RequestResult<T>({
  requestId,
  result,
  rating,
  ratingComment,
  canRate,
  ratingHint,
  onRated,
}: {
  requestId: string
  result: RequestResultView
  rating: number | null
  ratingComment: string | null
  canRate: boolean
  /** Подсказка, когда оценки ещё нет и поставить её открывший не может. Без неё блок оценки скрыт. */
  ratingHint?: string
  onRated: (request: T) => void
}) {
  return (
    <Card data-testid="request-result">
      <CardHeader>
        <CardTitle className="text-lg">Результат</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <p>
          Заявка выполнена
          {result.completedAt ? ` ${new Date(result.completedAt).toLocaleString('ru-RU')}` : ''}.
        </p>
        {result.comment ? <p className="whitespace-pre-line">{result.comment}</p> : null}
        {result.acceptanceLabel ? (
          <div className="rounded-lg border px-3 py-2" data-testid="request-acceptance">
            <p>
              {result.acceptanceLabel}
              {result.acceptedByName ? `: ${result.acceptedByName}` : ''}
              {result.acceptedAt ? `, ${new Date(result.acceptedAt).toLocaleString('ru-RU')}` : ''}.
            </p>
            {result.acceptanceReason ? (
              <p className="mt-1 whitespace-pre-line text-muted-foreground">Причина: {result.acceptanceReason}</p>
            ) : null}
          </div>
        ) : null}
        {rating ? (
          <div className="space-y-1" data-testid="request-rating">
            <p className="flex items-center gap-1" aria-label={`Оценка: ${rating} из 5`}>
              <span className="mr-1 text-muted-foreground">Оценка:</span>
              <Stars value={rating} />
            </p>
            {ratingComment ? <p className="whitespace-pre-line text-muted-foreground">{ratingComment}</p> : null}
          </div>
        ) : canRate ? (
          <RatingForm<T> requestId={requestId} onRated={onRated} />
        ) : ratingHint ? (
          <p className="text-muted-foreground">{ratingHint}</p>
        ) : null}
      </CardContent>
    </Card>
  )
}
