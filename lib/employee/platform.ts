import { ApiError } from "@/lib/api/errors"

/**
 * Временная заглушка платформы для кабинета сотрудника. Сигнатуры — контракт платформы, раздел 7
 * (lib/requests/state-machine.ts из PR-3 чата 1). После слияния PR-3 этот файл заменяется
 * реэкспортом: export { transition, recordRequestEvent } from "@/lib/requests/state-machine".
 */

export type PlatformActor = { id: string; role: string; departmentId?: string | null }

export type TransitionResult = {
  request: { id: string; status: string; assignedToId: string | null }
  event: { id: string; action: string }
  replayed: boolean
}

export async function transition(
  _requestId: string,
  _action: string,
  _actor: PlatformActor,
  _payload?: Record<string, unknown>,
  _options?: { idempotencyKey?: string; meta?: { ip?: string | null; userAgent?: string | null } },
): Promise<TransitionResult> {
  throw new ApiError(503, "PLATFORM_PENDING", "Действие станет доступно после обновления платформы. Попробуйте позже.")
}

export async function recordRequestEvent(
  _requestId: string,
  _actor: PlatformActor,
  _action: "view" | string,
  _payload?: object,
): Promise<void> {
  // Просмотр начнёт записываться вместе с RequestEvent (PR-3). До этого — ничего не делаем.
}
