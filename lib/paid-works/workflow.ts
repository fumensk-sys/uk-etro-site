import { z } from "zod"
import { CLOSED_REQUEST_STATUSES } from "@/lib/requests/status-view"
import { canExecutePaidWork, type PaidWorkStatusValue } from "./status"

/**
 * Маршрут платных работ ТЗ 3.4.1–3.4.4:
 *
 * NOT_REQUIRED —require→ PENDING (признак «требует согласования», с основанием)
 * PENDING —include→ NOT_REQUIRED (работы входят в договор)
 * PENDING —approve→ AWAITING_PAYMENT (сумма и условия зафиксированы)
 * AWAITING_PAYMENT —record_payment→ APPROVED_PAID (дата, сумма оплаты)
 * AWAITING_PAYMENT —permit_before_payment→ APPROVED_BEFORE_PAYMENT (с основанием)
 * APPROVED_BEFORE_PAYMENT —record_payment→ APPROVED_PAID
 * PENDING, AWAITING_PAYMENT —decline→ DECLINED (с причиной, маршрут завершён)
 * PENDING, AWAITING_PAYMENT —terms→ без смены статуса (изменение условий в истории)
 *
 * Запрос согласования от исполнителя (заявка ON_APPROVAL, ТЗ 3.4.2), пока маршрут не открыт:
 * ответственный открывает маршрут (require), отвечает «входит в договор» (include; после прежнего
 * отказа статус становится NOT_REQUIRED, после оплаты или разрешения не меняется) или отказывает
 * (decline; из NOT_REQUIRED статус становится DECLINED, из завершённого маршрута не меняется).
 * Решение возвращает заявку исполнителю через машину состояний (approve / decline_approval):
 * см. planPaidWorkAction. Повторный круг оплаты по той же заявке не ведём: одно согласование на заявку.
 */

const reason = (message: string, min = 1) =>
  z.string({ invalid_type_error: "Ожидается текст" }).trim().min(min, message).max(2000)
const text = z.string({ invalid_type_error: "Ожидается текст" }).trim().max(4000)

/** Сумма в рублях: число или строка «12 500,50»; хранится строкой Decimal(12,2). */
const money = z.union([z.number(), z.string()], { invalid_type_error: "Сумма — число" }).transform((value, context) => {
  const normalized = String(value).replace(/[\s  ]/g, "").replace(",", ".")
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(normalized) || Number(normalized) <= 0) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "Сумма — положительное число, до двух знаков после запятой" })
    return z.NEVER
  }
  return normalized
})

const isoDate = z
  .string({ invalid_type_error: "Ожидается дата" })
  .refine((value) => !Number.isNaN(Date.parse(value)), "Проверьте дату")
  .transform((value) => new Date(value))

export const paidWorkActionSchema = z.discriminatedUnion(
  "action",
  [
    z.object({ action: z.literal("require"), basis: reason("Укажите основание: договор и категорию работ") }),
    z.object({ action: z.literal("include"), comment: reason("Укажите, по какому договору работы входят в обслуживание") }),
    z.object({ action: z.literal("terms"), amount: money.optional(), conditions: text.optional(), comment: text.optional() }),
    z.object({ action: z.literal("approve"), amount: money.optional(), conditions: text.optional(), comment: text.optional() }),
    z.object({
      action: z.literal("record_payment"),
      paidAt: isoDate,
      paidAmount: money,
      comment: text.optional(),
    }),
    z.object({ action: z.literal("permit_before_payment"), reason: reason("Укажите основание разрешения до оплаты") }),
    // Не короче 3 символов, как причина decline_approval в машине состояний: иначе отказ
    // сохранился бы, а заявка осталась бы на согласовании.
    z.object({ action: z.literal("decline"), reason: reason("Укажите причину отказа (не короче 3 символов)", 3) }),
    z.object({ action: z.literal("comment"), comment: reason("Напишите комментарий") }),
  ],
  { errorMap: () => ({ message: "Неизвестное действие" }) },
)

export type PaidWorkAction = z.infer<typeof paidWorkActionSchema>
export type PaidWorkActionName = PaidWorkAction["action"]

