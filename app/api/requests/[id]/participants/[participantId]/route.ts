import { withAuth } from "@/lib/api/with-auth"
import { removeParticipant } from "@/lib/requests/participants"
import { getClientAddress } from "@/lib/security/request-security"

export const runtime = "nodejs"

export const DELETE = withAuth<{ id: string; participantId: string }>(
  async ({ request, actor, params }) => {
    await removeParticipant(
      params.id,
      params.participantId,
      { id: actor.id, role: actor.role, departmentId: actor.departmentId },
      { ip: getClientAddress(request), userAgent: request.headers.get("user-agent") },
    )
    return Response.json({ removed: true })
  },
  { roles: ["ADMIN", "DEPT_HEAD"], capability: "requestSubtasks" },
)
