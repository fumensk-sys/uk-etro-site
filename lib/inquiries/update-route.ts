import type { NextResponse } from "next/server"
import { z } from "zod"
import { canViewInquiry, inquiryAccessWhere, type InquiryActor } from "./access"
import {
  apiError,
  featureGate,
  forbidden,
  jsonOk,
  readJsonObject,
  unauthorized,
  validationError,
  type Env,
} from "./http"
import {
  INQUIRY_STATUSES,
  INQUIRY_STATUS_LABELS,
  normalizeInquiryStatus,
  type LeadEventTypeValue,
  type LeadStatusValue,
} from "./labels"
import type { StaffUser } from "./route"
import type { AuditEntry } from "./routing-rules-route"
import { serializeInquiryDetail, type InquiryDetailRow } from "./serializers"
import { issuesFromZod } from "./validation"
import { canAssignInquiries, canTransition } from "./workflow"

/**
 * PATCH /api/inquiries/[id] — обработка обращения сотрудником (ТЗ 3.1.3):
 * смена статуса, назначение ответственного, комментарий, связь с контрагентом
 * и рабочей заявкой. Одно действие за запрос, каждое пишет событие в историю.
 */

const comment = z.string({ invalid_type_error: "Ожидается текст" }).trim().max(2000, "Не длиннее 2000 символов")
const optionalId = z.string().trim().min(1).max(64).nullable()

export const inquiryUpdateSchema = z.discriminatedUnion(
  "action",
  [
    z.object({
      action: z.literal("status"),
      status: z.enum(INQUIRY_STATUSES, { message: "Неизвестный статус" }),
      comment: comment.optional(),
      closeReason: comment.optional(),
    }),
    z.object({ action: z.literal("assign"), assigneeId: optionalId }),
    z.object({ action: z.literal("comment"), comment: comment.min(1, "Напишите комментарий") }),
    z.object({
      action: z.literal("link"),
      counterpartyId: optionalId.optional(),
      requestId: optionalId.optional(),
    }),
  ],
  { errorMap: () => ({ message: "Неизвестное действие" }) },
)

export type InquiryUpdateInput = z.infer<typeof inquiryUpdateSchema>

export type InquiryState = {
  id: string
  status: LeadStatusValue
  assigneeId: string | null
  departmentId: string | null
  counterpartyId: string | null
  requestId: string | null
}

export type InquiryChange = {
  status?: LeadStatusValue
  assigneeId?: string | null
  counterpartyId?: string | null
  requestId?: string | null
  closeReason?: string | null
}

export type InquiryEventDraft = {
  type: LeadEventTypeValue
  actorId: string
  fromStatus?: LeadStatusValue | null
  toStatus?: LeadStatusValue | null
  comment?: string | null
  metadata?: Record<string, string | null>
}

export type InquiryUpdateDeps = {
  env?: Env
  requireSameOrigin: (request: Request) => void
  requireUser: (request: Request) => Promise<StaffUser | null>
  managedDepartmentIds?: (user: StaffUser) => Promise<string[]>
  findState: (id: string) => Promise<InquiryState | null>
  /** Меняет обращение, только если его статус всё ещё expectedStatus; false — его изменили параллельно. */
  applyChange: (id: string, expectedStatus: LeadStatusValue, change: InquiryChange, event: InquiryEventDraft) => Promise<boolean>
  isEligibleAssignee: (userId: string) => Promise<boolean>
  isCounterparty: (userId: string) => Promise<boolean>
  requestExists: (requestId: string) => Promise<boolean>
  findInquiry: (id: string) => Promise<InquiryDetailRow | null>
  audit: (entry: AuditEntry) => Promise<void>
}

type Planned = { change: InquiryChange; event: Omit<InquiryEventDraft, "actorId"> } | { error: NextResponse }

const notFound = () => apiError(404, "NOT_FOUND", "Обращение не найдено.")
const conflict = () => apiError(409, "CONFLICT", "Обращение уже изменили. Обновите страницу.")

