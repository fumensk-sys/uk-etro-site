import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import { ApiError, apiErrorResponse, errorResponse } from "@/lib/api/errors"
import { getCapability } from "@/lib/capabilities"
import { getClientAddress } from "@/lib/security/request-security"
import { completionBlockedMessage, completionIssues, missingForCompletion, parseActionRequest, type PhotoCounts, type PhotoRule } from "./actions"
import { countSavedPhotos } from "./photos-store"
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
    // Роль не из кабинета — 404, как в proxy: маршрут не раскрываем (контракт платформы, раздел 3).
    if (!canUseEmployeeCabinet(actor.role)) return errorResponse(404, "NOT_FOUND", "Задание не найдено.")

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
    // а не ошибку (ТЗ 3.2.3). Обязательные фото и подпись при приёмке проверяем до перехода, чтобы
    // ответить одним списком; в транзакции фото и подпись ещё раз проверяет guard (lib/employee/guards.ts).
    const idempotencyKey = `employee:${parsed.idempotencyKey}`
    let payload = parsed.payload
    if (parsed.action === "complete") {
      if (task.status === "IN_PROGRESS") {
        const signature = payload.acceptance === "ACCEPTED" && !payload.signatureId
        const missing = missingForCompletion(task.workType, await deps.countPhotos(id), { signature })
        if (missing.length > 0) {
          return errorResponse(422, "COMPLETION_BLOCKED", completionBlockedMessage(missing), { details: completionIssues(missing) })
        }
      }
      // Подпись привязывается к этому завершению ключом события complete.
      payload = { ...payload, completionKey: idempotencyKey }
    }

    const platformActor: PlatformActor = { id: actor.id, role: actor.role, departmentId: actor.departmentId ?? null }
    let result: TransitionResult
    try {
      result = await deps.transition(id, parsed.action, platformActor, payload, {
        idempotencyKey,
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
  // Сохранённые фото (RequestPhoto с файлом READY) и новые фото «после» с начала доработки;
  // незавершённая загрузка записи не имеет.
  countPhotos: async (id) => ({ ...(await countSavedPhotos(id)), uploading: 0 }),
  transition,
  now: () => new Date(),
  clientIp: (request) => getClientAddress(request),
})
