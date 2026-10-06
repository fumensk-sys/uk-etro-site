/** Правила уведомлений в рабочем окружении: Prisma и сессия из cookie. */
import type { NotificationChannel } from "@prisma/client"
import { audit } from "@/lib/audit/log"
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

const auditSelect = {
  enabled: true,
  audiences: true,
  channels: true,
  titleTemplate: true,
  bodyTemplate: true,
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
      return db.$transaction(async (tx) => {
        const before = await tx.notificationRule.findUnique({ where: { eventType }, select: auditSelect })
        const saved = await tx.notificationRule.upsert({
          where: { eventType },
          create: { eventType, ...data },
          update: data,
          select: ruleSelect,
        })
        await audit(
          {
            actorId: updatedById,
            action: "notificationRule.update",
            entity: "NotificationRule",
            entityId: eventType,
            before: before ?? null,
            after: { enabled: saved.enabled, audiences: saved.audiences, channels: saved.channels, titleTemplate: saved.titleTemplate, bodyTemplate: saved.bodyTemplate },
          },
          tx,
        )
        return saved
      })
    },
    remove(eventType, actorId) {
      return db.$transaction(async (tx) => {
        const before = await tx.notificationRule.findUnique({ where: { eventType }, select: auditSelect })
        if (!before) return false
        await tx.notificationRule.delete({ where: { eventType } })
        await audit(
          { actorId, action: "notificationRule.reset", entity: "NotificationRule", entityId: eventType, before, after: null },
          tx,
        )
        return true
      })
    },
  }
}

export const ruleHandlers = createRuleHandlers({
  getUser: getCurrentUserFromRequest,
  store: () => createPrismaRuleStore(),
  requireSameOrigin: (request) => requireSameOrigin(request),
  logger: notificationsLog,
})
