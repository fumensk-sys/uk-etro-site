/** Правила уведомлений в рабочем окружении: Prisma и сессия из cookie. */
import type { NotificationChannel } from "@prisma/client"
import { getCurrentUserFromRequest } from "@/lib/auth-server"
import { prisma } from "@/lib/prisma"
import { requireSameOrigin } from "@/lib/security/request-security"
import { notificationsLog } from "./log"
import { createRuleHandlers, type RuleAdminStore } from "./rules-route"

const ruleSelect = {
  eventType: true,
  enabled: true,
  audiences: true,
  channels: true,
  titleTemplate: true,
  bodyTemplate: true,
  updatedAt: true,
  updatedById: true,
} as const

export function createPrismaRuleStore(db = prisma): RuleAdminStore {
  return {
    list() {
      return db.notificationRule.findMany({ select: ruleSelect, orderBy: { eventType: "asc" } })
    },
    upsert(eventType, rule, updatedById) {
      const data = {
        enabled: rule.enabled,
        audiences: rule.audiences,
        channels: rule.channels as NotificationChannel[],
        titleTemplate: rule.titleTemplate,
        bodyTemplate: rule.bodyTemplate,
        updatedById,
      }
      return db.notificationRule.upsert({
        where: { eventType },
        create: { eventType, ...data },
        update: data,
        select: ruleSelect,
      })
    },
    async remove(eventType) {
      const result = await db.notificationRule.deleteMany({ where: { eventType } })
      return result.count > 0
    },
  }
}

export const ruleHandlers = createRuleHandlers({
  getUser: getCurrentUserFromRequest,
  store: () => createPrismaRuleStore(),
  requireSameOrigin: (request) => requireSameOrigin(request),
  logger: notificationsLog,
})
