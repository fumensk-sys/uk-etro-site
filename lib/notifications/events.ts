/**
 * Перечень событий уведомлений (ТЗ 3.3.2) и их значения по умолчанию.
 *
 * Модули не шлют письма и не ставят таймеры сами: они вызывают
 * `notify(event)` из `lib/notifications` с одним из событий ниже. Получатели,
 * каналы и текст задаются правилом события (`NotificationRule`), а при его
 * отсутствии — значениями `defaults` из этого файла.
 *
 * Имена событий заявки совпадают с `DomainEvent` машины состояний чата 1
 * (`lib/events/publish.ts`), поэтому событие перехода передаётся в `notify()`
 * без преобразования. Лишние поля события игнорируются.
 */
import { z } from "zod"

/** Каналы доставки (ТЗ 3.3.1). Лента (`IN_APP`) есть у каждого уведомления. */
export const NOTIFICATION_CHANNELS = ["IN_APP", "EMAIL", "PUSH"] as const
export type NotificationChannelKey = (typeof NOTIFICATION_CHANNELS)[number]

export const CHANNEL_LABELS: Record<NotificationChannelKey, string> = {
  IN_APP: "Лента в кабинете",
  EMAIL: "Электронная почта",
  PUSH: "Веб-уведомление",
}

/**
 * Получатели по ролям и доступам (ТЗ 3.3.2). Связь с объектом берётся из
 * события и из заявки; ролевые группы — все активные пользователи роли.
 */
export const NOTIFICATION_AUDIENCES = [
  "AUTHOR",
  "ASSIGNEE",
  "PREVIOUS_ASSIGNEE",
  "DEPARTMENT_HEAD",
  "TENANT",
  "RECIPIENTS",
  "ROLE_ADMIN",
  "ROLE_DEPT_HEAD",
  "ROLE_CONTRACT_OFFICER",
  "ROLE_EMPLOYEE",
] as const
export type NotificationAudience = (typeof NOTIFICATION_AUDIENCES)[number]

export const AUDIENCE_LABELS: Record<NotificationAudience, string> = {
  AUTHOR: "Автор заявки",
  ASSIGNEE: "Исполнитель",
  PREVIOUS_ASSIGNEE: "Прежний исполнитель",
  DEPARTMENT_HEAD: "Руководитель подразделения и замещающий",
  TENANT: "Арендатор — владелец документа",
  RECIPIENTS: "Адресаты, указанные модулем",
  ROLE_ADMIN: "Все администраторы",
  ROLE_DEPT_HEAD: "Все руководители подразделений",
  ROLE_CONTRACT_OFFICER: "Договорное подразделение",
  ROLE_EMPLOYEE: "Все сотрудники",
}

const id = z.string().trim().min(1).max(191)
const optionalId = id.nullish()
const text = (max: number) => z.string().trim().max(max)
const dateInput = z
  .union([z.date(), z.string().datetime({ offset: true })])
  .transform((value) => new Date(value))
  .refine((value) => !Number.isNaN(value.getTime()), "Некорректная дата")

const baseFields = {
  /** Кто вызвал событие. По умолчанию себе уведомление не получает. */
  actorId: optionalId,
  occurredAt: dateInput.optional(),
  /**
   * Ключ идемпотентности: повтор с тем же ключом не создаёт второе событие
   * (ТЗ 3.3.3). Для планировщика — `notificationKey(тип, объект, срок)`.
   */
  idempotencyKey: text(300).min(1).optional(),
}

const requestFields = {
  ...baseFields,
  requestId: id,
  /** id строки `RequestEvent`; если ключ не передан, идемпотентность по нему. */
  requestEventId: optionalId,
  fromStatus: text(40).nullish(),
  toStatus: text(40).nullish(),
  assigneeId: optionalId,
  previousAssigneeId: optionalId,
  departmentId: optionalId,
  reason: text(1000).nullish(),
}

function requestEvent<T extends string>(type: T) {
  return z.object({ type: z.literal(type), ...requestFields })
}

/** Приёмка работ при завершении (ТЗ 3.2.5, контракт платформы 1.1, раздел 7). */
export const ACCEPTANCE_VALUES = ["ACCEPTED", "ABSENT", "REFUSED"] as const
export type Acceptance = (typeof ACCEPTANCE_VALUES)[number]