export const PAID_WORK_TRANSITIONS: Record<PaidWorkActionName, { from: readonly PaidWorkStatusValue[]; to: PaidWorkStatusValue | null }> = {
  require: { from: ["NOT_REQUIRED"], to: "PENDING" },
  include: { from: ["PENDING"], to: "NOT_REQUIRED" },
  terms: { from: ["PENDING", "AWAITING_PAYMENT"], to: null },
  approve: { from: ["PENDING"], to: "AWAITING_PAYMENT" },
  record_payment: { from: ["AWAITING_PAYMENT", "APPROVED_BEFORE_PAYMENT"], to: "APPROVED_PAID" },
  permit_before_payment: { from: ["AWAITING_PAYMENT"], to: "APPROVED_BEFORE_PAYMENT" },
  decline: { from: ["PENDING", "AWAITING_PAYMENT"], to: "DECLINED" },
  comment: {
    from: ["NOT_REQUIRED", "PENDING", "AWAITING_PAYMENT", "APPROVED_PAID", "APPROVED_BEFORE_PAYMENT", "DECLINED"],
    to: null,
  },
}

/** Маршрут открыт: решение ещё не принято или оплата не получена — выполнять нельзя. */
export const OPEN_PAID_WORK_STATUSES: readonly PaidWorkStatusValue[] = ["PENDING", "AWAITING_PAYMENT"]

export function isPaidWorkRouteOpen(status: PaidWorkStatusValue): boolean {
  return OPEN_PAID_WORK_STATUSES.includes(status)
}

/** Переход машины состояний заявки, которым решение возвращает её исполнителю. */
export type PaidWorkResolution = "approve" | "decline_approval"

export type PaidWorkStep = {
  /** Новый статус платных работ; null — статус не меняется. */
  to: PaidWorkStatusValue | null
  /** Переход заявки, если она на согласовании (ON_APPROVAL); null — заявку не трогаем. */
  resolves: PaidWorkResolution | null
}

/** Ответ на запрос согласования без открытого маршрута (заявка ON_APPROVAL). */
const ON_APPROVAL_ANSWERS: Partial<Record<PaidWorkActionName, (status: PaidWorkStatusValue) => PaidWorkStatusValue | null>> = {
  include: (status) => (status === "DECLINED" ? "NOT_REQUIRED" : null),
  decline: (status) => (status === "NOT_REQUIRED" ? "DECLINED" : null),
}

/**
 * Что делает действие при текущих статусах платных работ и заявки; null — действие недоступно.
 * Заявку возвращают исполнителю решения, после которых работы можно выполнять (include,
 * разрешение до оплаты, оплата после согласования), и отказ.
 */
export function planPaidWorkAction(
  action: PaidWorkActionName,
  status: PaidWorkStatusValue,
  requestStatus: string,
): PaidWorkStep | null {
  // Завершённой, отклонённой или отменённой заявке признак не ставится: выполнять по ней уже нечего.
  // Открытый раньше маршрут доводится до конца: оплата после разрешения приходит и по выполненной заявке.
  if (action === "require" && (CLOSED_REQUEST_STATUSES as readonly string[]).includes(requestStatus)) return null
  const rule = PAID_WORK_TRANSITIONS[action]
  if (rule.from.includes(status)) {
    const to = rule.to
    let resolves: PaidWorkResolution | null = null
    if (action === "include" || (to !== null && canExecutePaidWork(to) && !canExecutePaidWork(status))) resolves = "approve"
    if (action === "decline") resolves = "decline_approval"
    return { to, resolves }
  }
  const answer = ON_APPROVAL_ANSWERS[action]
  if (answer && requestStatus === "ON_APPROVAL" && !isPaidWorkRouteOpen(status)) {
    return { to: answer(status), resolves: action === "include" ? "approve" : "decline_approval" }
  }
  return null
}

export function paidWorkActionAllowed(action: PaidWorkActionName, status: PaidWorkStatusValue, requestStatus = ""): boolean {
  return planPaidWorkAction(action, status, requestStatus) !== null
}

/** Действия, доступные ответственному сейчас (порядок — как в PAID_WORK_TRANSITIONS). */
export function availablePaidWorkActions(status: PaidWorkStatusValue, requestStatus: string): PaidWorkActionName[] {
  return (Object.keys(PAID_WORK_TRANSITIONS) as PaidWorkActionName[]).filter((action) =>
    paidWorkActionAllowed(action, status, requestStatus),
  )
}

/** Ставят признак, ведут согласование и видят суммы и финансовые вложения (ТЗ 3.4.1, 3.4.3). */
export const PAID_WORK_OFFICER_ROLES = ["ADMIN", "CONTRACT_OFFICER"] as const

export function isPaidWorkOfficer(role: string): boolean {
  return (PAID_WORK_OFFICER_ROLES as readonly string[]).includes(role)
}
