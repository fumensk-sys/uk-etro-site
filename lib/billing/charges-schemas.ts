/**
 * Схемы запросов API тарифов, расчётов начислений и выгрузок. Цену и даты тарифа
 * проверяет lib/billing/tariffs.ts, чтобы ответ нёс предметный код (INVALID_PRICE,
 * TARIFF_OVERLAP и т. п.).
 */

import { z } from "zod"
import { isPeriod } from "./period"
import { METER_RESOURCES } from "./meters-store"

const id = z.string().trim().min(1).max(64)

/** Число строкой ("12,5" не принимается — разделитель точка) или числом JSON. */
const decimal = z.union([z.string().trim().min(1), z.number().finite()]).transform((value) => String(value))

const period = z.string().refine(isPeriod, { message: "Период в формате ГГГГ-ММ." })

const reason = z.string().trim().min(3, "Укажите причину (не короче 3 символов).").max(1000)

const queryFlag = z
  .enum(["true", "false", "1", "0"])
  .optional()
  .transform((value) => (value === undefined ? undefined : value === "true" || value === "1"))

export const tariffCreateSchema = z
  .object({
    name: z.string().trim().min(1, "Укажите название тарифа.").max(200),
    resource: z.enum(METER_RESOURCES),
    unit: z.string().trim().min(1).max(16).optional(),
    price: decimal,
    /** Составляющая по одному прибору («water», «wastewater»). */
    component: z.string().trim().max(40).optional(),
    /** НДС, % (0…100); цена с НДС за единицу считается до копеек. */
    vatRate: decimal.optional(),
    validFrom: z.string().max(32),
    validTo: z.string().max(32).nullable().optional(),
    buildingId: id.nullable().optional(),
    note: z.string().trim().max(2000).optional(),
    /** Смена тарифа: прежний тариф закрывается днём раньше validFrom в той же транзакции. */
    replaceTariffId: id.optional(),
  })
  .strict()

export const tariffCorrectSchema = z
  .object({
    reason,
    name: z.string().trim().min(1).max(200).optional(),
    price: decimal.optional(),
    vatRate: decimal.optional(),
    validFrom: z.string().max(32).optional(),
    validTo: z.string().max(32).nullable().optional(),
    note: z.string().trim().max(2000).optional(),
  })
  .strict()
  .refine((patch) => Object.keys(patch).some((key) => key !== "reason"), { message: "Нет изменений." })

export const tariffListQuerySchema = z.object({
  resource: z.enum(METER_RESOURCES).optional(),
  buildingId: id.optional(),
  history: queryFlag,
})

export const chargeRunCreateSchema = z
  .object({
    period,
    buildingId: id,
    rules: z
      .object({
        tariffSplit: z.enum(["PROPORTIONAL_DAYS", "BOUNDARY_ONLY"]).optional(),
        missingPeriod: z.enum(["CARRY_OVER", "REQUIRE_PREVIOUS"]).optional(),
      })
      .strict()
      .optional(),
    note: z.string().trim().max(1000).optional(),
  })
  .strict()

export const chargeRunActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("CONFIRM"), acceptIssues: z.boolean().optional() }).strict(),
])

export const chargeRunListQuerySchema = z.object({
  buildingId: id.optional(),
  period: period.optional(),
})

const format = z.enum(["xlsx", "csv"]).default("xlsx")

export const chargeRunExportQuerySchema = z.object({ format })

export const readingsExportQuerySchema = z.object({ period, buildingId: id.optional(), format })