export function createInquiryUpdateHandler(deps: InquiryUpdateDeps) {
  async function plan(input: InquiryUpdateInput, state: InquiryState, actor: InquiryActor): Promise<Planned> {
    const current = normalizeInquiryStatus(state.status)
    switch (input.action) {
      case "status": {
        if (input.status === current) {
          return { error: validationError([{ field: "status", message: "Обращение уже в этом статусе" }]) }
        }
        if (!canTransition(current, input.status)) {
          return {
            error: apiError(
              409,
              "INVALID_TRANSITION",
              `Из статуса «${INQUIRY_STATUS_LABELS[current]}» нельзя перейти в «${INQUIRY_STATUS_LABELS[input.status]}».`,
            ),
          }
        }
        const closeReason = input.closeReason?.trim() || null
        if (input.status === "CLOSED" && !closeReason) {
          return { error: validationError([{ field: "closeReason", message: "Укажите причину отказа или закрытия" }]) }
        }
        return {
          change: { status: input.status, closeReason: input.status === "CLOSED" ? closeReason : null },
          event: {
            type: "STATUS_CHANGED",
            fromStatus: state.status,
            toStatus: input.status,
            comment: (input.status === "CLOSED" ? closeReason : input.comment?.trim()) || null,
          },
        }
      }
      case "assign": {
        if (!canAssignInquiries(actor.role)) return { error: forbidden() }
        if (input.assigneeId === state.assigneeId) {
          return { error: validationError([{ field: "assigneeId", message: "Этот сотрудник уже ответственный" }]) }
        }
        if (input.assigneeId && !(await deps.isEligibleAssignee(input.assigneeId))) {
          return { error: validationError([{ field: "assigneeId", message: "Выберите активного сотрудника" }]) }
        }
        return {
          change: { assigneeId: input.assigneeId },
          event: { type: "ASSIGNED", metadata: { from: state.assigneeId, to: input.assigneeId } },
        }
      }
      case "comment":
        return { change: {}, event: { type: "COMMENT", comment: input.comment } }
      case "link": {
        // Связь с арендатором и заявкой — не мастеру: проверка существования id не должна раскрывать
        // чужие заявки и учётные записи (аудит 3.7).
        if (actor.role === "EMPLOYEE") return { error: forbidden() }
        if (input.counterpartyId === undefined && input.requestId === undefined) {
          return { error: validationError([{ field: "action", message: "Укажите контрагента или заявку" }]) }
        }
        if (current === "CLOSED") {
          return { error: apiError(409, "INQUIRY_CLOSED", "Закрытое обращение нельзя связать. Сначала верните его в работу.") }
        }
        if (input.counterpartyId && !(await deps.isCounterparty(input.counterpartyId))) {
          return { error: validationError([{ field: "counterpartyId", message: "Контрагент не найден" }]) }
        }
        if (input.requestId && !(await deps.requestExists(input.requestId))) {
          return { error: validationError([{ field: "requestId", message: "Заявка не найдена" }]) }
        }
        const change: InquiryChange = {}
        const metadata: Record<string, string | null> = {}
        if (input.counterpartyId !== undefined) {
          change.counterpartyId = input.counterpartyId
          metadata.counterpartyId = input.counterpartyId
        }
        if (input.requestId !== undefined) {
          change.requestId = input.requestId
          metadata.requestId = input.requestId
        }
        return { change, event: { type: "LINKED", metadata } }
      }
    }
  }

  return async function PATCH(request: Request, context: { params: Promise<{ id: string }> }): Promise<NextResponse> {
    const disabled = featureGate("inquiries", deps.env)
    if (disabled) return disabled
    try {
      deps.requireSameOrigin(request)
    } catch {
      return apiError(403, "ORIGIN_DENIED", "Запрос отклонён. Обновите страницу.")
    }
    const user = await deps.requireUser(request)
    if (!user) return unauthorized()
    const actor: InquiryActor = {
      id: user.id,
      role: user.role,
      departmentId: user.departmentId ?? null,
      managedDepartmentIds:
        user.role === "DEPT_HEAD" && deps.managedDepartmentIds ? await deps.managedDepartmentIds(user) : [],
    }
    if (!inquiryAccessWhere(actor)) return forbidden()

    const { id } = await context.params
    const state = await deps.findState(id)
    // Чужое обращение неотличимо от несуществующего.
    if (!state || !canViewInquiry(actor, state)) return notFound()

    const body = await readJsonObject(request)
    if (!body) return apiError(400, "BAD_REQUEST", "Ожидается JSON-объект.")
    const parsed = inquiryUpdateSchema.safeParse(body)
    if (!parsed.success) return validationError(issuesFromZod(parsed.error))

    const planned = await plan(parsed.data, state, actor)
    if ("error" in planned) return planned.error

    const applied = await deps.applyChange(id, state.status, planned.change, { ...planned.event, actorId: actor.id })
    if (!applied) return conflict()

    await deps.audit({
      actorId: actor.id,
      action: `inquiry.${parsed.data.action}`,
      entity: "Lead",
      entityId: id,
      before: {
        status: state.status,
        assigneeId: state.assigneeId,
        counterpartyId: state.counterpartyId,
        requestId: state.requestId,
      },
      after: { ...planned.change },
    })

    const row = await deps.findInquiry(id)
    if (!row) return notFound()
    return jsonOk({ inquiry: serializeInquiryDetail(row) })
  }
}
