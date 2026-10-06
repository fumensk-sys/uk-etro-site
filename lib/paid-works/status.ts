/**
 * Платные дополнительные работы ТЗ 3.4: что видит исполнитель (контракт с чатом 3,
 * TEAM.md, раздел 6, п. 6).
 *
 * Исполнитель видит решение, дату и условия выполнения, но не суммы и не
 * финансовые вложения (ТЗ 3.4.3). Работы не стартуют без согласования: признак
 * «можно выполнять» ложен, пока согласование не получено или не оплачено.
 */

export const PAID_WORK_STATUSES = [
  "NOT_REQUIRED",
  "PENDING",
  "AWAITING_PAYMENT",
  "APPROVED_PAID",
  "APPROVED_BEFORE_PAYMENT",
  "DECLINED",
] as const

export type PaidWorkStatusValue = (typeof PAID_WORK_STATUSES)[number]

export const PAID_WORK_STATUS_LABELS: Record<PaidWorkStatusValue, string> = {
  NOT_REQUIRED: "По договору",
  PENDING: "Требует согласования",
  AWAITING_PAYMENT: "Согласовано, ждём оплату",
  APPROVED_PAID: "Согласовано и оплачено",
  APPROVED_BEFORE_PAYMENT: "Разрешено до оплаты",
  DECLINED: "Отказ",
}

/** Статусы, при которых исполнитель может выполнять работы. */
const EXECUTABLE: ReadonlySet<PaidWorkStatusValue> = new Set(["NOT_REQUIRED", "APPROVED_PAID", "APPROVED_BEFORE_PAYMENT"])

export function canExecutePaidWork(status: PaidWorkStatusValue): boolean {
  return EXECUTABLE.has(status)
}

export type PaidWorkForAssignee = {
  status: PaidWorkStatusValue
  label: string
  /** Признак «можно выполнять»: false при PENDING, AWAITING_PAYMENT и DECLINED. */
  canExecute: boolean
  /** Работы платные (признак поставлен), независимо от решения. */
  isPaid: boolean
  /** Дата решения: согласования, разрешения до оплаты, отметки оплаты или отказа. */
  decidedAt: string | null
  /** Условия выполнения, которые нужно знать исполнителю. */
  conditions: string
  /** Причина отказа: маршрут завершён (ТЗ 3.4.4). */
  declineReason: string | null
}

/** Поля согласования, которых достаточно для карточки исполнителя; сумм здесь нет. */
export type PaidWorkDecisionSource = {
  conditions: string
  decidedAt: Date | null
  paidAt: Date | null
  declineReason: string | null
}

/**
 * Решение по платным работам для карточки исполнителя. Принимает только
 * нефинансовые поля, поэтому суммы и вложения сюда не попадают даже по ошибке.
 */
export function paidWorkForAssignee(
  status: PaidWorkStatusValue,
  approval: PaidWorkDecisionSource | null,
): PaidWorkForAssignee {
  const decided = approval?.decidedAt ?? approval?.paidAt ?? null
  return {
    status,
    label: PAID_WORK_STATUS_LABELS[status],
    canExecute: canExecutePaidWork(status),
    isPaid: status !== "NOT_REQUIRED",
    decidedAt: status === "PENDING" || !decided ? null : decided.toISOString(),
    conditions: status === "NOT_REQUIRED" ? "" : (approval?.conditions ?? ""),
    declineReason: status === "DECLINED" ? (approval?.declineReason ?? null) : null,
  }
}

/** Prisma select для paidWorkForAssignee: только нефинансовые поля. */
export const PAID_WORK_ASSIGNEE_SELECT = {
  conditions: true,
  decidedAt: true,
  paidAt: true,
  declineReason: true,
} as const
