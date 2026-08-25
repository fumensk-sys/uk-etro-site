import { NextResponse } from "next/server"
import { requireCapability } from "@/lib/route-guards"

const noStore = { "Cache-Control": "no-store" }

export function createTenantContractHandler(deps: {
  env?: NodeJS.ProcessEnv | Record<string, string | undefined>
  requireUser: (request: Request) => Promise<{ id: string; role: string } | null>
  listMine: (tenantId: string) => Promise<Array<{ number: string; dateStart: Date; dateEnd: Date | null; status: string; premiseId: string }>>
}) {
  return async function GET(request: Request): Promise<NextResponse> {
    const disabled = requireCapability("documents", deps.env)
    if (disabled) return disabled
    const user = await deps.requireUser(request)
    if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401, headers: noStore })
    if (user.role !== "TENANT") return NextResponse.json({ error: "FORBIDDEN" }, { status: 403, headers: noStore })
    const contracts = (await deps.listMine(user.id)).map((row) => ({
      number: row.number,
      dateStart: row.dateStart.toISOString(),
      dateEnd: row.dateEnd ? row.dateEnd.toISOString() : null,
      status: row.status,
      premiseId: row.premiseId,
    }))
    return NextResponse.json({ contracts }, { headers: noStore })
  }
}
