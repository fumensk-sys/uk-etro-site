import { History } from 'lucide-react'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { StatusBadge, requestStatusKey } from '@/components/ui/status-badge'
import { formatRequestDateTime } from '@/lib/requests/format-time'
import type { CardPerson, RequestHistoryDetail } from '@/lib/requests/card'
import { cn } from '@/lib/utils'

// История действий и статусов заявки (ТЗ 3.1.4, 3.2.2) из RequestEvent.
// Формирует и фильтрует сервер (lib/requests/card.ts), здесь только представление:
// вертикальный таймлайн, статус-бейдж, автор с ролью, точное время (Asia/Novosibirsk) и детали.
export type RequestHistoryEntry = {
  id: string
  at: string
  action?: string
  label: string
  status?: string | null
  statusLabel: string | null
  reason: string | null
  actor?: CardPerson | null
  details?: RequestHistoryDetail[]
}

const CREATE_ACTIONS = new Set(['create', 'CREATE', 'recurrence_created'])

export function RequestHistory({
  createdAt,
  items,
  title = 'История',
}: {
  createdAt: string
  items: RequestHistoryEntry[]
  title?: string
}) {
  const hasCreateStep = items.some((item) => item.id === 'created' || (item.action ? CREATE_ACTIONS.has(item.action) : false))
  const steps: RequestHistoryEntry[] = hasCreateStep
    ? items
    : [
        {
          id: 'created',
          at: createdAt,
          action: 'create',
          label: 'Заявка создана',
          status: 'new',
          statusLabel: null,
          reason: null,
          actor: null,
          details: [],
        },
        ...items,
      ]
  const current = steps.length - 1

  return (
    <Card data-testid="request-history">
      <CardHeader>
        <h2 data-slot="card-title" className="flex items-center gap-2 text-lg font-semibold leading-snug">
          <History className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          {title}
        </h2>
      </CardHeader>
      <CardContent>
        <ol className="flex flex-col text-sm">
          {steps.map((step, index) => {
            const last = index === current
            const hasDetails = Boolean(step.reason) || Boolean(step.details && step.details.length > 0)
            const isSyntheticCreate = step.id === 'created' && !hasCreateStep
            return (
              <li
                key={step.id}
                aria-current={last ? 'step' : undefined}
                className="relative min-w-0 pb-5 pl-8 last:pb-0"
                data-testid={isSyntheticCreate ? undefined : 'request-history-item'}
                data-action={step.action}
              >
                {!last ? <span aria-hidden="true" className="absolute -bottom-1 left-[7.5px] top-6 w-px bg-border" /> : null}
                <span
                  aria-hidden="true"
                  className={cn(
                    'absolute left-0 top-1.5 size-4 rounded-full border-2',
                    last ? 'border-primary bg-primary ring-4 ring-primary/15' : 'border-primary/60 bg-card',
                  )}
                />
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  <p className={cn('break-words text-base leading-snug text-foreground', last ? 'font-semibold' : 'font-medium')}>
                    {step.label}
                  </p>
                  {step.statusLabel && step.status ? (
                    <StatusBadge status={requestStatusKey(step.status)} className="text-xs">
                      {step.statusLabel}
                    </StatusBadge>
                  ) : step.statusLabel ? (
                    <span className="text-sm text-muted-foreground">· {step.statusLabel}</span>
                  ) : null}
                </div>

                <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-sm text-foreground/80">
                  {step.actor ? (
                    <>
                      <span className="font-medium text-foreground">
                        {step.actor.name}
                        {step.actor.roleLabel ? (
                          <span className="font-normal text-muted-foreground"> ({step.actor.roleLabel})</span>
                        ) : null}
                      </span>
                      <span aria-hidden="true" className="text-muted-foreground">·</span>
                    </>
                  ) : null}
                  <time dateTime={step.at} className="tabular-nums text-foreground/80">
                    {formatRequestDateTime(step.at)}
                  </time>
                </p>

                {hasDetails ? (
                  <div className="mt-2 space-y-1 rounded-lg border border-border/70 bg-background-secondary/60 px-3 py-2 text-sm">
                    {step.details?.map((detail, detailIndex) => (
                      <p key={`${detail.label}-${detailIndex}`} className="break-words leading-snug text-foreground/90">
                        <span className="font-medium text-foreground">{detail.label}:</span>{' '}
                        <span className="whitespace-pre-line tabular-nums">{detail.value}</span>
                      </p>
                    ))}
                    {step.reason ? (
                      <p className="break-words leading-snug text-foreground/90">
                        <span className="font-medium text-foreground">Причина:</span>{' '}
                        <span className="whitespace-pre-line">{step.reason}</span>
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </li>
            )
          })}
        </ol>
      </CardContent>
    </Card>
  )
}
