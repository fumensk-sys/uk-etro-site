/**
 * Правило показа помещений на сайте (ТЗ 3.7.2) в SiteSetting. Без записи действует
 * DEFAULT_DISPLAY_RULE — сайт показывает всё, как в Этапе 1. Смена правила пишется в журнал.
 */

import type { Prisma, PrismaClient } from "@prisma/client"
import type { Actor } from "@/lib/api/with-auth"
import { audit } from "@/lib/audit/log"
import { prisma as defaultPrisma } from "@/lib/prisma"
import { DEFAULT_DISPLAY_RULE, DISPLAY_RULES, type DisplayRule } from "./availability"

export const DISPLAY_RULE_KEY = "premises.displayRule"

type Db = PrismaClient | Prisma.TransactionClient

function parseRule(value: unknown): DisplayRule {
  return typeof value === "string" && (DISPLAY_RULES as readonly string[]).includes(value)
    ? (value as DisplayRule)
    : DEFAULT_DISPLAY_RULE
}

export async function readDisplayRule(db: Db = defaultPrisma): Promise<DisplayRule> {
  const row = await db.siteSetting.findUnique({ where: { key: DISPLAY_RULE_KEY }, select: { value: true } })
  return parseRule(row?.value)
}

export async function writeDisplayRule(
  actor: Pick<Actor, "id">,
  rule: DisplayRule,
  meta: { ip?: string | null; userAgent?: string | null } = {},
  client: PrismaClient = defaultPrisma,
): Promise<DisplayRule> {
  return client.$transaction(async (tx) => {
    const before = await readDisplayRule(tx)
    await tx.siteSetting.upsert({
      where: { key: DISPLAY_RULE_KEY },
      create: { key: DISPLAY_RULE_KEY, value: rule, updatedById: actor.id },
      update: { value: rule, updatedById: actor.id },
    })
    if (before !== rule) {
      await audit(
        {
          actorId: actor.id,
          action: "siteSetting.update",
          entity: "SiteSetting",
          entityId: DISPLAY_RULE_KEY,
          before: { value: before },
          after: { value: rule },
          meta,
        },
        tx,
      )
    }
    return rule
  })
}
