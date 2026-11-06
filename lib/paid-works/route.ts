import type { NextResponse } from "next/server"
import {
  apiError,
  featureGate,
  forbidden,
  jsonOk,
  readJsonObject,
  unauthorized,
  validationError,
  type Env,
} from "@/lib/inquiries/http"
import type { StaffUser } from "@/lib/inquiries/route"
import type { AuditEntry } from "@/lib/inquiries/routing-rules-route"
import { issuesFromZod } from "@/lib/inquiries/validation"
import { PAID_WORK_STATUS_LABELS, canExecutePaidWork, type PaidWorkStatusValue } from "./status"
import {
  PAID_WORK_TRANSITIONS,
  isPaidWorkOfficer,
  paidWorkActionAllowed,
  paidWorkActionSchema,
  type PaidWorkAction,
} from "./workflow"

/**
 * API платных работ ТЗ 3.4 для договорного подразделения:
 * - GET   /api/paid-works               — очередь согласования;
 * - GET   /api/paid-works/[requestId]   — карточка с суммами и историей;
 * - PATCH /api/paid-works/[requestId]   — действие маршрута (lib/paid-works/workflow.ts).
 * Исполнитель этих маршрутов не видит: ему решение отдаёт lib/paid-works/status.ts.
 */

export type PaidWorkEventKind =
  | "REQUIRED"
  | "TERMS_SET"
  | "APPROVED"
  | "PAYMENT_RECORDED"
  | "PERMITTED_BEFORE_PAYMENT"
  | "DECLINED"
  | "DOCUMENT_ADDED"
  | "COMMENT"

type Person = { id: string; firstName: string; lastName: string } | null

export type PaidWorkApprovalRow = {
  id: string
  basis: string
  conditions: string
  amount: string | null
  paidAmount: string | null
  paidAt: Date | null
  permitReason: string | null
  declineReason: string | null
  decidedAt: Date | null
  requiredBy?: Person
  decidedBy?: Person
  events: Array<{
    id: string
    type: PaidWorkEventKind
    actor?: Person
    fromStatus: PaidWorkStatusValue | null
    toStatus: PaidWorkStatusValue | null
    comment: string | null
    metadata: unknown
    createdAt: Date
  }>
}

export type PaidWorkRow = {
  requestId: string
  subject: string
  paidWorkStatus: PaidWorkStatusValue
  externalAddress: string
  premiseLabel: string | null
  assigneeName: string | null
  approval: PaidWorkApprovalRow | null
}

export type PaidWorkChange = {
  status?: PaidWorkStatusValue
  basis?: string
  conditions?: string
  amount?: string
  paidAmount?: string
  paidAt?: Date
  permitReason?: string
  declineReason?: string
  requiredById?: string
  decidedById?: string
  decidedAt?: Date
}

export type PaidWorkEventDraft = {
  type: PaidWorkEventKind
  actorId: string
  fromStatus: PaidWorkStatusValue | null
  toStatus: PaidWorkStatusValue | null
  comment: string | null
  metadata?: Record<string, string | null>
}

export type PaidWorkOutcome = "executable" | "declined"

export type PaidWorkDeps = {
  env?: Env
  now?: () => Date
  requireSameOrigin: (request: Request) => void
  requireUser: (request: Request) => Promise<StaffUser | null>
  listQueue: (statuses: PaidWorkStatusValue[]) => Promise<PaidWorkRow[]>
  findPaidWork: (requestId: string) => Promise<PaidWorkRow | null>
  /** Меняет статус, только если он всё ещё expectedStatus (иначе false), создаёт согласование при первом действии. */
  applyChange: (
    requestId: string,
    expectedStatus: PaidWorkStatusValue,
    change: PaidWorkChange,
    event: PaidWorkEventDraft,
  ) => Promise<boolean>
  /**
   * Возврат заявки исполнителю или завершение маршрута в машине состояний
   * (approve / decline_approval, PR-3 чата 1) и уведомление через notify (чат 4).
   */
  onDecision: (requestId: string, outcome: PaidWorkOutcome, actor: StaffUser, reason: string | null) => Promise<void>
  audit: (entry: AuditEntry) => Promise<void>
}

