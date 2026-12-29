import { z } from "zod"
import { parseJson } from "@/lib/api/validation"
import { withAuth } from "@/lib/api/with-auth"
import { addParticipant, listParticipants } from "@/lib/requests/participants"
import { getClientAddress } from "@/lib/security/request-security"

export const runtime = "nodejs"

const rawObjectSchema = z.record(z.string(), z.unknown())

export const GET = withAuth<{ id: string }>(
  async ({ actor, params }) => {
    const participants = await listParticipants(params.id, {
      id: actor.id,
      role: actor.role,
      departmentId: actor.departmentId,
    })
    return Response.json({ participants })
  },
  { roles: ["ADMIN", "DEPT_HEAD", "CONTRACT_OFFICER", "EMPLOYEE"], capability: "requestSubtasks" },
)

export const POST = withAuth<{ id: string }>(
  async ({ request, actor, params }) => {
    const body = await parseJson(request, rawObjectSchema)
    const result = await addParticipant(
      params.id,
      body,
      { id: actor.id, role: actor.role, departmentId: actor.departmentId },
      { ip: getClientAddress(request), userAgent: request.headers.get("user-agent") },
    )
    return Response.json(result, { status: result.created ? 201 : 200 })
  },
  { roles: ["ADMIN", "DEPT_HEAD"], capability: "requestSubtasks" },
)
