// Нормализация значений из выгрузок 1С (docs/MIGRATION-FORMAT.md, раздел 1).
// Функции чистые: на вход — значение ячейки как его отдал читатель файла
// (строка, число, Date или null), на выход — нормализованное значение или null.

export type CellValue = string | number | boolean | Date | null

const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const EMAIL_RE = /^[^\s@;,<>"]+@[^\s@;,<>"]+\.[^\s@;,<>"]+$/

export function cellText(value: CellValue | undefined): string {
  if (value === null || value === undefined) return ""
  if (value instanceof Date) return isoDateOf(value) ?? ""
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : ""
  if (typeof value === "boolean") return value ? "Да" : "Нет"
  return value.replace(/[  ]/g, " ").trim()
}

export function isGuid(value: string): boolean {
  return GUID_RE.test(value)
}

// Ключ записи или ссылка на запись: GUID в нижнем регистре, код — как есть без лишних пробелов.
export function normalizeKey(value: CellValue | undefined): string | null {
  const text = cellText(value).replace(/\s+/g, " ")
  if (!text) return null
  // Пустая ссылка 1С
  if (/^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(text)) return null
  if (GUID_RE.test(text)) return text.toLowerCase()
  return text
}

export function splitList(value: CellValue | undefined, separators = /[;\n]+/): string[] {
  return cellText(value)
    .split(separators)
    .map((part) => part.trim())
    .filter(Boolean)
}

export function normalizeKeyList(value: CellValue | undefined): string[] {
  const seen = new Set<string>()
  for (const part of splitList(value)) {
    const key = normalizeKey(part)
    if (key) seen.add(key)
  }
  return [...seen]
}

// ---------- Реквизиты ----------

export type CodeCheck = { value: string | null; valid: boolean; problem: string | null }

function digitsFromCell(value: CellValue | undefined, lengths: number[]): { digits: string; fromNumber: boolean } {
  if (typeof value === "number" && Number.isInteger(value) && value >= 0) {
    // Excel хранит ИНН числом и теряет ведущие нули: дополняем до ближайшей допустимой длины.
    let digits = String(value)
    const target = lengths.find((length) => length >= digits.length)
    if (target) digits = digits.padStart(target, "0")
    return { digits, fromNumber: true }
  }
  return { digits: cellText(value).replace(/[\s-]/g, ""), fromNumber: false }
}

function weightedCheck(digits: string, weights: number[]): number {
  let sum = 0
  for (let index = 0; index < weights.length; index += 1) sum += Number(digits[index]) * weights[index]
  return (sum % 11) % 10
}

export function isValidInn(inn: string): boolean {
  if (/^\d{10}$/.test(inn)) {
    return weightedCheck(inn, [2, 4, 10, 3, 5, 9, 4, 6, 8]) === Number(inn[9])
  }
  if (/^\d{12}$/.test(inn)) {
    return (
      weightedCheck(inn, [7, 2, 4, 10, 3, 5, 9, 4, 6, 8]) === Number(inn[10]) &&
      weightedCheck(inn, [3, 7, 2, 4, 10, 3, 5, 9, 4, 6, 8]) === Number(inn[11])
    )
  }
  return false
}

export function normalizeInn(value: CellValue | undefined): CodeCheck {
  const { digits } = digitsFromCell(value, [10, 12])
  if (!digits) return { value: null, valid: false, problem: null }
  if (!/^\d+$/.test(digits)) return { value: digits, valid: false, problem: "ИНН содержит не только цифры" }
  if (digits.length !== 10 && digits.length !== 12) {
    return { value: digits, valid: false, problem: `ИНН из ${digits.length} цифр, нужно 10 или 12` }
  }
  if (/^0+$/.test(digits)) return { value: null, valid: false, problem: "ИНН из одних нулей" }
  if (!isValidInn(digits)) return { value: digits, valid: false, problem: "ИНН не проходит проверку контрольной суммы" }
  return { value: digits, valid: true, problem: null }
}

export function normalizeKpp(value: CellValue | undefined): CodeCheck {
  const { digits } = digitsFromCell(value, [9])
  const text = digits.toUpperCase()
  if (!text) return { value: null, valid: false, problem: null }
  if (/^0+$/.test(text)) return { value: null, valid: false, problem: null }
  if (!/^\d{4}[\dA-Z]{2}\d{3}$/.test(text)) return { value: text, valid: false, problem: "КПП не из 9 знаков" }
  return { value: text, valid: true, problem: null }
}

function modString(digits: string, divisor: number): number {
  let rest = 0
  for (const digit of digits) rest = (rest * 10 + Number(digit)) % divisor
  return rest
}

export function normalizeOgrn(value: CellValue | undefined): CodeCheck {
  const { digits } = digitsFromCell(value, [13, 15])
  if (!digits) return { value: null, valid: false, problem: null }
  if (/^\d{13}$/.test(digits)) {
    const valid = modString(digits.slice(0, 12), 11) % 10 === Number(digits[12])
    return { value: digits, valid, problem: valid ? null : "ОГРН не проходит проверку контрольной суммы" }
  }
  if (/^\d{15}$/.test(digits)) {
    const valid = modString(digits.slice(0, 14), 13) % 10 === Number(digits[14])
    return { value: digits, valid, problem: valid ? null : "ОГРНИП не проходит проверку контрольной суммы" }
  }
  return { value: digits, valid: false, problem: "ОГРН не из 13 или 15 цифр" }
}

// ---------- Даты, числа, флаги ----------

function pad(value: number, length = 2) {
  return String(value).padStart(length, "0")
}

function validYmd(year: number, month: number, day: number): string | null {
  if (year < 1900 || year > 2200 || month < 1 || month > 12 || day < 1 || day > 31) return null
  const date = new Date(Date.UTC(year, month - 1, day))
  if (date.getUTCMonth() !== month - 1) return null
  return `${year}-${pad(month)}-${pad(day)}`
}

// Дата календарная, без времени и часового пояса: "ГГГГ-ММ-ДД". Объект Date приходит только из кода
// (читатели файлов отдают даты строками или серийными номерами), поэтому берём его локальные части.
export function isoDateOf(date: Date): string | null {
  if (Number.isNaN(date.getTime())) return null
  return validYmd(date.getFullYear(), date.getMonth() + 1, date.getDate())
}

const EXCEL_EPOCH_UTC = Date.UTC(1899, 11, 30)
const DAY_MS = 86400000

// Серийный номер даты Excel → "ГГГГ-ММ-ДД" без часового пояса (система 1900 или 1904).
// Половина секунды на округление: 46314.9999999 — это 20.10.2026 00:00, а не 19.10.
export function excelSerialToIso(serial: number, date1904 = false): string | null {
  if (!Number.isFinite(serial) || serial <= 0 || serial >= 200000) return null
  const days = Math.floor(serial + 0.5 / 86400) + (date1904 ? 1462 : 0)
  const date = new Date(EXCEL_EPOCH_UTC + days * DAY_MS)
  return validYmd(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate())
}

export function parseDate(value: CellValue | undefined): { value: string | null; problem: string | null } {
  if (value === null || value === undefined || value === "") return { value: null, problem: null }
  if (value instanceof Date) {
    const iso = isoDateOf(value)
    return iso ? { value: iso, problem: null } : { value: null, problem: "Дата вне допустимого диапазона" }
  }
  if (typeof value === "number") {
    // Серийный номер даты Excel (ячейка без формата даты; ячейки с форматом даты читатель XLSX
    // уже перевёл в "ГГГГ-ММ-ДД")
    if (value > 0 && value < 200000) {
      const iso = excelSerialToIso(value)
      return iso ? { value: iso, problem: null } : { value: null, problem: "Дата вне допустимого диапазона" }
    }
    return { value: null, problem: `Не дата: ${value}` }
  }
  const text = cellText(value)
  if (!text) return { value: null, problem: null }
  if (/^0?1\.0?1\.0{1,4}1(\s|$)/.test(text) || /^0{1,4}1-01-01/.test(text)) return { value: null, problem: null }
  let match = /^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:[ T]\d{1,2}:\d{2}(?::\d{2})?)?$/.exec(text)
  if (match) {
    const iso = validYmd(Number(match[3]), Number(match[2]), Number(match[1]))
    return iso ? { value: iso, problem: null } : { value: null, problem: `Неверная дата: ${text}` }
  }
  match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ][\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(text)
  if (match) {
    const iso = validYmd(Number(match[1]), Number(match[2]), Number(match[3]))
    return iso ? { value: iso, problem: null } : { value: null, problem: `Неверная дата: ${text}` }
  }
  return { value: null, problem: `Не дата: ${text}` }
}

