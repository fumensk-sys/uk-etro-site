'use client'

import { useRef, useState, type KeyboardEvent } from 'react'
import { CircleCheck, RotateCw, Star } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'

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

const formatTime = (value: string) =>
  new Date(value).toLocaleString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })

const RATING_WORDS = ['', 'Плохо', 'Не очень', 'Нормально', 'Хорошо', 'Отлично']

function Stars({ value }: { value: number }) {
  return (
    <span className="inline-flex items-center gap-0.5" aria-hidden="true">
      {[1, 2, 3, 4, 5].map((item) => (
        <Star key={item} className={cn('size-5', item <= value ? 'fill-primary text-primary' : 'text-muted-foreground/60')} />
      ))}
    </span>
  )
}

function RatingForm<T>({ requestId, onRated }: { requestId: string; onRated: (request: T) => void }) {
  const [rating, setRating] = useState(0)
  const [comment, setComment] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const stars = useRef<Array<HTMLButtonElement | null>>([])

  const choose = (value: number) => {
    setRating(value)
    setError('')
  }

  // Стрелки двигают выбор внутри группы, как у нативных radio.
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, value: number) => {
    const step = event.key === 'ArrowRight' || event.key === 'ArrowUp' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? -1 : 0
    if (step === 0) return
    event.preventDefault()
    const next = Math.min(5, Math.max(1, value + step))
    choose(next)
    stars.current[next - 1]?.focus()
  }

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
      setError('Не удалось сохранить оценку: нет связи. Проверьте соединение и повторите.')
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="space-y-4 rounded-xl border bg-background-secondary/60 p-4" data-testid="request-rating-form">
      <div>
        <p className="font-medium">Оцените выполнение</p>
        <p className="text-sm text-muted-foreground">Оценку можно поставить один раз, её увидит руководитель.</p>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex gap-1" role="radiogroup" aria-label="Оценка">
          {[1, 2, 3, 4, 5].map((value) => (
            <button
              key={value}
              ref={(node) => {
                stars.current[value - 1] = node
              }}
              type="button"
              role="radio"
              aria-checked={rating === value}
              aria-label={`${value} из 5`}
              tabIndex={rating === value || (rating === 0 && value === 1) ? 0 : -1}
              disabled={sending}
              className="flex size-11 items-center justify-center rounded-lg outline-none transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50"
              onClick={() => choose(value)}
              onKeyDown={(event) => onKeyDown(event, value)}
              data-testid="request-rating-star"
            >
              <Star className={cn('size-7', value <= rating ? 'fill-primary text-primary' : 'text-muted-foreground/70')} />
            </button>
          ))}
        </div>
        <p className="text-sm font-medium tabular-nums" aria-live="polite">
          {rating > 0 ? `${rating} из 5 · ${RATING_WORDS[rating]}` : 'Оценка не выбрана'}
        </p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="request-rating-comment">Комментарий к оценке</Label>
        <Textarea
          id="request-rating-comment"
          className="min-h-24 text-base md:text-sm"
          value={comment}
          maxLength={2000}
          disabled={sending}
          onChange={(event) => setComment(event.target.value)}
          placeholder="Что понравилось или что можно улучшить"
        />
      </div>
      {error ? (
        <p className="rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
      <Button type="button" size="lg" className="w-full sm:w-auto" onClick={() => void submit()} disabled={sending} data-testid="request-rating-submit">
        {sending ? 'Сохранение…' : error ? (<><RotateCw /> Повторить</>) : 'Оценить'}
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
    <Card data-testid="request-result" className="border-l-4 border-l-success">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg">
          <CircleCheck className="size-5 text-success" aria-hidden="true" />
          Результат работ
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <p>
          Заявка выполнена
          {result.completedAt ? <> <time dateTime={result.completedAt} className="tabular-nums">{formatTime(result.completedAt)}</time></> : ''}.
        </p>
        {result.comment ? (
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Комментарий исполнителя</p>
            <p className="mt-1 whitespace-pre-line break-words text-base">{result.comment}</p>
          </div>
        ) : null}
        {result.acceptanceLabel ? (
          <div className="rounded-xl border bg-card px-3 py-2" data-testid="request-acceptance">
            <p>
              {result.acceptanceLabel}
              {result.acceptedByName ? `: ${result.acceptedByName}` : ''}
              {result.acceptedAt ? <>, <time dateTime={result.acceptedAt} className="tabular-nums">{formatTime(result.acceptedAt)}</time></> : ''}.
            </p>
            {result.acceptanceReason ? (
              <p className="mt-1 whitespace-pre-line text-muted-foreground">Причина: {result.acceptanceReason}</p>
            ) : null}
          </div>
        ) : null}
        {rating ? (
          <div className="space-y-1" data-testid="request-rating">
            <p className="flex flex-wrap items-center gap-2" aria-label={`Оценка: ${rating} из 5`}>
              <span className="text-muted-foreground">Ваша оценка:</span>
              <Stars value={rating} />
              <span className="font-medium tabular-nums">{rating} из 5</span>
            </p>
            {ratingComment ? <p className="whitespace-pre-line break-words text-muted-foreground">{ratingComment}</p> : null}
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
