export const UKETRO_STORAGE_PREFIX = "uketro:"

export type StorageLike = Pick<Storage, "length" | "key" | "removeItem">

/**
 * Удаляет все пользовательские заметки и черновики портала (`uketro:*`) из localStorage
 * при выходе из учётной записи (PII-01 / 152-ФЗ).
 */
export function clearUketroLocalStorage(storage?: StorageLike | null): number {
  const target = storage === undefined ? (typeof window !== "undefined" ? window.localStorage : null) : storage
  if (!target) return 0
  try {
    const keysToRemove: string[] = []
    for (let index = 0; index < target.length; index += 1) {
      const key = target.key(index)
      if (key && key.startsWith(UKETRO_STORAGE_PREFIX)) {
        keysToRemove.push(key)
      }
    }
    for (const key of keysToRemove) {
      target.removeItem(key)
    }
    return keysToRemove.length
  } catch {
    return 0
  }
}