export function parseNumber(value: CellValue | undefined): { value: number | null; problem: string | null } {
  if (value === null || value === undefined || value === "") return { value: null, problem: null }
  if (typeof value === "number") return Number.isFinite(value) ? { value, problem: null } : { value: null, problem: "Не число" }
  const text = cellText(value).replace(/\s+/g, "").replace(",", ".")
  if (!text) return { value: null, problem: null }
  if (!/^-?\d+(\.\d+)?$/.test(text)) return { value: null, problem: `Не число: ${cellText(value)}` }
  return { value: Number(text), problem: null }
}

const TRUE_WORDS = new Set(["да", "истина", "true", "1", "yes", "y", "+"])
const FALSE_WORDS = new Set(["нет", "ложь", "false", "0", "no", "n", "-"])

export function parseBoolean(value: CellValue | undefined): { value: boolean | null; problem: string | null } {
  if (typeof value === "boolean") return { value, problem: null }
  const text = cellText(value).toLowerCase()
  if (!text) return { value: null, problem: null }
  if (TRUE_WORDS.has(text)) return { value: true, problem: null }
  if (FALSE_WORDS.has(text)) return { value: false, problem: null }
  return { value: null, problem: `Не «Да» и не «Нет»: ${cellText(value)}` }
}

// ---------- Тексты, контакты ----------

