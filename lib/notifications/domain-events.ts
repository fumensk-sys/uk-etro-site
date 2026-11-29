/**
 * Доменные события платформы → `notify()` (контракт платформы 1.4, раздел 9).
 * `transition()` публикует событие заявки после фиксации перехода, обработчик
 * создаёт уведомления по правилам событий. Подключается из `instrumentation.ts`
 * при старте сервера. При выключенном флаге `notifications` `notify()` ничего
 * не пишет, поэтому обработчик безопасен и без модуля.
 */
import { setDomainEventHandler, type DomainEvent as PlatformEvent } from "@/lib/events/publish"
import { notify, type DomainEvent } from "./index"

/** Обработчик событий платформы: сбой уведомления не откатывает переход (`notify()` не бросает). */
export async function notifyDomainEvent(event: PlatformEvent): Promise<void> {
  // TypeScript не сопоставляет общий тип события платформы с объединением схемы
  // по каждому `type`. Совместимость проверяет tests/notifications-domain-events.test.ts,
  // а `notify()` разбирает событие схемой и неподходящее отклоняет как `invalid`.
  await notify(event as DomainEvent)
}

/** Подключает `notify()` к событиям платформы и возвращает прежний обработчик. */
export function connectDomainEvents() {
  return setDomainEventHandler(notifyDomainEvent)
}
