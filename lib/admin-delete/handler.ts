import { NextResponse } from "next/server"
import { requireCurrentUser } from "@/lib/auth-server"
import type { Capability } from "@/lib/capabilities"
import { requireCapability } from "@/lib/route-guards"
import { getClientAddress } from "@/lib/security/request-security"

export type AdminDeleteOutcome = { found: true; label: string } | { found: false }

export type AdminDeleteInput = {
  id: string
  actorId: string
  ip: string | null
  userAgent: string | null
}

const NO_STORE = { "Cache-Control": "no-store" }

function notFound() {
  return NextResponse.json({ error: "NOT_FOUND" }, { status: 404, headers: NO_STORE })
}

/**
 * Обработчик полного удаления тестовых/ошибочных объектов: только `ADMIN`.
 *
 * Права проверяются дважды: поверхностью proxy (роль в `lib/surface/modules/*`) и здесь.
 * Всем остальным ролям отвечаем 404, как будто маршрута нет, — админ-функция не раскрывается.
 * Тело запроса не читается: DELETE идёт по идентификатору из пути.
 */
export function createAdminDeleteHandler(deps: {
  capability: Capability
  remove: (input: AdminDeleteInput) => Promise<AdminDeleteOutcome>
  requireUser?: (request: Request) => Promise<{ id: string; role: string } | null>
}) {
  return async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
    const disabled = requireCapability(deps.capability)
    if (disabled) return disabled

    const user = await (deps.requireUser ?? requireCurrentUser)(request)
    if (!user) {
      return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401, headers: NO_STORE })
    }
    if (user.role !== "ADMIN") return notFound()

    const { id } = await context.params
    if (!id || id.length > 64) return notFound()

    let result: AdminDeleteOutcome
    try {
      result = await deps.remove({
        id,
        actorId: user.id,
        ip: getClientAddress(request),
        userAgent: request.headers.get("user-agent"),
      })
    } catch (error) {
      console.error("[admin-delete] удаление не выполнено", error)
      return NextResponse.json({ error: "INTERNAL" }, { status: 500, headers: NO_STORE })
    }
    if (!result.found) return notFound()

    return NextResponse.json({ deleted: true, id, label: result.label }, { headers: NO_STORE })
  }
}
