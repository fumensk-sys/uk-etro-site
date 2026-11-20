/**
 * Хук старта сервера Next.js: события платформы подключаются к уведомлениям
 * (`lib/notifications/domain-events.ts`), а планировщик задач (ТЗ 3.3.3)
 * запускается в процессе приложения, если `UKETRO_SCHEDULER=inprocess`.
 * Подробности — `lib/scheduler/start.ts` и `docs/NOTIFICATIONS.md`.
 *
 * Весь код Node.js — внутри `if (process.env.NEXT_RUNTIME === "nodejs")`:
 * webpack подставляет NEXT_RUNTIME при сборке для edge и вырезает только такой
 * блок. Ранний `return` он не вырезает, и тогда `next dev` тянет в edge-сборку
 * web-push с модулями Node.js (`http`) и отвечает 500 на любой запрос.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    if (process.env.NEXT_PHASE === "phase-production-build") return
    const { connectDomainEvents } = await import("./lib/notifications/domain-events")
    connectDomainEvents()
    if (process.env.UKETRO_SCHEDULER !== "inprocess") return
    const { startSchedulerFromEnv } = await import("./lib/scheduler/start")
    startSchedulerFromEnv()
  }
}
