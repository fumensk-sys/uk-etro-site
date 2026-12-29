import type { NextResponse } from "next/server"
import { ApiError } from "@/lib/api/errors"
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
import { issuesFromZod } from "@/lib/inquiries/validation"
import { getRequestStatusLabel } from "@/lib/labels"
import { CLOSED_REQUEST_STATUSES } from "@/lib/requests/status-view"
import {
  isPaidWorkDocumentKind,
  PAID_WORK_DOCUMENT_LABELS,
  type PaidWorkDocumentKindValue,
} from "./documents"
import { PAID_WORK_STATUS_LABELS, canExecutePaidWork, type PaidWorkStatusValue } from "./status"
import {
  availablePaidWorkActions,
  isPaidWorkOfficer,
  paidWorkActionSchema,
  planPaidWorkAction,
  type PaidWorkAction,
  type PaidWorkActionName,
  type PaidWorkResolution,
  type PaidWorkStep,
} from "./workflow"

/**
 * API платных работ ТЗ 3.4 для договорного подразделения:
 * - GET   /api/paid-works                         — очередь: маршрут открыт или исполнитель просит согласования;
 * - GET   /api/paid-works/[requestId]             — карточка с суммами, документами и историей;
 * - PATCH /api/paid-works/[requestId]             — действие маршрута (lib/paid-works/workflow.ts);
 * - POST  /api/paid-works/[requestId]/documents   — документ: предложение, договор, счёт PDF, оплата.
 * Исполнитель этих маршрутов не видит: ему решение отдаёт lib/paid-works/status.ts.
 */

export type PaidWorkEventKind =
  | "REQUIRED"
  | "INCLUDED"
  | "TERMS_SET"
  | "APPROVED"
  | "PAYMENT_RECORDED"
  | "PERMITTED_BEFORE_PAYMENT"
  | "DECLINED"
  | "DOCUMENT_ADDED"
  | "COMMENT"

type Person = { id: string; firstName: string; lastName: string } | null

export type PaidWorkDocumentRow = {
  id: string
  kind: PaidWorkDocumentKindValue
  fileName: string
  mime: string
  size: number
  url: string
  uploadedBy?: Person
  createdAt: Date
}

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
  /** Версия согласования: два одновременных решения по одной заявке не записываются дважды. */
  updatedAt?: Date
  requiredBy?: Person
  decidedBy?: Person
  documents?: PaidWorkDocumentRow[]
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
  requestNumber?: number | null
  parentId?: string | null
  depth?: number
  subject: string
  paidWorkStatus: PaidWorkStatusValue
  /** Статус заявки в машине состояний: ON_APPROVAL — исполнитель ждёт решения. */
  requestStatus: string
  externalAddress: string
  premiseLabel: string | null
  assigneeName: string | null
  /** Карточку заявки этот пользователь открыть может (requestAccessWhere): иначе ссылки на неё нет. */
  canOpenRequest?: boolean
  /** Описание заявки арендатора: договорному отделу нужно видеть, о каких работах речь. */
  requestDescription?: string
  /** Последняя передача на согласование: описание дополнительных работ от мастера (submit_for_approval). */
  submission?: { comment: string; at: Date; actor?: Person } | null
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
  /** null — снять прежнюю причину отказа: новый запрос мастера ответили «входит в договор». */
  declineReason?: string | null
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

export type PaidWorkMeta = { ip: string | null; userAgent: string | null }

/** Для истории заявки (RequestEvent) и журнала (AuditLog), которые пишутся в той же транзакции. */
export type PaidWorkCommit = {
  action: PaidWorkActionName
  actorId: string
  reason: string | null
  meta: PaidWorkMeta
}

export type PaidWorkQueueFilter = { paidStatuses: PaidWorkStatusValue[]; requestStatuses: string[] }

export type PaidWorkTransition = { status: string; assignedToId: string | null; replayed: boolean }

export type PaidWorkDocumentInput = {
  requestId: string
  kind: PaidWorkDocumentKindValue
  file: File
  actor: StaffUser
  idempotencyKey?: string
  meta: PaidWorkMeta
}

