/**
 * Обработчики /api/connector/v1/email-outbox/* (машинный контур, lib/api/with-machine.ts: IP allowlist,
 * HMAC-SHA256, nonce, токен). Включаются флагом UKETRO_FEATURE_INGEST и EMAIL_TRANSPORT=connector_relay.
 */
import { audit } from "@/lib/audit/log"
import { errorResponse } from "@/lib/api/errors"
import type { MachineContext } from "@/lib/api/with-machine"
import { readEmailTransport } from "./config"
import { relayClaimRequestSchema, relayResultRequestSchema, type createRelayService } from "./relay"

type Env = NodeJS.ProcessEnv | Record<string, string | undefined>
type Service = ReturnType<typeof createRelayService>

async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json()
  } catch {
    return undefined
  }
}

export function createRelayHandlers(deps: { service: () => Service; env?: () => Env; audit?: typeof audit }) {
  const envOf = deps.env ?? (() => process.env)
  const writeAudit = deps.audit ?? audit

  function disabled(): Response | null {
    return readEmailTransport(envOf()) === "connector_relay" ? null : errorResponse(404, "RELAY_DISABLED", "Relay писем не включён.")
  }

  return {
    async claim({ request, connectorId }: MachineContext<Record<string, never>>): Promise<Response> {
      const off = disabled()
      if (off) return off
      const parsed = relayClaimRequestSchema.safeParse(await readJson(request))
      if (!parsed.success) return errorResponse(400, "VALIDATION_ERROR", "Неверный запрос.")
      const jobs = await deps.service().claim(parsed.data.limit, connectorId)
      return Response.json({ schemaVersion: 1, jobs }, { headers: { "Cache-Control": "no-store" } })
    },

    async result({ request, connectorId }: MachineContext<Record<string, never>>): Promise<Response> {
      const off = disabled()
      if (off) return off
      const parsed = relayResultRequestSchema.safeParse(await readJson(request))
      if (!parsed.success) return errorResponse(400, "VALIDATION_ERROR", "Неверный запрос.")
      const summary = await deps.service().applyResults(parsed.data.results, connectorId)
      if (summary.accepted || summary.stale) {
        await writeAudit({
          actorId: null,
          action: "connector.emailRelay.results",
          entity: "EmailOutbox",
          entityId: connectorId ?? "connector",
          after: { accepted: summary.accepted, stale: summary.stale, outcomes: countBy(parsed.data.results.map((item) => item.outcome)) },
        })
      }
      return Response.json({ schemaVersion: 1, ...summary }, { headers: { "Cache-Control": "no-store" } })
    },
  }
}

function countBy(values: string[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const value of values) out[value] = (out[value] ?? 0) + 1
  return out
}
