/**
 * Ядро `notify()`: событие → правило → получатели → лента, письма, push.
 *
 * Порядок (ТЗ 3.3.2, 3.3.5):
 *   1. Событие проверяется схемой из `events.ts`; ошибка — `invalid`, без исключения.
 *   2. Правило: значения по умолчанию + сохранённое администратором.
 *   3. Получатели по ролям и связям с объектом; автор действия себе не пишет;
 *      неактивные и не имеющие входа исключаются; доступ к объекту проверяется.
 *   4. В одной транзакции: событие (ключ идемпотентности — повтор не дублирует),
 *      уведомления в ленте, записи доставки по каналам, письма в очередь.
 * Отправка писем и push выполняется планировщиком после фиксации транзакции.
 */
import { randomUUID } from "node:crypto"
import { getRequestStatusLabel } from "../labels"
import { isRecipientAllowed, isValidEmailAddress } from "./email/config"
import { renderNotificationEmail } from "./email/render"
import {
  ACCEPTANCE_LABELS,
  derivedEvents,
  domainEventSchema,
  eventEntity,
  notificationKey,
  resolveIdempotencyKey,
  type DomainEvent,
  type NotificationEntity,
  type NotificationEventType,
  type ParsedDomainEvent,
} from "./events"
import { reminderDueOnAssignment } from "./deadlines/planner"
import { formatDateTime, formatPeriod, DEFAULT_TIMEZONE } from "./format"
import { absoluteLink, notificationLink } from "./links"
import { silentLog, type NotificationLogger } from "./log"
import { canRecipientAccess, LOGIN_ROLES, type AccessChecker, type RecipientUser } from "./platform"
import { effectiveRule, type EffectiveRule } from "./rules"
import type {
  NewDelivery,
  NewNotification,
  NewOutboxMessage,
  NotificationStore,
  RequestContext,
} from "./store"
import { BODY_MAX_LENGTH, renderTemplate, TITLE_MAX_LENGTH, type TemplateVariables } from "./templates"

export type NotifyResult =
  | { status: "created"; eventId: string; recipients: number }
  | { status: "duplicate" }
  | { status: "skipped"; reason: "FEATURE_DISABLED" | "RULE_DISABLED" | "OBJECT_NOT_FOUND" }
  | { status: "invalid"; issues: string[] }
  | { status: "failed"; code: string }

export type EmailChannelState = {
  configured: boolean
  allowedRecipients: string[]
  maxAttempts: number
}

export type NotifierDeps = {
  store: NotificationStore
  /** Флаг модуля `notifications`: выключен — `notify()` ничего не делает. */
  enabled?: () => boolean
  clock?: () => Date
  logger?: NotificationLogger
  canAccess?: AccessChecker
  email?: () => EmailChannelState
  /** За сколько до срока напоминать исполнителю (ТЗ 3.3.3), по умолчанию 2 часа. */
  reminderLeadMs?: () => number
  /** Настроен ли Web Push (ключи VAPID); подписки проверяются при отправке. */
  pushConfigured?: () => boolean
  publicOrigin?: () => string | null
  timezone?: () => string
  newId?: () => string
}

const PREMISE_REASON_LABELS: Record<string, string> = {
  not_confirmed: "Дата готовности не подтверждена",
  lease_extended: "Аренда продлена",
  publication_forbidden: "Публикация запрещена",
}

function isRequestEvent(event: ParsedDomainEvent): event is Extract<ParsedDomainEvent, { requestId: string }> {
  return "requestId" in event
}

export function buildTemplateVariables(
  event: ParsedDomainEvent,
  request: RequestContext | null,
  timeZone: string,
): TemplateVariables {
  const vars: TemplateVariables = {}
  const date = (value: Date | null | undefined) => (value ? formatDateTime(value, timeZone) : null)
  if (request) {
    vars.number = typeof request.number === "number" && request.number > 0 ? request.number : null
    vars.subject = request.subject
    vars.premise = request.premiseLabel
    vars.assignee = request.assigneeName
    vars.dueAt = date(request.dueAt)
    vars.status = getRequestStatusLabel(request.status)
  }
  if (isRequestEvent(event)) {
    if (event.toStatus) vars.status = getRequestStatusLabel(event.toStatus)
    if (event.fromStatus) vars.previousStatus = getRequestStatusLabel(event.fromStatus)
    vars.reason = event.reason ?? null
  }
  switch (event.type) {
    case "request.deadlineApproaching":
    case "request.overdue":
      vars.dueAt = date(event.dueAt)
      break
    case "request.unaccepted":
      vars.assignedAt = date(event.assignedAt)
      break
    case "request.completed":
    case "request.completedWithoutAcceptance":
      vars.acceptance = event.acceptance ? ACCEPTANCE_LABELS[event.acceptance] : null
      vars.acceptedBy = event.acceptedByName ?? null
      vars.reason = event.acceptanceReason ?? event.reason ?? null
      break
    case "request.rated":
      vars.rating = event.rating
      break
    case "document.published":
      vars.documentTitle = event.title
      break
    case "meters.readingPeriodStarted":
      vars.period = formatPeriod(event.periodKey)
      vars.endsAt = date(event.endsAt)
      break
    case "connector.stalled":
      vars.lastSuccessAt = date(event.lastSuccessAt)
      break
    case "premise.availabilityReminder":
      vars.premiseLabel = event.premiseLabel
      vars.reasonLabel = PREMISE_REASON_LABELS[event.reason] ?? null
      vars.readyAt = event.readyAt ? formatDateTime(event.readyAt, timeZone).slice(0, 10) : null
      break
    default:
      break
  }
  return vars
}