const QUEUE: PaidWorkStatusValue[] = ["PENDING", "AWAITING_PAYMENT", "APPROVED_BEFORE_PAYMENT"]

function person(value: Person | undefined) {
  return value ? { id: value.id, name: `${value.firstName} ${value.lastName}`.trim() } : null
}

export function serializePaidWork(row: PaidWorkRow) {
  const approval = row.approval
  return {
    requestId: row.requestId,
    subject: row.subject,
    status: row.paidWorkStatus,
    statusLabel: PAID_WORK_STATUS_LABELS[row.paidWorkStatus],
    canExecute: canExecutePaidWork(row.paidWorkStatus),
    object: row.premiseLabel ?? row.externalAddress,
    assigneeName: row.assigneeName,
    basis: approval?.basis ?? "",
    conditions: approval?.conditions ?? "",
    amount: approval?.amount ?? null,
    paidAmount: approval?.paidAmount ?? null,
    paidAt: approval?.paidAt?.toISOString() ?? null,
    permitReason: approval?.permitReason ?? null,
    declineReason: approval?.declineReason ?? null,
    decidedAt: approval?.decidedAt?.toISOString() ?? null,
    requiredBy: person(approval?.requiredBy),
    decidedBy: person(approval?.decidedBy),
    events: (approval?.events ?? []).map((event) => ({
      id: event.id,
      type: event.type,
      actor: person(event.actor),
      from: event.fromStatus ? PAID_WORK_STATUS_LABELS[event.fromStatus] : null,
      to: event.toStatus ? PAID_WORK_STATUS_LABELS[event.toStatus] : null,
      comment: event.comment,
      metadata: event.metadata ?? null,
      createdAt: event.createdAt.toISOString(),
    })),
  }
}

type Planned = { change: PaidWorkChange; event: Omit<PaidWorkEventDraft, "actorId" | "fromStatus" | "toStatus"> } | { error: NextResponse }

function plan(input: PaidWorkAction, row: PaidWorkRow, actor: StaffUser, now: Date): Planned {
  const approval = row.approval
  switch (input.action) {
    case "require":
      return { change: { basis: input.basis, requiredById: actor.id }, event: { type: "REQUIRED", comment: input.basis } }
    case "include":
      return { change: {}, event: { type: "COMMENT", comment: input.comment } }
    case "terms": {
      if (input.amount === undefined && input.conditions === undefined) {
        return { error: validationError([{ field: "amount", message: "Укажите сумму или условия" }]) }
      }
      const change: PaidWorkChange = {}
      const metadata: Record<string, string | null> = {}
      if (input.amount !== undefined) {
        change.amount = input.amount
        metadata.amountFrom = approval?.amount ?? null
        metadata.amountTo = input.amount
      }
      if (input.conditions !== undefined) change.conditions = input.conditions
      return { change, event: { type: "TERMS_SET", comment: input.comment || null, metadata } }
    }
    case "approve": {
      const amount = input.amount ?? approval?.amount ?? null
      if (!amount) return { error: validationError([{ field: "amount", message: "Зафиксируйте сумму работ" }]) }
      const change: PaidWorkChange = { amount, decidedById: actor.id, decidedAt: now }
      if (input.conditions !== undefined) change.conditions = input.conditions
      return { change, event: { type: "APPROVED", comment: input.comment || null, metadata: { amount } } }
    }
    case "record_payment": {
      if (input.paidAt.getTime() > now.getTime() + 60_000) {
        return { error: validationError([{ field: "paidAt", message: "Дата оплаты не может быть в будущем" }]) }
      }
      return {
        change: { paidAt: input.paidAt, paidAmount: input.paidAmount },
        event: {
          type: "PAYMENT_RECORDED",
          comment: input.comment || null,
          metadata: { paidAmount: input.paidAmount, paidAt: input.paidAt.toISOString() },
        },
      }
    }
    case "permit_before_payment":
      return {
        change: { permitReason: input.reason, decidedById: actor.id, decidedAt: now },
        event: { type: "PERMITTED_BEFORE_PAYMENT", comment: input.reason },
      }
    case "decline":
      return {
        change: { declineReason: input.reason, decidedById: actor.id, decidedAt: now },
        event: { type: "DECLINED", comment: input.reason },
      }
    case "comment":
      return { change: {}, event: { type: "COMMENT", comment: input.comment } }
  }
}

