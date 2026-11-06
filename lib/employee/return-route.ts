import { NextResponse } from "next/server"
import { z } from "zod"
import { requireCurrentUser } from "@/lib/auth-server"
import { ApiError, apiErrorResponse, errorResponse } from "@/lib/api/errors"
import { getCapability } from "@/lib/capabilities"
import { prisma } from "@/lib/prisma"
import { getClientAddress } from "@/lib/security/request-security"
import { transition, type TransitionResult } from "./platform"
import { canUseEmployeeCabinet } from "./tasks"
import { managedDepartmentsFor } from "./team"

/**
 * POST /api/employee/team/tasks/:id/return — вернуть выполненное задание на доработку (ТЗ 3.2.2).
 * Возвращает руководитель или замещающий подразделения заявки; причина обязательна и уходит в историю.
 * Переход return_for_rework (DONE → RETURNED) выполняет платформа: права, журнал, событие
 * request.returned для уведомления исполнителя. Повтор с тем же ключом не создаёт второго возврата.
 */

const returnSchema = z
  .object({
    reason: z.string().trim().min(5, "Опишите, что нужно доделать").max(2000),
    idempotencyKey: z.string().trim().min(8).max(100).regex(/^[\w-]+$/, "Неверный ключ запроса"),
  })
  .strict()

type Actor = { id: string; role: string; departmentId?: string | null }
type TeamTask = { id: string; status: string; departmentId: string | null }

export type ReturnDeps = {
  isEnabled: () => boolean
  requireCurrentUser: (request: Request) => Promise<Actor | null>
  managedDepartments: (actor: Actor) => Promise<string[]>
  findTask: (id: string) => Promise<TeamTask | null>
  transition: typeof transition
  clientIp: (request: Request) => string | null
}

export function createReturnHandler(deps: ReturnDeps) {
  return async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
    if (!deps.isEnabled()) return errorResponse(404, "FEATURE_DISABLED", "Раздел недоступен.")
    const actor = await deps.requireCurrentUser(request)
    if (!actor) return errorResponse(401, "UNAUTHORIZED", "Требуется авторизация.")
    // Роль не из кабинета — 404, как в proxy: маршрут не раскрываем (контракт платформы, раздел 3).
    if (!canUseEmployeeCabinet(actor.role)) return errorResponse(404, "NOT_FOUND", "Задание не найдено.")

    const { id } = await context.params
    const managed = await deps.managedDepartments(actor)
    const task = await deps.findTask(id)
    // Заявку чужого подразделения не раскрываем.
    if (!task || !task.departmentId || !managed.includes(task.departmentId)) {
      return errorResponse(404, "NOT_FOUND", "Задание не найдено.")
    }

    let body: unknown
    try {
      body = await request.json()
    } catch {
      body = undefined
    }
    const parsed = returnSchema.safeParse(body)
    if (!parsed.success) {
      return errorResponse(400, "VALIDATION_ERROR", "Проверьте поля формы.", {
        details: parsed.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
      })
    }

    let result: TransitionResult
    try {
      result = await deps.transition(
        id,
        "return_for_rework",
        { id: actor.id, role: actor.role, departmentId: actor.departmentId ?? null },
        { reason: parsed.data.reason },
        {
          idempotencyKey: `employee-return:${parsed.data.idempotencyKey}`,
          meta: { ip: deps.clientIp(request), userAgent: request.headers.get("user-agent") },
        },
      )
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

export const POST = createReturnHandler({
  isEnabled: () => getCapability("employeeCabinet").enabled,
  requireCurrentUser,
  managedDepartments: managedDepartmentsFor,
  findTask: (id) => prisma.request.findUnique({ where: { id }, select: { id: true, status: true, departmentId: true } }),
  transition,
  clientIp: (request) => getClientAddress(request),
})
