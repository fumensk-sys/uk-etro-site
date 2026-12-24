import type { RequestStatus } from "@prisma/client"
import type { RequestScope } from "@/lib/access/requests"
import { getCapability } from "@/lib/capabilities"
import { getRequestStatusLabel } from "@/lib/labels"
import { PAID_WORK_DOCUMENT_LABELS, type PaidWorkDocumentKindValue } from "@/lib/paid-works/documents"
import { PAID_WORK_STATUS_LABELS, type PaidWorkStatusValue } from "@/lib/paid-works/status"
import { canReadMail } from "@/lib/mail/read/service"
import { formatRequestDateTimeShort } from "@/lib/requests/format-time"
import { planTransition, type PlannedRequest, type TransitionActor } from "@/lib/requests/state-machine"
import { CLOSED_REQUEST_STATUSES } from "@/lib/requests/status-view"
import { ROLE_LABELS, type ProductionRole } from "@/lib/role-policy"

// Карточка заявки (ТЗ 3.1.4, сценарий приёмки 2): история статусов из RequestEvent, результат из
// события complete и действия, доступные открывшему карточку. Функции чистые: данные читает маршрут.

export type CardPerson = {
  id: string
  name: string
  role: string | null
  roleLabel: string | null
}

export type CardEvent = {
  id: string
  action: string
  fromStatus: RequestStatus | null
  toStatus: RequestStatus | null
  payload: unknown
  createdAt: Date
  actorId?: string | null
  actor?: CardPerson | null
  idempotencyKey?: string | null
}

export type RequestHistoryDetail = {
  label: string
  value: string
}

export type RequestHistoryItem = {
  id: string
  at: string
  action: string
  label: string
  /** Статус после события в нижнем регистре, как status заявки в API. */
  status: string | null
  statusLabel: string | null
  /** Причина события (для арендатора — только у отмены и отклонения; для сотрудников УК — также пауза, возврат, отказ). */
  reason: string | null
  /** Автор действия — заполняется для сотрудников УК. */
  actor?: CardPerson | null
  /** Структурированные детали события для читаемой ленты в кабинете УК. */
  details?: RequestHistoryDetail[]
}

export type RequestPhotoItem = {
  id: string
  stage: "before" | "after"
  url: string
  thumbnailUrl: string
  fileName: string
  mime: string
  size: number
  createdAt: string
  uploadedBy: CardPerson | null
}

export type RequestPhotoReport = {
  before: RequestPhotoItem[]
  after: RequestPhotoItem[]
  required: {
    before: boolean
    after: boolean
    workTypeName: string | null
  }
}

export type RequestPaidWorkDocumentItem = {
  id: string
  kind: PaidWorkDocumentKindValue
  kindLabel: string
  fileName: string
  mime: string
  size: number
  url: string
  uploadedBy: CardPerson | null
  createdAt: string
}

export type RequestMailLinkItem = {
  id: string
  messageId: string
  subject: string
  receivedAt: string
  href: string
}

export type RequestAttachmentSource = "mail" | "author" | "staff" | "unknown"

export type EnrichedRequestAttachment = {
  id: string
  fileUrl: string
  fileName: string
  kind: "image" | "document"
  mimeType: string | null
  size: number | null
  createdAt: string
  uploadedBy?: CardPerson | null
  source?: RequestAttachmentSource
  sourceLabel?: string
}

export type StaffPaidWorkEventRef = {
  id: string
  type: string
  fromStatus: PaidWorkStatusValue | null
  toStatus: PaidWorkStatusValue | null
  comment: string | null
  actor: CardPerson | null
}

export type SignatureRef = {
  completionKey: string | null
  signerName: string | null
  url: string
}

export function formatRoleLabel(role: string | null | undefined): string | null {
  if (!role) return null
  const upper = role.trim().toUpperCase() as ProductionRole
  return ROLE_LABELS[upper] ?? null
}

export function toCardPerson(
  user: { id: string; firstName: string; lastName: string; role?: string | null } | null | undefined,
): CardPerson | null {
  if (!user) return null
  const name = `${user.firstName} ${user.lastName}`.trim() || "Сотрудник УК"
  const role = user.role ?? null
  return {
    id: user.id,
    name,
    role,
    roleLabel: formatRoleLabel(role),
  }
}