export type PaidWorkDeps = {
  env?: Env
  now?: () => Date
  requireSameOrigin: (request: Request) => void
  requireUser: (request: Request) => Promise<StaffUser | null>
  clientIp?: (request: Request) => string | null
  /** Очередь, которую видит viewer (правило видимости — в production.ts). */
  listQueue: (filter: PaidWorkQueueFilter, viewer: StaffUser) => Promise<PaidWorkRow[]>
  /**
   * Заявка для раздела; null — её нет или viewer её в «Платных работах» не видит. После действия
   * (visibleOnly: false) читается без проверки видимости: решение могло вывести заявку из маршрута.
   */
  findPaidWork: (requestId: string, viewer: StaffUser, options?: { visibleOnly?: boolean }) => Promise<PaidWorkRow | null>
  /**
   * Меняет статус, только если он всё ещё expectedStatus, а согласование — всё ещё версии
   * expectedVersion (иначе null), создаёт согласование при первом действии; в той же транзакции
   * пишет событие маршрута, RequestEvent и AuditLog. Возвращает id события маршрута — по нему
   * строится ключ идемпотентности перехода заявки.
   */
  applyChange: (
    requestId: string,
    expectedStatus: PaidWorkStatusValue,
    change: PaidWorkChange,
    event: PaidWorkEventDraft,
    commit: PaidWorkCommit,
    expectedVersion?: Date | null,
  ) => Promise<{ eventId: string } | null>
  /**
   * Возврат заявки исполнителю после решения: transition("approve" | "decline_approval") с ключом
   * "paid-work:<id решения>:<переход>" (контракт платформы, раздел 7). null — заявка не на
   * согласовании, переход не нужен. Уведомления участникам шлёт машина состояний (раздел 9).
   */
  onDecision: (
    requestId: string,
    resolution: PaidWorkResolution,
    actor: StaffUser,
    decision: {
      decisionId: string
      reason: string | null
      meta: PaidWorkMeta
      eventType?: PaidWorkEventKind
      paidWorkStatus?: PaidWorkStatusValue
      comment?: string | null
    },
  ) => Promise<PaidWorkTransition | null>
  /** Сохраняет файл через lib/files и документ согласования; null — заявки нет. Ошибки файла — ApiError. */
  addDocument: (input: PaidWorkDocumentInput) => Promise<{ documentId: string; replayed: boolean } | null>
  logError?: (message: string, fields: Record<string, unknown>) => void
}

const QUEUE: PaidWorkStatusValue[] = ["PENDING", "AWAITING_PAYMENT", "APPROVED_BEFORE_PAYMENT"]
const IDEMPOTENCY_KEY = /^[\w.:-]{1,128}$/

function person(value: Person | undefined) {
  return value ? { id: value.id, name: `${value.firstName} ${value.lastName}`.trim() } : null
}

