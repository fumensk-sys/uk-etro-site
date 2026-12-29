import { withAuth } from "@/lib/api/with-auth"
import { removeDependency } from "@/lib/requests/dependencies"
import { getClientAddress } from "@/lib/security/request-security"

export const runtime = "nodejs"

export const DELETE = withAuth<{ id: string; dependencyId: string }>(
  async ({ request, actor, params }) => {
    await removeDependency(
      params.id,
      params.dependencyId,
      { id: actor.id, role: actor.role, departmentId: actor.departmentId },
      { ip: getClientAddress(request), userAgent: request.headers.get("user-agent") },
    )
    return Response.json({ removed: true })
  },
  { roles: ["ADMIN", "DEPT_HEAD"], capability: "requestSubtasks" },
)
