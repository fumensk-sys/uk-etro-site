import { z } from "zod"
import type { PaidWorkStatusValue } from "./status"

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
 */

const reason = (message: string) => z.string({ invalid_type_error: "Ожидается текст" }).trim().min(1, message).max(2000)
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
    z.object({ action: z.literal("decline"), reason: reason("Укажите причину отказа") }),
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

export function paidWorkActionAllowed(action: PaidWorkActionName, status: PaidWorkStatusValue): boolean {
  return PAID_WORK_TRANSITIONS[action].from.includes(status)
}

/** Ставят признак, ведут согласование и видят суммы и финансовые вложения (ТЗ 3.4.1, 3.4.3). */
export const PAID_WORK_OFFICER_ROLES = ["ADMIN", "CONTRACT_OFFICER"] as const

export function isPaidWorkOfficer(role: string): boolean {
  return (PAID_WORK_OFFICER_ROLES as readonly string[]).includes(role)
}
