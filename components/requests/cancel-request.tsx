'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'

// Отмена заявки с причиной (машина состояний, контракт платформы, раздел 7). Кнопку показываем,
// только если сервер разрешил действие (permissions.canCancel); права ещё раз проверяет transition().
export function CancelRequest<T>({ requestId, onCancelled }: { requestId: string; onCancelled: (request: T) => void }) {
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  // Один ключ на попытку отмены: повтор после обрыва связи не создаёт второе событие.
  const [key] = useState(() => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : String(Date.now())))

  const submit = async () => {
    if (reason.trim().length < 3) {
      setError('Укажите причину отмены (не короче 3 символов).')
      return
    }
    setSending(true)
    setError('')
    try {
      const response = await fetch(`/api/requests/${requestId}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
        body: JSON.stringify({ reason: reason.trim() }),
      })
      const data = (await response.json().catch(() => ({}))) as { request?: T; error?: string }
      if (!response.ok || !data.request) {
        setError(data.error || 'Не удалось отменить заявку.')
        return
      }
      onCancelled(data.request)
    } catch {
      setError('Не удалось отменить заявку.')
    } finally {
      setSending(false)
    }
  }

  if (!open) {
    return (
      <Button variant="outline" size="lg" className="w-full" onClick={() => setOpen(true)} data-testid="request-cancel">
        Отменить заявку
      </Button>
    )
  }

  return (
    <div className="space-y-3" data-testid="request-cancel-form">
      <div className="space-y-1">
        <Label htmlFor="request-cancel-reason">Причина отмены</Label>
        <Textarea
          id="request-cancel-reason"
          value={reason}
          maxLength={2000}
          className="min-h-24 text-base md:text-sm"
          onChange={(event) => setReason(event.target.value)}
          placeholder="Например: проблема решилась сама"
        />
      </div>
      {error ? <p className="text-sm text-destructive" role="alert">{error}</p> : null}
      <div className="flex flex-wrap gap-2">
        <Button variant="destructive" size="lg" onClick={() => void submit()} disabled={sending} data-testid="request-cancel-confirm">
          {sending ? 'Отмена…' : 'Подтвердить отмену'}
        </Button>
        <Button variant="ghost" size="lg" onClick={() => setOpen(false)} disabled={sending}>
          Не отменять
        </Button>
      </div>
    </div>
  )
}
