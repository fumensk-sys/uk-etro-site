/**
 * HTTP-обработчики доступности помещений (ТЗ 3.7, флаг premiseAvailability, поверхность
 * lib/surface/modules/premises.ts). Права по роли и флаг — withAuth, разбор — zod,
 * сценарии — availability-service. В тестах фабрика получает клиент Prisma, часы и актора без сессии.
 */

import type { PrismaClient } from "@prisma/client"
import { notFound } from "@/lib/api/errors"
import { parseJson, parseQuery } from "@/lib/api/validation"
import { createWithAuth, type Actor, type AppRole, type AuthDeps } from "@/lib/api/with-auth"
import { CUSTOMER_TIME_ZONE, todayIn } from "@/lib/billing/period"
import { prisma } from "@/lib/prisma"
import { getClientAddress } from "@/lib/security/request-security"
import { AVAILABILITY_DESK_ROLES, canHandleAvailability } from "./access"
import { DISPLAY_RULE_LABELS, DISPLAY_RULES } from "./availability"
import {
  availabilityListQuerySchema,
  availabilityPatchSchema,
  displayRuleSchema,
  readinessActionSchema,
} from "./availability-schemas"
import * as service from "./availability-service"
import { revalidateCatalog } from "./revalidate"
import { readDisplayRule, writeDisplayRule } from "./settings"

/**
 * Сводка с арендаторами и договорами и подтверждение готовности (ТЗ 3.7.2): роль проверяет
 * withAuth, подразделение руководителя или замещающего — canHandleAvailability (lib/premises/access.ts).
 * Кто раздел не ведёт, получает 404, как от proxy для роли не из списка (контракт платформы, раздел 3).
 */
export const AVAILABILITY_VIEW_ROLES: readonly AppRole[] = AVAILABILITY_DESK_ROLES
export const READINESS_ROLES: readonly AppRole[] = AVAILABILITY_DESK_ROLES
/** Видимость, занятость, плановая дата, автопубликация и правило сайта — администратор. */
export const AVAILABILITY_MANAGER_ROLES: readonly AppRole[] = ["ADMIN"]

export type AvailabilityRouteDeps = AuthDeps & {
  client?: PrismaClient
  now?: () => Date
  /** Сброс кеша публичных страниц после изменения (по умолчанию revalidatePath). */
  revalidate?: () => void
}

type IdParams = { id: string }

function ruleResponse(rule: (typeof DISPLAY_RULES)[number]) {
  return {
    rule,
    options: DISPLAY_RULES.map((value) => ({ value, label: DISPLAY_RULE_LABELS[value] })),
  }
}

export function createAvailabilityRoutes(deps: AvailabilityRouteDeps = {}) {
  const withAuth = createWithAuth(deps)
  const client = () => deps.client ?? prisma
  const now = () => deps.now?.() ?? new Date()
  const revalidate = () => (deps.revalidate ?? revalidateCatalog)()
  const today = () => todayIn(CUSTOMER_TIME_ZONE, now())
  const options = (roles: readonly AppRole[]) => ({ roles, capability: "premiseAvailability" as const })
  const meta = (request: Request) => ({ ip: getClientAddress(request), userAgent: request.headers.get("user-agent") })
  const assertDesk = async (actor: Actor) => {
    if (!(await canHandleAvailability(actor, client()))) throw notFound()
  }

  return {
    list: withAuth(async ({ request, actor }) => {
      await assertDesk(actor)
      const query = parseQuery(request, availabilityListQuerySchema)
      return Response.json(await service.listAvailability(query, today(), client()))
    }, options(AVAILABILITY_VIEW_ROLES)),

    update: withAuth<IdParams>(async ({ request, actor, params }) => {
      const patch = await parseJson(request, availabilityPatchSchema)
      const premise = await service.updateAvailability(actor, params.id, patch, { today: today(), meta: meta(request) }, client())
      revalidate()
      return Response.json({ premise })
    }, options(AVAILABILITY_MANAGER_ROLES)),

    readiness: withAuth<IdParams>(async ({ request, actor, params }) => {
      await assertDesk(actor)
      const input = await parseJson(request, readinessActionSchema)
      const context = { today: today(), now: now(), meta: meta(request) }
      const premise =
        input.action === "CONFIRM"
          ? await service.confirmReadiness(actor, params.id, { readyAt: input.readyAt, note: input.note }, context, client())
          : await service.revokeReadiness(actor, params.id, { reason: input.reason }, context, client())
      revalidate()
      return Response.json({ premise })
    }, options(READINESS_ROLES)),

    getDisplayRule: withAuth(async ({ actor }) => {
      await assertDesk(actor)
      return Response.json(ruleResponse(await readDisplayRule(client())))
    }, options(AVAILABILITY_VIEW_ROLES)),

    putDisplayRule: withAuth(async ({ request, actor }) => {
      const { rule } = await parseJson(request, displayRuleSchema)
      const saved = await writeDisplayRule(actor, rule, meta(request), client())
      revalidate()
      return Response.json(ruleResponse(saved))
    }, options(AVAILABILITY_MANAGER_ROLES)),
  }
}

export const availabilityRoutes = createAvailabilityRoutes()