export const ACCEPTANCE_LABELS: Record<Acceptance, string> = {
  ACCEPTED: "работы приняты",
  ABSENT: "принимающего не было на объекте",
  REFUSED: "представитель отказался принять работы",
}

const acceptanceFields = {
  acceptance: z.enum(ACCEPTANCE_VALUES).nullish(),
  acceptedByName: text(200).nullish(),
  acceptanceReason: text(1000).nullish(),
}

export const domainEventSchema = z.discriminatedUnion("type", [
  requestEvent("request.created"),
  requestEvent("request.assigned").extend({ assigneeId: id }),
  requestEvent("request.reassigned").extend({ assigneeId: id }),
  requestEvent("request.accepted"),
  requestEvent("request.started"),
  requestEvent("request.approvalRequested"),
  requestEvent("request.approved"),
  requestEvent("request.approvalDeclined"),
  requestEvent("request.paused"),
  requestEvent("request.resumed"),
  requestEvent("request.completed").extend(acceptanceFields),
  // Производное от request.completed без приёмки: результат — ответственному сотруднику УК (ТЗ 3.2.5).
  requestEvent("request.completedWithoutAcceptance").extend({
    ...acceptanceFields,
    acceptance: z.enum(["ABSENT", "REFUSED"]),
  }),
  requestEvent("request.returned"),
  requestEvent("request.cancelled"),
  requestEvent("request.rejected"),
  requestEvent("request.reopened"),
  requestEvent("request.unblocked"),
  requestEvent("request.allSubtasksDone"),
  requestEvent("request.dependencyAttention"),
  // Планировщик (ТЗ 3.3.3)
  requestEvent("request.deadlineApproaching").extend({ assigneeId: id, dueAt: dateInput }),
  requestEvent("request.overdue").extend({ dueAt: dateInput }),
  requestEvent("request.unaccepted").extend({ assigneeId: id, assignedAt: dateInput }),
  // Перенесено с Этапа 1 (п. 1.4 ДС)
  requestEvent("request.rated").extend({ rating: z.number().int().min(1).max(5) }),
  z.object({
    type: z.literal("document.published"),
    ...baseFields,
    documentId: id,
    documentKind: z.enum(["tenant-document", "contract-document"]),
    tenantId: id,
    title: text(300).min(1),
  }),
  z.object({
    type: z.literal("meters.readingPeriodStarted"),
    ...baseFields,
    /** Период, например `2026-10`. */
    periodKey: text(40).min(1),
    recipientIds: z.array(id).min(1).max(5000),
    endsAt: dateInput.optional(),
  }),
  z.object({
    type: z.literal("lead.created"),
    ...baseFields,
    leadId: id,
  }),
  z.object({
    type: z.literal("connector.stalled"),
    ...baseFields,
    connectorId: text(100).min(1),
    lastSuccessAt: dateInput.optional(),
  }),
  z.object({
    type: z.literal("premise.availabilityReminder"),
    ...baseFields,
    premiseId: id,
    premiseLabel: text(200).min(1),
    reason: z.enum(["not_confirmed", "lease_extended", "publication_forbidden"]),
    readyAt: dateInput.optional(),
  }),
])

/** Событие, которое передаёт модуль (даты — `Date` или ISO-строка). */
export type DomainEvent = z.input<typeof domainEventSchema>
/** Событие после проверки (даты — `Date`). */
export type ParsedDomainEvent = z.output<typeof domainEventSchema>
export type NotificationEventType = ParsedDomainEvent["type"]
export type DomainEventOf<T extends NotificationEventType> = Extract<ParsedDomainEvent, { type: T }>

export type NotificationEntityType =
  | "request"
  | "tenant-document"
  | "contract-document"
  | "meter-period"
  | "lead"
  | "connector"
  | "premise"

export type NotificationEntity = { type: NotificationEntityType; id: string }

