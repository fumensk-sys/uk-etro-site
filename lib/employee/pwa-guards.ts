/**
 * Чистые правила полевого PWA 2.0 кабинета мастера (/employee):
 * - лимит очереди фото на заявку (20 шт.) и экспоненциальный backoff автоповтора;
 * - анти-даблтап блокировка (450 мс) после смены статуса и удержание (600 мс) для необратимых действий;
 * - сериализация черновиков комментариев/форм в localStorage.
 */

export const MAX_QUEUED_PHOTOS_PER_TASK = 20
export const ACTION_COOLDOWN_MS = 450
export const HOLD_CONFIRM_MS = 600

const BASE_RETRY_DELAY_MS = 2_000
const MAX_RETRY_DELAY_MS = 60_000

/** Экспоненциальный backoff автоповтора загрузки фото (2 с → 4 с → 8 с → … → 60 с). */
export function retryDelayMs(attempt: number): number {
  const safeAttempt = Math.max(1, Math.floor(attempt))
  return Math.min(MAX_RETRY_DELAY_MS, BASE_RETRY_DELAY_MS * 2 ** (safeAttempt - 1))
}

/** Ограничивает добавление фото в локальную очередь: не более 20 фото на заявку. */
export function planTaskQueueAdmission(
  existingCount: number,
  incomingCount: number,
  limit = MAX_QUEUED_PHOTOS_PER_TASK,
): { allowedCount: number; rejectedCount: number; limitReached: boolean } {
  const current = Math.max(0, existingCount)
  const incoming = Math.max(0, incomingCount)
  const available = Math.max(0, limit - current)
  const allowedCount = Math.min(incoming, available)
  const rejectedCount = incoming - allowedCount
  return {
    allowedCount,
    rejectedCount,
    limitReached: rejectedCount > 0 || current + allowedCount >= limit,
  }
}

/** Активна ли защита от случайного повторного нажатия (450 мс после смены статуса). */
export function isActionCooldownActive(cooldownUntil: number, now: number): boolean {
  return now < cooldownUntil
}

/** Вычисляет целевой timestamp окончания блокировки после смены статуса. */
export function nextActionCooldownUntil(now: number, cooldownMs = ACTION_COOLDOWN_MS): number {
  return now + cooldownMs
}

/** Прогресс удержания кнопки (0..1) для визуальной заливки. */
export function holdProgressRatio(elapsedMs: number, durationMs = HOLD_CONFIRM_MS): number {
  if (durationMs <= 0) return 1
  if (elapsedMs <= 0) return 0
  return Math.min(1, elapsedMs / durationMs)
}

export type TaskFormDraft = {
  reason?: string
  comment?: string
  acceptance?: "ACCEPTED" | "ABSENT" | "REFUSED"
  firstName?: string
  lastName?: string
  acceptanceReason?: string
  savedAt: string
}

export function taskDraftStorageKey(taskId: string, action: string): string {
  return `uketro:employee:draft:${taskId}:${action}`
}

export function hasNonEmptyDraft(draft: Omit<TaskFormDraft, "savedAt">): boolean {
  return Boolean(
    draft.comment?.trim() ||
      draft.acceptanceReason?.trim() ||
      draft.reason?.trim() ||
      draft.firstName?.trim() ||
      draft.lastName?.trim(),
  )
}

export function parseTaskDraft(raw: string | null): TaskFormDraft | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (!parsed || typeof parsed !== "object") return null
    const draft: TaskFormDraft = {
      reason: typeof parsed.reason === "string" ? parsed.reason : undefined,
      comment: typeof parsed.comment === "string" ? parsed.comment : undefined,
      acceptance:
        parsed.acceptance === "ACCEPTED" || parsed.acceptance === "ABSENT" || parsed.acceptance === "REFUSED"
          ? parsed.acceptance
          : undefined,
      firstName: typeof parsed.firstName === "string" ? parsed.firstName : undefined,
      lastName: typeof parsed.lastName === "string" ? parsed.lastName : undefined,
      acceptanceReason: typeof parsed.acceptanceReason === "string" ? parsed.acceptanceReason : undefined,
      savedAt: typeof parsed.savedAt === "string" ? parsed.savedAt : new Date().toISOString(),
    }
    return hasNonEmptyDraft(draft) ? draft : null
  } catch {
    return null
  }
}
