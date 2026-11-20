import { z } from "zod"
import { ApiError } from "@/lib/api/errors"
import { parseJson } from "@/lib/api/validation"
import { withAuth } from "@/lib/api/with-auth"
import { loadRequestCard } from "@/lib/requests/card-loader"
import { transition } from "@/lib/requests/state-machine"
import { getClientAddress } from "@/lib/security/request-security"

export const runtime = "nodejs"

const IDEMPOTENCY_KEY = /^[\w.:-]{1,128}$/
// Длину и обязательность причины проверяет машина состояний (одно правило для всех ролей).
const cancelBody = z.object({ reason: z.string().optional().default("") })

/**
 * Отмена заявки с причиной (машина состояний, контракт платформы, раздел 7): автор-арендатор, пока
 * заявка новая или назначена; руководитель подразделения и администратор — по таблице переходов.
 * Невидимая заявка — 404 (и при повторе с чужим ключом), недоступное действие — 403 или 409 от transition().
 */
export const POST = withAuth<{ id: string }>(
  async ({ request, actor, params }) => {
    const { reason } = await parseJson(request, cancelBody)
    const key = request.headers.get("idempotency-key")?.trim() || undefined
    if (key && !IDEMPOTENCY_KEY.test(key)) {
      throw new ApiError(400, "VALIDATION_ERROR", "Некорректный заголовок Idempotency-Key.")
    }
    const viewer = { id: actor.id, role: actor.role, departmentId: actor.departmentId }
    const result = await transition(params.id, "cancel", viewer, { reason }, {
      idempotencyKey: key ? `cancel:${key}` : undefined,
      meta: { ip: getClientAddress(request), userAgent: request.headers.get("user-agent") },
    })
    // Повтор с тем же ключом transition() отдаёт сохранённый ответ раньше проверки видимости:
    // карточки нет — заявку этому пользователю не раскрываем (404).
    const card = await loadRequestCard(params.id, viewer)
    if (!card) throw new ApiError(404, "NOT_FOUND", "Заявка не найдена.")
    return Response.json({ request: card, replayed: result.replayed })
  },
  { capability: "helpdesk" },
)