/** JSON события для журнала: даты — ISO-строки. */
function serializePayload(event: ParsedDomainEvent): Record<string, unknown> {
  return JSON.parse(JSON.stringify(event)) as Record<string, unknown>
}

export function createNotifier(deps: NotifierDeps) {
  const clock = deps.clock ?? (() => new Date())
  const log = deps.logger ?? silentLog
  const canAccess = deps.canAccess ?? canRecipientAccess
  const emailState = deps.email ?? (() => ({ configured: false, allowedRecipients: [], maxAttempts: 8 }))
  const publicOrigin = deps.publicOrigin ?? (() => null)
  const timezone = deps.timezone ?? (() => DEFAULT_TIMEZONE)
  const newId = deps.newId ?? (() => randomUUID())
  const store = deps.store

  async function resolveRecipients(
    rule: EffectiveRule,
    event: ParsedDomainEvent,
    request: RequestContext | null,
    entity: NotificationEntity,
  ): Promise<RecipientUser[]> {
    const ids = new Set<string>()
    const roles = new Set<string>()
    const add = (value: string | null | undefined) => {
      if (value) ids.add(value)
    }
    for (const audience of rule.audiences) {
      switch (audience) {
        case "AUTHOR":
          add(request?.authorId)
          break
        case "ASSIGNEE":
          add(isRequestEvent(event) ? event.assigneeId ?? request?.assigneeId : null)
          break
        case "PREVIOUS_ASSIGNEE":
          add(isRequestEvent(event) ? event.previousAssigneeId : null)
          break
        case "DEPARTMENT_HEAD": {
          const departmentId = (isRequestEvent(event) ? event.departmentId : null) ?? request?.departmentId
          if (departmentId) (await store.findDepartmentHeadIds(departmentId)).forEach(add)
          break
        }
        case "TENANT":
          add(event.type === "document.published" ? event.tenantId : null)
          break
        case "RECIPIENTS":
          if (event.type === "meters.readingPeriodStarted") event.recipientIds.forEach(add)
          break
        default:
          roles.add(audience.slice("ROLE_".length))
      }
    }

    const candidates = new Map<string, RecipientUser>()
    if (ids.size > 0) for (const user of await store.findUsersByIds([...ids])) candidates.set(user.id, user)
    if (roles.size > 0) for (const user of await store.findUsersByRoles([...roles])) candidates.set(user.id, user)

    const eligible = async (users: Iterable<RecipientUser>) => {
      const result: RecipientUser[] = []
      for (const user of users) {
        if (user.id === event.actorId) continue
        if (!LOGIN_ROLES.has(user.role)) continue
        if (!(await canAccess(user, entity))) continue
        result.push(user)
      }
      return result
    }

    const recipients = await eligible(candidates.values())
    if (recipients.length > 0 || !rule.fallbackToAdmins) return recipients
    return eligible(await store.findUsersByRoles(["ADMIN"]))
  }

  async function notifyParsed(event: ParsedDomainEvent): Promise<NotifyResult> {
    const type: NotificationEventType = event.type
    const rule = effectiveRule(type, await store.findRule(type))
    if (!rule.enabled) return { status: "skipped", reason: "RULE_DISABLED" }

    const request = isRequestEvent(event) ? await store.findRequestContext(event.requestId) : null
    if (isRequestEvent(event) && !request) {
      log.warn("notify.objectNotFound", { type, entityId: event.requestId })
      return { status: "skipped", reason: "OBJECT_NOT_FOUND" }
    }

    const entity = eventEntity(event)
    const recipients = await resolveRecipients(rule, event, request, entity)
    const now = clock()
    const variables = buildTemplateVariables(event, request, timezone())
    const title = renderTemplate(rule.title, variables, TITLE_MAX_LENGTH)
    const body = renderTemplate(rule.body, variables, BODY_MAX_LENGTH)
    const email = rule.channels.includes("EMAIL") ? emailState() : null
    const origin = email ? publicOrigin() : null
    const pushReady = rule.channels.includes("PUSH") && (deps.pushConfigured?.() ?? false)

    const eventId = newId()
    const notifications: NewNotification[] = []
    const deliveries: NewDelivery[] = []
    const outbox: NewOutboxMessage[] = []

    for (const user of recipients) {
      const link = notificationLink(entity, user.role)
      const notificationId = newId()
      notifications.push({ id: notificationId, userId: user.id, eventId, eventType: type, title, body, link, createdAt: now })

      if (email) {
        const deliveryId = newId()
        const address = user.email.trim().toLowerCase()
        let skip: string | null = null
        if (!isValidEmailAddress(address)) skip = "NO_EMAIL"
        else if (!email.configured) skip = "SMTP_NOT_CONFIGURED"
        else if (!isRecipientAllowed(address, email.allowedRecipients)) skip = "RECIPIENT_NOT_ALLOWED"
        deliveries.push({
          id: deliveryId,
          notificationId,
          channel: "EMAIL",
          status: skip ? "SKIPPED" : "CREATED",
          error: skip,
        })
        if (skip !== "NO_EMAIL") {
          const rendered = renderNotificationEmail({ title, body, link: absoluteLink(link, origin) })
          outbox.push({
            id: newId(),
            category: `notification:${type}`,
            deliveryId,
            to: address,
            subject: rendered.subject,
            text: rendered.text,
            html: rendered.html,
            sensitive: false,
            status: skip ? "SKIPPED" : "PENDING",
            maxAttempts: email.maxAttempts,
            nextAttemptAt: now,
            expiresAt: null,
            lastError: skip,
            dedupKey: null,
          })
        }
      }
      if (rule.channels.includes("PUSH")) {
        // Отправляет задача `notifications.push`; без ключей VAPID канал честно «пропущен».
        deliveries.push(
          pushReady
            ? { id: newId(), notificationId, channel: "PUSH", status: "CREATED", error: null }
            : { id: newId(), notificationId, channel: "PUSH", status: "SKIPPED", error: "PUSH_NOT_CONFIGURED" },
        )
      }
    }

    const created = await store.transaction(async (writer) => {
      const inserted = await writer.insertEvent({
        id: eventId,
        type,
        entityType: entity.type,
        entityId: entity.id,
        actorId: event.actorId ?? null,
        idempotencyKey: resolveIdempotencyKey(event),
        payload: serializePayload(event),
        recipients: recipients.length,
        createdAt: now,
      })
      if (!inserted) return false
      if (notifications.length > 0) await writer.insertNotifications(notifications)
      if (deliveries.length > 0) await writer.insertDeliveries(deliveries)
      if (outbox.length > 0) await writer.insertOutbox(outbox)
      return true
    })

    if (!created) {
      log.info("notify.duplicate", { type, entityId: entity.id })
      return { status: "duplicate" }
    }
    log.info("notify.created", {
      type,
      entityId: entity.id,
      recipients: recipients.length,
      emails: outbox.filter((row) => row.status === "PENDING").length,
    })
    return { status: "created", eventId, recipients: recipients.length }
  }

  /**
   * ТЗ 3.3.3: если при назначении до срока меньше порога — напоминание сразу.
   * Ключ тот же, что у задачи `notifications.deadlines`, поэтому дубля не будет.
   */
  async function remindOnAssignment(event: ParsedDomainEvent, result: NotifyResult) {
    if (result.status !== "created") return
    if (event.type !== "request.assigned" && event.type !== "request.reassigned") return
    const request = await store.findRequestContext(event.requestId)
    const dueAt = request?.dueAt ?? null
    if (!dueAt || !reminderDueOnAssignment(dueAt, clock(), { reminderLeadMs: deps.reminderLeadMs?.() ?? 2 * 3_600_000 })) return
    const reminder = await notifyParsed({
      type: "request.deadlineApproaching",
      requestId: event.requestId,
      assigneeId: event.assigneeId,
      departmentId: event.departmentId,
      dueAt,
      idempotencyKey: notificationKey("request.deadlineApproaching", event.requestId, dueAt),
    })
    if (reminder.status !== "created" && reminder.status !== "duplicate") {
      log.warn("notify.assignmentReminderSkipped", { status: reminder.status })
    }
  }

  return async function notify(input: DomainEvent): Promise<NotifyResult> {
    if (deps.enabled && !deps.enabled()) return { status: "skipped", reason: "FEATURE_DISABLED" }
    const parsed = domainEventSchema.safeParse(input)
    if (!parsed.success) {
      const issues = parsed.error.issues.map((issue) => `${issue.path.join(".") || "event"}: ${issue.message}`)
      log.warn("notify.invalid", {
        type: typeof (input as { type?: unknown })?.type === "string" ? (input as { type: string }).type : null,
        issues: issues.length,
      })
      return { status: "invalid", issues }
    }
    const result = await notifyParsed(parsed.data)
    await remindOnAssignment(parsed.data, result)
    for (const derived of derivedEvents(parsed.data)) {
      const extra = await notifyParsed(derived)
      if (extra.status !== "created" && extra.status !== "duplicate") {
        log.warn("notify.derivedSkipped", { type: derived.type, status: extra.status })
      }
    }
    return result
  }
}