export type EventDefaults = {
  enabled: boolean
  audiences: NotificationAudience[]
  channels: NotificationChannelKey[]
  /** Шаблоны: `{{переменная}}`, блок `{{#переменная}}…{{/переменная}}` — только если значение есть. */
  title: string
  body: string
  /** Если получателей нет (нет руководителя подразделения и т. п.) — администраторы. */
  fallbackToAdmins: boolean
}

export type EventDefinition = {
  label: string
  /** Пункт ТЗ, ради которого есть событие. */
  tz: string
  group: "requests" | "deadlines" | "documents" | "meters" | "leads" | "system" | "premises"
  defaults: EventDefaults
  /**
   * Текст внешнего (push) уведомления. Нейтральный: без содержания писем,
   * документов, финансов и персональных подробностей (ТЗ 3.3.4).
   */
  push: string
  /** Переменные шаблона, доступные администратору при правке текста. */
  variables: string[]
}

const ALL: NotificationChannelKey[] = ["IN_APP", "EMAIL", "PUSH"]
const FEED_AND_EMAIL: NotificationChannelKey[] = ["IN_APP", "EMAIL"]
const FEED: NotificationChannelKey[] = ["IN_APP"]

const REQUEST_VARS = ["number", "subject", "premise", "status", "previousStatus", "reason", "dueAt", "assignee"]
const reasonBlock = "{{#reason}} Причина: {{reason}}{{/reason}}"
const numberBlock = "{{#number}} № {{number}}{{/number}}"

function def(
  label: string,
  tz: string,
  group: EventDefinition["group"],
  push: string,
  defaults: Omit<EventDefaults, "enabled" | "fallbackToAdmins"> & Partial<Pick<EventDefaults, "enabled" | "fallbackToAdmins">>,
  variables: string[] = REQUEST_VARS,
): EventDefinition {
  return {
    label,
    tz,
    group,
    push,
    variables,
    defaults: { enabled: true, fallbackToAdmins: false, ...defaults },
  }
}

