/**
 * Аккуратные инициалы пользователя (1–2 буквы) для аватаров.
 * Игнорирует служебные префиксы в квадратных/круглых скобках (`[QA-TEST]`, `[E2E]`, `(архив)`)
 * и ведущие/одиночные спецсимволы, беря первые буквы имени и фамилии.
 */
export function getUserInitials(name: string | null | undefined, fallback = "П"): string {
  if (!name) return fallback

  const cleaned = name
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\([^)]*\)/g, " ")
    .trim()

  const words = cleaned
    .split(/\s+/)
    .map((word) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""))
    .filter((word) => /[\p{L}\p{N}]/u.test(word))

  if (words.length === 0) return fallback

  if (words.length === 1) {
    const chars = Array.from(words[0]).filter((ch) => /[\p{L}\p{N}]/u.test(ch))
    return chars.slice(0, 2).join("").toLocaleUpperCase("ru-RU") || fallback
  }

  const first = Array.from(words[0]).find((ch) => /[\p{L}\p{N}]/u.test(ch)) ?? ""
  const second = Array.from(words[1]).find((ch) => /[\p{L}\p{N}]/u.test(ch)) ?? ""
  return (first + second).toLocaleUpperCase("ru-RU") || fallback
}
