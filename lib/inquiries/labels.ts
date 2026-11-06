/**
 * Подписи и нормализация обращений ТЗ 3.1.3.
 *
 * Обращение хранится в модели Lead. Значение PROCESSED осталось от Этапа 1
 * (лид переведён в задачу или отмечен обработанным) и читается как «В обработке».
 * Данные со статусом PROCESSED не переписываются: так прежний релиз остаётся
 * совместимым с базой, пока новые статусы не начали записываться.
 */

export const LEAD_STATUS_VALUES = ["NEW", "PROCESSED", "IN_PROGRESS", "PROPOSAL", "AGREED", "CLOSED"] as const
export type LeadStatusValue = (typeof LEAD_STATUS_VALUES)[number]

export const INQUIRY_STATUSES = ["NEW", "IN_PROGRESS", "PROPOSAL", "AGREED", "CLOSED"] as const
export type InquiryStatus = (typeof INQUIRY_STATUSES)[number]

export const INQUIRY_STATUS_LABELS: Record<InquiryStatus, string> = {
  NEW: "Новое",
  IN_PROGRESS: "В обработке",
  PROPOSAL: "Предложение / согласование",
  AGREED: "Согласовано",
  CLOSED: "Отказ / закрыто",
}

export function normalizeInquiryStatus(status: LeadStatusValue): InquiryStatus {
  return status === "PROCESSED" ? "IN_PROGRESS" : status
}

/** Значения в базе, которые соответствуют статусу обращения (для фильтров списка). */
export function storedStatusesFor(status: InquiryStatus): LeadStatusValue[] {
  return status === "IN_PROGRESS" ? ["IN_PROGRESS", "PROCESSED"] : [status]
}

export const LEAD_SOURCES = ["LEASE", "SERVICE", "CONTACT", "EMAIL", "PHONE"] as const
export type LeadSourceValue = (typeof LEAD_SOURCES)[number]

export const LEAD_SOURCE_LABELS: Record<LeadSourceValue, string> = {
  LEASE: "Заявка на аренду",
  SERVICE: "Витрина услуг",
  CONTACT: "Форма обратной связи",
  EMAIL: "Электронная почта",
  PHONE: "Телефон",
}

export const SERVICE_CATEGORIES = ["CLEANING", "SECURITY", "INTERNET", "ENGINEERING", "OTHER"] as const
export type ServiceCategoryValue = (typeof SERVICE_CATEGORIES)[number]

export const SERVICE_CATEGORY_LABELS: Record<ServiceCategoryValue, string> = {
  CLEANING: "Уборка",
  SECURITY: "Охрана",
  INTERNET: "Интернет и связь",
  ENGINEERING: "Инженерное обслуживание",
  OTHER: "Другая услуга",
}

export const SERVICE_SCOPES = ["TERRITORY", "EXTERNAL"] as const
export type ServiceScopeValue = (typeof SERVICE_SCOPES)[number]

export const SERVICE_SCOPE_LABELS: Record<ServiceScopeValue, string> = {
  TERRITORY: "На территории УК",
  EXTERNAL: "За пределами территории",
}

export const LEAD_EVENT_TYPES = [
  "CREATED",
  "ROUTED",
  "STATUS_CHANGED",
  "ASSIGNED",
  "COMMENT",
  "ATTACHMENT_ADDED",
  "CONFIRMATION",
  "LINKED",
] as const
export type LeadEventTypeValue = (typeof LEAD_EVENT_TYPES)[number]

export const LEAD_EVENT_LABELS: Record<LeadEventTypeValue, string> = {
  CREATED: "Обращение зарегистрировано",
  ROUTED: "Направлено ответственному",
  STATUS_CHANGED: "Статус изменён",
  ASSIGNED: "Назначен ответственный",
  COMMENT: "Комментарий",
  ATTACHMENT_ADDED: "Добавлено вложение",
  CONFIRMATION: "Подтверждение заявителю",
  LINKED: "Связано с документом или заявкой",
}

export function formatInquiryNumber(number: number): string {
  return `№ ${number}`
}

/** Подпись Этапа 1 для экрана /admin/leads: «Новая» и «Обработано» остаются прежними. */
export function legacyLeadStatusLabel(status: LeadStatusValue): string {
  if (status === "NEW") return "Новая"
  if (status === "PROCESSED") return "Обработано"
  return INQUIRY_STATUS_LABELS[status]
}

export function isLeadStatus(value: unknown): value is LeadStatusValue {
  return typeof value === "string" && (LEAD_STATUS_VALUES as readonly string[]).includes(value)
}
