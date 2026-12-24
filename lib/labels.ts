/**
 * Единый словарь человекочитаемых подписей для enum-значений из БД и моков.
 * Ключи нормализуются к UPPER_CASE, поэтому работают и "in_progress", и "IN_PROGRESS".
 * Цветовые классы подобраны с контрастом ≥ 4.5:1 на светлом фоне.
 */

const requestCategoryLabels: Record<string, string> = {
  PLUMBING: "Сантехника",
  ELECTRICAL: "Электрика",
  CLEANING: "Клининг",
  CONSTRUCTION: "Строительные работы",
  OTHER: "Прочее",
  SECURITY: "Охрана",
  VENTILATION: "Вентиляция",
  GENERAL: "Общие вопросы",
  DOCUMENTS: "Документы",
  // Категории плановых (служебных) задач
  INSPECTION: "Обход объекта",
  MAINTENANCE: "Регламентное ТО",
}

// Категории, доступные администратору при создании плановой задачи
export const tenantHelpdeskCategories = ["ELECTRICAL", "PLUMBING", "CLEANING", "OTHER"] as const

export const plannedTaskCategories = [
  "INSPECTION",
  "MAINTENANCE",
  "PLUMBING",
  "ELECTRICAL",
  "CONSTRUCTION",
  "CLEANING",
  "SECURITY",
  "VENTILATION",
  "GENERAL",
] as const

export const adminRequestFilterCategories = [
  "PLUMBING",
  "ELECTRICAL",
  "CONSTRUCTION",
  "VENTILATION",
  "CLEANING",
  "SECURITY",
  "INSPECTION",
  "MAINTENANCE",
  "GENERAL",
  "DOCUMENTS",
  "OTHER",
] as const

const requestStatusLabels: Record<string, string> = {
  NEW: "Новая",
  ASSIGNED: "Назначена",
  IN_PROGRESS: "В работе",
  CLARIFICATION: "Уточнение",
  DONE: "Завершена",
  REJECTED: "Отклонена",
  CANCELLED: "Отменена",
  // 3.2.2 машина состояний (чат 1)
  ACCEPTED: "Принята исполнителем",
  ON_APPROVAL: "На согласовании",
  PAUSED: "Приостановлена",
  RETURNED: "Возвращена на доработку",
}

const requestStatusClasses: Record<string, string> = {
  NEW: "bg-info/10 text-info border-info/20",
  ASSIGNED: "bg-info/10 text-info border-info/20",
  IN_PROGRESS: "bg-warning/10 text-warning border-warning/20",
  CLARIFICATION: "bg-warning/10 text-warning border-warning/20",
  DONE: "bg-success/10 text-success border-success/20",
  REJECTED: "bg-muted text-muted-foreground border-border",
  CANCELLED: "bg-muted text-muted-foreground border-border",
  // 3.2.2 машина состояний (чат 1)
  ACCEPTED: "bg-info/10 text-info border-info/20",
  ON_APPROVAL: "bg-warning/10 text-warning border-warning/20",
  PAUSED: "bg-muted text-muted-foreground border-border",
  RETURNED: "bg-destructive/10 text-destructive border-destructive/20",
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
  ARCHIVED: "В архиве",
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

// --- Приборы учёта ---

const meterTypeLabels: Record<string, string> = {
  COLD_WATER: "Холодная вода (ХВС)",
  HOT_WATER: "Горячая вода (ГВС)",
  ELECTRICITY: "Электроэнергия",
  HEATING: "Отопление",
  GAS: "Газ",
  MAKEUP_WATER: "Хим. очищенная вода (подпитка теплосети)",
}

const meterUnits: Record<string, string> = {
  COLD_WATER: "м³",
  HOT_WATER: "м³",
  ELECTRICITY: "кВт·ч",
  HEATING: "Гкал",
  GAS: "м³",
  MAKEUP_WATER: "м³",
}

export const meterTypes = ["COLD_WATER", "HOT_WATER", "ELECTRICITY", "HEATING", "GAS", "MAKEUP_WATER"] as const

export const getMeterTypeLabel = (v?: string | null) => fromMap(meterTypeLabels, v)
export const getMeterUnit = (v?: string | null) => meterUnits[norm(v)] ?? ""

// --- Повторяемость плановых задач ---

const recurrenceLabels: Record<string, string> = {
  NONE: "Разовая",
  WEEKLY: "Еженедельно",
  MONTHLY: "Ежемесячно",
}

export const getRecurrenceLabel = (v?: string | null) => fromMap(recurrenceLabels, v)

// Статусы договоров и платных работ: на экране никаких «ACTIVE» и «APPROVED_PAID».
const paidWorkStatusLabels: Record<string, string> = {
  NOT_REQUIRED: "По договору",
  PENDING: "Требует согласования",
  AWAITING_PAYMENT: "Согласовано, ждём оплату",
  APPROVED_PAID: "Согласовано и оплачено",
  APPROVED_BEFORE_PAYMENT: "Разрешено до оплаты",
  DECLINED: "Отказ",
}

export const getPaidWorkStatusLabel = (v?: string | null) => fromMap(paidWorkStatusLabels, v)