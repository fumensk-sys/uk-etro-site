import { Mail, MailWarning } from "lucide-react"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"

/**
 * Журнал ошибок почтовой очереди `EmailOutbox` (ТЗ 3.3.6). Серверного API чтения очереди пока нет
 * (в `app/api` есть только служебный контур коннектора `/api/connector/v1/email-outbox/*` для машин),
 * поэтому экран честно сообщает об этом и ничего не имитирует.
 */
export function EmailOutboxLog() {
  return (
    <section aria-labelledby="email-log-title" className="space-y-3">
      <div className="space-y-1">
        <h2 id="email-log-title" className="flex items-center gap-2 text-lg font-semibold">
          <Mail className="size-5 text-primary" aria-hidden="true" />
          Журнал ошибок почтовой очереди
        </h2>
        <p className="text-sm text-muted-foreground">
          Получатель, тема, статус, число попыток, время и причина отказа каждого письма уведомлений.
        </p>
      </div>
      <Empty className="border border-l-4 border-l-border bg-card" data-testid="email-log-unavailable">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <MailWarning aria-hidden="true" />
          </EmptyMedia>
          <EmptyTitle>Журнал будет доступен после доработки сервера</EmptyTitle>
          <EmptyDescription>
            Просмотр очереди писем в кабинете пока не подключён: сервер не отдаёт записи очереди. Письма при этом
            отправляются и повторяются автоматически; уведомления в ленте кабинета работают без почты.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    </section>
  )
}
