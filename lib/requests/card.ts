import type { RequestStatus } from "@prisma/client"
import type { RequestScope } from "@/lib/access/requests"
import { getCapability } from "@/lib/capabilities"
import { getRequestStatusLabel } from "@/lib/labels"
import { PAID_WORK_STATUS_LABELS, type PaidWorkStatusValue } from "@/lib/paid-works/status"
import { planTransition, type PlannedRequest, type TransitionActor } from "@/lib/requests/state-machine"

// Карточка заявки (ТЗ 3.1.4, сценарий приёмки 2): история статусов из RequestEvent, результат из
// события complete и действия, доступные открывшему карточку. Функции чистые: данные читает маршрут.

export type CardEvent = {
  id: string
  action: string
  fromStatus: RequestStatus | null
  toStatus: RequestStatus | null
  payload: unknown
  createdAt: Date
}

export type RequestHistoryItem = {
  id: string
  at: string
  action: string
  label: string
  /** Статус после события в нижнем регистре, как status заявки в API. */
  status: string | null
  statusLabel: string | null
  /** Причина — только у отмены и отклонения: это решение адресовано автору. */
  reason: string | null
}

// Только смены статуса. Просмотры исполнителем, события платных работ и прочие внутренние записи
// автору не показываются: их нет в этой таблице.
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

function readString(payload: unknown, key: string): string | null {
  if (!payload || typeof payload !== "object") return null
  const value = (payload as Record<string, unknown>)[key]
  return typeof value === "string" && value.trim() ? value.trim() : null
}

function historyLabel(event: CardEvent): string {
  if (event.action === "assign" && readString(event.payload, "previousAssigneeId")) return "Назначен другой исполнитель"
  if (event.action === "legacy_status" && event.toStatus) return `Статус изменён: ${getRequestStatusLabel(event.toStatus)}`
  return HISTORY_LABELS[event.action]
}

/** События по возрастанию времени → история для карточки. */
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
}

/**
 * Результат выполненной заявки (ТЗ 3.2.5): данные приёмки и комментарий исполнителя из последнего
 * события complete. Заявка, завершённая на экране Этапа 1, события не имеет — результат без приёмки.
 */
export function requestResult(
  request: { status: RequestStatus; completedAt: Date | null },
  events: readonly CardEvent[],
): RequestResult | null {
  if (request.status !== "DONE") return null
  const complete = [...events].reverse().find((event) => event.action === "complete")
  const acceptanceValue = readString(complete?.payload, "acceptance")
  const acceptance = acceptanceValue && Object.hasOwn(ACCEPTANCE_LABELS, acceptanceValue) ? (acceptanceValue as RequestAcceptance) : null
  const acceptedAt = readString(complete?.payload, "acceptedAt")
  return {
    completedAt: request.completedAt?.toISOString() ?? null,
    acceptance,
    acceptanceLabel: acceptance ? ACCEPTANCE_LABELS[acceptance] : null,
    acceptedByName: acceptance === "ACCEPTED" ? readString(complete?.payload, "acceptedByName") : null,
    acceptedAt: acceptance && acceptedAt && !Number.isNaN(Date.parse(acceptedAt)) ? new Date(acceptedAt).toISOString() : null,
    acceptanceReason: acceptance && acceptance !== "ACCEPTED" ? readString(complete?.payload, "acceptanceReason") : null,
    comment: readString(complete?.payload, "comment"),
  }
}

export type RequestCardPermissions = {
  /** Отмена через машину состояний: автор-арендатор, пока NEW или ASSIGNED; руководитель, ADMIN. */
  canCancel: boolean
  /** Оценка из кабинета: автор выполненной и ещё не оценённой заявки (флаг ratings). */
  canRate: boolean
  /** Раздел «Платные работы» (ТЗ 3.4): ADMIN и CONTRACT_OFFICER при флаге paidWorks. */
  canManagePaidWork: boolean
}

type Env = NodeJS.ProcessEnv | Record<string, string | undefined>

export function requestCardPermissions(input: {
  request: PlannedRequest & { rating: number | null }
  actor: TransitionActor
  scope: RequestScope
  env?: Env
}): RequestCardPermissions {
  const { request, actor, scope } = input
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
    getCapability("ratings", input.env ?? process.env).enabled
  const canManagePaidWork =
    PAID_WORK_MANAGERS.has(actor.role) && getCapability("paidWorks", input.env ?? process.env).enabled
  return { canCancel, canRate, canManagePaidWork }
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
 * ждёт решения. Сумм и документов здесь нет, они в разделе «Платные работы».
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
