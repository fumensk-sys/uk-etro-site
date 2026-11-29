/**
 * Ключ восстановления пароля живёт только во фрагменте ссылки (`#token=…`):
 * фрагмент не уходит на сервер и не попадает в журналы Nginx. Разбор вынесен
 * из клиента, чтобы его можно было проверить без браузера.
 */
export const RESET_TOKEN_HASH_PREFIX = "#token="

export function readResetTokenFromHash(hash: string): string {
  if (!hash.startsWith(RESET_TOKEN_HASH_PREFIX)) return ""
  const encoded = hash.slice(RESET_TOKEN_HASH_PREFIX.length)
  if (!encoded) return ""
  try {
    return decodeURIComponent(encoded)
  } catch {
    return ""
  }
}
