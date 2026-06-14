/**
 * Единый словарь человекочитаемых подписей для enum-значений из БД и моков.
 * Ключи нормализуются к UPPER_CASE, поэтому работают и "in_progress", и "IN_PROGRESS".
 * Цветовые классы подобраны с контрастом ≥ 4.5:1 на светлом фоне.
 */

const requestCategoryLabels: Record<string, string> = {
  PLUMBING: "Сантехника",
  ELECTRICAL: "Электрика",
  CLEANING: "Клининг",
  SECURITY: "Охрана",
  VENTILATION: "Вентиляция",
  GENERAL: "Общие вопросы",
  DOCUMENTS: "Документы",
}

const requestStatusLabels: Record<string, string> = {
  NEW: "Новая",
  ASSIGNED: "Назначена",
  IN_PROGRESS: "В работе",
  CLARIFICATION: "Уточнение",
  DONE: "Завершена",
  REJECTED: "Отклонена",
  CANCELLED: "Отменена",
}

const requestStatusClasses: Record<string, string> = {
  NEW: "bg-info/10 text-info border-info/20",
  ASSIGNED: "bg-info/10 text-info border-info/20",
  IN_PROGRESS: "bg-warning/10 text-warning border-warning/20",
  CLARIFICATION: "bg-warning/10 text-warning border-warning/20",
  DONE: "bg-success/10 text-success border-success/20",
  REJECTED: "bg-muted text-muted-foreground border-border",
  CANCELLED: "bg-muted text-muted-foreground border-border",
}

const priorityLabels: Record<string, string> = {
  LOW: "Низкий",
  MEDIUM: "Средний",
  HIGH: "Высокий",
}

const priorityClasses: Record<string, string> = {
  LOW: "bg-muted text-muted-foreground border-border",
  MEDIUM: "bg-info/10 text-info border-info/20",
  HIGH: "bg-destructive/10 text-destructive border-destructive/20",
}

const contractStatusLabels: Record<string, string> = {
  ACTIVE: "Действует",
  PENDING: "На подписании",
  EXPIRED: "Истёк",
  TERMINATED: "Расторгнут",
}

const documentStatusLabels: Record<string, string> = {
  DRAFT: "Черновик",
  SENT: "Отправлен",
  PENDING_SIGNATURE: "Ожидает подписи",
  SIGNED: "Подписан",
  REJECTED: "Отклонён",
  ERROR: "Ошибка",
}

const propertyStatusLabels: Record<string, string> = {
  FREE: "Свободно",
  OCCUPIED: "Занято",
  MAINTENANCE: "На ремонте",
}

function norm(value: string | null | undefined): string {
  return (value ?? "").trim().toUpperCase()
}

function fromMap(map: Record<string, string>, value: string | null | undefined): string {
  return map[norm(value)] ?? value ?? "—"
}

export const getRequestCategoryLabel = (v?: string | null) => fromMap(requestCategoryLabels, v)
export const getRequestStatusLabel = (v?: string | null) => fromMap(requestStatusLabels, v)
export const getPriorityLabel = (v?: string | null) => fromMap(priorityLabels, v)
export const getContractStatusLabel = (v?: string | null) => fromMap(contractStatusLabels, v)
export const getDocumentStatusLabel = (v?: string | null) => fromMap(documentStatusLabels, v)
export const getPropertyStatusLabel = (v?: string | null) => fromMap(propertyStatusLabels, v)

export const getRequestStatusClass = (v?: string | null) =>
  requestStatusClasses[norm(v)] ?? requestStatusClasses.NEW

export const getPriorityClass = (v?: string | null) =>
  priorityClasses[norm(v)] ?? priorityClasses.MEDIUM
