/**
 * Схемы запросов API доступности помещений (ТЗ 3.7). Решения по датам и состояниям
 * принимает lib/premises/availability-service.ts, чтобы ответ нёс предметный код.
 */

import { z } from "zod"
import { isIsoDate } from "@/lib/billing/period"
import { DISPLAY_RULES, VISIBILITIES } from "./availability"

const isoDate = z.string().refine(isIsoDate, { message: "Дата в формате ГГГГ-ММ-ДД." })

const reason = z.string().trim().min(3, "Укажите причину (не короче 3 символов).").max(1000)

const queryFlag = z
  .enum(["true", "false", "1", "0"])
  .optional()
  .transform((value) => (value === undefined ? undefined : value === "true" || value === "1"))

export const OCCUPANCIES = ["FREE", "OCCUPIED", "MAINTENANCE"] as const
export const INTERNAL_STATES = ["FREE", "SOON", "OCCUPIED", "MAINTENANCE"] as const

export const availabilityListQuerySchema = z.object({
  buildingId: z.string().trim().min(1).max(64).optional(),
  state: z.enum(INTERNAL_STATES).optional(),
  hidden: queryFlag,
})

export const availabilityPatchSchema = z
  .object({
    visibility: z.enum(VISIBILITIES).optional(),
    status: z.enum(OCCUPANCIES).optional(),
    plannedVacateAt: isoDate.nullable().optional(),
    autoPublish: z.boolean().optional(),
    reason: z.string().trim().max(1000).optional(),
  })
  .strict()
  .refine((patch) => Object.keys(patch).some((key) => key !== "reason"), { message: "Нет изменений." })

export const readinessActionSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("CONFIRM"),
      readyAt: isoDate,
      note: z.string().trim().max(1000).optional(),
    })
    .strict(),
  z.object({ action: z.literal("REVOKE"), reason }).strict(),
])

export const displayRuleSchema = z.object({ rule: z.enum(DISPLAY_RULES) }).strict()
