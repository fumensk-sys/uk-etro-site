/**
 * Платформа для кабинета сотрудника: машина состояний заявки и события (контракт платформы, раздел 7).
 * Кабинет вызывает переходы и запись просмотра только через этот файл.
 */
export { transition, recordRequestEvent, type TransitionResult } from "@/lib/requests/state-machine"
export type { TransitionActor as PlatformActor } from "@/lib/requests/state-machine"
