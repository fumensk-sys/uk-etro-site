import { ApiError } from "@/lib/api/errors"
import { withAuth } from "@/lib/api/with-auth"
import { applyPlaybook } from "@/lib/requests/playbooks"
import { getClientAddress } from "@/lib/security/request-security"

export const runtime = "nodejs"

const IDEMPOTENCY_KEY = /^[\w.:-]{1,128}$/

export const POST = withAuth<{ id: string; playbookId: string }>(
  async ({ request, actor, params }) => {
    const key = request.headers.get("idempotency-key")?.trim() || undefined
    if (key && !IDEMPOTENCY_KEY.test(key)) {
      throw new ApiError(400, "VALIDATION_ERROR", "Некорректный заголовок Idempotency-Key.")
    }
    const result = await applyPlaybook({
      parentId: params.id,
      playbookId: params.playbookId,
      actor: { id: actor.id, role: actor.role, departmentId: actor.departmentId },
      idempotencyKey: key,
      meta: { ip: getClientAddress(request), userAgent: request.headers.get("user-agent") },
    })
    return Response.json(result, { status: result.replayed ? 200 : 201 })
  },
  { roles: ["ADMIN", "DEPT_HEAD"], capability: "requestSubtasks" },
)
