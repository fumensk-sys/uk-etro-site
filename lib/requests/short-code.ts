// Короткий видимый код заявки (совместимость со старым 6-символьным CUID-кодом «#FG536F»).
// Для нового отображения и поиска используйте lib/requests/number.ts.
export {
  formatRequestNumber,
  formatRequestNumberValue,
  matchesRequestSearch,
  parseRequestLookup,
  parseRequestNumber,
} from "./number"

const SHORT_CODE = /^#?([A-Za-z0-9]{6})$/

export function requestShortCode(id: string): string {
  return id.slice(-6).toUpperCase()
}

/** «FG536F», «#fg536f» → «FG536F»; полный id и любой другой ввод → null. */
export function parseRequestShortCode(input: string): string | null {
  const match = SHORT_CODE.exec(input.trim())
  return match ? match[1].toUpperCase() : null
}