// Только смены статуса для арендатора. Просмотры исполнителем, события платных работ и прочие
// внутренние записи автору не показываются: их нет в этой таблице.
const HISTORY_LABELS: Record<string, string> = {
  assign: "Назначен исполнитель",
  accept: "Исполнитель принял заявку",
  start: "Работы начаты",
  submit_for_approval: "Заявка передана на согласование",
  approve: "Согласование завершено, заявка снова у исполнителя",
  decline_approval: "Согласование завершено, заявка снова у исполнителя",
  pause: "Работы приостановлены",
  resume: "Работы возобновлены",
  complete: "Работы выполнены",
  return_for_rework: "Заявка возвращена на доработку",
  cancel: "Заявка отменена",
  reject: "Заявка отклонена",
  reopen: "Заявка открыта снова",
  legacy_status: "Статус изменён",
}

const REASON_VISIBLE = new Set(["cancel", "reject"])

const PAYLOAD_USER_ID_KEYS = [
  "assigneeId",
  "previousAssigneeId",
  "fromAssigneeId",
  "toAssigneeId",
  "assignedToId",
  "reviewerId",
  "decidedById",
  "requiredById",
  "uploadedById",
] as const

function readString(payload: unknown, key: string): string | null {
  if (!payload || typeof payload !== "object") return null
  const value = (payload as Record<string, unknown>)[key]
  return typeof value === "string" && value.trim() ? value.trim() : null
}

function readBoolean(payload: unknown, key: string): boolean {
  if (!payload || typeof payload !== "object") return false
  return (payload as Record<string, unknown>)[key] === true
}

function readNumber(payload: unknown, key: string): number | null {
  if (!payload || typeof payload !== "object") return null
  const value = (payload as Record<string, unknown>)[key]
  return typeof value === "number" && Number.isFinite(value) ? value : null
}

function historyLabel(event: CardEvent): string {
  if (event.action === "assign" && readString(event.payload, "previousAssigneeId")) return "Назначен другой исполнитель"
  if (event.action === "legacy_status" && event.toStatus) return `Статус изменён: ${getRequestStatusLabel(event.toStatus)}`
  return HISTORY_LABELS[event.action]
}

/** События по возрастанию времени → история для карточки арендатора (без внутренних деталей). */
export function requestHistory(events: readonly CardEvent[]): RequestHistoryItem[] {
  return events
    .filter((event) => Object.hasOwn(HISTORY_LABELS, event.action))
    .map((event) => ({
      id: event.id,
      at: event.createdAt.toISOString(),
      action: event.action,
      label: historyLabel(event),
      status: event.toStatus ? event.toStatus.toLowerCase() : null,
      statusLabel: event.toStatus ? getRequestStatusLabel(event.toStatus) : null,
      reason: REASON_VISIBLE.has(event.action) ? readString(event.payload, "reason") : null,
    }))
}

/** Собирает все ID пользователей из actorId и payload событий для пакетной загрузки имён без N+1. */
export function collectEventUserIds(events: readonly CardEvent[]): string[] {
  const ids = new Set<string>()
  for (const event of events) {
    if (event.actorId) ids.add(event.actorId)
    for (const key of PAYLOAD_USER_ID_KEYS) {
      const id = readString(event.payload, key)
      if (id) ids.add(id)
    }
  }
  return [...ids]
}

const PAID_WORK_DECISION_KEY = /^paid-work:([^:]+):(approve|decline_approval)$/

function linkedPaidWorkEventId(event: CardEvent): string | null {
  const fromPayload = readString(event.payload, "paidWorkEventId")
  if (fromPayload) return fromPayload
  if (event.idempotencyKey) {
    const match = PAID_WORK_DECISION_KEY.exec(event.idempotencyKey)
    if (match?.[1]) return match[1]
  }
  return null
}

function paidWorkDecisionLabel(input: {
  action?: string
  eventType?: string | null
  paidWorkStatus?: string | null
}): string | null {
  const type = input.eventType?.toUpperCase() ?? ""
  const status = input.paidWorkStatus?.toUpperCase() ?? ""
  if (type === "INCLUDED" || input.action === "paid_work.include") return "Входит в договор"
  if (type === "PERMITTED_BEFORE_PAYMENT" || status === "APPROVED_BEFORE_PAYMENT" || input.action === "paid_work.permit_before_payment") {
    return "Разрешено до оплаты"
  }
  if (type === "PAYMENT_RECORDED" || status === "APPROVED_PAID" || input.action === "paid_work.record_payment") {
    return "Согласовано и оплачено"
  }
  if (type === "DECLINED" || status === "DECLINED" || input.action === "decline_approval" || input.action === "paid_work.decline") {
    return "Отказ"
  }
  if (type === "APPROVED" || status === "AWAITING_PAYMENT" || input.action === "paid_work.approve") {
    return "Согласовано, ожидает оплаты"
  }
  if (type === "REQUIRED" || status === "PENDING" || input.action === "paid_work.require") {
    return "Требует согласования"
  }
  if (input.action === "approve") return "Согласовано"
  return null
}

