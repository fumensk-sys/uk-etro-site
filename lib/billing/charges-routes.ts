/**
 * HTTP-обработчики тарифов, расчётов начислений и выгрузок (флаг METERS, поверхность
 * lib/surface/modules/meters.ts). Права по роли и флаг — withAuth, разбор — zod,
 * сценарии — charges-service. В тестах фабрика получает клиент Prisma и актора без сессии.
 */

import type { PrismaClient } from "@prisma/client"
import { pageResult, parsePagination } from "@/lib/api/pagination"
import { parseJson, parseQuery } from "@/lib/api/validation"
import { createWithAuth, type AppRole, type AuthDeps } from "@/lib/api/with-auth"
import { prisma } from "@/lib/prisma"
import { getClientAddress } from "@/lib/security/request-security"
import { BILLING_MANAGER_ROLES, BILLING_VIEW_ROLES } from "./access"
import {
  chargeRunActionSchema,
  chargeRunCreateSchema,
  chargeRunExportQuerySchema,
  chargeRunListQuerySchema,
  readingsExportQuerySchema,
  tariffCorrectSchema,
  tariffCreateSchema,
  tariffListQuerySchema,
} from "./charges-schemas"
import * as service from "./charges-service"
import { exportResponse } from "./export"

export type ChargeRouteDeps = AuthDeps & { client?: PrismaClient }

type IdParams = { id: string }

export function createChargeRoutes(deps: ChargeRouteDeps = {}) {
  const withAuth = createWithAuth(deps)
  const client = () => deps.client ?? prisma
  const options = (roles: readonly AppRole[]) => ({ roles, capability: "meters" as const })
  const meta = (request: Request) => ({ ip: getClientAddress(request), userAgent: request.headers.get("user-agent") })

  return {
    listTariffs: withAuth(async ({ request }) => {
      const query = parseQuery(request, tariffListQuerySchema)
      return Response.json(await service.listTariffs(query, client()))
    }, options(BILLING_VIEW_ROLES)),

    createTariff: withAuth(async ({ request, actor }) => {
      const input = await parseJson(request, tariffCreateSchema)
      const tariff = await service.createTariff(actor, input, meta(request), client())
      return Response.json({ tariff }, { status: 201 })
    }, options(BILLING_MANAGER_ROLES)),

    /** Исправление тарифа — новая версия (201); прежняя остаётся у выполненных расчётов. */
    correctTariff: withAuth<IdParams>(async ({ request, actor, params }) => {
      const input = await parseJson(request, tariffCorrectSchema)
      const tariff = await service.correctTariff(actor, params.id, input, meta(request), client())
      return Response.json({ tariff }, { status: 201 })
    }, options(BILLING_MANAGER_ROLES)),

    listRuns: withAuth(async ({ request }) => {
      const query = parseQuery(request, chargeRunListQuerySchema)
      const page = parsePagination(request)
      const { items, total } = await service.listChargeRuns(query, page, client())
      return Response.json(pageResult(items, total, page))
    }, options(BILLING_VIEW_ROLES)),

    createRun: withAuth(async ({ request, actor }) => {
      const input = await parseJson(request, chargeRunCreateSchema)
      const run = await service.createChargeRun(actor, input, meta(request), client())
      return Response.json({ run }, { status: 201 })
    }, options(BILLING_MANAGER_ROLES)),

    getRun: withAuth<IdParams>(async ({ params }) => {
      return Response.json(await service.getChargeRun(params.id, client()))
    }, options(BILLING_VIEW_ROLES)),

    runAction: withAuth<IdParams>(async ({ request, actor, params }) => {
      const input = await parseJson(request, chargeRunActionSchema)
      const run = await service.confirmChargeRun(actor, params.id, { acceptIssues: input.acceptIssues }, meta(request), client())
      return Response.json({ run })
    }, options(BILLING_MANAGER_ROLES)),

    exportRun: withAuth<IdParams>(async ({ request, params }) => {
      const { format } = parseQuery(request, chargeRunExportQuerySchema)
      const { table, fileBase } = await service.chargeRunTable(params.id, client())
      return exportResponse(table, format, fileBase)
    }, options(BILLING_VIEW_ROLES)),

    exportReadings: withAuth(async ({ request }) => {
      const { format, ...filter } = parseQuery(request, readingsExportQuerySchema)
      const { table, fileBase } = await service.readingsTable(filter, client())
      return exportResponse(table, format, fileBase)
    }, options(BILLING_VIEW_ROLES)),
  }
}

export const chargeRoutes = createChargeRoutes()
