import { z } from "zod"
import { parseJson } from "@/lib/api/validation"
import { withAuth } from "@/lib/api/with-auth"
import { createSubtask, listSubtasks } from "@/lib/requests/subtasks"
import { getClientAddress } from "@/lib/security/request-security"

export const runtime = "nodejs"

const rawObjectSchema = z.record(z.string(), z.unknown())

export const GET = withAuth<{ id: string }>(
  async ({ actor, params }) => {
    const data = await listSubtasks(params.id, {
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
    const subtask = await createSubtask(
      params.id,
      body,
      { id: actor.id, role: actor.role, departmentId: actor.departmentId },
      { ip: getClientAddress(request), userAgent: request.headers.get("user-agent") },
    )
    return Response.json({ subtask }, { status: 201 })
  },
  { roles: ["ADMIN", "DEPT_HEAD"], capability: "requestSubtasks" },
)