function resolveUserName(
  userId: string | null,
  usersById: Readonly<Record<string, CardPerson>>,
  fallback = "Сотрудник УК",
): string | null {
  if (!userId) return null
  return usersById[userId]?.name ?? fallback
}

function resolveActor(
  event: CardEvent,
  usersById: Readonly<Record<string, CardPerson>>,
  fallbackActor: CardPerson | null = null,
): CardPerson | null {
  if (event.actor) return event.actor
  if (event.actorId && usersById[event.actorId]) return usersById[event.actorId]
  return fallbackActor
}

function formatDeadline(iso: string | null): string | null {
  if (!iso || Number.isNaN(Date.parse(iso))) return null
  return formatRequestDateTimeShort(iso)
}

function formatAssignReason(reason: string | null): string | null {
  if (!reason) return null
  if (reason === "recurrence") return "Автоматическое назначение по плановой задаче"
  return reason
}

const NON_FINANCIAL_PAID_WORK_COMMENT_TYPES = new Set([
  "INCLUDED",
  "REQUIRED",
  "DECLINED",
  "PERMITTED_BEFORE_PAYMENT",
])

/**
 * Подробная история действий для сотрудников УК (ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE).
 * Всегда подтягивает автора и роль, резолвит имена по всем ID в payload, показывает причину,
 * переназначения «кто → кому», срок, решения по согласованию и отметку о подписи.
 * Финансовые суммы и документы платных работ не попадают ролям без canManagePaidWork.
 */
