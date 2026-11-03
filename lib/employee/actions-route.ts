import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import { ApiError, apiErrorResponse, errorResponse } from "@/lib/api/errors"
import { getCapability } from "@/lib/capabilities"
import { getClientAddress } from "@/lib/security/request-security"
import { missingForCompletion, parseActionRequest, type PhotoCounts, type PhotoRule } from "./actions"
import { canUseEmployeeCabinet } from "./tasks"
import { transition, type PlatformActor, type TransitionResult } from "./platform"

// POST /api/employee/tasks/:id/actions — действие исполнителя над своим заданием (ТЗ 3.2.2–3.2.5).

type Actor = { id: string; role: string; departmentId?: string | null }
type Task = { id: string; status: string; assignedToId: string | null; workType: PhotoRule | null }

export type ActionDeps = {
  isEnabled: () => boolean
  requireCurrentUser: (request: Request) => Promise<Actor | null>
  findTask: (id: string) => Promise<Task | null>
  countPhotos: (id: string) => Promise<PhotoCounts>
  transition: typeof transition
  now: () => Date
  clientIp: (request: Request) => string | null
}

export function createActionHandler(deps: ActionDeps) {
  return async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
    if (!deps.isEnabled()) return errorResponse(404, "FEATURE_DISABLED", "Раздел недоступен.")
    const actor = await deps.requireCurrentUser(request)
    if (!actor) return errorResponse(401, "UNAUTHORIZED", "Требуется авторизация.")
    if (!canUseEmployeeCabinet(actor.role)) return errorResponse(403, "FORBIDDEN", "Доступ запрещён.")

    const { id } = await context.params
    const task = await deps.findTask(id)
    // Чужое задание не раскрываем: 404, как и несуществующее.
    if (!task || task.assignedToId !== actor.id) return errorResponse(404, "NOT_FOUND", "Задание не найдено.")

    let body: unknown
    try {
      body = await request.json()
    } catch {
      body = undefined
    }
    const parsed = parseActionRequest(body, deps.now())
    if (!parsed.ok) {
      return errorResponse(400, "VALIDATION_ERROR", "Проверьте поля формы.", { details: parsed.issues })
    }

    // Статус проверяет transition(): повтор с тем же ключом после успеха вернёт прежний результат,
    // а не ошибку (ТЗ 3.2.3). Обязательные фото проверяем до перехода; после PR-3 — guard платформы.
    if (parsed.action === "complete" && task.status === "IN_PROGRESS") {
      const missing = missingForCompletion(task.workType, await deps.countPhotos(id))
      if (missing.length > 0) {
        return errorResponse(422, "COMPLETION_BLOCKED", `Чтобы завершить, нужно: ${missing.join(", ")}.`, {
          details: missing.map((message) => ({ path: "photos", message })),
        })
      }
    }

    const platformActor: PlatformActor = { id: actor.id, role: actor.role, departmentId: actor.departmentId ?? null }
    let result: TransitionResult
    try {
      result = await deps.transition(id, parsed.action, platformActor, parsed.payload, {
        idempotencyKey: `employee:${parsed.idempotencyKey}`,
        meta: { ip: deps.clientIp(request), userAgent: request.headers.get("user-agent") },
      })
    } catch (error) {
      if (error instanceof ApiError) return apiErrorResponse(error)
      throw error
    }
    return NextResponse.json(
      { request: result.request, event: result.event, replayed: result.replayed },
      { headers: { "Cache-Control": "no-store" } },
    )
  }
}

export const POST = createActionHandler({
  isEnabled: () => getCapability("employeeCabinet").enabled,
  requireCurrentUser,
  findTask: async (id) => {
    const row = await prisma.request.findUnique({
      where: { id },
      select: {
        id: true,
        status: true,
        assignedToId: true,
        workType: { select: { photosBeforeRequired: true, photosAfterRequired: true } },
      },
    })
    return row
  },
  // Фото «до/после» (RequestPhoto) появятся вместе с файлами платформы (PR-3); до этого фото нет.
  countPhotos: async () => ({ before: 0, after: 0, uploading: 0 }),
  transition,
  now: () => new Date(),
  clientIp: (request) => getClientAddress(request),
})
