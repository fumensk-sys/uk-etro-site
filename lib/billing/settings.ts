/**
 * Правила расчёта начислений из протокола настройки (ТЗ 1.3, 3.5.3): SiteSetting «billing.rules».
 * Нет записи или поле некорректно — значение по умолчанию из DEFAULT_BILLING_RULES.
 */
import { Prisma, type PrismaClient } from "@prisma/client"
import { z } from "zod"
import { audit } from "@/lib/audit/log"
import { prisma as defaultPrisma } from "@/lib/prisma"
import { DEFAULT_BILLING_RULES, type BillingRules } from "./calc"

export const BILLING_RULES_KEY = "billing.rules"

export const billingRulesSchema = z
  .object({
    tariffSplit: z.enum(["PROPORTIONAL_DAYS", "BOUNDARY_ONLY"]),
    missingPeriod: z.enum(["CARRY_OVER", "REQUIRE_PREVIOUS"]),
    priceBasis: z.enum(["GROSS", "NET"]),
  })
  .partial()

type Db = PrismaClient | Prisma.TransactionClient

export function parseBillingRules(value: unknown): BillingRules {
  const result: BillingRules = { ...DEFAULT_BILLING_RULES }
  if (!value || typeof value !== "object") return result
  // Поле за полем: одно испорченное значение не сбрасывает остальные.
  const shape = billingRulesSchema.shape
  for (const key of Object.keys(shape) as (keyof BillingRules)[]) {
    const parsed = shape[key].safeParse((value as Record<string, unknown>)[key])
    if (parsed.success && parsed.data !== undefined) (result as Record<string, unknown>)[key] = parsed.data
  }
  return result
}

export async function readBillingRules(db: Db = defaultPrisma): Promise<BillingRules> {
  const row = await db.siteSetting.findUnique({ where: { key: BILLING_RULES_KEY }, select: { value: true } })
  return parseBillingRules(row?.value)
}

export async function writeBillingRules(
  actor: { id: string },
  patch: z.infer<typeof billingRulesSchema>,
  meta: { ip?: string | null; userAgent?: string | null } = {},
  client: PrismaClient = defaultPrisma,
): Promise<BillingRules> {
  const checked = billingRulesSchema.parse(patch)
  return client.$transaction(async (tx) => {
    const before = await readBillingRules(tx)
    const next = parseBillingRules({ ...before, ...checked })
    await tx.siteSetting.upsert({
      where: { key: BILLING_RULES_KEY },
      create: { key: BILLING_RULES_KEY, value: next as unknown as Prisma.InputJsonValue, updatedById: actor.id },
      update: { value: next as unknown as Prisma.InputJsonValue, updatedById: actor.id },
    })
    await audit(
      { actorId: actor.id, action: "siteSetting.update", entity: "SiteSetting", entityId: BILLING_RULES_KEY, before, after: next, meta },
      tx,
    )
    return next
  })
}