export const EVENT_DEFINITIONS: Record<NotificationEventType, EventDefinition> = {
  "request.created": def("Новая заявка", "3.3.2", "requests", "Новая заявка", {
    audiences: ["DEPARTMENT_HEAD"],
    channels: ALL,
    title: `Новая заявка${numberBlock}: {{subject}}`,
    body: `{{#premise}}{{premise}}. {{/premise}}Поступила заявка${numberBlock} «{{subject}}».`,
    fallbackToAdmins: true,
  }),
  "request.assigned": def("Заявка назначена исполнителю", "3.3.2", "requests", "Вам назначена заявка", {
    audiences: ["ASSIGNEE"],
    channels: ALL,
    title: `Вам назначена заявка${numberBlock}: {{subject}}`,
    body: "{{#premise}}{{premise}}. {{/premise}}{{#dueAt}}Срок выполнения: {{dueAt}}.{{/dueAt}}",
  }),
  "request.reassigned": def("Заявка переназначена", "3.3.2, 3.2.3", "requests", "Вам передана заявка", {
    audiences: ["ASSIGNEE"],
    channels: ALL,
    title: `Вам передана заявка${numberBlock}: {{subject}}`,
    body: "{{#premise}}{{premise}}. {{/premise}}{{#dueAt}}Срок выполнения: {{dueAt}}.{{/dueAt}}",
  }),
  "request.accepted": def("Исполнитель принял заявку", "3.3.2", "requests", "Заявка принята в работу", {
    audiences: ["AUTHOR"],
    channels: FEED_AND_EMAIL,
    title: `Заявка${numberBlock} принята в работу: {{subject}}`,
    body: `Исполнитель принял заявку${numberBlock} «{{subject}}».`,
  }),
  "request.started": def("Начато выполнение", "3.3.2", "requests", "Начато выполнение заявки", {
    audiences: ["AUTHOR"],
    channels: FEED,
    title: `Начато выполнение заявки${numberBlock}: {{subject}}`,
    body: `Исполнитель приступил к работе по заявке${numberBlock} «{{subject}}».`,
  }),
  "request.approvalRequested": def("Запрос согласования", "3.3.2, 3.4.2", "requests", "Требуется согласование по заявке", {
    audiences: ["ROLE_CONTRACT_OFFICER"],
    channels: ALL,
    title: `Требуется согласование${numberBlock}: {{subject}}`,
    body: `По заявке${numberBlock} «{{subject}}» исполнитель запросил согласование.{{#reason}} Комментарий: {{reason}}{{/reason}}`,
    fallbackToAdmins: true,
  }),
  "request.approved": def("Согласование получено", "3.3.2, 3.4.3", "requests", "Согласование получено", {
    audiences: ["ASSIGNEE"],
    channels: ALL,
    title: `Согласовано${numberBlock}: {{subject}}`,
    body: `Согласование по заявке${numberBlock} «{{subject}}» получено, работу можно продолжать.`,
  }),
  "request.approvalDeclined": def("Отказ в согласовании", "3.3.2, 3.4.4", "requests", "Согласование отклонено", {
    audiences: ["ASSIGNEE", "DEPARTMENT_HEAD"],
    channels: ALL,
    title: `Согласование отклонено${numberBlock}: {{subject}}`,
    body: `По заявке${numberBlock} «{{subject}}» отказано в согласовании дополнительных работ.` + reasonBlock,
  }),
  "request.paused": def("Заявка приостановлена", "3.3.2", "requests", "Заявка приостановлена", {
    audiences: ["AUTHOR"],
    channels: FEED,
    title: `Заявка${numberBlock} приостановлена: {{subject}}`,
    body: `Выполнение заявки${numberBlock} «{{subject}}» приостановлено.` + reasonBlock,
  }),
  "request.resumed": def("Работа возобновлена", "3.3.2", "requests", "Работа по заявке возобновлена", {
    audiences: ["AUTHOR"],
    channels: FEED,
    title: `Работа по заявке${numberBlock} возобновлена: {{subject}}`,
    body: `Выполнение заявки${numberBlock} «{{subject}}» продолжено.`,
  }),
  "request.completed": def("Заявка выполнена", "3.3.2", "requests", "Заявка выполнена", {
    audiences: ["AUTHOR"],
    channels: FEED_AND_EMAIL,
    title: `Заявка${numberBlock} выполнена: {{subject}}`,
    body: `Работы по заявке${numberBlock} «{{subject}}» завершены. Результат и оценка — в карточке заявки.`,
  }),
  "request.completedWithoutAcceptance": def("Работы не приняты на объекте", "3.2.5, 3.3.2", "requests", "Требуется решение по заявке", {
    audiences: ["DEPARTMENT_HEAD"],
    channels: ALL,
    title: `Работы не приняты${numberBlock}: {{subject}}`,
    body: `Заявка${numberBlock} «{{subject}}» завершена без приёмки: {{acceptance}}.` + reasonBlock,
    fallbackToAdmins: true,
  }, [...REQUEST_VARS, "acceptance"]),
  "request.returned": def("Возврат на доработку", "3.3.2", "requests", "Заявка возвращена на доработку", {
    audiences: ["ASSIGNEE"],
    channels: ALL,
    title: `Заявка${numberBlock} возвращена на доработку: {{subject}}`,
    body: `Заявку${numberBlock} «{{subject}}» вернули на доработку.` + reasonBlock,
  }),
  "request.cancelled": def("Заявка отменена", "3.3.2", "requests", "Заявка отменена", {
    audiences: ["AUTHOR", "ASSIGNEE"],
    channels: FEED_AND_EMAIL,
    title: `Заявка${numberBlock} отменена: {{subject}}`,
    body: `Заявка${numberBlock} «{{subject}}» отменена.` + reasonBlock,
  }),
  "request.rejected": def("Заявка отклонена", "3.3.2", "requests", "Заявка отклонена", {
    audiences: ["AUTHOR"],
    channels: FEED_AND_EMAIL,
    title: `Заявка${numberBlock} отклонена: {{subject}}`,
    body: `Заявка${numberBlock} «{{subject}}» отклонена.` + reasonBlock,
  }),
  "request.reopened": def("Заявка открыта повторно", "3.3.2", "requests", "Заявка открыта повторно", {
    audiences: ["DEPARTMENT_HEAD"],
    channels: FEED,
    title: `Заявка${numberBlock} открыта повторно: {{subject}}`,
    body: `Заявка${numberBlock} «{{subject}}» снова ожидает назначения.`,
    fallbackToAdmins: true,
  }),
  "request.unblocked": def("Этап разблокирован", "PR-B", "requests", "Можно начинать работу по этапу", {
    audiences: ["ASSIGNEE"],
    channels: ALL,
    title: `Этап${numberBlock} разблокирован: {{subject}}`,
    body: `Предыдущие этапы завершены — можно начинать работу по задаче${numberBlock} «{{subject}}».`,
  }),
  "request.allSubtasksDone": def("Все этапы заявки выполнены", "PR-B", "requests", "Все этапы заявки выполнены", {
    audiences: ["DEPARTMENT_HEAD"],
    channels: FEED,
    title: `Все этапы выполнены${numberBlock}: {{subject}}`,
    body: `По заявке${numberBlock} «{{subject}}» завершены все активные этапы. Можно закрыть заявку.`,
    fallbackToAdmins: true,
  }),
  "request.dependencyAttention": def("Заблокированный этап требует решения", "PR-B", "requests", "Требуется решение по зависимости этапа", {
    audiences: ["DEPARTMENT_HEAD"],
    channels: FEED_AND_EMAIL,
    title: `Требуется решение по этапу${numberBlock}: {{subject}}`,
    body: `Предыдущий этап отменён или отклонён — проверьте зависимость задачи${numberBlock} «{{subject}}».` + reasonBlock,
    fallbackToAdmins: true,
  }),
  "request.deadlineApproaching": def("Приближение срока", "3.3.2, 3.3.3", "deadlines", "Приближается срок выполнения заявки", {
    audiences: ["ASSIGNEE"],
    channels: ALL,
    title: `Срок заявки${numberBlock} — {{dueAt}}: {{subject}}`,
    body: `{{#premise}}{{premise}}. {{/premise}}До срока выполнения заявки${numberBlock} «{{subject}}» осталось меньше двух часов.`,
  }),
  "request.overdue": def("Просрочка", "3.3.2, 3.3.3", "deadlines", "Заявка просрочена", {
    audiences: ["DEPARTMENT_HEAD"],
    channels: ALL,
    title: `Просрочена заявка${numberBlock}: {{subject}}`,
    body: "Срок выполнения истёк {{dueAt}}.{{#assignee}} Исполнитель: {{assignee}}.{{/assignee}}",
    fallbackToAdmins: true,
  }),
  "request.unaccepted": def("Заявка не принята исполнителем", "3.3.3", "deadlines", "Заявка не принята исполнителем", {
    audiences: ["DEPARTMENT_HEAD"],
    channels: ALL,
    title: `Заявка${numberBlock} не принята исполнителем: {{subject}}`,
    body: `Заявка${numberBlock} назначена {{assignedAt}}{{#assignee}} на исполнителя {{assignee}}{{/assignee}}, но не принята.`,
    fallbackToAdmins: true,
  }, [...REQUEST_VARS, "assignedAt"]),
  "request.rated": def("Оценка заявки", "п. 1.4 ДС", "requests", "Получена оценка заявки", {
    audiences: ["DEPARTMENT_HEAD"],
    channels: FEED_AND_EMAIL,
    title: `Оценка заявки${numberBlock}: {{rating}} из 5`,
    body: `Арендатор оценил выполнение заявки${numberBlock} «{{subject}}».`,
    fallbackToAdmins: true,
  }, [...REQUEST_VARS, "rating"]),
  "document.published": def("Публикация документа", "3.3.2", "documents", "Новый документ в личном кабинете", {
    audiences: ["TENANT"],
    channels: FEED_AND_EMAIL,
    title: "Новый документ: {{documentTitle}}",
    body: "В личном кабинете опубликован документ «{{documentTitle}}».",
  }, ["documentTitle"]),
  "meters.readingPeriodStarted": def("Начало периода передачи показаний", "3.3.2, 3.5.5", "meters", "Начался приём показаний счётчиков", {
    audiences: ["RECIPIENTS"],
    channels: FEED_AND_EMAIL,
    title: "Начался приём показаний счётчиков",
    body: "Передайте показания приборов учёта за {{period}} в личном кабинете.{{#endsAt}} Приём показаний до {{endsAt}}.{{/endsAt}}",
  }, ["period", "endsAt"]),
  "lead.created": def("Обращение с сайта", "п. 1.4 ДС", "leads", "Новое обращение с сайта", {
    audiences: ["ROLE_ADMIN"],
    channels: FEED_AND_EMAIL,
    title: "Новое обращение с сайта",
    body: "Через форму на сайте поступило обращение. Откройте раздел «Заявки на аренду».",
  }, []),
  "connector.stalled": def("Остановка обмена с почтой", "3.6.10", "system", "Требуется внимание администратора", {
    audiences: ["ROLE_ADMIN"],
    channels: FEED_AND_EMAIL,
    title: "Обмен с почтовым сервером остановлен",
    body: "{{#lastSuccessAt}}Последняя успешная обработка: {{lastSuccessAt}}. {{/lastSuccessAt}}Проверьте состояние почтового шлюза.",
  }, ["lastSuccessAt"]),
  "premise.availabilityReminder": def("Решение по доступности помещения", "3.7.3", "premises", "Требуется решение по помещению", {
    audiences: ["ROLE_ADMIN"],
    channels: FEED_AND_EMAIL,
    title: "Требуется решение по помещению {{premiseLabel}}",
    body: "{{reasonLabel}}: автоматическое открытие помещения не выполнено.{{#readyAt}} Плановая дата готовности: {{readyAt}}.{{/readyAt}}",
  }, ["premiseLabel", "reasonLabel", "readyAt"]),
}

