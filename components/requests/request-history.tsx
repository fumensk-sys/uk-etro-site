import { History } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'

// История статусов заявки (ТЗ 3.1.4, сценарий 2) из RequestEvent: только смены статуса, без
// внутренних записей. Формирует сервер (lib/requests/card.ts).
export type RequestHistoryEntry = {
  id: string
  at: string
  label: string
  statusLabel: string | null
  reason: string | null
}

export function RequestHistory({ createdAt, items }: { createdAt: string; items: RequestHistoryEntry[] }) {
  return (
    <Card data-testid="request-history">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg">
          <History className="h-4 w-4 text-muted-foreground" />
          История
        </CardTitle>
      </CardHeader>
      <CardContent>
        <ol className="space-y-3 text-sm">
          <li className="flex flex-col gap-0.5">
            <span className="text-muted-foreground">{new Date(createdAt).toLocaleString('ru-RU')}</span>
            <span>Заявка создана</span>
          </li>
          {items.map((item) => (
            <li key={item.id} className="flex flex-col gap-0.5" data-testid="request-history-item">
              <span className="text-muted-foreground">{new Date(item.at).toLocaleString('ru-RU')}</span>
              <span>
                {item.label}
                {item.statusLabel ? <span className="text-muted-foreground"> · {item.statusLabel}</span> : null}
              </span>
              {item.reason ? <span className="whitespace-pre-line text-muted-foreground">Причина: {item.reason}</span> : null}
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  )
}
