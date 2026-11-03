import { ApiError } from "@/lib/api/errors"
import { withAuth } from "@/lib/api/with-auth"
import { loadRequestCard } from "@/lib/requests/card-loader"
import { transition } from "@/lib/requests/state-machine"
import { getClientAddress } from "@/lib/security/request-security"

export const runtime = "nodejs"

const IDEMPOTENCY_KEY = /^[\w.:-]{1,128}$/

/**
 * Отмена заявки с причиной (машина состояний, контракт платформы, раздел 7): автор-арендатор, пока
 * заявка новая или назначена; руководитель подразделения и администратор — по таблице переходов.
 * Невидимая заявка — 404, недоступное действие — 403 или 409 от transition().
 */
export const POST = withAuth<{ id: string }>(
  async ({ request, actor, params }) => {
    const body = (await request.json().catch(() => null)) as { reason?: unknown } | null
    const reason = typeof body?.reason === "string" ? body.reason : ""
    const key = request.headers.get("idempotency-key")?.trim() || undefined
    if (key && !IDEMPOTENCY_KEY.test(key)) {
      throw new ApiError(400, "VALIDATION_ERROR", "Некорректный заголовок Idempotency-Key.")
    }
    const viewer = { id: actor.id, role: actor.role, departmentId: actor.departmentId }
    const result = await transition(params.id, "cancel", viewer, { reason }, {
      idempotencyKey: key ? `cancel:${key}` : undefined,
      meta: { ip: getClientAddress(request), userAgent: request.headers.get("user-agent") },
    })
    return Response.json({ request: await loadRequestCard(params.id, viewer), replayed: result.replayed })
  },
  { capability: "helpdesk" },
)