export function serializePaidWork(row: PaidWorkRow) {
  const approval = row.approval
  return {
    requestId: row.requestId,
    requestNumber: typeof row.requestNumber === "number" ? row.requestNumber : null,
    subject: row.subject,
    status: row.paidWorkStatus,
    statusLabel: PAID_WORK_STATUS_LABELS[row.paidWorkStatus],
    canExecute: canExecutePaidWork(row.paidWorkStatus),
    requestStatus: row.requestStatus,
    requestStatusLabel: getRequestStatusLabel(row.requestStatus),
    awaitingDecision: row.requestStatus === "ON_APPROVAL",
    canOpenRequest: row.canOpenRequest ?? true,
    actions: availablePaidWorkActions(row.paidWorkStatus, row.requestStatus),
    object: row.premiseLabel ?? row.externalAddress,
    assigneeName: row.assigneeName,
    requestDescription: row.requestDescription ?? "",
    submission: row.submission
      ? { comment: row.submission.comment, at: row.submission.at.toISOString(), actor: person(row.submission.actor) }
      : null,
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
    documents: (approval?.documents ?? []).map((document) => ({
      id: document.id,
      kind: document.kind,
      kindLabel: PAID_WORK_DOCUMENT_LABELS[document.kind],
      fileName: document.fileName,
      mime: document.mime,
      size: document.size,
      url: document.url,
      uploadedBy: person(document.uploadedBy),
      createdAt: document.createdAt.toISOString(),
    })),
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

function plan(input: PaidWorkAction, row: PaidWorkRow, step: PaidWorkStep, actor: StaffUser, now: Date): Planned {
  const approval = row.approval
  switch (input.action) {
    case "require":
      return { change: { basis: input.basis, requiredById: actor.id }, event: { type: "REQUIRED", comment: input.basis } }
    case "include":
      // Работы входят в договор: прежняя причина отказа (новый запрос мастера после отказа) снимается.
      return { change: step.to === "NOT_REQUIRED" ? { declineReason: null } : {}, event: { type: "INCLUDED", comment: input.comment } }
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
      // Отказ по новому запросу согласования после завершённого маршрута прежнее решение не переписывает.
      return {
        change: step.to === "DECLINED" ? { declineReason: input.reason, decidedById: actor.id, decidedAt: now } : {},
        event: { type: "DECLINED", comment: input.reason },
      }
    case "comment":
      return { change: {}, event: { type: "COMMENT", comment: input.comment } }
  }
}

function reasonOf(input: PaidWorkAction): string | null {
  if (input.action === "decline" || input.action === "permit_before_payment") return input.reason
  return null
}

export function createPaidWorkHandlers(deps: PaidWorkDeps) {
  const now = deps.now ?? (() => new Date())
  const meta = (request: Request): PaidWorkMeta => ({
    ip: deps.clientIp?.(request) ?? null,
    userAgent: request.headers.get("user-agent"),
  })

  async function officer(request: Request): Promise<{ error: NextResponse } | { user: StaffUser }> {
    const disabled = featureGate("paidWorks", deps.env)
    if (disabled) return { error: disabled }
    const user = await deps.requireUser(request)
    if (!user) return { error: unauthorized() }
    // Суммы и финансовые вложения видят только ADMIN и CONTRACT_OFFICER (ТЗ 3.4.3).
    if (!isPaidWorkOfficer(user.role)) return { error: forbidden() }
    return { user }
  }

  function sameOrigin(request: Request): NextResponse | null {
    try {
      deps.requireSameOrigin(request)
      return null
    } catch {
      return apiError(403, "ORIGIN_DENIED", "Запрос отклонён. Обновите страницу.")
    }
  }

  async function GET(request: Request): Promise<NextResponse> {
    const gate = await officer(request)
    if ("error" in gate) return gate.error
    // ?include=paid добавляет оплаченные работы: они остаются в разделе вкладкой «Оплаченные».
    const includePaid = new URL(request.url).searchParams.get("include") === "paid"
    const paidStatuses: PaidWorkStatusValue[] = includePaid ? [...QUEUE, "APPROVED_PAID"] : QUEUE
    const rows = await deps.listQueue({ paidStatuses, requestStatuses: ["ON_APPROVAL"] }, gate.user)
    return jsonOk({ items: rows.map(serializePaidWork) })
  }

  async function GET_ONE(request: Request, context: { params: Promise<{ requestId: string }> }): Promise<NextResponse> {
    const gate = await officer(request)
    if ("error" in gate) return gate.error
    const { requestId } = await context.params
    const row = await deps.findPaidWork(requestId, gate.user)
    if (!row) return apiError(404, "NOT_FOUND", "Заявка не найдена.")
    return jsonOk({ paidWork: serializePaidWork(row) })
  }

  async function PATCH(request: Request, context: { params: Promise<{ requestId: string }> }): Promise<NextResponse> {
    const gate = await officer(request)
    if ("error" in gate) return gate.error
    const denied = sameOrigin(request)
    if (denied) return denied
    const { requestId: requested } = await context.params
    const row = await deps.findPaidWork(requested, gate.user)
    if (!row) return apiError(404, "NOT_FOUND", "Заявка не найдена.")
    if (row.depth === 1 || (row.parentId !== undefined && row.parentId !== null)) {
      return apiError(409, "SUBTASK_PAID_WORK_FORBIDDEN", "Согласование платных работ запрещено для подзадач.")
    }
    const requestId = row.requestId

    const body = await readJsonObject(request)
    if (!body) return apiError(400, "BAD_REQUEST", "Ожидается JSON-объект.")
    const parsed = paidWorkActionSchema.safeParse(body)
    if (!parsed.success) return validationError(issuesFromZod(parsed.error))
    const input = parsed.data

    const from = row.paidWorkStatus
    const step = planPaidWorkAction(input.action, from, row.requestStatus)
    if (!step) {
      const closed = input.action === "require" && (CLOSED_REQUEST_STATUSES as readonly string[]).includes(row.requestStatus)
      return apiError(
        409,
        "INVALID_TRANSITION",
        closed
          ? "Заявка закрыта: признак «Требует согласования» на ней не ставится."
          : `Действие недоступно в статусе «${PAID_WORK_STATUS_LABELS[from]}».`,
      )
    }
    const planned = plan(input, row, step, gate.user, now())
    if ("error" in planned) return planned.error

    const to = step.to
    const change = to ? { ...planned.change, status: to } : planned.change
    const requestMeta = meta(request)
    const reason = reasonOf(input)
    const applied = await deps.applyChange(
      requestId,
      from,
      change,
      { ...planned.event, actorId: gate.user.id, fromStatus: to ? from : null, toStatus: to },
      { action: input.action, actorId: gate.user.id, reason, meta: requestMeta },
      row.approval?.updatedAt ?? null,
    )
    if (!applied) return apiError(409, "CONFLICT", "Согласование уже изменили. Обновите страницу.")

    // Решение записано (сначала paidWorkStatus, затем переход — контракт платформы, раздел 7):
    // заявка на согласовании возвращается исполнителю (ТЗ 3.4.3) или получает отказ (ТЗ 3.4.4).
    let transition: PaidWorkTransition | null = null
    let warning: string | undefined
    if (step.resolves) {
      try {
        transition = await deps.onDecision(requestId, step.resolves, gate.user, {
          decisionId: applied.eventId,
          reason,
          meta: requestMeta,
          eventType: planned.event.type,
          paidWorkStatus: to ?? from,
          comment: planned.event.comment,
        })
      } catch (error) {
        deps.logError?.("Решение по платным работам записано, заявка не вернулась исполнителю", {
          requestId,
          resolution: step.resolves,
          code: error instanceof ApiError ? error.code : undefined,
          error: error instanceof Error ? error.message : String(error),
        })
        const detail = error instanceof ApiError ? ` ${error.message}` : ""
        warning = `Решение сохранено, но заявка не вернулась исполнителю.${detail} Повторите решение по заявке.`
      }
    }

    const updated = await deps.findPaidWork(requestId, gate.user, { visibleOnly: false })
    if (!updated) return apiError(404, "NOT_FOUND", "Заявка не найдена.")
    return jsonOk({ paidWork: serializePaidWork(updated), request: transition, ...(warning ? { warning } : {}) })
  }

  async function POST_DOCUMENT(
    request: Request,
    context: { params: Promise<{ requestId: string }> },
  ): Promise<NextResponse> {
    const gate = await officer(request)
    if ("error" in gate) return gate.error
    const denied = sameOrigin(request)
    if (denied) return denied
    const { requestId: requested } = await context.params
    // Документ прикладывают только к заявке, которую видно в разделе (как GET и PATCH): иначе 404.
    const found = await deps.findPaidWork(requested, gate.user)
    if (!found) return apiError(404, "NOT_FOUND", "Заявка не найдена.")
    if (found.depth === 1 || (found.parentId !== undefined && found.parentId !== null)) {
      return apiError(409, "SUBTASK_PAID_WORK_FORBIDDEN", "Согласование платных работ запрещено для подзадач.")
    }
    const requestId = found.requestId

    const idempotencyKey = request.headers.get("idempotency-key")?.trim() || undefined
    if (idempotencyKey && !IDEMPOTENCY_KEY.test(idempotencyKey)) {
      return apiError(400, "BAD_REQUEST", "Ключ повтора: до 128 латинских букв, цифр и знаков . _ : -")
    }
    let form: FormData
    try {
      form = await request.formData()
    } catch {
      return apiError(400, "BAD_REQUEST", "Ожидается форма с файлом.")
    }
    const kind = form.get("kind")
    const file = form.get("file")
    if (!isPaidWorkDocumentKind(kind)) return validationError([{ field: "kind", message: "Выберите вид документа" }])
    if (!(file instanceof File)) return validationError([{ field: "file", message: "Приложите файл" }])

    let saved: { documentId: string; replayed: boolean } | null
    try {
      saved = await deps.addDocument({ requestId, kind, file, actor: gate.user, idempotencyKey, meta: meta(request) })
    } catch (error) {
      // 413 FILE_TOO_LARGE, 415 FILE_TYPE_NOT_ALLOWED, 400 FILE_EMPTY из lib/files.
      if (error instanceof ApiError) {
        return apiError(error.status, error.code, error.message, { details: error.details, headers: error.headers })
      }
      throw error
    }
    if (!saved) return apiError(404, "NOT_FOUND", "Заявка не найдена.")
    const updated = await deps.findPaidWork(requestId, gate.user, { visibleOnly: false })
    if (!updated) return apiError(404, "NOT_FOUND", "Заявка не найдена.")
    return jsonOk({ paidWork: serializePaidWork(updated), documentId: saved.documentId }, saved.replayed ? 200 : 201)
  }

  return { GET, GET_ONE, PATCH, POST_DOCUMENT }
}
