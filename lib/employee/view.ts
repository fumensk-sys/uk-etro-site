import { recordRequestEvent, type PlatformActor } from "./platform"

/**
 * Открытие карточки исполнителем (ТЗ 3.2.2): пишет только событие просмотра «view», статус не меняет.
 * Принятие — отдельное действие accept через transition(). Повторные просмотры отсекает платформа
 * (один view на исполнителя после каждого назначения). Сбой записи просмотра не мешает открыть карточку.
 */
export async function registerTaskView(
  taskId: string,
  actor: PlatformActor,
  record: typeof recordRequestEvent = recordRequestEvent,
): Promise<void> {
  try {
    await record(taskId, actor, "view")
  } catch {
    // Карточка открывается и без записи просмотра.
  }
}
