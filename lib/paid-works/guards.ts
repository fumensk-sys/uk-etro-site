import { ApiError } from "@/lib/api/errors"
import { getCapability } from "@/lib/capabilities"
import { registerTransitionGuard, type RequestAction } from "@/lib/requests/state-machine"
import type { PaidWorkStatusValue } from "./status"
import { isPaidWorkRouteOpen } from "./workflow"

/**
 * Проверки машины состояний для платных работ (контракт платформы, раздел 7; ТЗ 3.4.3–3.4.4).
 * Пока маршрут открыт (PENDING, AWAITING_PAYMENT), заявку нельзя согласовать или отклонить в обход
 * решения по платным работам, а исполнитель не может начать, продолжить или завершить работы.
 * Файл подключается в lib/requests/transition-guards.ts, поэтому проверки действуют в каждом
 * маршруте, который меняет статус через машину состояний.
 */

const DECISION_ACTIONS: readonly RequestAction[] = ["approve", "decline_approval"]
const EXECUTION_ACTIONS: readonly RequestAction[] = ["start", "resume", "complete"]

export function paidWorkGuardError(
  action: RequestAction,
  status: PaidWorkStatusValue,
  env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env,
): ApiError | null {
  // Модуль выключен: маршрут вести некому, заявки работают как в Этапе 1.
  if (!getCapability("paidWorks", env).enabled || !isPaidWorkRouteOpen(status)) return null
  if (DECISION_ACTIONS.includes(action)) {
    return new ApiError(
      409,
      "PAID_WORK_UNDECIDED",
      "Сначала зафиксируйте решение по платным работам в разделе «Платные работы».",
    )
  }
  if (EXECUTION_ACTIONS.includes(action)) {
    return new ApiError(
      409,
      "PAID_WORK_NOT_APPROVED",
      "Платные работы ещё не согласованы: выполнять их можно после решения договорного отдела.",
    )
  }
  return null
}

let registered = false

export function registerPaidWorkGuards(): void {
  if (registered) return
  registered = true
  for (const action of [...DECISION_ACTIONS, ...EXECUTION_ACTIONS]) {
    registerTransitionGuard(action, async ({ requestId, tx }) => {
      if (!getCapability("paidWorks").enabled) return
      const request = await tx.request.findUnique({ where: { id: requestId }, select: { paidWorkStatus: true } })
      const error = request ? paidWorkGuardError(action, request.paidWorkStatus) : null
      if (error) throw error
    })
  }
}

registerPaidWorkGuards()
