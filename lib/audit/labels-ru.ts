import { getContractStatusLabel, getPaidWorkStatusLabel, getRequestStatusLabel } from "@/lib/labels"
import { ROLE_LABELS, type ProductionRole } from "@/lib/role-policy"

// Журнал действий (/admin/audit) по-русски: названия событий, объектов, полей и значений.

export const AUDIT_ACTION_LABELS: Record<string, string> = {
  "user.create": "Создан пользователь",
  "user.roleChange": "Смена роли",
  "user.departmentChange": "Перевод в подразделение",
  "user.activate": "Пользователь активирован",
  "user.deactivate": "Пользователь деактивирован",
  "user.update": "Изменены данные пользователя",
  "department.create": "Подразделение создано",
  "department.update": "Подразделение изменено",
  "department.activate": "Подразделение активировано",
  "department.deactivate": "Подразделение деактивировано",
  "request.assign": "Назначен исполнитель",
  "request.accept": "Заявка принята исполнителем",
  "request.start": "Работы начаты",
  "request.submit_for_approval": "Передано на согласование",
  "request.approve": "Согласование получено",
  "request.decline_approval": "В согласовании отказано",
  "request.pause": "Заявка приостановлена",
  "request.resume": "Работы возобновлены",
  "request.complete": "Работы завершены",
  "request.return_for_rework": "Возвращено на доработку",
  "request.cancel": "Заявка отменена",
  "request.reject": "Заявка отклонена",
  "request.reopen": "Заявка открыта заново",
  "request.delete": "Заявка удалена",
  "request.legacyStatus": "Изменён статус заявки",
  "request.recurrence": "Создана повторная задача",
  "request.subtask.create": "Создана подзадача",
  "request.participant.add": "Добавлен участник задачи",
  "request.participant.remove": "Удалён участник задачи",
  "request.dependency.add": "Добавлена зависимость этапа",
  "request.dependency.remove": "Удалена зависимость этапа",
  "request.playbook.apply": "Применён типовой сценарий этапов",
  "paid_work.require": "Платные работы: требуется согласование",
  "paid_work.include": "Платные работы: входят в договор",
  "paid_work.terms": "Платные работы: изменены сумма и условия",
  "paid_work.approve": "Платные работы согласованы",
  "paid_work.record_payment": "Отмечена оплата",
  "paid_work.permit_before_payment": "Разрешено начать до оплаты",
  "paid_work.decline": "Платные работы отклонены",
  "paid_work.comment": "Комментарий к платным работам",
  "lead.delete": "Обращение удалено",
  "mailMessage.delete": "Письмо удалено",
  "mail.link": "Письмо связано с объектом",
  "mail.unlink": "Связь письма снята",
  "mail.triage": "Письмо разобрано",
  "mail.publish": "Письмо опубликовано арендатору",
  "mail.unpublish": "Публикация письма отозвана",
  "mail.autolink.domain": "Автопривязка письма по домену отправителя",
  "mail.autolink.backfill": "Привязка ранее полученных писем по домену",
  "emailOutbox.retry": "Повторная отправка письма",
  "meter.create": "Создан прибор учёта",
  "meter.update": "Изменён прибор учёта",
  "meter.sharesChange": "Изменены доли прибора учёта",
  "meterReading.submit": "Переданы показания",
  "meterReading.correct": "Исправлены показания",
  "meterEvent.create": "Событие по прибору учёта",
  "meterEvent.cancel": "Событие по прибору отменено",
  "chargeRun.create": "Создан расчёт начислений",
  "chargeRun.confirm": "Начисления подтверждены",
  "tariff.create": "Создан тариф",
  "tariff.correct": "Тариф исправлен",
  "notificationRule.update": "Изменено правило уведомлений",
  "notificationRule.reset": "Правило уведомлений сброшено",
  "siteSetting.update": "Изменена настройка",
  "premise.availabilityChange": "Изменена доступность помещения",
  "premise.tenantChange": "Изменён арендатор помещения",
  "tenantDocument.create": "Загружен документ арендатора",
  "premise.readinessConfirm": "Готовность помещения подтверждена",
  "premise.readinessRevoke": "Готовность помещения отозвана",
  "premise.autoOpen": "Помещение открыто автоматически",
  "premise.autoOpenBlocked": "Автоматическое открытие помещения заблокировано",
  "routingRule.create": "Создано правило распределения",
  "routingRule.update": "Изменено правило распределения",
  "routingRule.delete": "Удалено правило распределения",
  "serviceOffer.create": "Создана услуга",
  "workType.create": "Создан вид работ",
  "file.download": "Скачан файл",
  "edo.draft.send": "Отправлен черновик документа в СБИС",
  "edo.document.link": "Изменена привязка документа ЭДО",
  "edo.sync.run": "Запущена синхронизация ЭДО СБИС",
  "edo.attachment.download": "Открыто вложение ЭДО",
}