export function staffRequestHistory(input: {
  request: { createdAt: Date; author?: CardPerson | null; isPlanned?: boolean }
  events: readonly CardEvent[]
  usersById: Readonly<Record<string, CardPerson>>
  paidWorkEventsById?: Readonly<Record<string, StaffPaidWorkEventRef>>
  signatures?: readonly SignatureRef[]
  photos?: readonly { id: string; stage: "before" | "after"; createdAt: Date; uploadedBy: CardPerson | null }[]
  canManagePaidWork: boolean
}): RequestHistoryItem[] {
  const { request, events, usersById, canManagePaidWork } = input
  const paidWorkEventsById = input.paidWorkEventsById ?? {}
  const signatures = input.signatures ?? []
  const photos = input.photos ?? []

  // Определяем, какие paid_work.* события сразу привязаны к approve / decline_approval, чтобы
  // не дублировать две почти одинаковые строки в ленте с разницей в миллисекунды.
  const consumedPaidWorkEventIds = new Set<string>()
  const paidWorkPayloadByEventId = new Map<string, CardEvent>()
  for (const event of events) {
    if (event.action.startsWith("paid_work.")) {
      const pwId = readString(event.payload, "paidWorkEventId")
      if (pwId) paidWorkPayloadByEventId.set(pwId, event)
    }
  }
  for (const event of events) {
    if (event.action === "approve" || event.action === "decline_approval") {
      const pwId = linkedPaidWorkEventId(event)
      if (pwId) consumedPaidWorkEventIds.add(pwId)
    }
  }

  const completeEvents = events.filter((event) => event.action === "complete")
  const hasSignatureForComplete = (event: CardEvent): boolean => {
    if (readBoolean(event.payload, "hasSignature")) return true
    if (event.idempotencyKey && signatures.some((sig) => sig.completionKey === event.idempotencyKey)) return true
    if (completeEvents.length === 1 && signatures.length > 0) return true
    return false
  }

  const loggedPhotoIds = new Set<string>()
  for (const event of events) {
    if (event.action === "photo_uploaded") {
      const photoId = readString(event.payload, "photoId")
      if (photoId) loggedPhotoIds.add(photoId)
    }
  }

  const hasCreateEvent = events.some(
    (event) => event.action === "create" || event.action === "CREATE" || event.action === "recurrence_created",
  )

  const items: Array<RequestHistoryItem & { _sortAt: number; _order: number }> = []
  let order = 0

  if (!hasCreateEvent) {
    const details: RequestHistoryDetail[] = []
    if (request.isPlanned) details.push({ label: "Тип", value: "Плановая задача" })
    items.push({
      id: "created",
      at: request.createdAt.toISOString(),
      action: "create",
      label: "Заявка создана",
      status: "new",
      statusLabel: getRequestStatusLabel("NEW"),
      reason: null,
      actor: request.author ?? null,
      details,
      _sortAt: request.createdAt.getTime(),
      _order: order++,
    })
  }

  for (const event of events) {
    const status = event.toStatus ? event.toStatus.toLowerCase() : null
    const statusLabel = event.toStatus ? getRequestStatusLabel(event.toStatus) : null
    const actor = resolveActor(event, usersById)
    const details: RequestHistoryDetail[] = []
    let label: string | null = null
    let reason: string | null = null
    let resolvedActor = actor

    if (event.action === "create" || event.action === "CREATE" || event.action === "recurrence_created") {
      label = "Заявка создана"
      resolvedActor = actor ?? request.author ?? null
      const source = readString(event.payload, "source")
      if (source === "mail") details.push({ label: "Источник", value: "Создана из письма" })
      else if (event.action === "recurrence_created") details.push({ label: "Источник", value: "Повторяющаяся плановая задача" })
      else if (readBoolean(event.payload, "isPlanned") || request.isPlanned) details.push({ label: "Тип", value: "Плановая задача" })
      const initialAssigneeId = readString(event.payload, "assignedToId") ?? readString(event.payload, "assigneeId")
      const initialAssigneeName = resolveUserName(initialAssigneeId, usersById)
      if (initialAssigneeName) details.push({ label: "Исполнитель", value: initialAssigneeName })
      const initialDeadline = formatDeadline(readString(event.payload, "slaDeadline"))
      if (initialDeadline) details.push({ label: "Срок", value: initialDeadline })
    } else if (event.action === "assign") {
      const toId = readString(event.payload, "assigneeId") ?? readString(event.payload, "toAssigneeId")
      const fromId = readString(event.payload, "previousAssigneeId") ?? readString(event.payload, "fromAssigneeId")
      const toName = resolveUserName(toId, usersById)
      const fromName = resolveUserName(fromId, usersById)
      label = fromId ? "Назначен другой исполнитель" : "Назначен исполнитель"
      if (fromName && toName) {
        details.push({ label: "Исполнитель", value: `${fromName} → ${toName}` })
      } else if (toName) {
        details.push({ label: "Исполнитель", value: toName })
      }
      const nextDeadline = formatDeadline(readString(event.payload, "slaDeadline"))
      const prevDeadline = formatDeadline(readString(event.payload, "previousSlaDeadline"))
      if (nextDeadline) {
        details.push({
          label: "Срок",
          value: prevDeadline && prevDeadline !== nextDeadline ? `${prevDeadline} → ${nextDeadline}` : nextDeadline,
        })
      }
      const assignReason = formatAssignReason(readString(event.payload, "reason"))
      if (assignReason) reason = assignReason
      const assignComment = readString(event.payload, "comment")
      if (assignComment && (!assignReason || !assignReason.includes(assignComment))) {
        details.push({ label: "Комментарий", value: assignComment })
      }
    } else if (event.action === "unassign") {
      label = "Исполнитель снят"
      const fromId = readString(event.payload, "previousAssigneeId") ?? readString(event.payload, "fromAssigneeId")
      const fromName = resolveUserName(fromId, usersById)
      if (fromName) details.push({ label: "Прежний исполнитель", value: fromName })
    } else if (event.action === "deadline_updated") {
      label = "Изменён срок исполнения"
      const nextDeadline = formatDeadline(readString(event.payload, "slaDeadline"))
      const prevDeadline = formatDeadline(readString(event.payload, "previousSlaDeadline"))
      if (nextDeadline) {
        details.push({
          label: "Срок",
          value: prevDeadline && prevDeadline !== nextDeadline ? `${prevDeadline} → ${nextDeadline}` : nextDeadline,
        })
      }
    } else if (event.action === "accept") {
      label = "Исполнитель принял заявку"
      const assigneeId = readString(event.payload, "assigneeId")
      const accepterName = resolveUserName(assigneeId, usersById) ?? actor?.name ?? null
      if (accepterName) details.push({ label: "Принял в работу", value: accepterName })
      const comment = readString(event.payload, "comment")
      if (comment) details.push({ label: "Комментарий", value: comment })
    } else if (event.action === "start") {
      label = "Работы начаты"
      const assigneeId = readString(event.payload, "assigneeId")
      const workerName = resolveUserName(assigneeId, usersById) ?? actor?.name ?? null
      if (workerName) details.push({ label: "Исполнитель", value: workerName })
      const comment = readString(event.payload, "comment")
      if (comment) details.push({ label: "Комментарий", value: comment })
    } else if (event.action === "pause") {
      label = "Работы приостановлены"
      const pauseReason = readString(event.payload, "reason") ?? readString(event.payload, "pauseReason")
      if (pauseReason) reason = pauseReason
      const comment = readString(event.payload, "comment")
      if (comment && (!pauseReason || !pauseReason.includes(comment))) {
        details.push({ label: "Комментарий", value: comment })
      }
    } else if (event.action === "resume") {
      label = "Работы возобновлены"
      const comment = readString(event.payload, "comment")
      if (comment) details.push({ label: "Комментарий", value: comment })
    } else if (event.action === "submit_for_approval") {
      label = "Заявка передана на согласование"
      const comment = readString(event.payload, "comment")
      if (comment) details.push({ label: "Описание работ", value: comment })
    } else if (event.action === "approve" || event.action === "decline_approval") {
      const pwId = linkedPaidWorkEventId(event)
      const pwEvent = pwId ? paidWorkEventsById[pwId] : undefined
      const pwRequestEvent = pwId ? paidWorkPayloadByEventId.get(pwId) : undefined
      resolvedActor = actor ?? pwEvent?.actor ?? resolveActor(pwRequestEvent ?? event, usersById)

      const decisionType =
        readString(event.payload, "decision") ??
        pwEvent?.type ??
        readString(pwRequestEvent?.payload, "eventType")
      const paidWorkStatus =
        readString(event.payload, "paidWorkStatus") ??
        pwEvent?.toStatus ??
        readString(pwRequestEvent?.payload, "paidWorkStatusTo")
      const decisionLabel = paidWorkDecisionLabel({
        action: event.action,
        eventType: decisionType,
        paidWorkStatus,
      })

      label = event.action === "decline_approval" ? "Отказ в согласовании" : "Согласование завершено"
      if (decisionLabel) details.push({ label: "Решение", value: decisionLabel })

      const eventReason =
        readString(event.payload, "reason") ??
        readString(pwRequestEvent?.payload, "reason") ??
        (event.action === "decline_approval" ? pwEvent?.comment ?? null : null)
      const allowPwComment =
        canManagePaidWork || (pwEvent?.type ? NON_FINANCIAL_PAID_WORK_COMMENT_TYPES.has(pwEvent.type) : false)
      const eventComment =
        readString(event.payload, "comment") ??
        readString(pwRequestEvent?.payload, "comment") ??
        (allowPwComment ? pwEvent?.comment ?? null : null)

      if (event.action === "decline_approval") {
        if (eventReason) reason = eventReason
        else if (eventComment) reason = eventComment
      } else if (eventComment) {
        const noteLabel =
          decisionType === "PERMITTED_BEFORE_PAYMENT" || paidWorkStatus === "APPROVED_BEFORE_PAYMENT"
            ? "Основание"
            : "Комментарий"
        details.push({ label: noteLabel, value: eventComment })
      }
    } else if (event.action.startsWith("paid_work.")) {
      const pwId = readString(event.payload, "paidWorkEventId")
      if (pwId && consumedPaidWorkEventIds.has(pwId)) continue

      // Финансовые вложения и внутренние заметки договорного отдела не показываем ролям без доступа.
      if (event.action === "paid_work.document") {
        if (!canManagePaidWork) continue
        label = "Прикреплён материал согласования"
        const kind = readString(event.payload, "documentKind") as PaidWorkDocumentKindValue | null
        const pwEvent = pwId ? paidWorkEventsById[pwId] : undefined
        const kindLabel = kind && Object.hasOwn(PAID_WORK_DOCUMENT_LABELS, kind) ? PAID_WORK_DOCUMENT_LABELS[kind] : null
        if (pwEvent?.comment) details.push({ label: "Документ", value: pwEvent.comment })
        else if (kindLabel) details.push({ label: "Вид документа", value: kindLabel })
      } else if (event.action === "paid_work.comment") {
        if (!canManagePaidWork) continue
        label = "Комментарий по платным работам"
        const pwEvent = pwId ? paidWorkEventsById[pwId] : undefined
        const comment = readString(event.payload, "comment") ?? pwEvent?.comment ?? null
        if (comment) details.push({ label: "Комментарий", value: comment })
      } else if (event.action === "paid_work.terms") {
        if (!canManagePaidWork) continue
        label = "Обновлены условия согласования"
        const pwEvent = pwId ? paidWorkEventsById[pwId] : undefined
        const comment = readString(event.payload, "comment") ?? pwEvent?.comment ?? null
        if (comment) details.push({ label: "Комментарий", value: comment })
      } else {
        const pwEvent = pwId ? paidWorkEventsById[pwId] : undefined
        resolvedActor = actor ?? pwEvent?.actor ?? null
        const decisionType = readString(event.payload, "eventType") ?? pwEvent?.type
        const toPaidStatus = readString(event.payload, "paidWorkStatusTo") ?? pwEvent?.toStatus
        const decisionLabel = paidWorkDecisionLabel({
          action: event.action,
          eventType: decisionType,
          paidWorkStatus: toPaidStatus,
        })
        switch (event.action) {
          case "paid_work.require":
            label = "Требуется согласование платных работ"
            break
          case "paid_work.include":
            label = "Решение по согласованию"
            break
          case "paid_work.approve":
            label = "Платные работы согласованы"
            break
          case "paid_work.permit_before_payment":
            label = "Разрешены работы до оплаты"
            break
          case "paid_work.record_payment":
            label = "Зафиксирована оплата работ"
            break
          case "paid_work.decline":
            label = "Отказ по платным работам"
            break
          default:
            label = "Согласование платных работ"
            break
        }
        if (decisionLabel) details.push({ label: "Решение", value: decisionLabel })
        const allowComment =
          canManagePaidWork ||
          (decisionType ? NON_FINANCIAL_PAID_WORK_COMMENT_TYPES.has(decisionType) : event.action === "paid_work.require" || event.action === "paid_work.include" || event.action === "paid_work.decline" || event.action === "paid_work.permit_before_payment")
        const note =
          readString(event.payload, "reason") ??
          readString(event.payload, "comment") ??
          (allowComment ? pwEvent?.comment ?? null : null)
        if (event.action === "paid_work.decline" && note) {
          reason = note
        } else if (note) {
          const noteLabel =
            event.action === "paid_work.require" || event.action === "paid_work.permit_before_payment"
              ? "Основание"
              : "Комментарий"
          details.push({ label: noteLabel, value: note })
        }
      }
    } else if (event.action === "photo_uploaded") {
      const stage = readString(event.payload, "stage")
      label = stage === "before" ? "Загружено фото «до начала работ»" : "Загружено фото «после выполнения»"
    } else if (event.action === "attachment_added") {
      label = "Добавлено вложение"
      const fileName = readString(event.payload, "fileName")
      if (fileName) details.push({ label: "Файл", value: fileName })
    } else if (event.action === "complete") {
      label = "Работы выполнены"
      const acceptance = readString(event.payload, "acceptance")
      if (acceptance === "ACCEPTED") {
        const acceptedByName = readString(event.payload, "acceptedByName")
        details.push({
          label: "Приёмка",
          value: acceptedByName ? `Принял(а) ${acceptedByName}` : "Работу принял представитель на объекте",
        })
        details.push({
          label: "Подпись",
          value: hasSignatureForComplete(event) ? "Подпись получена" : "Без подписи",
        })
      } else if (acceptance === "ABSENT") {
        details.push({ label: "Приёмка", value: "Принимающего не было на объекте" })
        const acceptanceReason = readString(event.payload, "acceptanceReason")
        if (acceptanceReason) reason = acceptanceReason
      } else if (acceptance === "REFUSED") {
        details.push({ label: "Приёмка", value: "Представитель отказался принять работу" })
        const acceptanceReason = readString(event.payload, "acceptanceReason")
        if (acceptanceReason) reason = acceptanceReason
      }
      const comment = readString(event.payload, "comment")
      if (comment) details.push({ label: "Комментарий", value: comment })
    } else if (event.action === "return_for_rework") {
      label = "Заявка возвращена на доработку"
      const returnReason = readString(event.payload, "reason")
      if (returnReason) reason = returnReason
    } else if (event.action === "cancel") {
      label = "Заявка отменена"
      const cancelReason = readString(event.payload, "reason")
      if (cancelReason) reason = cancelReason
    } else if (event.action === "reject") {
      label = "Заявка отклонена"
      const rejectReason = readString(event.payload, "reason")
      if (rejectReason) reason = rejectReason
    } else if (event.action === "reopen") {
      label = "Заявка открыта снова"
    } else if (event.action === "legacy_status") {
      label = event.toStatus ? `Статус изменён: ${getRequestStatusLabel(event.toStatus)}` : "Статус изменён"
      if (event.fromStatus && event.toStatus && event.fromStatus !== event.toStatus) {
        details.push({
          label: "Переход",
          value: `${getRequestStatusLabel(event.fromStatus)} → ${getRequestStatusLabel(event.toStatus)}`,
        })
      }
    } else if (event.action === "rate") {
      label = "Оценка выполнения"
      const rating = readNumber(event.payload, "rating")
      if (rating !== null) details.push({ label: "Оценка", value: `${rating} из 5` })
      const source = readString(event.payload, "source")
      if (source === "email") details.push({ label: "Источник", value: "По ссылке из письма" })
    } else {
      // view и прочие технические события не засоряют административную ленту.
      continue
    }

    if (!label) continue
    items.push({
      id: event.id,
      at: event.createdAt.toISOString(),
      action: event.action,
      label,
      status,
      statusLabel,
      reason,
      actor: resolvedActor,
      details,
      _sortAt: event.createdAt.getTime(),
      _order: order++,
    })
  }

  // Для уже существующих в БД фотографий (загруженных до добавления события photo_uploaded)
  // аккуратно группируем соседние снимки одного этапа и автора в пределах 2 минут.
  const legacyPhotos = photos
    .filter((photo) => !loggedPhotoIds.has(photo.id))
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())

  const groupedLegacy: Array<{
    id: string
    stage: "before" | "after"
    at: Date
    uploadedBy: CardPerson | null
    count: number
  }> = []

  for (const photo of legacyPhotos) {
    const prev = groupedLegacy.at(-1)
    if (
      prev &&
      prev.stage === photo.stage &&
      prev.uploadedBy?.id === photo.uploadedBy?.id &&
      photo.createdAt.getTime() - prev.at.getTime() <= 120_000
    ) {
      prev.count += 1
    } else {
      groupedLegacy.push({
        id: `legacy-photo-${photo.id}`,
        stage: photo.stage,
        at: photo.createdAt,
        uploadedBy: photo.uploadedBy,
        count: 1,
      })
    }
  }

  for (const group of groupedLegacy) {
    const stageText = group.stage === "before" ? "«до начала работ»" : "«после выполнения»"
    items.push({
      id: group.id,
      at: group.at.toISOString(),
      action: "photo_uploaded",
      label: group.count > 1 ? `Загружены фото ${stageText} (${group.count})` : `Загружено фото ${stageText}`,
      status: null,
      statusLabel: null,
      reason: null,
      actor: group.uploadedBy,
      details: [],
      _sortAt: group.at.getTime(),
      _order: order++,
    })
  }

  items.sort((a, b) => {
    if (a.action === "create" || a.action === "CREATE" || a.action === "recurrence_created") {
      if (b.action !== "create" && b.action !== "CREATE" && b.action !== "recurrence_created") return -1
    }
    if (b.action === "create" || b.action === "CREATE" || b.action === "recurrence_created") {
      if (a.action !== "create" && a.action !== "CREATE" && a.action !== "recurrence_created") return 1
    }
    if (a._sortAt !== b._sortAt) return a._sortAt - b._sortAt
    return a._order - b._order
  })

  return items.map(({ _sortAt: _s, _order: _o, ...item }) => item)
}

