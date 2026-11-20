/**
 * Задания планировщика модуля заявок. Подключается одной строкой в registerAllJobs (lib/scheduler/jobs.ts).
 */
import { getCapability } from "@/lib/capabilities"
import { registerJob } from "@/lib/scheduler/registry"
import { reconcileRecurringTasks } from "./recurrence"

/** Окно страховки: завершения старше двух суток не трогаем (давние задачи Этапа 1 без связи цепочки). */
const RECONCILE_WINDOW_MS = 48 * 3_600_000

export function registerRequestJobs() {
  registerJob({
    key: "requests.recurrence-reconcile",
    description: "Следующие итерации плановых задач, пропущенные при сбое после завершения",
    schedule: { every: "15m" },
    run: async ({ now }) => {
      const mode = getCapability("employeeCabinet").enabled ? "platform" : "stage1"
      const result = await reconcileRecurringTasks({ mode, since: new Date(now.getTime() - RECONCILE_WINDOW_MS) })
      return { checked: result.checked, created: result.created }
    },
  })
}
