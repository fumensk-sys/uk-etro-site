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
