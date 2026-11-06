import { z } from "zod"

/**
 * Действия исполнителя над заданием (ТЗ 3.2.2, 3.2.5). Таблица переходов — контракт платформы,
 * раздел 7; здесь только то, что кабинет показывает исполнителю, и проверка данных формы.
 * Переход выполняет transition() платформы (lib/employee/platform.ts).
 */

export const EMPLOYEE_ACTIONS = ["accept", "start", "submit_for_approval", "pause", "resume", "complete"] as const
export type EmployeeAction = (typeof EMPLOYEE_ACTIONS)[number]

const FROM: Record<EmployeeAction, readonly string[]> = {
  accept: ["ASSIGNED"],
  start: ["ACCEPTED", "RETURNED"],
  submit_for_approval: ["ACCEPTED", "IN_PROGRESS"],
  pause: ["ACCEPTED", "IN_PROGRESS"],
  resume: ["PAUSED", "CLARIFICATION"],
  complete: ["IN_PROGRESS"],
}

export const ACTION_LABELS: Record<EmployeeAction, string> = {
  accept: "Принять",
  start: "Начать работу",
  submit_for_approval: "Передать на согласование",
  pause: "Приостановить",
  resume: "Возобновить работу",
  complete: "Завершить",
}

// Порядок кнопок: первое действие — основное.
const ORDER: EmployeeAction[] = ["accept", "start", "resume", "complete", "pause", "submit_for_approval"]

// Пока платные работы ждут решения договорного отдела или оплаты, работы не начинают, не возобновляют
// и не завершают (ТЗ 3.4.3): машина состояний отвечает 409 PAID_WORK_NOT_APPROVED (охранник чата 2).
const PAID_WORK_PENDING_BLOCKS: readonly EmployeeAction[] = ["start", "resume", "complete"]

export function availableActions(status: string, options: { paidWorkPending?: boolean } = {}): EmployeeAction[] {
  const current = status.toUpperCase()
  return ORDER.filter(
    (action) => FROM[action].includes(current) && !(options.paidWorkPending && PAID_WORK_PENDING_BLOCKS.includes(action)),
  )
}

// Список причин утверждается вместе с макетом (вопрос заказчику в inputs-from-customer.md).
export const PAUSE_REASONS = [
  "Нет доступа в помещение",
  "Нужны материалы или запчасти",
  "Арендатор попросил перенести",
  "Нужен другой специалист",
  "Другая причина",
] as const
export const OTHER_REASON = "Другая причина"

const comment = z.string().trim().max(2000, "Комментарий не длиннее 2000 символов").optional()

const pauseSchema = z
  .object({ reason: z.enum(PAUSE_REASONS, { message: "Выберите причину" }), comment })
  .strict()
  .refine((value) => value.reason !== OTHER_REASON || (value.comment?.length ?? 0) >= 5, {
    message: "Опишите причину",
    path: ["comment"],
  })

const approvalSchema = z
  .object({ comment: z.string().trim().min(5, "Опишите дополнительные работы").max(2000) })
  .strict()

const completeSchema = z
  .object({
    acceptance: z.enum(["ACCEPTED", "ABSENT", "REFUSED"], { message: "Укажите, кто принял работу" }),
    acceptedByName: z.string().trim().max(200).optional(),
    acceptedAt: z.string().datetime({ offset: true, message: "Неверные дата и время" }).optional(),
    acceptanceReason: z.string().trim().max(2000).optional(),
    // Подпись принимающего: id записи RequestPhoto со stage SIGNATURE, загруженной перед завершением.
    signatureId: z.string().trim().min(1).max(100).optional(),
    comment,
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.acceptance === "ACCEPTED") {
      // Имя и фамилия: два слова минимум (ТЗ 3.2.5).
      if (!value.acceptedByName || value.acceptedByName.split(/\s+/).filter(Boolean).length < 2) {
        ctx.addIssue({ code: "custom", path: ["acceptedByName"], message: "Укажите имя и фамилию принимающего" })
      }
    } else if (!value.acceptanceReason || value.acceptanceReason.length < 5) {
      ctx.addIssue({ code: "custom", path: ["acceptanceReason"], message: "Укажите причину" })
    }
  })

const emptySchema = z.object({ comment }).strict()

