import { History } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { cn } from '@/lib/utils'

// История статусов заявки (ТЗ 3.1.4, сценарий 2) из RequestEvent: только смены статуса, без
// внутренних записей. Формирует и фильтрует сервер (lib/requests/card.ts), здесь только вид:
// вертикальный таймлайн, точка и линия, текущий шаг выделен.
export type RequestHistoryEntry = {
  id: string
  at: string
  label: string
  statusLabel: string | null
  reason: string | null
}

const formatTime = (value: string) =>
  new Date(value).toLocaleString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })

export function RequestHistory({ createdAt, items }: { createdAt: string; items: RequestHistoryEntry[] }) {
  const steps = [
    { id: 'created', at: createdAt, label: 'Заявка создана', statusLabel: null as string | null, reason: null as string | null },
    ...items,
  ]
  const current = steps.length - 1

  return (
    <Card data-testid="request-history">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg">
          <History className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          История
        </CardTitle>
      </CardHeader>
      <CardContent>
        <ol className="flex flex-col text-sm">
          {steps.map((step, index) => {
            const last = index === current
            return (
              <li
                key={step.id}
                aria-current={last ? 'step' : undefined}
                className="relative min-w-0 pb-5 pl-8 last:pb-0"
                data-testid={step.id === 'created' ? undefined : 'request-history-item'}
              >
                {!last ? <span aria-hidden="true" className="absolute -bottom-1 left-[7.5px] top-6 w-px bg-border" /> : null}
                <span
                  aria-hidden="true"
                  className={cn(
                    'absolute left-0 top-1 size-4 rounded-full border-2',
                    last ? 'border-primary bg-primary ring-4 ring-primary/15' : 'border-primary/60 bg-card',
                  )}
                />
                <p className={cn('break-words text-base', last ? 'font-semibold' : 'font-medium')}>
                  {step.label}
                  {step.statusLabel ? <span className="font-normal text-muted-foreground"> · {step.statusLabel}</span> : null}
                </p>
                {step.reason ? <p className="mt-0.5 whitespace-pre-line break-words text-muted-foreground">Причина: {step.reason}</p> : null}
                <time dateTime={step.at} className="mt-0.5 block text-xs tabular-nums text-muted-foreground">
                  {formatTime(step.at)}
                </time>
              </li>
            )
          })}
        </ol>
      </CardContent>
    </Card>
  )
}
