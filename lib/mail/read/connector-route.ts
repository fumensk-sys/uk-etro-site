/**
 * GET /api/admin/connector/status (п. 5.3 handoff, ТЗ 3.6.10): состояние Exchange-коннектора
 * для кнопки «Обновить статус» без полной перезагрузки страницы. Только ADMIN, флаг ingest.
 * Секретов в ответе нет: heartbeat, ошибки коннектора и сводка карантина вложений.
 */
import type { PrismaClient } from "@prisma/client"
import { createWithAuth, type AuthDeps } from "@/lib/api/with-auth"
import { prisma } from "@/lib/prisma"
import { readConnectorStatus, resolveConnectorStaleMinutes } from "./connector-status"

export type ConnectorStatusRouteDeps = AuthDeps & { client?: PrismaClient; now?: () => Date }

export function createConnectorStatusRoutes(deps: ConnectorStatusRouteDeps = {}) {
  const withAuth = createWithAuth(deps)
  const client = () => deps.client ?? prisma
  const clock = deps.now ?? (() => new Date())

  return {
    get: withAuth(async ({ request }) => {
      const raw = new URL(request.url).searchParams.get("staleMinutes")
      const staleMinutes = resolveConnectorStaleMinutes(raw)
      return Response.json(await readConnectorStatus({ db: client(), now: clock(), staleMinutes }))
    }, { roles: ["ADMIN"], capability: "ingest" }),
  }
}

export const connectorStatusRoutes = createConnectorStatusRoutes()
