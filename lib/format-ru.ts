// Русские форматы для экрана: этаж и площадь (телефон — lib/phone.ts).

/** 0 — цокольный этаж, отрицательные — подвал; иначе «3 этаж». */
export function floorLabel(floor: number): string {
  if (floor === 0) return "Цокольный"
  if (floor < 0) return "Подвал"
  return `${floor} этаж`
}

/** 3961.7 → «3 961,7 м²» (неразрывные пробелы). */
export function formatArea(area: number): string {
  return `${area.toLocaleString("ru-RU", { maximumFractionDigits: 1 })}\u00A0м²`
}

/**
 * Заменяет прямые кавычки `"…"` на русские «ёлочки» в отображаемых названиях компаний из 1С.
 * Официальные реквизиты из ЕГРЮЛ в блоке «Реквизиты» этим форматтером не трогаются.
 */
export function formatGuillemets(value: string): string {
  if (!value.includes('"')) return value
  return value.replace(/"([^"]+)"/g, "«$1»")
}

/** Убирает хвост «(ИНН …)» / «ИНН …» из заголовка h1 контрагента: ИНН выводится строкой подзаголовка. */
export function stripInnFromTitle(value: string): string {
  return value
    .replace(/\s*\(\s*ИНН\s*:?\s*\d{10,12}\s*\)\s*/gi, " ")
    .replace(/\s*,?\s*ИНН\s*:?\s*\d{10,12}\b/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim()
}
