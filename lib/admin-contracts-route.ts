import { NextResponse } from "next/server"
import { canManageRentalDesk } from "@/lib/role-policy"
import { requireCapability } from "@/lib/route-guards"

const noStore = { "Cache-Control": "no-store" }

export class DuplicateContractNumberError extends Error {
  constructor(message = "CONTRACT_NUMBER_TAKEN") {
    super(message)
    this.name = "DuplicateContractNumberError"
  }
}

function isDuplicateContractError(error: unknown): boolean {
  if (error instanceof DuplicateContractNumberError) return true
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === "P2002"
}

export type ContractRow = {
  id: string
  tenantId: string
  premiseId: string
  number: string
  dateStart: Date
  dateEnd: Date | null
  status: "ACTIVE" | "ARCHIVED"
}

function serialize(row: ContractRow) {
  return {
    id: row.id,
    tenantId: row.tenantId,
    premiseId: row.premiseId,
    number: row.number,
    dateStart: row.dateStart.toISOString(),
    dateEnd: row.dateEnd ? row.dateEnd.toISOString() : null,
    status: row.status,
  }
}

export function createAdminContractHandlers(deps: {
  env?: NodeJS.ProcessEnv | Record<string, string | undefined>
  requireUser: (request: Request) => Promise<{ id: string; role: string } | null>
  premiseExists: (id: string) => Promise<boolean>
  tenantExists: (id: string) => Promise<boolean>
  listContracts: () => Promise<ContractRow[]>
  createContract: (input: {
    tenantId: string
    premiseId: string
    number: string
    dateStart: Date
    dateEnd: Date | null
  }) => Promise<ContractRow>
  archiveContract: (id: string) => Promise<ContractRow | null>
  writeAudit: (event: {
    type: string
    success: boolean
    userId?: string
    metadata?: Record<string, unknown>
  }) => Promise<void>
}) {
  async function actor(request: Request): Promise<{ error: NextResponse } | { user: { id: string; role: string } }> {
    const disabled = requireCapability("adminDocuments", deps.env)
    if (disabled) return { error: disabled }
    const user = await deps.requireUser(request)
    if (!user) return { error: NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401, headers: noStore }) }
    if (!canManageRentalDesk(user.role)) return { error: NextResponse.json({ error: "FORBIDDEN" }, { status: 403, headers: noStore }) }
    return { user }
  }

  async function GET(request: Request): Promise<NextResponse> {
    const gate = await actor(request)
    if ("error" in gate) return gate.error
    const contracts = (await deps.listContracts()).map(serialize)
    return NextResponse.json({ contracts }, { headers: noStore })
  }

  async function POST(request: Request): Promise<NextResponse> {
    const gate = await actor(request)
    if ("error" in gate) return gate.error
    const body = (await request.json()) as Record<string, unknown>
    const tenantId = String(body.tenantId ?? "")
    const premiseId = String(body.premiseId ?? "")
    const number = String(body.number ?? "").trim()
    const dateStart = body.dateStart ? new Date(String(body.dateStart)) : null
    const dateEnd = body.dateEnd ? new Date(String(body.dateEnd)) : null
    if (!tenantId || !premiseId || !number || !dateStart || Number.isNaN(dateStart.getTime())) {
      return NextResponse.json({ error: "INVALID_CONTRACT" }, { status: 400, headers: noStore })
    }
    if (!(await deps.tenantExists(tenantId)) || !(await deps.premiseExists(premiseId))) {
      return NextResponse.json({ error: "NOT_FOUND" }, { status: 422, headers: noStore })
    }
    let row: ContractRow
    try {
      row = await deps.createContract({
        tenantId,
        premiseId,
        number,
        dateStart,
        dateEnd: dateEnd && !Number.isNaN(dateEnd.getTime()) ? dateEnd : null,
      })
    } catch (error) {
      if (isDuplicateContractError(error)) {
        return NextResponse.json({ error: "CONTRACT_NUMBER_TAKEN", code: "CONTRACT_NUMBER_TAKEN" }, { status: 409, headers: noStore })
      }
      throw error
    }
    await deps.writeAudit({
      type: "CONTRACT_CREATED",
      success: true,
      userId: gate.user.id,
      metadata: {
        contractId: row.id,
        tenantId: row.tenantId,
        premiseId: row.premiseId,
        number: row.number,
      },
    })
    return NextResponse.json({ contract: serialize(row) }, { status: 201, headers: noStore })
  }

  async function PATCH(request: Request, context: { params: Promise<{ id: string }> }): Promise<NextResponse> {
    const gate = await actor(request)
    if ("error" in gate) return gate.error
    const { id } = await context.params
    const body = (await request.json()) as Record<string, unknown>
    if (body.status !== "ARCHIVED") {
      return NextResponse.json({ error: "INVALID_CONTRACT" }, { status: 400, headers: noStore })
    }
    const row = await deps.archiveContract(id)
    if (!row) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404, headers: noStore })
    await deps.writeAudit({
      type: "CONTRACT_ARCHIVED",
      success: true,
      userId: gate.user.id,
      metadata: {
        contractId: row.id,
        tenantId: row.tenantId,
        premiseId: row.premiseId,
        number: row.number,
      },
    })
    return NextResponse.json({ contract: serialize(row) }, { headers: noStore })
  }

  return { GET, POST, PATCH }
}
