import type { RequestStatus } from "@prisma/client"
import { logger } from "@/lib/logger"

// Доменные события для уведомлений (контракт платформы, раздел 9). transition() вызывает
// publishDomainEvent после фиксации транзакции. До PR чата 4 это заглушка: событие пишется в лог.
// Чат 4 подключает notify() одной строкой: setDomainEventHandler(notify).

export type RequestEventType =
  | "request.created"
  | "request.assigned"
  | "request.reassigned"
  | "request.accepted"
  | "request.started"
  | "request.approvalRequested"
  | "request.approved"
  | "request.approvalDeclined"
  | "request.paused"
  | "request.resumed"
  | "request.completed"
  | "request.returned"
  | "request.cancelled"
  | "request.rejected"
  | "request.reopened"

export type Acceptance = "ACCEPTED" | "ABSENT" | "REFUSED"

export type RequestDomainEvent = {
  type: RequestEventType
  requestId: string
  actorId: string | null
  fromStatus: RequestStatus | null
  toStatus: RequestStatus | null
  assigneeId: string | null
  previousAssigneeId: string | null
  departmentId: string | null
  occurredAt: string
  // только request.completed
  acceptance?: Acceptance
  acceptanceReason?: string | null
}

export type DomainEvent = RequestDomainEvent

type Handler = (event: DomainEvent) => Promise<void> | void

const log = logger.child({ module: "events" })
let handler: Handler = (event) => {
  log.info("Доменное событие", { type: event.type, requestId: event.requestId, toStatus: event.toStatus })
}

export function setDomainEventHandler(next: Handler): Handler {
  const previous = handler
  handler = next
  return previous
}

// Ошибка получателя не откатывает переход: изменение уже зафиксировано.
export async function publishDomainEvent(event: DomainEvent): Promise<void> {
  try {
    await handler(event)
  } catch (error) {
    log.error("Ошибка обработчика доменного события", { type: event.type, requestId: event.requestId, error: error instanceof Error ? error : String(error) })
  }
}