export function createPaidWorkHandlers(deps: PaidWorkDeps) {
  const now = deps.now ?? (() => new Date())

  async function officer(request: Request): Promise<{ error: NextResponse } | { user: StaffUser }> {
    const disabled = featureGate("paidWorks", deps.env)
    if (disabled) return { error: disabled }
    const user = await deps.requireUser(request)
    if (!user) return { error: unauthorized() }
    // Суммы и финансовые вложения видят только ADMIN и CONTRACT_OFFICER (ТЗ 3.4.3).
    if (!isPaidWorkOfficer(user.role)) return { error: forbidden() }
    return { user }
  }

  async function GET(request: Request): Promise<NextResponse> {
    const gate = await officer(request)
    if ("error" in gate) return gate.error
    const rows = await deps.listQueue(QUEUE)
    return jsonOk({ items: rows.map(serializePaidWork) })
  }

  async function GET_ONE(request: Request, context: { params: Promise<{ requestId: string }> }): Promise<NextResponse> {
    const gate = await officer(request)
    if ("error" in gate) return gate.error
    const { requestId } = await context.params
    const row = await deps.findPaidWork(requestId)
    if (!row) return apiError(404, "NOT_FOUND", "Заявка не найдена.")
    return jsonOk({ paidWork: serializePaidWork(row) })
  }

  async function PATCH(request: Request, context: { params: Promise<{ requestId: string }> }): Promise<NextResponse> {
    const gate = await officer(request)
    if ("error" in gate) return gate.error
    try {
      deps.requireSameOrigin(request)
    } catch {
      return apiError(403, "ORIGIN_DENIED", "Запрос отклонён. Обновите страницу.")
    }
    const { requestId } = await context.params
    const row = await deps.findPaidWork(requestId)
    if (!row) return apiError(404, "NOT_FOUND", "Заявка не найдена.")

    const body = await readJsonObject(request)
    if (!body) return apiError(400, "BAD_REQUEST", "Ожидается JSON-объект.")
    const parsed = paidWorkActionSchema.safeParse(body)
    if (!parsed.success) return validationError(issuesFromZod(parsed.error))
    const input = parsed.data

    const from = row.paidWorkStatus
    if (!paidWorkActionAllowed(input.action, from)) {
      return apiError(
        409,
        "INVALID_TRANSITION",
        `Действие недоступно в статусе «${PAID_WORK_STATUS_LABELS[from]}».`,
      )
    }
    const planned = plan(input, row, gate.user, now())
    if ("error" in planned) return planned.error

    const to = PAID_WORK_TRANSITIONS[input.action].to
    const change = to ? { ...planned.change, status: to } : planned.change
    const applied = await deps.applyChange(requestId, from, change, {
      ...planned.event,
      actorId: gate.user.id,
      fromStatus: to ? from : null,
      toStatus: to,
    })
    if (!applied) return apiError(409, "CONFLICT", "Согласование уже изменили. Обновите страницу.")

    await deps.audit({
      actorId: gate.user.id,
      action: `paid_work.${input.action}`,
      entity: "Request",
      entityId: requestId,
      before: { paidWorkStatus: from },
      after: { paidWorkStatus: to ?? from },
    })

    // Работы начинаются или продолжаются только после согласования (ТЗ 3.4.2–3.4.4).
    if (to && canExecutePaidWork(to) && !canExecutePaidWork(from)) {
      await deps.onDecision(requestId, "executable", gate.user, null)
    } else if (to === "DECLINED") {
      await deps.onDecision(requestId, "declined", gate.user, input.action === "decline" ? input.reason : null)
    }

    const updated = await deps.findPaidWork(requestId)
    if (!updated) return apiError(404, "NOT_FOUND", "Заявка не найдена.")
    return jsonOk({ paidWork: serializePaidWork(updated) })
  }

  return { GET, GET_ONE, PATCH }
}