export type RequestAcceptance = "ACCEPTED" | "ABSENT" | "REFUSED"

export const ACCEPTANCE_LABELS: Record<RequestAcceptance, string> = {
  ACCEPTED: "Работу принял представитель на объекте",
  ABSENT: "Принимающего не было на объекте",
  REFUSED: "Представитель на объекте отказался принять работу",
}

export type RequestResult = {
  completedAt: string | null
  acceptance: RequestAcceptance | null
  acceptanceLabel: string | null
  acceptedByName: string | null
  acceptedAt: string | null
  acceptanceReason: string | null
  comment: string | null
  hasSignature?: boolean
  signatureUrl?: string | null
}

/**
 * Результат выполненной заявки (ТЗ 3.2.5): данные приёмки и комментарий исполнителя из последнего
 * события complete. Заявка, завершённая на экране Этапа 1, события не имеет — результат без приёмки.
 */
export function requestResult(
  request: { status: RequestStatus; completedAt: Date | null },
  events: readonly CardEvent[],
  options?: { signatures?: readonly SignatureRef[] },
): RequestResult | null {
  if (request.status !== "DONE") return null
  const complete = [...events].reverse().find((event) => event.action === "complete")
  const acceptanceValue = readString(complete?.payload, "acceptance")
  const acceptance = acceptanceValue && Object.hasOwn(ACCEPTANCE_LABELS, acceptanceValue) ? (acceptanceValue as RequestAcceptance) : null
  const acceptedAt = readString(complete?.payload, "acceptedAt")
  const base: RequestResult = {
    completedAt: request.completedAt?.toISOString() ?? null,
    acceptance,
    acceptanceLabel: acceptance ? ACCEPTANCE_LABELS[acceptance] : null,
    acceptedByName: acceptance === "ACCEPTED" ? readString(complete?.payload, "acceptedByName") : null,
    acceptedAt: acceptance && acceptedAt && !Number.isNaN(Date.parse(acceptedAt)) ? new Date(acceptedAt).toISOString() : null,
    acceptanceReason: acceptance && acceptance !== "ACCEPTED" ? readString(complete?.payload, "acceptanceReason") : null,
    comment: readString(complete?.payload, "comment"),
  }
  if (options?.signatures) {
    const matched =
      (complete?.idempotencyKey
        ? options.signatures.find((sig) => sig.completionKey === complete.idempotencyKey)
        : undefined) ??
      (options.signatures.length > 0 ? options.signatures.at(-1) : undefined)
    const hasSignature = Boolean(matched) || readBoolean(complete?.payload, "hasSignature")
    return {
      ...base,
      hasSignature,
      signatureUrl: matched?.url ?? null,
    }
  }
  return base
}