const INQUIRY_ACTIONS: Record<string, string> = {
  assign: "Обращение: назначен исполнитель",
  status: "Обращение: изменён статус",
  note: "Обращение: добавлена заметка",
}

export function auditActionLabel(action: string): string {
  if (AUDIT_ACTION_LABELS[action]) return AUDIT_ACTION_LABELS[action]
  if (action.startsWith("inquiry.")) return INQUIRY_ACTIONS[action.slice("inquiry.".length)] ?? "Действие с обращением"
  return "Служебное действие"
}

export const AUDIT_ENTITY_LABELS: Record<string, string> = {
  User: "Пользователь",
  Department: "Подразделение",
  Request: "Заявка",
  Lead: "Обращение",
  Meter: "Прибор учёта",
  Premise: "Помещение",
  MailMessage: "Письмо",
  Counterparty: "Контрагент",
  SiteSetting: "Настройка протокола",
  Tariff: "Тариф",
  ChargeRun: "Расчёт начислений",
  EdoDocument: "Документ ЭДО",
  TenantDocument: "Документ арендатора",
}

export const AUDIT_FIELD_LABELS: Record<string, string> = {
  role: "Роль",
  departmentId: "Подразделение",
  isActive: "Активен",
  name: "Название",
  kind: "Тип",
  email: "Почта",
  headId: "Руководитель",
  deputyId: "Замещающий",
  status: "Статус",
  paidWorkStatus: "Статус платных работ",
  basis: "Основание",
  conditions: "Условия",
  amount: "Сумма",
  paidAmount: "Оплаченная сумма",
  paidAt: "Дата оплаты",
  permitReason: "Основание разрешения до оплаты",
  declineReason: "Причина отказа",
  assigneeId: "Исполнитель",
  assignedToId: "Исполнитель",
  slaDeadline: "Срок выполнения",
  reason: "Причина",
  domain: "Домен",
  counterpartyId: "Контрагент",
  excludeUkStaff: "Исключать адреса сотрудников УК",
  linkedCount: "Привязано писем",
}

export function auditFieldLabel(key: string): string {
  return AUDIT_FIELD_LABELS[key] ?? key
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/
const dateFormat = new Intl.DateTimeFormat("ru-RU", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Novosibirsk" })

export function formatAuditDate(value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? String(value) : dateFormat.format(date)
}

/** Значение поля: даты — по-русски (Новосибирск), да/нет, роли и статусы — словами. */
export function formatAuditValue(key: string, value: unknown): string {
  if (value === null || value === undefined || value === "") return "—"
  if (typeof value === "boolean") return value ? "Да" : "Нет"
  if (typeof value === "string") {
    if (ISO_DATE.test(value)) return formatAuditDate(value)
    if (key === "role" && value in ROLE_LABELS) return ROLE_LABELS[value as ProductionRole]
    if (key === "paidWorkStatus") return getPaidWorkStatusLabel(value)
    if (key === "status") return getRequestStatusLabel(value) !== value ? getRequestStatusLabel(value) : getContractStatusLabel(value)
    return value
  }
  if (typeof value === "object") return Object.entries(value as Record<string, unknown>).map(([k, v]) => `${auditFieldLabel(k)}: ${formatAuditValue(k, v)}`).join("; ")
  return String(value)
}