export const NOTIFICATION_EVENT_TYPES = Object.keys(EVENT_DEFINITIONS) as NotificationEventType[]

export function isNotificationEventType(value: string): value is NotificationEventType {
  return Object.prototype.hasOwnProperty.call(EVENT_DEFINITIONS, value)
}

/**
 * Дополнительные события, которые порождает событие модуля. Сейчас одно:
 * завершение без приёмки (принимающего нет или он отказался) уходит
 * руководителю и замещающему подразделения, без подразделения — администраторам.
 */
export function derivedEvents(event: ParsedDomainEvent): ParsedDomainEvent[] {
  if (event.type !== "request.completed") return []
  if (event.acceptance !== "ABSENT" && event.acceptance !== "REFUSED") return []
  return [
    {
      ...event,
      type: "request.completedWithoutAcceptance",
      acceptance: event.acceptance,
      idempotencyKey: event.idempotencyKey ? `${event.idempotencyKey}:without-acceptance` : undefined,
    },
  ]
}

/** Объект, на который ссылается уведомление (ссылка и проверка доступа). */
export function eventEntity(event: ParsedDomainEvent): NotificationEntity {
  switch (event.type) {
    case "document.published":
      return { type: event.documentKind, id: event.documentId }
    case "meters.readingPeriodStarted":
      return { type: "meter-period", id: event.periodKey }
    case "lead.created":
      return { type: "lead", id: event.leadId }
    case "connector.stalled":
      return { type: "connector", id: event.connectorId }
    case "premise.availabilityReminder":
      return { type: "premise", id: event.premiseId }
    default:
      return { type: "request", id: event.requestId }
  }
}

function toKeyPart(value: Date | string | number) {
  return value instanceof Date ? value.toISOString() : String(value)
}

/**
 * Ключ идемпотентности «событие + объект + срок» (ТЗ 3.3.3): повторный запуск
 * обработчика с тем же ключом не создаёт второе событие.
 */
export function notificationKey(
  type: NotificationEventType,
  entityId: string,
  ...parts: Array<Date | string | number>
): string {
  return [type, entityId, ...parts.map(toKeyPart)].join(":")
}

/**
 * Ключ, под которым событие сохраняется: явный, иначе по строке
 * `RequestEvent` (повтор публикации того же перехода не дублирует уведомления).
 */
export function resolveIdempotencyKey(event: ParsedDomainEvent): string | null {
  if (event.idempotencyKey) return event.idempotencyKey
  if ("requestEventId" in event && event.requestEventId) {
    return `request-event:${event.requestEventId}:${event.type}`
  }
  return null
}
