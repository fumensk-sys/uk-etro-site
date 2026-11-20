/**
 * Схемы запросов API приборов учёта. Здесь проверяются типы и обязательность полей;
 * значения показаний, даты и периоды проверяет lib/billing/readings.ts, чтобы ответ
 * нёс предметный код (LESS_THAN_PREVIOUS, DUPLICATE_PERIOD и т. п.).
 */

import { z } from "zod"
import { isIsoDate, isPeriod, MAX_PERIOD_START_DAY, MIN_PERIOD_START_DAY } from "./period"
import { METER_RESOURCES } from "./meters-store"

const id = z.string().trim().min(1).max(64)

/** Число строкой ("1257,5" не принимается — разделитель точка) или числом JSON. */
const decimal = z.union([z.string().trim().min(1), z.number().finite()]).transform((value) => String(value))

const isoDate = z.string().refine(isIsoDate, { message: "Дата в формате ГГГГ-ММ-ДД." })

const period = z.string().refine(isPeriod, { message: "Период в формате ГГГГ-ММ." })

/** День начала расчётного периода: 1 — календарный месяц, тепло 26, вода 22 (1…28). */
const periodStartDay = z.number().int().min(MIN_PERIOD_START_DAY).max(MAX_PERIOD_START_DAY)

const reason = z.string().trim().min(3, "Укажите причину (не короче 3 символов).").max(1000)

const queryFlag = z
  .enum(["true", "false", "1", "0"])
  .optional()
  .transform((value) => (value === undefined ? undefined : value === "true" || value === "1"))

export const meterCreateSchema = z
  .object({
    serialNumber: z.string().trim().min(1, "Укажите заводской номер прибора.").max(64),
    resource: z.enum(METER_RESOURCES),
    unit: z.string().trim().min(1).max(16).optional(),
    buildingId: id,
    premiseId: id.nullable().optional(),
    isShared: z.boolean().optional(),
    groupName: z.string().trim().max(200).optional(),
    responsibleId: id.nullable().optional(),
    installedAt: isoDate,
    initialValue: decimal,
    coefficient: decimal.optional(),
    periodStartDay: periodStartDay.optional(),
    note: z.string().trim().max(2000).optional(),
  })
  .strict()

export type MeterCreateInput = z.infer<typeof meterCreateSchema>

export const meterUpdateSchema = z
  .object({
    serialNumber: z.string().trim().min(1, "Укажите заводской номер прибора.").max(64).optional(),
    resource: z.enum(METER_RESOURCES).optional(),
    unit: z.string().trim().min(1).max(16).optional(),
    buildingId: id.optional(),
    premiseId: id.nullable().optional(),
    isShared: z.boolean().optional(),
    groupName: z.string().trim().max(200).optional(),
    responsibleId: id.nullable().optional(),
    installedAt: isoDate.optional(),
    initialValue: decimal.optional(),
    coefficient: decimal.optional(),
    periodStartDay: periodStartDay.optional(),
    note: z.string().trim().max(2000).optional(),
    isArchived: z.boolean().optional(),
  })
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, { message: "Нет изменений." })

export type MeterUpdateInput = z.infer<typeof meterUpdateSchema>

export const meterSharesSchema = z
  .object({
    shares: z.array(z.object({ premiseId: id, percent: decimal }).strict()).max(500),
  })
  .strict()

export type MeterSharesInput = z.infer<typeof meterSharesSchema>

export const readingSubmitSchema = z
  .object({
    kind: z.enum(["REGULAR", "BOUNDARY"]).optional(),
    period: z.string().max(16).nullable().optional(),
    readAt: z.string().max(32),
    value: decimal,
    photoFileId: id.nullable().optional(),
    note: z.string().trim().max(1000).optional(),
  })
  .strict()

export type ReadingSubmitInput = z.infer<typeof readingSubmitSchema>

export const readingReviewSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("CONFIRM") }).strict(),
  z.object({ action: z.literal("RETURN"), reason }).strict(),
  z
    .object({
      action: z.literal("CORRECT"),
      reason,
      kind: z.enum(["REGULAR", "BOUNDARY"]).optional(),
      period: z.string().max(16).nullable().optional(),
      readAt: z.string().max(32).optional(),
      value: decimal.optional(),
      photoFileId: id.nullable().optional(),
      note: z.string().trim().max(1000).optional(),
    })
    .strict(),
])

export type ReadingReviewInput = z.infer<typeof readingReviewSchema>

export const meterEventCreateSchema = z
  .object({
    kind: z.enum(["REPLACEMENT", "RESET"]),
    occurredAt: z.string().max(32),
    finalValue: decimal,
    initialValue: decimal,
    newSerial: z.string().trim().max(64).optional(),
    coefficientAfter: decimal.nullable().optional(),
    reason: z.string().trim().max(1000).optional(),
    photoFileId: id.nullable().optional(),
  })
  .strict()

export type MeterEventCreateInput = z.infer<typeof meterEventCreateSchema>

export const meterEventCancelSchema = z.object({ action: z.literal("CANCEL"), reason }).strict()

export const meterListQuerySchema = z.object({
  buildingId: id.optional(),
  premiseId: id.optional(),
  resource: z.enum(METER_RESOURCES).optional(),
  archived: queryFlag,
  q: z.string().trim().max(100).optional(),
})

export const readingListQuerySchema = z.object({ history: queryFlag })

export const readingQueueQuerySchema = z.object({
  status: z.enum(["SUBMITTED", "CONFIRMED", "RETURNED", "ALL"]).optional(),
  period: period.optional(),
  buildingId: id.optional(),
  meterId: id.optional(),
})

export const consumptionQuerySchema = z.object({ period })