export const actionRequestSchema = z
  .object({
    action: z.enum(EMPLOYEE_ACTIONS, { message: "Неизвестное действие" }),
    // Ключ идемпотентности: один на намерение пользователя, повтор после сбоя связи шлёт тот же ключ (ТЗ 3.2.3).
    idempotencyKey: z.string().trim().min(8).max(100).regex(/^[\w-]+$/, "Неверный ключ запроса"),
    payload: z.unknown().optional(),
  })
  .strict()

const PAYLOAD_SCHEMAS: Record<EmployeeAction, z.ZodType> = {
  accept: emptySchema,
  start: emptySchema,
  resume: emptySchema,
  pause: pauseSchema,
  submit_for_approval: approvalSchema,
  complete: completeSchema,
}

export type ParsedAction =
  | { ok: true; action: EmployeeAction; idempotencyKey: string; payload: Record<string, unknown> }
  | { ok: false; issues: Array<{ path: string; message: string }> }

function issues(error: z.ZodError) {
  return error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message }))
}

/** Разбирает тело запроса и приводит payload к полям transition() из контракта платформы. */
export function parseActionRequest(body: unknown, now: Date): ParsedAction {
  const head = actionRequestSchema.safeParse(body)
  if (!head.success) return { ok: false, issues: issues(head.error) }
  const parsed = PAYLOAD_SCHEMAS[head.data.action].safeParse(head.data.payload ?? {})
  if (!parsed.success) return { ok: false, issues: issues(parsed.error) }
  const data = parsed.data as Record<string, unknown>
  let payload: Record<string, unknown> = data
  if (head.data.action === "pause") {
    const { reason, comment: note } = data as { reason: string; comment?: string }
    payload = { reason: note ? `${reason}: ${note}` : reason, pauseReason: reason, comment: note }
  }
  if (head.data.action === "complete") {
    const value = data as z.infer<typeof completeSchema>
    payload = {
      acceptance: value.acceptance,
      acceptedByName: value.acceptance === "ACCEPTED" ? value.acceptedByName : undefined,
      acceptedAt: value.acceptance === "ACCEPTED" ? (value.acceptedAt ?? now.toISOString()) : undefined,
      acceptanceReason: value.acceptance === "ACCEPTED" ? undefined : value.acceptanceReason,
      signatureId: value.acceptance === "ACCEPTED" ? value.signatureId : undefined,
      comment: value.comment,
    }
  }
  return { ok: true, action: head.data.action, idempotencyKey: head.data.idempotencyKey, payload }
}

export type PhotoRule = { photosBeforeRequired: boolean; photosAfterRequired: boolean }
export type PhotoCounts = {
  before: number
  after: number
  uploading: number
  /** Фото «после», снятые после возврата на доработку; null или нет поля — задание не на доработке. */
  freshAfter?: number | null
}

/**
 * Чего не хватает для завершения (ТЗ 3.2.4, 3.2.5, сценарий приёмки 3): обязательные по виду работ фото
 * и подпись принимающего, если работу принял представитель на объекте. После возврата на доработку —
 * при любом виде работ — нужно хотя бы одно новое фото «после» (решение PM 06.11); оно же закрывает
 * обязательное фото «после». Незавершённая загрузка не считается сохранённой. Одна функция для телефона,
 * маршрута действий и проверки перехода complete.
 */
export function missingForCompletion(rule: PhotoRule | null, photos: PhotoCounts, needs: { signature?: boolean } = {}): string[] {
  const missing: string[] = []
  if (rule?.photosBeforeRequired && photos.before === 0) missing.push("фото до начала работ")
  if (typeof photos.freshAfter === "number") {
    if (photos.freshAfter === 0) missing.push(REWORK_PHOTO_MISSING)
  } else if (rule?.photosAfterRequired && photos.after === 0) missing.push("фото после выполнения")
  if (needs.signature) missing.push(SIGNATURE_MISSING)
  if (photos.uploading > 0) missing.push("дождаться загрузки фото")
  return missing
}

export const SIGNATURE_MISSING = "подпись принимающего"
export const REWORK_PHOTO_MISSING = "новое фото после доработки"

export function completionBlockedMessage(missing: string[]): string {
  return `Чтобы завершить, нужно: ${missing.join(", ")}.`
}

export function completionIssues(missing: string[]): Array<{ path: string; message: string }> {
  return missing.map((message) => ({ path: message === SIGNATURE_MISSING ? "signature" : "photos", message }))
}
