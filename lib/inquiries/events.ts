import type { LeadSourceValue } from "./labels"

/**
 * События обращений для уведомлений сотрудникам (ТЗ 3.1.3, 3.3). Получатели и
 * каналы определяет модуль уведомлений чата 4; модуль обращений сообщает только
 * факт. До его PR событие пишется в журнал модуля.
 */
export type InquiryDomainEvent = {
  type: "inquiry.created"
  inquiryId: string
  number: number
  source: LeadSourceValue
  departmentId: string | null
  assigneeId: string | null
  occurredAt: string
}

export function inquiryCreatedEvent(inquiry: {
  id: string
  number: number
  source: LeadSourceValue
  departmentId: string | null
  assigneeId: string | null
  createdAt: Date
}): InquiryDomainEvent {
  return {
    type: "inquiry.created",
    inquiryId: inquiry.id,
    number: inquiry.number,
    source: inquiry.source,
    departmentId: inquiry.departmentId,
    assigneeId: inquiry.assigneeId,
    occurredAt: inquiry.createdAt.toISOString(),
  }
}
