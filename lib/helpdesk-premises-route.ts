import { NextResponse } from "next/server"
import { requireCapability } from "@/lib/route-guards"
import {
  canListAllHelpdeskPremises,
  serializeHelpdeskPremise,
  type HelpdeskPremise,
} from "@/lib/helpdesk-premises"

type Actor = { id: string; role: string } | null
type PremiseRow = {
  id: string
  number: string
  title?: string | null
  floor: number
  area: number
  status: string
  tenantId?: string | null
  /** Дополнительные id пользователей-арендаторов (действующие договоры Contract и LeaseContract/Counterparty.portalUserId). */
  linkedTenantIds?: readonly string[]
  building?: { name?: string | null; address?: string | null } | null
}

export function createHelpdeskPremisesHandler(deps: {
  env?: NodeJS.ProcessEnv | Record<string, string | undefined>
  requireUser: () => Promise<Actor>
  listPremises: () => Promise<PremiseRow[]>
}) {
  return async function GET() {
    const disabled = requireCapability("helpdesk", deps.env)
    if (disabled) return disabled
    const user = await deps.requireUser()
    if (!user) {
      return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401, headers: { "Cache-Control": "no-store" } })
    }
    const rows = await deps.listPremises()
    const visible = canListAllHelpdeskPremises(user.role)
      ? rows
      : rows.filter(
          (row) => row.tenantId === user.id || Boolean(row.linkedTenantIds?.includes(user.id)),
        )
    const premises: HelpdeskPremise[] = visible.map(serializeHelpdeskPremise)
    return NextResponse.json(
      { premises },
      { headers: { "Cache-Control": "no-store" } },
    )
  }
}
