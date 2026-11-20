/**
 * Задача `notifications.deadlines` (ТЗ 3.3.3): раз в минуту находит заявки,
 * по которым «пора» напомнить, эскалировать непринятие или сообщить о
 * просрочке, и вызывает `notify()` с ключом идемпотентности.
 */
import type { NotificationLogger } from "../log"
import type { DomainEvent } from "../events"
import type { NotifyResult } from "../service"
import { planDeadlineEvents, type TrackedRequest } from "./planner"
import type { DeadlineSettings } from "./settings"

export interface DeadlineSource {
  /** Открытые заявки со сроком до `dueBefore` и не раньше `dueAfter`, а также назначенные и не принятые. */
  findTracked(input: { dueAfter: Date; dueBefore: Date; now: Date }): Promise<TrackedRequest[]>
}

export type DeadlineJobDeps = {
  source: DeadlineSource
  notify: (event: DomainEvent) => Promise<NotifyResult>
  /** Настройки на момент проверки: каждый запуск перечитывает протокол настройки из БД. */
  settings: () => DeadlineSettings | Promise<DeadlineSettings>
  logger?: NotificationLogger
}

export type DeadlineReport = { checked: number; created: number; duplicates: number; skipped: number }

export async function runDeadlineCheck(deps: DeadlineJobDeps, now: Date, signal?: AbortSignal): Promise<DeadlineReport> {
  const settings = await deps.settings()
  const requests = await deps.source.findTracked({
    dueAfter: new Date(now.getTime() - settings.overdueLookbackMs),
    dueBefore: new Date(now.getTime() + settings.reminderLeadMs),
    now,
  })
  const report: DeadlineReport = { checked: requests.length, created: 0, duplicates: 0, skipped: 0 }
  for (const event of planDeadlineEvents(requests, now, settings)) {
    if (signal?.aborted) break
    const result = await deps.notify(event)
    if (result.status === "created") report.created += 1
    else if (result.status === "duplicate") report.duplicates += 1
    else {
      report.skipped += 1
      deps.logger?.warn("deadlines.skipped", { type: event.type, status: result.status })
    }
  }
  return report
}
