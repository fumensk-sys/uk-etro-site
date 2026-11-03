/**
 * Хук старта сервера Next.js: планировщик задач (ТЗ 3.3.3) в процессе
 * приложения, если `UKETRO_SCHEDULER=inprocess`. Подробности —
 * `lib/scheduler/start.ts` и `docs/NOTIFICATIONS.md`.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return
  if (process.env.NEXT_PHASE === "phase-production-build") return
  if (process.env.UKETRO_SCHEDULER !== "inprocess") return
  const { startSchedulerFromEnv } = await import("./lib/scheduler/start")
  startSchedulerFromEnv()
}