export function cleanText(value: CellValue | undefined): string {
  return cellText(value)
    .replace(/[«»„“”]/g, '"')
    .replace(/\s+/g, " ")
    .trim()
}

const LEGAL_FORMS = [
  "общество с ограниченной ответственностью",
  "публичное акционерное общество",
  "закрытое акционерное общество",
  "открытое акционерное общество",
  "непубличное акционерное общество",
  "акционерное общество",
  "индивидуальный предприниматель",
  "некоммерческая организация",
  "автономная некоммерческая организация",
  "федеральное государственное унитарное предприятие",
  "муниципальное унитарное предприятие",
  "государственное унитарное предприятие",
  "ооо", "оао", "зао", "пао", "нао", "ао", "ип", "нко", "ано", "фгуп", "муп", "гуп",
]

// Ключ для сравнения наименований: без организационно-правовой формы, кавычек и регистра.
export function nameKey(value: CellValue | undefined): string {
  let text = cleanText(value).toLowerCase().replace(/ё/g, "е")
  text = text.replace(/["'`.,()\-–—№]/g, " ").replace(/\s+/g, " ").trim()
  for (const form of LEGAL_FORMS) {
    if (text === form) return ""
    if (text.startsWith(`${form} `)) text = text.slice(form.length + 1)
    if (text.endsWith(` ${form}`)) text = text.slice(0, -form.length - 1)
  }
  return text.replace(/\s+/g, " ").trim()
}

export function normalizeEmails(value: CellValue | undefined): { values: string[]; invalid: string[] } {
  const values: string[] = []
  const invalid: string[] = []
  for (const part of splitList(value, /[;,\s\n]+/)) {
    const email = part.replace(/^mailto:/i, "").toLowerCase()
    if (EMAIL_RE.test(email)) {
      if (!values.includes(email)) values.push(email)
    } else {
      invalid.push(part)
    }
  }
  return { values, invalid }
}

const EXTENSION = /[,\s]*\(?\s*(?:доб|доп|ext|вн)\.?\s*[:№#]?\s*\d+\s*\)?/gi

export function normalizePhones(value: CellValue | undefined): { values: string[]; invalid: string[] } {
  const values: string[] = []
  const invalid: string[] = []
  // Добавочный номер убирается до деления по запятой: «+7 (000) 000-00-01, доб. 123» — один телефон
  const text = cellText(value).replace(EXTENSION, "")
  for (const part of splitList(text, /[;,\n]+/)) {
    let digits = part.replace(/\D/g, "")
    if (digits.length === 11 && (digits.startsWith("8") || digits.startsWith("7"))) digits = digits.slice(1)
    if (digits.length === 10) {
      const phone = `+7${digits}`
      if (!values.includes(phone)) values.push(phone)
    } else if (digits.length >= 5) {
      if (!values.includes(part)) values.push(part)
    } else {
      invalid.push(part)
    }
  }
  return { values, invalid }
}

// ---------- Адреса и номера помещений ----------

const ADDRESS_WORDS: Array<[RegExp, string]> = [
  [/\b(российская федерация|россия|рф)\b/g, " "],
  [/\b(город|гор|г)\b/g, " "],
  [/\b(улица|ул)\b/g, " ул "],
  [/\b(проспект|пр-кт|просп|пр)\b/g, " пр "],
  [/\b(переулок|пер)\b/g, " пер "],
  [/\b(площадь|пл)\b/g, " пл "],
  [/\b(шоссе|ш)\b/g, " ш "],
  [/\b(дом|д)\b/g, " "],
  [/\b(корпус|корп|к)\b/g, " к "],
  [/\b(строение|стр)\b/g, " стр "],
  [/\b(область|обл)\b/g, " обл "],
  [/\b(район|р-н)\b/g, " р-н "],
]

// Ключ адреса для сопоставления зданий двух баз: без индекса, страны, регистра и вариантов сокращений.
// В JavaScript \b работает только с латиницей, поэтому кириллические слова отделяются пробелами вручную.
export function addressKey(value: CellValue | undefined): string {
  let text = ` ${cleanText(value).toLowerCase().replace(/ё/g, "е")} `
  text = text.replace(/\b\d{6}\b/g, " ").replace(/[",;()]/g, " ").replace(/\./g, ". ")
  for (const [pattern, replacement] of ADDRESS_WORDS) {
    const source = pattern.source.replace(/\\b/g, "")
    text = text.replace(new RegExp(`(^|[\\s.])${source}(?=[\\s.]|$)`, "g"), `$1${replacement}`)
  }
  return text.replace(/\./g, " ").replace(/\s+/g, " ").trim()
}

// Ключ номера помещения внутри здания: регистр, пробелы, точки и знак № не важны.
export function premiseNumberKey(value: CellValue | undefined): string {
  return cleanText(value).toLowerCase().replace(/ё/g, "е").replace(/[\s.№]/g, "")
}

// Подписи перед номером: «пом. б/н», «Офис —» и «№ 0» проверяются без них
const NUMBER_LABELS = new Set([
  "пом", "помещ", "помещение", "оф", "офис", "каб", "кабинет", "комн", "комната", "ком", "ном", "номер", "no", "nr",
])
// Заглушка одним словом: «б/н», «бн», «б/номера», «н/д», «н/а», «n/a», «nd»
const PLACEHOLDER_WORD = /^(?:б\/?н|б\/?номера|н\/?[да]|n\/?[ad])$/
// Слова, которыми пишут отсутствие номера: «без номера», «нет», «не присвоен», «не указан», «отсутствует»
const PLACEHOLDER_STEM = /^(?:без|нет|номер|нумер|присво|указ|отсутств|неизвест|уточн|none|null|unknown)/

// Номер-заглушка помещения: пусто; только знаки («-», «-/-», «*», «?»); только нули («0», «00», «0,0»);
// «б/н» и «б\н», «пом. б/н», «нет номера», «н/д», «N/A», «не присвоен». Обратная косая — как прямая.
// Номер из одних букв («А», «IX», «Склад») заглушкой не считается: см. isDigitlessNumber.
export function isPlaceholderNumber(value: CellValue | undefined): boolean {
  const words = cleanText(value)
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/\\/g, "/")
    .split(/[^0-9a-zа-я/]+/)
    .map((word) => word.replace(/^\/+|\/+$/g, ""))
    .filter((word) => word && !NUMBER_LABELS.has(word))
  if (!words.length) return true
  const joined = words.join("")
  if (/\d/.test(joined)) return /^[0/]+$/.test(joined)
  return PLACEHOLDER_WORD.test(joined) || words.some((word) => PLACEHOLDER_WORD.test(word) || PLACEHOLDER_STEM.test(word))
}

// Номер без цифр («А», «IX», «Склад»): буква может быть и номером, и пометкой вместо номера,
// поэтому такие помещения двух баз сводятся только решением Заказчика, а не автоматически
export function isDigitlessNumber(value: CellValue | undefined): boolean {
  return !/\d/.test(cleanText(value))
}