export type RequestCardPermissions = {
  /** Отмена через машину состояний: автор-арендатор, пока NEW или ASSIGNED; руководитель, ADMIN. */
  canCancel: boolean
  /** Оценка из кабинета: автор выполненной и ещё не оценённой заявки (флаг ratings). */
  canRate: boolean
  /** Раздел «Платные работы» (ТЗ 3.4): ADMIN и CONTRACT_OFFICER при флаге paidWorks. */
  canManagePaidWork: boolean
  /** Дозагрузка вложений/материалов в карточке заявки (отдаётся персоналу УК). */
  canUploadAttachment?: boolean
  /** Просмотр ссылок на связанные письма переписки (ADMIN и CONTRACT_OFFICER при флаге mail). */
  canViewMail?: boolean
}

type Env = NodeJS.ProcessEnv | Record<string, string | undefined>

const ATTACHMENT_UPLOAD_STAFF_ROLES = new Set(["ADMIN", "DEPT_HEAD", "CONTRACT_OFFICER"])

export function requestCardPermissions(input: {
  request: PlannedRequest & { rating: number | null }
  actor: TransitionActor
  scope: RequestScope
  env?: Env
}): RequestCardPermissions {
  const { request, actor, scope } = input
  const env = input.env ?? process.env
  let canCancel = false
  try {
    // Права и статусы — из таблицы переходов платформы; причину здесь не проверяем.
    planTransition({ request, action: "cancel", actor, scope, payload: { reason: "проверка прав" } })
    canCancel = true
  } catch {
    canCancel = false
  }
  const canRate =
    request.status === "DONE" &&
    request.rating === null &&
    request.authorId === actor.id &&
    getCapability("ratings", env).enabled
  const canManagePaidWork =
    PAID_WORK_MANAGERS.has(actor.role) && getCapability("paidWorks", env).enabled
  const isClosed = (CLOSED_REQUEST_STATUSES as readonly string[]).includes(request.status)
  const canUploadAttachment =
    ATTACHMENT_UPLOAD_STAFF_ROLES.has(actor.role) || (request.authorId === actor.id && !isClosed)
  const canViewMail = canReadMail(actor.role) && getCapability("mail", env).enabled
  return { canCancel, canRate, canManagePaidWork, canUploadAttachment, canViewMail }
}

