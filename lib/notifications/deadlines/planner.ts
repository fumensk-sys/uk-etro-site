/**
 * Контроль сроков заявок (ТЗ 3.3.3): что «пора» уведомить на момент `now`.
 *
 * - Напоминание исполнителю за `reminderLeadMs` до срока (по умолчанию 2 часа).
 *   Если при назначении до срока меньше — сразу (задача раз в минуту и
 *   `notify()` при событии назначения, см. `service.ts`).
 * - Просрочка → руководителю подразделения (без подразделения — администраторам).
 *   Повтор — по `overdueRepeatMs`, по умолчанию один раз на срок.
 * - Непринятая заявка → руководителю, когда с назначения прошло
 *   `unacceptedWorkingMinutes` рабочих минут. Принятие останавливает эскалацию
 *   непринятия, но не контроль срока.
 * - Завершённые, отменённые и отклонённые заявки уведомлений не порождают.
 *
 * Функция чистая и идемпотентная: ключ каждого события — «событие + объект +
 * срок» (`notificationKey`), поэтому повторный или пропущенный запуск
 * обработчика не создаёт дублей и не теряет событие.
 */
import { notificationKey, type DomainEventOf } from "../events"
import type { DeadlineSettings } from "./settings"
import { workingMinutesBetween } from "./working-time"

/** Статусы, в которых сроки больше не контролируются. */
export const CLOSED_REQUEST_STATUSES = new Set(["DONE", "CANCELLED", "REJECTED"])

export type TrackedRequest = {
  id: string
  status: string
  assigneeId: string | null
  departmentId: string | null
  dueAt: Date
  /** Время последнего назначения; null — неизвестно (Этап 1 без журнала событий). */
  assignedAt: Date | null
  /** Принята ли текущим исполнителем после последнего назначения. */
  accepted: boolean
}

export type DeadlineEvent =
  | DomainEventOf<"request.deadlineApproaching">
  | DomainEventOf<"request.overdue">
  | DomainEventOf<"request.unaccepted">

export function planDeadlineEvents(requests: TrackedRequest[], now: Date, settings: DeadlineSettings): DeadlineEvent[] {
  const events: DeadlineEvent[] = []
  for (const request of requests) {
    if (CLOSED_REQUEST_STATUSES.has(request.status)) continue
    const dueMs = request.dueAt.getTime()
    const nowMs = now.getTime()

    if (request.assigneeId && nowMs < dueMs && dueMs - nowMs <= settings.reminderLeadMs) {
      events.push({
        type: "request.deadlineApproaching",
        requestId: request.id,
        assigneeId: request.assigneeId,
        departmentId: request.departmentId,
        dueAt: request.dueAt,
        idempotencyKey: notificationKey("request.deadlineApproaching", request.id, request.dueAt),
      })
    }

    if (nowMs >= dueMs && nowMs - dueMs <= settings.overdueLookbackMs) {
      const round = settings.overdueRepeatMs > 0 ? Math.floor((nowMs - dueMs) / settings.overdueRepeatMs) : 0
      events.push({
        type: "request.overdue",
        requestId: request.id,
        assigneeId: request.assigneeId,
        departmentId: request.departmentId,
        dueAt: request.dueAt,
        idempotencyKey: notificationKey("request.overdue", request.id, request.dueAt, round),
      })
    }

    if (
      request.assigneeId &&
      request.assignedAt &&
      !request.accepted &&
      workingMinutesBetween(request.assignedAt, now, settings) >= settings.unacceptedWorkingMinutes
    ) {
      events.push({
        type: "request.unaccepted",
        requestId: request.id,
        assigneeId: request.assigneeId,
        departmentId: request.departmentId,
        assignedAt: request.assignedAt,
        idempotencyKey: notificationKey("request.unaccepted", request.id, request.assignedAt),
      })
    }
  }
  return events
}

/** Нужно ли напомнить сразу при назначении: до срока меньше порога. */
export function reminderDueOnAssignment(dueAt: Date | null, now: Date, settings: Pick<DeadlineSettings, "reminderLeadMs">): boolean {
  if (!dueAt) return false
  const left = dueAt.getTime() - now.getTime()
  return left > 0 && left <= settings.reminderLeadMs
}
