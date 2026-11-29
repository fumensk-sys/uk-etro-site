/**
 * Маска телефона публичных форм: пользователь набирает только цифры, поле само показывает
 * `+7 (XXX) XXX-XX-XX`. Вставка из буфера нормализуется: `89139999999`, `+79139999999`,
 * `79139999999`, `9139999999` → `+7 (913) 999-99-99`.
 *
 * Функции чистые: их использует и поле ввода, и unit-тесты.
 */

const MAX_DIGITS = 11

/** Цифры номера с кодом страны 7 (без ведущего 8), не больше 11. */
export function parseRuPhoneDigits(raw: string): string {
  let digits = raw.replace(/\D/g, "")
  if (digits.startsWith("8")) digits = `7${digits.slice(1)}`
  else if (digits && !digits.startsWith("7")) digits = `7${digits}`
  return digits.slice(0, MAX_DIGITS)
}

/** Пошаговый формат: `+7 (913) 999-99-99`. Пустая строка — пустое поле. */
export function formatRuPhone(raw: string): string {
  const digits = parseRuPhoneDigits(raw)
  if (!digits) return ""
  const rest = digits.slice(1)
  let result = "+7"
  if (rest.length === 0) return result
  result += ` (${rest.slice(0, 3)}`
  if (rest.length > 3) result += `) ${rest.slice(3, 6)}`
  if (rest.length > 6) result += `-${rest.slice(6, 8)}`
  if (rest.length > 8) result += `-${rest.slice(8, 10)}`
  return result
}

/** Полный номер или null: 11 цифр с кодом 7 и 10 цифрами абонента. */
export function normalizeRuPhone(raw: string): string | null {
  const digits = parseRuPhoneDigits(raw)
  return digits.length === MAX_DIGITS ? formatRuPhone(digits) : null
}

/** Сколько цифр номера стоит до позиции курсора (для сохранения места ввода). */
export function digitsBeforeCaret(value: string, caret: number): number {
  return value.slice(0, Math.max(0, caret)).replace(/\D/g, "").length
}

/** Позиция курсора после n-й цифры уже отформатированного значения. */
export function caretAfterDigits(value: string, count: number): number {
  if (count <= 0) return 0
  let seen = 0
  for (let index = 0; index < value.length; index += 1) {
    if (/\d/.test(value[index])) {
      seen += 1
      if (seen === count) return index + 1
    }
  }
  return value.length
}

/** Удалить одну цифру перед курсором (Backspace по скобке/дефису не «застревает»). */
export function removeDigitAt(digits: string, index: number): string {
  if (index < 0 || index >= digits.length) return digits
  return digits.slice(0, index) + digits.slice(index + 1)
}
