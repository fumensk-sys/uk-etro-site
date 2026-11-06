import type { InquiryStatus } from "./labels"

/**
 * Переходы статусов обращения ТЗ 3.1.3: «Новое» → «В обработке» →
 * «Предложение / согласование» → «Согласовано»; из любого открытого статуса —
 * «Отказ / закрыто» с причиной. Закрытое обращение можно вернуть в работу.
 */
export const INQUIRY_TRANSITIONS: Record<InquiryStatus, readonly InquiryStatus[]> = {
  NEW: ["IN_PROGRESS", "CLOSED"],
  IN_PROGRESS: ["PROPOSAL", "AGREED", "CLOSED"],
  PROPOSAL: ["IN_PROGRESS", "AGREED", "CLOSED"],
  AGREED: ["IN_PROGRESS", "CLOSED"],
  CLOSED: ["IN_PROGRESS"],
}

export function canTransition(from: InquiryStatus, to: InquiryStatus): boolean {
  return INQUIRY_TRANSITIONS[from].includes(to)
}

/** Назначать ответственного могут администратор и руководитель подразделения. */
export function canAssignInquiries(role: string): boolean {
  return role === "ADMIN" || role === "DEPT_HEAD"
}