const PAID_WORK_MANAGERS = new Set(["ADMIN", "CONTRACT_OFFICER"])

export type TenantPaidWorkSummary = {
  status: PaidWorkStatusValue
  /** Решение договорного отдела: причина отказа или основание разрешения до оплаты. */
  decisionNote: string | null
  /** Условия выполнения работ без сумм. */
  terms: string
  decidedAt: string | null
}

export type TenantPaidWorkSource = {
  conditions: string
  decidedAt: Date | null
  paidAt: Date | null
  declineReason: string | null
  permitReason: string | null
}

/**
 * Безопасная проекция платных работ для арендатора (п. 5.7 handoff): статус, решение, условия и дата.
 * Суммы, документы и внутренние события сюда не попадают по типу входа и по форме ответа.
 */
export function tenantPaidWorkSummary(
  status: PaidWorkStatusValue,
  approval: TenantPaidWorkSource | null,
): TenantPaidWorkSummary | null {
  if (!approval && status === "NOT_REQUIRED") return null
  const decidedAt = approval?.decidedAt ?? approval?.paidAt ?? null
  return {
    status,
    decisionNote: status === "DECLINED" ? (approval?.declineReason ?? null) : (approval?.permitReason ?? null),
    terms: status === "NOT_REQUIRED" ? "" : (approval?.conditions ?? ""),
    decidedAt: decidedAt ? decidedAt.toISOString() : null,
  }
}

export type RequestPaidWorkSummary = {
  status: PaidWorkStatusValue
  label: string
  /** Мастер передал заявку на согласование, решения ещё нет. */
  awaitingDecision: boolean
}

/**
 * Платные работы в карточке заявки для договорного отдела: состояние маршрута и признак, что мастер
 * ждёт решения. Сумм здесь нет, они в разделе «Платные работы».
 */
export function requestPaidWork(request: {
  status: RequestStatus
  paidWorkStatus: PaidWorkStatusValue | null
}): RequestPaidWorkSummary {
  const status = request.paidWorkStatus ?? "NOT_REQUIRED"
  const awaitingDecision = request.status === "ON_APPROVAL"
  return {
    status,
    label: awaitingDecision && status === "NOT_REQUIRED" ? "Мастер запросил согласование" : PAID_WORK_STATUS_LABELS[status],
    awaitingDecision,
  }
}
