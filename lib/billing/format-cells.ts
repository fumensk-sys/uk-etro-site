/**
 * Точное форматирование числовых ячеек биллинга без float (ТЗ 3.5.3).
 *
 * Все суммы, тарифы, показания, коэффициенты и доли проходят через Rational (BigInt):
 * - пропуск (null / undefined / пустая строка) никогда не превращается в 0 или «0,00 ₽»;
 * - реальный нулевой расход ("0" / "0.00") форматируется явно («0,00 ₽», «0»);
 * - группировка разрядов и разделитель валюты/единицы — строго неразрывный пробел (\u00A0).
 */
import { Rational } from "@/lib/billing/decimal"
import { formatPeriodRu } from "@/lib/billing/period"

export const NBSP = "\u00A0"

export function isMissingBillingValue(value: string | null | undefined): boolean {
  return value === null || value === undefined || value.trim() === ""
}

function groupThousands(integerDigits: string): string {
  const negative = integerDigits.startsWith("-")
  const digits = negative ? integerDigits.slice(1) : integerDigits
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, NBSP)
  return negative ? `-${grouped}` : grouped
}

function formatFixedDecimal(fixed: string, minFractionDigits: number): string {
  const dot = fixed.indexOf(".")
  if (dot < 0) return groupThousands(fixed)
  const integerPart = groupThousands(fixed.slice(0, dot))
  let fractionPart = fixed.slice(dot + 1)
  while (fractionPart.length > minFractionDigits && fractionPart.endsWith("0")) {
    fractionPart = fractionPart.slice(0, -1)
  }
  return fractionPart.length > 0 ? `${integerPart},${fractionPart}` : integerPart
}

/**
 * Денежная сумма в рублях на основе BigInt Rational (ROUND_HALF_UP).
 * Возвращает null для отсутствующего значения — UI обязан показать «—» и причину.
 */
export function formatMoneyRu(
  value: string | null | undefined,
  options: { currency?: boolean; decimals?: number } = {},
): string | null {
  if (isMissingBillingValue(value)) return null
  const parsed = Rational.tryParse(value!.trim().replace(",", "."))
  if (!parsed) return null
  const decimals = options.decimals ?? 2
  const formatted = formatFixedDecimal(parsed.toFixed(decimals), decimals)
  return options.currency === false ? formatted : `${formatted}${NBSP}₽`
}

/**
 * Показание счётчика, расход или цена за единицу без float.
 * Возвращает null для отсутствующего значения — UI обязан показать «—».
 */
export function formatReadingRu(
  value: string | null | undefined,
  options: { maxFractionDigits?: number; minFractionDigits?: number; unit?: string | null } = {},
): string | null {
  if (isMissingBillingValue(value)) return null
  const parsed = Rational.tryParse(value!.trim().replace(",", "."))
  if (!parsed) return null
  const maxDigits = options.maxFractionDigits ?? 4
  const minDigits = Math.min(options.minFractionDigits ?? 0, maxDigits)
  const formatted = formatFixedDecimal(parsed.toFixed(maxDigits), minDigits)
  const unit = options.unit?.trim()
  return unit ? `${formatted}${NBSP}${unit}` : formatted
}

/** Точный процент доли или ставки НДС (например «22 %», «33,33 %»). */
export function formatPercentRu(value: string | null | undefined, maxFractionDigits = 4): string | null {
  if (isMissingBillingValue(value)) return null
  const parsed = Rational.tryParse(value!.trim().replace(",", "."))
  if (!parsed) return null
  return `${formatFixedDecimal(parsed.toFixed(maxFractionDigits), 0)}${NBSP}%`
}

/** Коэффициент трансформации без float (поддерживает произвольные значения, например 900). */
export function formatCoefficientRu(value: string | null | undefined): string | null {
  if (isMissingBillingValue(value)) return null
  const parsed = Rational.tryParse(value!.trim().replace(",", "."))
  if (!parsed) return null
  return formatFixedDecimal(parsed.toFixed(4), 0)
}

/** Проверяет, отличается ли коэффициент трансформации от 1. */
export function isNonUnitCoefficient(value: string | null | undefined): boolean {
  if (isMissingBillingValue(value)) return false
  const parsed = Rational.tryParse(value!.trim().replace(",", "."))
  return parsed !== null && !parsed.eq(Rational.ONE)
}

/** Период YYYY-MM с заглавной буквы («Ноябрь 2026»). */
export function formatPeriodLabelRu(period: string | null | undefined): string {
  if (!period?.trim()) return "—"
  const formatted = formatPeriodRu(period.trim())
  if (!formatted) return "—"
  return formatted[0]!.toUpperCase() + formatted.slice(1)
}
