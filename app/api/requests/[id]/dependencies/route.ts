import { z } from "zod"
import { parseJson } from "@/lib/api/validation"
import { withAuth } from "@/lib/api/with-auth"
import { addDependency, listDependencies } from "@/lib/requests/dependencies"
import { getClientAddress } from "@/lib/security/request-security"

export const runtime = "nodejs"

const rawObjectSchema = z.record(z.string(), z.unknown())

export const GET = withAuth<{ id: string }>(
  async ({ actor, params }) => {
    const data = await listDependencies(params.id, {
      id: actor.id,
      role: actor.role,
      departmentId: actor.departmentId,
    })
    return Response.json(data)
  },
  { roles: ["ADMIN", "DEPT_HEAD", "CONTRACT_OFFICER", "EMPLOYEE"], capability: "requestSubtasks" },
)

export const POST = withAuth<{ id: string }>(
  async ({ request, actor, params }) => {
    const body = await parseJson(request, rawObjectSchema)
    const result = await addDependency(
      body,
      { id: actor.id, role: actor.role, departmentId: actor.departmentId },
      { ip: getClientAddress(request), userAgent: request.headers.get("user-agent") },
      {},
      { expectedRequestId: params.id },
    )
    return Response.json(result, { status: result.created ? 201 : 200 })
  },
  { roles: ["ADMIN", "DEPT_HEAD"], capability: "requestSubtasks" },
)
