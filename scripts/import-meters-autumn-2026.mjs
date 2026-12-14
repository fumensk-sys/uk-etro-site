#!/usr/bin/env node
/**
 * Безопасный идемпотентный CLI-импорт приборов учёта и показаний из Excel-ведомостей
 * УК «ЭТРО» (осень / октябрь 2026):
 *   1. «Счетчики осень 2026.xlsx» — реестр приборов тепла и воды (коммерческий и некоммерческий учёт);
 *   2. «Копия № 1 Фактический расход эл энергии по арендаторам Октябрь 2026 г.XLSX» —
 *      реестр приборов электроэнергии, коэффициенты трансформации и показания (начальные / конечные).
 *
 * По умолчанию работает строго в режиме --dry-run (ничего не пишет в БД).
 * Запись выполняется только с явными флагами --apply --confirm <имя_базы>.
 *
 * Инварианты домена:
 *  - Вся арифметика показаний, коэффициентов и расхода — строго через Prisma.Decimal (без float).
 *  - Отсутствующие / пустые показания остаются пропусками (null / MISSING_READING),
 *    НИКОГДА не подменяются нулём «0». Нулевым считается только явный нулевой расход (end == start).
 *  - Переход разрядности счётчика через ноль (например, 96067 → 1827 с формулой +100000)
 *    фиксируется как событие MeterEvent(kind="RESET"), чтобы расчёт lib/billing/calc.ts
 *    воспроизводил точный расход без отрицательной дельты.
 *  - Отчёт сверки строго обезличен: ФИО ИП, ИНН, телефоны и e-mail в stdout/JSON не выводятся.
 *
 * Использование:
 *   node scripts/import-meters-autumn-2026.mjs \
 *     --registry "path/to/Счетчики осень 2026.xlsx" \
 *     --electricity "path/to/Фактический расход эл энергии ...XLSX" \
 *     [--period 2026-10] [--map mapping.json] [--json report.json] \
 *     [--dry-run | --apply --confirm <db_name> [--author admin@uketro.ru] [--default-building-id <id>]]
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { Prisma, PrismaClient } from "@prisma/client"
import XLSX from "xlsx"

const { Decimal } = Prisma

const DECIMAL_RE = /^[+-]?\d+(?:\.\d+)?$/
const PERIOD_RE = /^(\d{4})-(\d{2})$/
const MAX_READING_SCALE = 4
const MAX_READING_INTEGER_DIGITS = 14
const MAX_COEFF_SCALE = 4
const MAX_COEFF_INTEGER_DIGITS = 8

const MONTHS_RU = {
  январ: "01",
  феврал: "02",
  март: "03",
  апрел: "04",
  ма: "05",
  июн: "06",
  июл: "07",
  август: "08",
  сентябр: "09",
  октябр: "10",
  ноябр: "11",
  декабр: "12",
}

const MISSING_MARKERS = new Set(["", "-", "—", "–", "н/д", "н/а", "нет", "n/a", "null", "none", "?"])

const LEGAL_FORMS = [
  "общество с ограниченной ответственностью",
  "публичное акционерное общество",
  "закрытое акционерное общество",
  "открытое акционерное общество",
  "непубличное акционерное общество",
  "акционерное общество",
  "индивидуальный предприниматель",
  "некоммерческое партнерство",
  "ооо чоп роп",
  "ооо нпф",
  "ооо тд",
  "ооо гк",
  "ооо",
  "оао",
  "зао",
  "пао",
  "нао",
  "ао",
  "ип",
  "нп",
  "чоп",
  "нпф",
  "тд",
]

const TENANT_ALIASES = new Map([
  ["эл маг системы", "электромагнитные системы"],
  ["эл маг систем", "электромагнитные системы"],
  ["электромагнитные ситемы", "электромагнитные системы"],
  ["авангард пласт", "авангардпласт"],
  ["кмк", "кмк сибпрофиль"],
  ["пятерочка", "агроторг"],
  ["ярче", "камелот а"],
])

/**
 * Карта двойной адресации корпусов квартала УК «ЭТРО» для сопоставления
 * обозначений из Excel («Корпус 2В», «Корпус 1А», «Корпус 5» и т. д.) с Building в БД.
 */
const BUILDING_CORPUS_PATTERNS = [
  { code: "1а", aliases: [/30[\s,.-]*к(?:орп\.?)?\s*1\s*а(?![а-яa-z0-9])/iu, /корп(?:ус|\.)?\s*1\s*а(?![а-яa-z0-9])/iu] },
  { code: "1б", aliases: [/30[\s,.-]*к(?:орп\.?)?\s*1\s*б(?![а-яa-z0-9])/iu, /корп(?:ус|\.)?\s*1\s*б(?![а-яa-z0-9])/iu] },
  { code: "2а", aliases: [/30[\s,.-]*к(?:орп\.?)?\s*2\s*а(?![а-яa-z0-9])/iu, /корп(?:ус|\.)?\s*2\s*а(?![а-яa-z0-9])/iu] },
  { code: "2б", aliases: [/30[\s,.-]*к(?:орп\.?)?\s*2\s*б(?![а-яa-z0-9])/iu, /дзержинского[^0-9]*1\s*\/\s*2(?![0-9])/iu, /корп(?:ус|\.)?\s*2\s*б(?![а-яa-z0-9])/iu] },
  { code: "2в", aliases: [/30[\s,.-]*к(?:орп\.?)?\s*2\s*в(?![а-яa-z0-9])/iu, /дзержинского[^0-9]*1\s*\/\s*4(?![\s,.-]*(?:к|корп|\d))/iu, /корп(?:ус|\.)?\s*2\s*в(?![а-яa-z0-9])/iu] },
  { code: "2г", aliases: [/30[\s,.-]*к(?:орп\.?)?\s*2\s*г(?![а-яa-z0-9])/iu, /корп(?:ус|\.)?\s*2\s*г(?![а-яa-z0-9])/iu] },
  { code: "3", aliases: [/30[\s,.-]*к(?:орп\.?)?\s*3(?![а-яa-z0-9])/iu, /корп(?:ус|\.)?\s*3(?![а-яa-z0-9])/iu] },
  { code: "5", aliases: [/30[\s,.-]*к(?:орп\.?)?\s*5(?![а-яa-z0-9])/iu, /корп(?:ус|\.)?\s*5(?![а-яa-z0-9])/iu] },
  { code: "6", aliases: [/30[\s,.-]*к(?:орп\.?)?\s*6(?![а-яa-z0-9])/iu, /корп(?:ус|уса|\.)?\s*6(?![а-яa-z0-9])/iu] },
  { code: "7б", aliases: [/30[\s,.-]*к(?:орп\.?)?\s*7\s*б(?![а-яa-z0-9])/iu, /корп(?:ус|\.)?\s*7\s*б(?![а-яa-z0-9])/iu] },
  { code: "8", aliases: [/30[\s,.-]*к(?:орп\.?)?\s*8(?![а-яa-z0-9])/iu, /корп(?:ус|\.)?\s*8(?![а-яa-z0-9])/iu] },
  { code: "9", aliases: [/30[\s,.-]*к(?:орп\.?)?\s*9(?![а-яa-z0-9])/iu, /корп(?:ус|\.)?\s*9(?![а-яa-z0-9])/iu] },
  { code: "10", aliases: [/30[\s,.-]*к(?:орп\.?)?\s*10(?![0-9])/iu, /корп(?:ус|\.)?\s*10(?![0-9])/iu] },
  { code: "11", aliases: [/30[\s,.-]*к(?:орп\.?)?\s*11(?![0-9])/iu, /корп(?:ус|\.)?\s*11(?![0-9])/iu] },
  { code: "12", aliases: [/30[\s,.-]*к(?:орп\.?)?\s*12(?![0-9])/iu, /корп(?:ус|\.)?\s*12(?![0-9])/iu] },
  { code: "16", aliases: [/30[\s,.-]*к(?:орп\.?)?\s*16(?![0-9])/iu, /корп(?:ус|\.)?\s*16(?![0-9])/iu] },
  { code: "17", aliases: [/30[\s,.-]*к(?:орп\.?)?\s*17(?![0-9])/iu, /корп(?:ус|\.)?\s*17(?![0-9])/iu] },
  { code: "22", aliases: [/30[\s,.-]*к(?:орп\.?)?\s*22(?![0-9])/iu, /корп(?:ус|\.)?\s*22(?![0-9])/iu] },
  { code: "1", aliases: [/красин[а-я]*[^0-9]*69(?![0-9])/iu, /30\s*\/\s*1(?![а-яa-z0-9])/iu, /30[\s,.-]*к(?:орп\.?)?\s*1(?![а-яa-z0-9])/iu, /корп(?:ус|\.)?\s*1(?![а-яa-z0-9])/iu] },
]

export const DEFAULT_UNITS = {
  ELECTRICITY: "кВт·ч",
  COLD_WATER: "м³",
  HOT_WATER: "м³",
  HEATING: "Гкал",
  GAS: "м³",
  MAKEUP_WATER: "м³",
}

export const DEFAULT_PERIOD_START_DAYS = {
  HEATING: 26,
  COLD_WATER: 22,
  HOT_WATER: 22,
  ELECTRICITY: 1,
  GAS: 1,
  MAKEUP_WATER: 1,
}

export const ISSUE_LABELS = {
  MISSING_SERIAL: "Отсутствует заводской номер прибора",
  MISSING_READING: "Пропуск показания (начального или конечного) — не подменяется нулём",
  INVALID_READING: "Некорректный формат показания",
  INVALID_COEFFICIENT: "Некорректный коэффициент трансформации",
  NEGATIVE_DELTA: "Конечное показание меньше начального без формулы перехода через ноль",
  CONSUMPTION_MISMATCH: "Расход в колонке G расходится с точным расчётом (разность × коэффициент)",
  ROLLOVER_RESET: "Переход разрядности счётчика через ноль (будет оформлено событие RESET)",
  BUILDING_NOT_FOUND: "Не найдено здание (Building) в БД",
  BUILDING_AMBIGUOUS: "Неоднозначное совпадение здания (Building) в БД",
  COUNTERPARTY_NOT_FOUND: "Не найден контрагент (Counterparty) в БД",
  COUNTERPARTY_AMBIGUOUS: "Неоднозначное совпадение контрагента в БД",
  MISSING_INN: "У сопоставленного контрагента отсутствует ИНН",
  NO_ACTIVE_LEASE_CONTRACT: "У контрагента нет действующего договора аренды (LeaseContract ACTIVE)",
  PREMISE_NOT_FOUND: "Не найдено помещение (Premise) по договорам контрагента",
  PREMISE_AMBIGUOUS: "У контрагента несколько помещений — требуется ручная привязка прибора",
  SHARED_METER_PERCENT_HINT: "Общий прибор с долей в примечании — требуется настройка долей MeterShare",
  UNMATCHED_TECHNICAL_OBJECT: "Технический/общедомовой прибор (ТП/ЦТП/ввод) — требуется привязка к зданию",
  EXCEL_NOTE: "В Excel указано ручное примечание — проверьте показание перед расчётом",
}

export function cleanText(value) {
  if (value === null || value === undefined) return ""
  return String(value)
    .replace(/[\u00A0\u202F]/g, " ")
    .replace(/[«»„“”]/g, '"')
    .replace(/\s+/g, " ")
    .trim()
}

export function normalizeSerial(value) {
  const text = cleanText(value)
  if (!text || MISSING_MARKERS.has(text.toLowerCase())) return null
  return text.slice(0, 64)
}

/**
 * Точный разбор десятичного значения из ячейки Excel без float-арифметики.
 * Пустая ячейка или маркер пропуска возвращают { status: "MISSING", value: null } —
 * НИКОГДА не подменяются нулём «0».
 */
export function parseDecimalCell(raw, options = {}) {
  const {
    maxScale = MAX_READING_SCALE,
    maxIntegerDigits = MAX_READING_INTEGER_DIGITS,
    allowZero = true,
  } = options

  if (raw === null || raw === undefined) return { status: "MISSING", value: null }

  let text
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) return { status: "INVALID", value: null, rawText: String(raw) }
    text = String(raw)
  } else if (typeof raw === "bigint") {
    text = raw.toString()
  } else if (raw instanceof Decimal) {
    text = raw.toFixed()
  } else {
    text = cleanText(raw).replace(/\s+/g, "").replace(",", ".")
    if (MISSING_MARKERS.has(text.toLowerCase())) {
      return { status: "MISSING", value: null }
    }
  }

  if (!DECIMAL_RE.test(text)) {
    return { status: "INVALID", value: null, rawText: text }
  }

  let decimal
  try {
    decimal = new Decimal(text)
  } catch {
    return { status: "INVALID", value: null, rawText: text }
  }

  if (decimal.isNegative() || (!allowZero && decimal.isZero())) {
    return { status: "INVALID", value: null, rawText: text }
  }

  const normalized = decimal.toFixed()
  const [intPart = "0", fracPart = ""] = normalized.split(".")
  const trimmedFrac = fracPart.replace(/0+$/, "")
  if (trimmedFrac.length > maxScale || intPart.replace(/^-/, "").length > maxIntegerDigits) {
    return { status: "INVALID", value: null, rawText: text }
  }

  return { status: "OK", value: decimal }
}

/**
 * Точный расчёт разности и расхода электроэнергии через Prisma.Decimal.
 * При отсутствии начального или конечного показания возвращает MISSING_READING и null.
 */
/**
 * @param {{
 *   startReading: InstanceType<typeof Decimal> | null,
 *   endReading: InstanceType<typeof Decimal> | null,
 *   coefficient: InstanceType<typeof Decimal> | null,
 *   diffFormula?: string | null,
 *   excelConsumption?: InstanceType<typeof Decimal> | null,
 * }} input
 */
export function computeElectricityDelta({
  startReading,
  endReading,
  coefficient,
  diffFormula = null,
  excelConsumption = null,
}) {
  if (!startReading || !endReading) {
    return {
      status: "MISSING_READING",
      diff: null,
      consumption: null,
      rollover: null,
      consumptionMismatch: false,
    }
  }

  let diff = null
  let rollover = null
  let status = "OK"

  if (endReading.lt(startReading)) {
    const formulaText = typeof diffFormula === "string" ? diffFormula : ""
    const rolloverMatch = /\+\s*(10{4,})(?!\d)/.exec(formulaText)
    if (rolloverMatch) {
      const rolloverBase = new Decimal(rolloverMatch[1])
      diff = endReading.sub(startReading).add(rolloverBase)
      rollover = {
        kind: "RESET",
        finalValue: rolloverBase.toFixed(0),
        initialValue: "0",
      }
      status = "ROLLOVER_RESET"
    } else {
      return {
        status: "NEGATIVE_DELTA",
        diff: null,
        consumption: null,
        rollover: null,
        consumptionMismatch: false,
      }
    }
  } else {
    diff = endReading.sub(startReading)
    status = diff.isZero() ? "ZERO_CONSUMPTION" : "OK"
  }

  const consumption = coefficient ? diff.mul(coefficient) : null
  const consumptionMismatch =
    consumption !== null && excelConsumption !== null ? !consumption.eq(excelConsumption) : false

  return {
    status,
    diff,
    consumption,
    rollover,
    consumptionMismatch,
  }
}

export function previousPeriodOf(period) {
  const match = PERIOD_RE.exec(period)
  if (!match) throw new Error(`Некорректный период: «${period}»`)
  const year = Number(match[1])
  const month = Number(match[2])
  return month === 1
    ? `${String(year - 1).padStart(4, "0")}-12`
    : `${String(year).padStart(4, "0")}-${String(month - 1).padStart(2, "0")}`
}

export function lastDayOfPeriod(period) {
  const match = PERIOD_RE.exec(period)
  if (!match) throw new Error(`Некорректный период: «${period}»`)
  const year = Number(match[1])
  const month = Number(match[2])
  const day = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return `${period}-${String(day).padStart(2, "0")}`
}

export function detectPeriodFromHeader(text) {
  const clean = cleanText(text).toLowerCase().replace(/ё/g, "е")
  const yearMatch = /\b(20\d{2})\b/.exec(clean)
  if (!yearMatch) return null
  for (const [stem, month] of Object.entries(MONTHS_RU)) {
    if (new RegExp(`(^|[^а-я])${stem}[а-я]*`, "u").test(clean)) {
      return `${yearMatch[1]}-${month}`
    }
  }
  return null
}

export function detectMonthFromSheetName(sheetName) {
  const clean = cleanText(sheetName).toLowerCase().replace(/ё/g, "е")
  for (const [stem, month] of Object.entries(MONTHS_RU)) {
    if (clean.startsWith(stem)) return month
  }
  return null
}

/**
 * Нормализация наименования арендатора для сопоставления с Counterparty.
 * Убирает ОПФ, кавычки, пометки корпусов/этажей/павильонов и известные опечатки/сокращения.
 */
export function normalizeTenantKey(raw) {
  let text = cleanText(raw).toLowerCase().replace(/ё/g, "е")
  if (!text) return ""

  // Убираем уточнения в скобках вроде (офис), (технология), (УК-51/01), (вентиляция, цех)
  text = text
    .replace(/\((?:офис|технология|вентиляция[^)]*|лифтовая|1\s*этаж|счетчик[^)]*|ук[-\s]*\d+\/\d+|дхл)\)/giu, " ")
    .replace(/(?:^|[\s,(])(?:корп(?:ус|\.)?|к\.?)\s*\d+[а-я]?(?:\s*авр)?(?=$|[\s,.)"])/giu, " ")
    .replace(/(?:^|\s)(?:павильон\s*\d+|\d+\s*этаж|гараж|токар|новые\s+площади|лифт|авр|маг\.?|бывший\s+\S+)(?=$|\s)/giu, " ")
    .replace(/["'`.,()\-–—№:]/g, " ")
    .replace(/\s+/g, " ")
    .trim()

  for (const form of LEGAL_FORMS) {
    if (text === form) return ""
    if (text.startsWith(`${form} `)) text = text.slice(form.length + 1).trim()
    if (text.endsWith(` ${form}`)) text = text.slice(0, -form.length - 1).trim()
  }

  text = text.replace(/\s+/g, " ").trim()
  return TENANT_ALIASES.get(text) ?? text
}

/**
 * Извлекает код корпуса (1а, 1б, 2а, 2б, 2в, 2г, 5, 6, 7б, 8, 9, 10, 11, 12, 16, 17, 22, 1)
 * или спецобъект (ЦТП, Водонасосная, Компрессорная, КТВ, ЦРП-3, ТП-*) из строки.
 */
export function extractBuildingHint(raw) {
  const text = cleanText(raw)
  if (!text) return { corpusCode: null, rawHint: null }

  // Специальные вставки между двумя корпусами не сводим к одному корпусу автоматически
  if (/вставка\s+корпуса\s*2\s*б\s*[-–]\s*2\s*в/iu.test(text)) {
    return { corpusCode: null, rawHint: "Вставка корпуса 2Б-2В" }
  }

  const corpusMatch = /(?:корп(?:ус|уса|\.)?\s*|(?<=^|\s)к\.?\s*)(\d+\s*[а-я]?)(?![а-яa-z0-9])/iu.exec(text)
  if (corpusMatch) {
    const code = corpusMatch[1].toLowerCase().replace(/ё/g, "е").replace(/\s+/g, "")
    return { corpusCode: code, rawHint: `Корпус ${code.toUpperCase()}` }
  }

  if (/водонасосн/iu.test(text)) return { corpusCode: null, rawHint: "Водонасосная" }
  if (/компрессорн/iu.test(text)) return { corpusCode: null, rawHint: "Компрессорная" }
  if (/(?:^|[^а-я])ктв(?=$|[^а-я])/iu.test(text)) return { corpusCode: null, rawHint: "КТВ" }
  if (/црп\s*[-]?\s*\d+/iu.test(text)) {
    const m = /црп\s*[-]?\s*(\d+)/iu.exec(text)
    return { corpusCode: null, rawHint: `ЦРП-${m[1]}` }
  }
  if (/тп\s*[-]?\s*\d+/iu.test(text)) {
    const m = /тп\s*[-]?\s*(\d+)/iu.exec(text)
    return { corpusCode: null, rawHint: `ТП-${m[1]}` }
  }

  return { corpusCode: null, rawHint: null }
}

/**
 * Извлекает подсказку арендатора из столбца «место установки» файла «Счетчики осень 2026.xlsx».
 */
export function extractTenantHintFromLocation(location, note = "") {
  const combined = `${cleanText(location)} ${cleanText(note)}`.trim()
  if (!combined) return null

  const ipMatch = /ИП\s+[А-ЯЁ][а-яё-]+(?:\s+[А-ЯЁ]\.(?:\s*[А-ЯЁ]\.)?)?/u.exec(combined)
  if (ipMatch) return ipMatch[0].trim()

  const quoted = /"([^"]{2,80})"/u.exec(combined)
  if (quoted) {
    const inner = quoted[1].trim()
    // Исключаем не-арендаторов вроде "бывший триант", "бывший банк", "кофейня", "конфеты" как подсказку с пометкой
    return inner
  }

  return null
}

function parseRegistryResource(raw) {
  const text = cleanText(raw).toLowerCase().replace(/ё/g, "е")
  if (!text) return null
  if (text.startsWith("тепл")) return "HEATING"
  if (text.startsWith("подпит")) return "MAKEUP_WATER"
  if (text.startsWith("гвс") || text.includes("горяч")) return "HOT_WATER"
  if (text.startsWith("вод") || text.startsWith("хвс")) return "COLD_WATER"
  if (text.startsWith("эл")) return "ELECTRICITY"
  if (text.startsWith("газ")) return "GAS"
  return null
}

function parsePeriodStartDayFromNote(note, resource) {
  const text = cleanText(note).toLowerCase()
  const match = /период\s*(\d{1,2})\s*[-–]\s*(\d{1,2})/u.exec(text)
  if (match) {
    const day = Number(match[1])
    if (Number.isInteger(day) && day >= 1 && day <= 28) return day
  }
  return DEFAULT_PERIOD_START_DAYS[resource] ?? 1
}

function parseShareHint(note) {
  const text = cleanText(note)
  const match = /(\d+(?:[.,]\d+)?)\s*%/u.exec(text)
  if (!match) return null
  const parsed = parseDecimalCell(match[1], { maxScale: 4, maxIntegerDigits: 3, allowZero: false })
  return parsed.status === "OK" ? parsed.value.toFixed() : null
}

/**
 * Разбор книги «Счетчики осень 2026.xlsx» (реестр приборов тепла и воды).
 */
export function parseRegistryWorkbook(workbook, sourceFile = "Счетчики осень 2026.xlsx") {
  const sheetName = workbook.SheetNames[0]
  if (!sheetName) throw new Error(`В файле «${sourceFile}» нет листов.`)
  const sheet = workbook.Sheets[sheetName]
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: null })

  let section = "UNKNOWN"
  const records = []
  const warnings = []

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i]
    const rowNumber = i + 1
    const firstCell = cleanText(row[0]).toLowerCase()

    if (firstCell === "п/п") continue
    if (firstCell.includes("коммерческий учет") && !firstCell.includes("не ")) {
      section = "COMMERCIAL"
      continue
    }
    if (firstCell.includes("не коммерческий") || firstCell.includes("некоммерческий")) {
      section = "NON_COMMERCIAL"
      continue
    }

    const resource = parseRegistryResource(row[1])
    if (!resource) continue

    const itemNo = row[0] !== null && row[0] !== "" ? cleanText(row[0]) : null
    const model = cleanText(row[3]) || null
    const serialNumber = normalizeSerial(row[6])
    const location = cleanText(row[8])
    const note = cleanText(row[11])
    const periodStartDay = parsePeriodStartDayFromNote(note, resource)
    const shareHintPercent = parseShareHint(note)
    const buildingHint = extractBuildingHint(location)
    const tenantHint = extractTenantHintFromLocation(location, note)

    const issues = []
    if (!serialNumber) issues.push("MISSING_SERIAL")
    if (shareHintPercent) issues.push("SHARED_METER_PERCENT_HINT")
    if (section === "COMMERCIAL") issues.push("UNMATCHED_TECHNICAL_OBJECT")

    records.push({
      source: "registry",
      sourceFile: path.basename(sourceFile),
      sheetName,
      rowNumber,
      itemNo,
      section,
      resource,
      unit: DEFAULT_UNITS[resource],
      model,
      serialNumber,
      location,
      note,
      coefficient: new Decimal("1"),
      periodStartDay,
      isShared: Boolean(shareHintPercent) || section === "COMMERCIAL",
      shareHintPercent,
      buildingHint,
      tenantRaw: tenantHint,
      tenantKey: tenantHint ? normalizeTenantKey(tenantHint) : "",
      startReading: null,
      endReading: null,
      readingStatus: "REGISTRY_ONLY",
      diff: null,
      consumption: null,
      rollover: null,
      issues,
    })
  }

  return {
    sourceFile: path.basename(sourceFile),
    sheetName,
    records,
    warnings,
  }
}

function getCell(sheet, rowIndex, colIndex) {
  return sheet[XLSX.utils.encode_cell({ r: rowIndex, c: colIndex })] ?? null
}

function isSubtotalLabel(text) {
  const low = cleanText(text).toLowerCase()
  return /^итого(?=$|[\s:.,])/u.test(low) || /(?:^|[\s:.,])итого:?$/u.test(low)
}

/**
 * Разбор книги «Копия № 1 Фактический расход эл энергии по арендаторам Октябрь 2026 г.XLSX».
 */
export function parseElectricityWorkbook(
  workbook,
  options = {},
) {
  const sourceFile = options.sourceFile ?? "Фактический расход электроэнергии.xlsx"
  const sheetName = workbook.SheetNames[0]
  if (!sheetName) throw new Error(`В файле «${sourceFile}» нет листов.`)
  const sheet = workbook.Sheets[sheetName]
  const ref = sheet["!ref"]
  if (!ref) throw new Error(`Лист «${sheetName}» пуст.`)
  const range = XLSX.utils.decode_range(ref)

  const headerText = cleanText(getCell(sheet, 0, 0)?.v)
  const detectedPeriod = detectPeriodFromHeader(headerText)
  const period = options.period ?? detectedPeriod
  if (!period || !PERIOD_RE.test(period)) {
    throw new Error(`Не удалось определить расчётный период из заголовка «${headerText}». Укажите --period ГГГГ-ММ.`)
  }
  const previousPeriod = previousPeriodOf(period)

  const warnings = []
  const sheetMonth = detectMonthFromSheetName(sheetName)
  const periodMonth = period.slice(5, 7)
  if (sheetMonth && sheetMonth !== periodMonth) {
    warnings.push(
      `Название вкладки листа («${sheetName}») не совпадает с периодом в заголовке таблицы («${period}»): используется период заголовка ${period}.`,
    )
  }

  // Находим строку заголовка таблицы («Наименование арендатора» / «Номер счетчика»)
  let headerRow = -1
  for (let r = range.s.r; r <= Math.min(range.e.r, 15); r += 1) {
    const c0 = cleanText(getCell(sheet, r, 0)?.v).toLowerCase()
    const c1 = cleanText(getCell(sheet, r, 1)?.v).toLowerCase()
    if (c0.includes("наименование") || c1.includes("счетчик")) {
      headerRow = r
      break
    }
  }
  if (headerRow < 0) {
    throw new Error(`Не найдена строка заголовков таблицы в листе «${sheetName}».`)
  }

  let section = "TENANT"
  const records = []
  const subtotals = []
  const skippedSummaryRows = []
  let tenantConsumptionSum = new Decimal("0")
  let technicalConsumptionSum = new Decimal("0")
  let tenantSubtotalExcel = null

  for (let r = headerRow + 1; r <= range.e.r; r += 1) {
    const rowNumber = r + 1
    const c0 = getCell(sheet, r, 0)
    const c1 = getCell(sheet, r, 1)
    const c2 = getCell(sheet, r, 2)
    const c3 = getCell(sheet, r, 3)
    const c4 = getCell(sheet, r, 4)
    const c5 = getCell(sheet, r, 5)
    const c6 = getCell(sheet, r, 6)

    const label = cleanText(c0?.v)
    const serial = normalizeSerial(c1?.v)

    // Полностью пустая строка
    const hasAnyCore = Boolean(label || serial || c2?.v !== undefined || c3?.v !== undefined || c6?.v !== undefined)
    if (!hasAnyCore) continue

    if (label && isSubtotalLabel(label)) {
      const subtotalVal = parseDecimalCell(c6?.v, { maxScale: 6, maxIntegerDigits: 14 })
      subtotals.push({
        rowNumber,
        label,
        section,
        value: subtotalVal.status === "OK" ? subtotalVal.value : null,
      })
      // Главный итог по арендаторам «Итого:» разделяет блок арендаторов и блок ТП/ЦРП/общедомовых приборов
      if (/^итого:?$/iu.test(label) && section === "TENANT") {
        tenantSubtotalExcel = subtotalVal.status === "OK" ? subtotalVal.value : null
        section = "TECHNICAL"
      }
      continue
    }

    // Балансовые формулы внизу таблицы без имени и номера счётчика (например, К-6, Комппр)
    if (!label && !serial) {
      const hint = cleanText(c5?.v)
      const val = parseDecimalCell(c6?.v, { maxScale: 6, maxIntegerDigits: 14 })
      skippedSummaryRows.push({ rowNumber, label: hint || "без подписи", value: val.value?.toFixed() ?? null })
      continue
    }

    const startParsed = parseDecimalCell(c2?.v)
    const endParsed = parseDecimalCell(c3?.v)
    const coeffParsed = parseDecimalCell(c5?.v, {
      maxScale: MAX_COEFF_SCALE,
      maxIntegerDigits: MAX_COEFF_INTEGER_DIGITS,
      allowZero: false,
    })
    const excelConsParsed = parseDecimalCell(c6?.v, { maxScale: 6, maxIntegerDigits: 14 })

    const extraNotes = []
    for (let col = 7; col <= Math.min(range.e.c, 12); col += 1) {
      const extraCell = getCell(sheet, r, col)
      if (!extraCell || extraCell.v === null || extraCell.v === undefined) continue
      const text = cleanText(extraCell.v)
      if (text && !/^\d+(?:\.\d+)?$/.test(text)) {
        extraNotes.push(text)
      }
    }

    const issues = []
    if (!serial) issues.push("MISSING_SERIAL")
    if (startParsed.status === "INVALID" || endParsed.status === "INVALID") {
      issues.push("INVALID_READING")
    }
    if (coeffParsed.status !== "OK") {
      issues.push("INVALID_COEFFICIENT")
    }

    const calc = computeElectricityDelta({
      startReading: startParsed.status === "OK" ? startParsed.value : null,
      endReading: endParsed.status === "OK" ? endParsed.value : null,
      coefficient: coeffParsed.status === "OK" ? coeffParsed.value : null,
      diffFormula: c4?.f ?? null,
      excelConsumption: excelConsParsed.status === "OK" ? excelConsParsed.value : null,
    })

    if (calc.status === "MISSING_READING") issues.push("MISSING_READING")
    if (calc.status === "NEGATIVE_DELTA") issues.push("NEGATIVE_DELTA")
    if (calc.status === "ROLLOVER_RESET") issues.push("ROLLOVER_RESET")
    if (calc.consumptionMismatch) issues.push("CONSUMPTION_MISMATCH")
    if (extraNotes.length > 0 || /реверс/iu.test(label)) issues.push("EXCEL_NOTE")
    if (section === "TECHNICAL") issues.push("UNMATCHED_TECHNICAL_OBJECT")

    if (calc.consumption !== null) {
      if (section === "TENANT") tenantConsumptionSum = tenantConsumptionSum.add(calc.consumption)
      else technicalConsumptionSum = technicalConsumptionSum.add(calc.consumption)
    }

    const buildingHint = extractBuildingHint(label)

    records.push({
      source: "electricity",
      sourceFile: path.basename(sourceFile),
      sheetName,
      rowNumber,
      section,
      resource: "ELECTRICITY",
      unit: DEFAULT_UNITS.ELECTRICITY,
      model: null,
      serialNumber: serial,
      location: label,
      note: extraNotes.join("; "),
      coefficient: coeffParsed.status === "OK" ? coeffParsed.value : null,
      periodStartDay: DEFAULT_PERIOD_START_DAYS.ELECTRICITY,
      isShared: section === "TECHNICAL",
      shareHintPercent: null,
      buildingHint,
      tenantRaw: section === "TENANT" ? label : null,
      tenantKey: section === "TENANT" ? normalizeTenantKey(label) : "",
      period,
      previousPeriod,
      startReading: startParsed.status === "OK" ? startParsed.value : null,
      endReading: endParsed.status === "OK" ? endParsed.value : null,
      readingStatus: calc.status,
      diff: calc.diff,
      consumption: calc.consumption,
      excelConsumption: excelConsParsed.status === "OK" ? excelConsParsed.value : null,
      rollover: calc.rollover,
      issues,
    })
  }

  if (tenantSubtotalExcel !== null && !tenantConsumptionSum.eq(tenantSubtotalExcel)) {
    warnings.push(
      `Сумма по строкам арендаторов (${tenantConsumptionSum.toFixed()}) не совпадает со строкой «Итого:» в Excel (${tenantSubtotalExcel.toFixed()}).`,
    )
  }

  return {
    sourceFile: path.basename(sourceFile),
    sheetName,
    headerText,
    period,
    previousPeriod,
    records,
    subtotals,
    skippedSummaryRows,
    totals: {
      tenantConsumption: tenantConsumptionSum.toFixed(),
      tenantSubtotalExcel: tenantSubtotalExcel ? tenantSubtotalExcel.toFixed() : null,
      technicalConsumption: technicalConsumptionSum.toFixed(),
    },
    warnings,
  }
}

function matchBuilding(buildingHint, buildings, mapping) {
  const overrideMap = mapping?.buildingByHint ?? {}
  const keysToTry = [buildingHint?.rawHint, buildingHint?.corpusCode].filter(Boolean)
  for (const key of keysToTry) {
    const mappedId = overrideMap[key]
    if (mappedId) {
      const found = buildings.find((b) => b.id === mappedId)
      if (found) return { status: "MATCHED", building: found, via: "map" }
    }
  }

  if (!buildingHint?.corpusCode) {
    return { status: "NOT_FOUND", building: null, candidates: [] }
  }

  const rule = BUILDING_CORPUS_PATTERNS.find((p) => p.code === buildingHint.corpusCode)
  const matched = buildings.filter((b) => {
    const combined = `${b.name} ${b.address}`
    if (rule) return rule.aliases.some((re) => re.test(combined))
    return new RegExp(`(?:30[\\s,.-]*к(?:орп\\.?)?|корп(?:ус|\\.)?)\\s*${buildingHint.corpusCode}(?![а-яa-z0-9])`, "iu").test(
      combined,
    )
  })

  if (matched.length === 1) return { status: "MATCHED", building: matched[0], via: "auto" }
  if (matched.length > 1) return { status: "AMBIGUOUS", building: null, candidates: matched.map((b) => b.id) }
  return { status: "NOT_FOUND", building: null, candidates: [] }
}

function matchCounterparty(record, counterparties, mapping) {
  if (!record.tenantKey) return { status: "NONE", counterparty: null }

  const overrideId =
    mapping?.counterpartyBySerial?.[record.serialNumber ?? ""] ??
    mapping?.counterpartyByHint?.[record.tenantRaw ?? ""] ??
    mapping?.counterpartyByHint?.[record.tenantKey]
  if (overrideId) {
    const found = counterparties.find((c) => c.id === overrideId)
    if (found) return { status: "MATCHED", counterparty: found, via: "map" }
  }

  const exact = counterparties.filter(
    (c) =>
      !c.isArchived &&
      (normalizeTenantKey(c.name) === record.tenantKey ||
        (c.fullName && normalizeTenantKey(c.fullName) === record.tenantKey)),
  )
  if (exact.length === 1) return { status: "MATCHED", counterparty: exact[0], via: "exact" }
  if (exact.length > 1) return { status: "AMBIGUOUS", counterparty: null, candidates: exact.map((c) => c.id) }

  // Безопасный поиск по полному включению длинного ключа (>= 5 символов) без неоднозначности
  if (record.tenantKey.length >= 5) {
    const partial = counterparties.filter((c) => {
      if (c.isArchived) return false
      const k1 = normalizeTenantKey(c.name)
      const k2 = c.fullName ? normalizeTenantKey(c.fullName) : ""
      return (k1.length >= 5 && (k1.includes(record.tenantKey) || record.tenantKey.includes(k1))) ||
        (k2.length >= 5 && (k2.includes(record.tenantKey) || record.tenantKey.includes(k2)))
    })
    if (partial.length === 1) return { status: "MATCHED", counterparty: partial[0], via: "partial" }
    if (partial.length > 1) return { status: "AMBIGUOUS", counterparty: null, candidates: partial.map((c) => c.id) }
  }

  return { status: "NOT_FOUND", counterparty: null, candidates: [] }
}

/**
 * Обезличивание подписи контрагента для отчёта сверки:
 * ИП <Фамилия ...> заменяется на «ИП [обезличено #N]», исключая попадание ФИО в логи/чат.
 */
export function createAnonymizer() {
  const map = new Map()
  let seq = 0
  return function anonymizeLabel(raw) {
    const clean = cleanText(raw)
    if (!clean) return "—"
    const isPerson = /(?:^|\s)ип\s+/iu.test(clean)
    if (!isPerson) {
      // Маскируем возможные ИНН (10–12 цифр) и e-mail, если вдруг попадут в примечание
      return clean
        .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[e-mail скрыт]")
        .replace(/(?<!\d)\d{10,12}(?!\d)/g, "[ИНН скрыт]")
    }
    const key = normalizeTenantKey(clean) || clean.toLowerCase()
    if (!map.has(key)) {
      seq += 1
      map.set(key, `ИП [обезличено #${seq}]`)
    }
    return map.get(key)
  }
}

/**
 * Сверка распознанных строк обоих файлов с данными БД (Building, Premise, Counterparty, LeaseContract, Meter).
 * Чистая функция: не выполняет запросов и легко тестируется юнит-тестами.
 */
export function reconcileRecords(records, dbSnapshot, options = {}) {
  const {
    buildings = [],
    premises = [],
    counterparties = [],
    leaseContracts = [],
    existingMeters = [],
  } = dbSnapshot
  const mapping = options.mapping ?? {}
  const defaultBuildingId = options.defaultBuildingId ?? null
  const anonymize = createAnonymizer()

  const premiseById = new Map(premises.map((p) => [p.id, p]))
  const buildingById = new Map(buildings.map((b) => [b.id, b]))
  const existingMeterByKey = new Map(
    existingMeters.map((m) => [`${m.resource}:${m.serialNumber}`, m]),
  )

  // Индекс активных договоров и помещений по counterpartyId
  const activeContractsByCp = new Map()
  for (const contract of leaseContracts) {
    if (contract.isArchived || contract.status !== "ACTIVE") continue
    const list = activeContractsByCp.get(contract.counterpartyId) ?? []
    list.push(contract)
    activeContractsByCp.set(contract.counterpartyId, list)
  }

  const seenKeys = new Set()
  const reconciled = []

  for (const record of records) {
    const issues = new Set(record.issues ?? [])
    const existingMeter = record.serialNumber
      ? existingMeterByKey.get(`${record.resource}:${record.serialNumber}`) ?? null
      : null

    let duplicateInBatch = false
    if (record.serialNumber) {
      const key = `${record.resource}:${record.serialNumber}`
      if (seenKeys.has(key)) duplicateInBatch = true
      seenKeys.add(key)
    }

    // 1. Сопоставление здания
    let buildingId = null
    let buildingMatchStatus = "NONE"
    const buildingMatch = matchBuilding(record.buildingHint, buildings, mapping)
    if (buildingMatch.status === "MATCHED") {
      buildingId = buildingMatch.building.id
      buildingMatchStatus = "MATCHED"
    } else if (buildingMatch.status === "AMBIGUOUS") {
      buildingMatchStatus = "AMBIGUOUS"
      issues.add("BUILDING_AMBIGUOUS")
    }

    // 2. Сопоставление контрагента
    const cpMatch = matchCounterparty(record, counterparties, mapping)
    let counterpartyId = null
    let hasActiveContract = false
    let premiseId = null
    let premiseMatchStatus = "NONE"

    if (record.tenantKey) {
      if (cpMatch.status === "MATCHED") {
        const cp = cpMatch.counterparty
        counterpartyId = cp.id
        if (!cp.inn || !String(cp.inn).trim()) {
          issues.add("MISSING_INN")
        }

        const activeContracts = activeContractsByCp.get(cp.id) ?? []
        hasActiveContract = activeContracts.length > 0
        if (!hasActiveContract) {
          issues.add("NO_ACTIVE_LEASE_CONTRACT")
        }

        // Явная привязка помещения из --map по серийному номеру
        const mappedPremiseId = record.serialNumber ? mapping?.premiseBySerial?.[record.serialNumber] : null
        if (mappedPremiseId && premiseById.has(mappedPremiseId)) {
          const prem = premiseById.get(mappedPremiseId)
          premiseId = prem.id
          premiseMatchStatus = "MATCHED_MAP"
          if (!buildingId) {
            buildingId = prem.buildingId
            buildingMatchStatus = "INHERITED_FROM_PREMISE"
          }
        } else {
          // Собираем уникальные неархивные помещения по активным договорам
          const contractPremiseIds = new Set()
          for (const contract of activeContracts) {
            for (const link of contract.premises ?? []) {
              const prem = premiseById.get(link.premiseId)
              if (prem && !prem.isArchived) contractPremiseIds.add(prem.id)
            }
          }
          // Запасной путь — помещения, напрямую привязанные к portalUserId арендатора
          if (contractPremiseIds.size === 0 && cp.portalUserId) {
            for (const prem of premises) {
              if (!prem.isArchived && prem.tenantId === cp.portalUserId) {
                contractPremiseIds.add(prem.id)
              }
            }
          }

          let candidates = [...contractPremiseIds].map((id) => premiseById.get(id)).filter(Boolean)
          if (buildingId && candidates.length > 1) {
            const inBuilding = candidates.filter((p) => p.buildingId === buildingId)
            if (inBuilding.length > 0) candidates = inBuilding
          }

          if (candidates.length === 1) {
            premiseId = candidates[0].id
            premiseMatchStatus = "MATCHED_AUTO"
            if (!buildingId) {
              buildingId = candidates[0].buildingId
              buildingMatchStatus = "INHERITED_FROM_PREMISE"
            }
          } else if (candidates.length > 1) {
            premiseMatchStatus = "AMBIGUOUS"
            issues.add("PREMISE_AMBIGUOUS")
            // Если все помещения контрагента в одном здании, здание определено однозначно
            const uniqueBuildings = new Set(candidates.map((p) => p.buildingId))
            if (!buildingId && uniqueBuildings.size === 1) {
              buildingId = [...uniqueBuildings][0]
              buildingMatchStatus = "INHERITED_FROM_COUNTERPARTY"
            }
          } else {
            premiseMatchStatus = "NOT_FOUND"
            issues.add("PREMISE_NOT_FOUND")
          }
        }
      } else if (cpMatch.status === "AMBIGUOUS") {
        issues.add("COUNTERPARTY_AMBIGUOUS")
      } else {
        issues.add("COUNTERPARTY_NOT_FOUND")
      }
    }

    // Если прибор уже есть в БД — наследуем его buildingId для показаний
    if (!buildingId && existingMeter) {
      buildingId = existingMeter.buildingId
      buildingMatchStatus = "EXISTING_METER"
    }

    // Явное здание по умолчанию (только если оператор явно передал --default-building-id)
    if (!buildingId && defaultBuildingId && buildingById.has(defaultBuildingId)) {
      buildingId = defaultBuildingId
      buildingMatchStatus = "DEFAULT_BUILDING"
    }

    if (!buildingId) {
      issues.add("BUILDING_NOT_FOUND")
    } else {
      issues.delete("UNMATCHED_TECHNICAL_OBJECT")
    }

    const canWriteMeter = Boolean(
      record.serialNumber &&
        !duplicateInBatch &&
        buildingId &&
        record.coefficient !== null &&
        !issues.has("INVALID_COEFFICIENT"),
    )

    const canWriteStartReading = Boolean(canWriteMeter && record.startReading !== null)
    const canWriteEndReading = Boolean(
      canWriteMeter &&
        record.endReading !== null &&
        record.readingStatus !== "NEGATIVE_DELTA" &&
        !issues.has("INVALID_READING"),
    )

    reconciled.push({
      ...record,
      anonymizedTenant: record.tenantRaw ? anonymize(record.tenantRaw) : null,
      existingMeterId: existingMeter?.id ?? null,
      duplicateInBatch,
      resolved: {
        buildingId,
        buildingMatchStatus,
        counterpartyId,
        counterpartyMatchStatus: cpMatch.status,
        hasActiveContract,
        premiseId,
        premiseMatchStatus,
      },
      canWriteMeter,
      canWriteStartReading,
      canWriteEndReading,
      issues: [...issues],
    })
  }

  return reconciled
}

export function buildSummary(reconciled, meta = {}) {
  const byResource = {}
  const issueCounts = {}
  const uniqueTenants = new Set()
  const matchedTenants = new Set()
  const unmatchedTenants = new Set()
  const coeffSet = new Set()

  let metersWithSerial = 0
  let metersReadyToCreate = 0
  let metersAlreadyInDb = 0
  let metersBlocked = 0
  let startReadingsRecognized = 0
  let endReadingsRecognized = 0
  let missingReadings = 0
  let zeroConsumptionRows = 0
  let rolloverRows = 0
  let autoMatchedBuildings = 0
  let autoMatchedPremises = 0
  let manualAttentionRows = 0

  for (const item of reconciled) {
    byResource[item.resource] = (byResource[item.resource] ?? 0) + 1
    if (item.serialNumber) metersWithSerial += 1
    if (item.coefficient) coeffSet.add(item.coefficient.toFixed())

    if (item.existingMeterId) metersAlreadyInDb += 1
    else if (item.canWriteMeter) metersReadyToCreate += 1
    else metersBlocked += 1

    if (item.source === "electricity") {
      if (item.startReading !== null) startReadingsRecognized += 1
      if (item.endReading !== null) endReadingsRecognized += 1
      if (item.readingStatus === "MISSING_READING") missingReadings += 1
      if (item.readingStatus === "ZERO_CONSUMPTION") zeroConsumptionRows += 1
      if (item.readingStatus === "ROLLOVER_RESET") rolloverRows += 1
    }

    if (item.resolved.buildingId) autoMatchedBuildings += 1
    if (item.resolved.premiseId) autoMatchedPremises += 1

    if (item.tenantKey) {
      uniqueTenants.add(item.tenantKey)
      if (item.resolved.counterpartyId) matchedTenants.add(item.tenantKey)
      else unmatchedTenants.add(item.tenantKey)
    }

    if (item.issues.length > 0) {
      manualAttentionRows += 1
      for (const code of item.issues) {
        issueCounts[code] = (issueCounts[code] ?? 0) + 1
      }
    }
  }

  const coefficients = [...coeffSet].sort((a, b) => new Decimal(a).cmp(new Decimal(b)))

  return {
    mode: meta.mode ?? "dry-run",
    databaseConnected: Boolean(meta.databaseConnected),
    period: meta.period ?? null,
    previousPeriod: meta.previousPeriod ?? null,
    warnings: meta.warnings ?? [],
    totals: {
      rowsParsed: reconciled.length,
      metersWithSerial,
      metersMissingSerial: reconciled.length - metersWithSerial,
      byResource,
      coefficients,
      metersAlreadyInDb,
      metersReadyToCreate,
      metersBlocked,
      readingsRecognized: startReadingsRecognized + endReadingsRecognized,
      startReadingsRecognized,
      endReadingsRecognized,
      missingReadings,
      zeroConsumptionRows,
      rolloverRows,
      uniqueTenants: uniqueTenants.size,
      matchedTenants: matchedTenants.size,
      unmatchedTenants: unmatchedTenants.size,
      autoMatchedBuildings,
      autoMatchedPremises,
      manualAttentionRows,
    },
    issueCounts,
    electricityTotals: meta.electricityTotals ?? null,
    manualItems: reconciled
      .filter((item) => item.issues.length > 0)
      .map((item) => ({
        source: item.source,
        rowNumber: item.rowNumber,
        resource: item.resource,
        serialNumber: item.serialNumber ?? "—",
        coefficient: item.coefficient?.toFixed() ?? "—",
        buildingHint: item.buildingHint?.rawHint ?? "—",
        tenant: item.anonymizedTenant ?? (item.section === "TECHNICAL" || item.section === "COMMERCIAL" ? "[Общедомовой / ТП]" : "—"),
        readingStatus: item.readingStatus,
        issues: item.issues,
      })),
  }
}

export function formatReconciliationReport(summary, applyStats = null) {
  const t = summary.totals
  const lines = [
    "======================================================================",
    `ОТЧЁТ СВЕРКИ ПРИБОРОВ УЧЁТА (режим: ${summary.mode === "apply" ? "ЗАПИСЬ (--apply)" : "ПРОВЕРКА (--dry-run)"})`,
    "======================================================================",
    `Подключение к БД: ${summary.databaseConnected ? "да" : "нет (автономная проверка Excel без БД)"}`,
    ...(summary.period ? [`Период ведомости электроэнергии: ${summary.period} (начальные показания: ${summary.previousPeriod})`] : []),
    "",
    "1. РАСПОЗНАННЫЕ ДАННЫЕ",
    `  Всего строк приборов: ${t.rowsParsed} (с заводским №: ${t.metersWithSerial}, без №: ${t.metersMissingSerial})`,
    `  По видам ресурсов: тепло (HEATING) = ${t.byResource.HEATING ?? 0}, вода (COLD_WATER) = ${t.byResource.COLD_WATER ?? 0}, электроэнергия (ELECTRICITY) = ${t.byResource.ELECTRICITY ?? 0}`,
    `  Коэффициенты трансформации: ${t.coefficients.join(", ") || "—"}`,
    `  Показаний распознано: ${t.readingsRecognized} (начальных: ${t.startReadingsRecognized}, конечных: ${t.endReadingsRecognized})`,
    `  Пропусков показаний (null, не подменяются 0): ${t.missingReadings}`,
    `  Фактический нулевой расход (end == start): ${t.zeroConsumptionRows}`,
    `  Переходов разрядности через ноль (RESET): ${t.rolloverRows}`,
    `  Уникальных контрагентов/арендаторов в файлах: ${t.uniqueTenants}`,
    ...(summary.electricityTotals
      ? [
          `  Суммарный расход электроэнергии (арендаторы): ${summary.electricityTotals.tenantConsumption} кВт·ч` +
            (summary.electricityTotals.tenantSubtotalExcel
              ? ` (итог в Excel: ${summary.electricityTotals.tenantSubtotalExcel} кВт·ч)`
              : ""),
          `  Суммарный расход электроэнергии (ТП/ЦРП/технические): ${summary.electricityTotals.technicalConsumption} кВт·ч`,
        ]
      : []),
    "",
    "2. АВТОМАТИЧЕСКОЕ СОПОСТАВЛЕНИЕ С БД",
    `  Приборов уже в БД: ${t.metersAlreadyInDb}`,
    `  Готово к созданию (здание определено): ${t.metersReadyToCreate}`,
    `  Заблокировано до уточнения здания/номера: ${t.metersBlocked}`,
    `  Сопоставлено зданий: ${t.autoMatchedBuildings} из ${t.rowsParsed}`,
    `  Сопоставлено помещений: ${t.autoMatchedPremises} из ${t.rowsParsed}`,
    `  Сопоставлено контрагентов: ${t.matchedTenants} из ${t.uniqueTenants} (требуют уточнения: ${t.unmatchedTenants})`,
  ]

  if (summary.warnings.length > 0) {
    lines.push("", "3. ПРЕДУПРЕЖДЕНИЯ ПО ФАЙЛАМ")
    for (const w of summary.warnings) lines.push(`  ! ${w}`)
  }

  lines.push("", "4. СТРОКИ, ТРЕБУЮЩИЕ РУЧНОГО УТОЧНЕНИЯ (ОБЕЗЛИЧЕННО)")
  lines.push(`  Всего строк с замечаниями: ${t.manualAttentionRows}`)
  for (const [code, count] of Object.entries(summary.issueCounts).sort((a, b) => b[1] - a[1])) {
    lines.push(`  - ${ISSUE_LABELS[code] ?? code} [${code}]: ${count}`)
  }

  if (summary.manualItems.length > 0) {
    lines.push("", "  Детализация (до 40 строк; полный список — через --json):")
    for (const item of summary.manualItems.slice(0, 40)) {
      const reasons = item.issues.map((c) => ISSUE_LABELS[c] ?? c).join("; ")
      lines.push(
        `    • [${item.source}:стр.${item.rowNumber}] ${item.resource} №${item.serialNumber} (Кт=${item.coefficient}, объект: ${item.buildingHint}, сторона: ${item.tenant}) — ${reasons}`,
      )
    }
    if (summary.manualItems.length > 40) {
      lines.push(`    … и ещё ${summary.manualItems.length - 40} строк (используйте --json для полной выгрузки).`)
    }
  }

  if (applyStats) {
    lines.push(
      "",
      "5. РЕЗУЛЬТАТ ЗАПИСИ В БД (--apply)",
      `  Приборы (Meter): создано ${applyStats.metersCreated}, уже были ${applyStats.metersUnchanged}, пропущено ${applyStats.metersSkipped}`,
      `  Показания (MeterReading): создано ${applyStats.readingsCreated}, уже были ${applyStats.readingsUnchanged}, пропущено (пропуски/ошибки) ${applyStats.readingsSkipped}`,
      `  События обнуления (MeterEvent RESET): создано ${applyStats.eventsCreated}, уже были ${applyStats.eventsUnchanged}`,
    )
  }

  return lines.join("\n")
}

function isoDateToUtcDate(iso) {
  return new Date(`${iso}T00:00:00.000Z`)
}

export function databaseNameOf(url) {
  try {
    return decodeURIComponent(new URL(url).pathname.replace(/^\//, ""))
  } catch {
    return ""
  }
}

/**
 * Идемпотентная запись сопоставленных приборов, показаний и событий RESET в PostgreSQL.
 * Вызывается только при --apply. Повторный запуск ничего не дублирует.
 */
export async function applyReconciled(db, reconciled, options) {
  const { authorId, installedAtFallback = "2026-09-01" } = options
  const stats = {
    metersCreated: 0,
    metersUnchanged: 0,
    metersSkipped: 0,
    readingsCreated: 0,
    readingsUnchanged: 0,
    readingsSkipped: 0,
    eventsCreated: 0,
    eventsUnchanged: 0,
  }

  for (const item of reconciled) {
    if (!item.canWriteMeter || !item.serialNumber || !item.resolved.buildingId || !item.coefficient) {
      stats.metersSkipped += 1
      if (item.source === "electricity") stats.readingsSkipped += 2
      continue
    }

    const noteParts = [
      item.model ? `Модель: ${item.model}` : "",
      item.location ? `Место/объект: ${item.location}` : "",
      item.note ? `Примечание Excel: ${item.note}` : "",
      item.sourceFile ? `Источник: ${item.sourceFile}, стр. ${item.rowNumber}` : "",
    ].filter(Boolean)

    let meter = await db.meter.findUnique({
      where: {
        resource_serialNumber: {
          resource: item.resource,
          serialNumber: item.serialNumber,
        },
      },
      select: { id: true },
    })

    if (!meter) {
      const installedAt =
        item.source === "electricity" && item.previousPeriod
          ? `${item.previousPeriod}-01`
          : installedAtFallback
      const initialValue = item.startReading ? item.startReading : new Decimal("0")

      meter = await db.meter.create({
        data: {
          serialNumber: item.serialNumber,
          resource: item.resource,
          unit: item.unit,
          buildingId: item.resolved.buildingId,
          premiseId: item.resolved.premiseId ?? null,
          isShared: Boolean(item.isShared && !item.resolved.premiseId),
          groupName: item.isShared ? item.location.slice(0, 200) : "",
          installedAt: isoDateToUtcDate(installedAt),
          initialValue,
          coefficient: item.coefficient,
          periodStartDay: item.periodStartDay,
          note: noteParts.join(". ").slice(0, 2000),
        },
        select: { id: true },
      })
      stats.metersCreated += 1
    } else {
      stats.metersUnchanged += 1
    }

    if (item.source !== "electricity") continue

    // 1. Начальное показание (за предыдущий период, например 2026-09 → 2026-09-30)
    if (item.canWriteStartReading && item.startReading !== null && item.previousPeriod) {
      const activeKey = `${meter.id}:${item.previousPeriod}`
      const existingReading = await db.meterReading.findUnique({
        where: { activeKey },
        select: { id: true },
      })
      if (!existingReading) {
        const readAt = lastDayOfPeriod(item.previousPeriod)
        await db.meterReading.create({
          data: {
            meterId: meter.id,
            kind: "REGULAR",
            period: item.previousPeriod,
            readAt: isoDateToUtcDate(readAt),
            value: item.startReading,
            source: "IMPORT",
            status: "CONFIRMED",
            version: 1,
            activeKey,
            submittedById: authorId,
            reviewedById: authorId,
            reviewedAt: new Date(),
            note: `Импорт начального показания (${item.sourceFile}, стр. ${item.rowNumber})`,
          },
        })
        stats.readingsCreated += 1
      } else {
        stats.readingsUnchanged += 1
      }
    } else {
      stats.readingsSkipped += 1
    }

    // 2. Событие перехода разрядности через ноль (RESET), если в формуле Excel зафиксирован переброс (+100000 / +1000000)
    if (item.rollover && item.period) {
      const occurredIso = `${item.period}-15`
      const existingEvent = await db.meterEvent.findFirst({
        where: {
          meterId: meter.id,
          kind: "RESET",
          occurredAt: isoDateToUtcDate(occurredIso),
          cancelledAt: null,
        },
        select: { id: true },
      })
      if (!existingEvent) {
        await db.meterEvent.create({
          data: {
            meterId: meter.id,
            kind: "RESET",
            occurredAt: isoDateToUtcDate(occurredIso),
            finalValue: new Decimal(item.rollover.finalValue),
            initialValue: new Decimal(item.rollover.initialValue),
            reason: `Переход разрядности счётчика через ноль (импорт из ${item.sourceFile}, стр. ${item.rowNumber})`,
            createdById: authorId,
          },
        })
        stats.eventsCreated += 1
      } else {
        stats.eventsUnchanged += 1
      }
    }

    // 3. Конечное показание (за отчётный период, например 2026-10 → 2026-10-31)
    if (item.canWriteEndReading && item.endReading !== null && item.period) {
      const activeKey = `${meter.id}:${item.period}`
      const existingReading = await db.meterReading.findUnique({
        where: { activeKey },
        select: { id: true },
      })
      if (!existingReading) {
        const readAt = lastDayOfPeriod(item.period)
        await db.meterReading.create({
          data: {
            meterId: meter.id,
            kind: "REGULAR",
            period: item.period,
            readAt: isoDateToUtcDate(readAt),
            value: item.endReading,
            source: "IMPORT",
            status: "CONFIRMED",
            version: 1,
            activeKey,
            submittedById: authorId,
            reviewedById: authorId,
            reviewedAt: new Date(),
            note: `Импорт конечного показания (${item.sourceFile}, стр. ${item.rowNumber})`,
          },
        })
        stats.readingsCreated += 1
      } else {
        stats.readingsUnchanged += 1
      }
    } else {
      stats.readingsSkipped += 1
    }
  }

  return stats
}

export function parseCliArgs(argv) {
  const args = {
    apply: false,
    dryRun: true,
    registry: null,
    electricity: null,
    period: null,
    map: null,
    confirm: null,
    author: null,
    defaultBuildingId: null,
    json: null,
    help: false,
  }

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (token === "--help" || token === "-h") args.help = true
    else if (token === "--apply") {
      args.apply = true
      args.dryRun = false
    } else if (token === "--dry-run") {
      args.dryRun = true
      args.apply = false
    } else if (token === "--registry") args.registry = argv[++i]
    else if (token === "--electricity") args.electricity = argv[++i]
    else if (token === "--period") args.period = argv[++i]
    else if (token === "--map") args.map = argv[++i]
    else if (token === "--confirm") args.confirm = argv[++i]
    else if (token === "--author") args.author = argv[++i]
    else if (token === "--default-building-id") args.defaultBuildingId = argv[++i]
    else if (token === "--json") args.json = argv[++i]
    else throw new Error(`Неизвестный параметр: «${token}». Используйте --help.`)
  }

  return args
}

function printUsage() {
  console.log(`Использование:
  node scripts/import-meters-autumn-2026.mjs \\
    [--registry <Счетчики осень 2026.xlsx>] \\
    [--electricity <Фактический расход эл энергии ...XLSX>] \\
    [--period ГГГГ-ММ] [--map <mapping.json>] [--json <отчёт.json>] \\
    [--dry-run | --apply --confirm <имя_базы> [--author <admin@email>] [--default-building-id <id>]]

По умолчанию выполняется --dry-run (без записи в БД).`)
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2))
  if (args.help) {
    printUsage()
    return
  }

  if (!args.registry && !args.electricity) {
    throw new Error("Укажите хотя бы один файл: --registry <xlsx> и/или --electricity <xlsx>.")
  }

  let mapping = {}
  if (args.map) {
    if (!existsSync(args.map)) throw new Error(`Файл сопоставления не найден: ${args.map}`)
    mapping = JSON.parse(readFileSync(args.map, "utf8"))
  }

  const allRecords = []
  const warnings = []
  let period = args.period
  let previousPeriod = period ? previousPeriodOf(period) : null
  let electricityTotals = null

  if (args.registry) {
    if (!existsSync(args.registry)) throw new Error(`Файл реестра не найден: ${args.registry}`)
    const wb = XLSX.readFile(args.registry, { cellFormula: true, cellNF: true })
    const parsed = parseRegistryWorkbook(wb, args.registry)
    allRecords.push(...parsed.records)
    warnings.push(...parsed.warnings)
  }

  if (args.electricity) {
    if (!existsSync(args.electricity)) throw new Error(`Файл электроэнергии не найден: ${args.electricity}`)
    const wb = XLSX.readFile(args.electricity, { cellFormula: true, cellNF: true })
    const parsed = parseElectricityWorkbook(wb, {
      sourceFile: args.electricity,
      period: args.period ?? undefined,
    })
    allRecords.push(...parsed.records)
    warnings.push(...parsed.warnings)
    period = parsed.period
    previousPeriod = parsed.previousPeriod
    electricityTotals = parsed.totals
  }

  const databaseUrl = process.env.DATABASE_URL ?? ""
  if (args.apply) {
    const dbName = databaseNameOf(databaseUrl)
    if (!dbName || dbName !== args.confirm) {
      throw new Error(
        `Имя базы в DATABASE_URL («${dbName || "не задано"}») не совпадает с --confirm «${args.confirm ?? ""}». Запись отменена.`,
      )
    }
  }

  let db = null
  let dbSnapshot = {
    buildings: [],
    premises: [],
    counterparties: [],
    leaseContracts: [],
    existingMeters: [],
  }
  let databaseConnected = false
  let authorId = null

  try {
    if (databaseUrl) {
      db = new PrismaClient()
      const [buildings, premises, counterparties, leaseContracts, existingMeters] = await Promise.all([
        db.building.findMany({ select: { id: true, name: true, address: true } }),
        db.premise.findMany({ select: { id: true, buildingId: true, number: true, tenantId: true, isArchived: true } }),
        db.counterparty.findMany({
          select: { id: true, name: true, fullName: true, inn: true, isArchived: true, portalUserId: true },
        }),
        db.leaseContract.findMany({
          select: {
            id: true,
            counterpartyId: true,
            status: true,
            isArchived: true,
            premises: { select: { premiseId: true } },
          },
        }),
        db.meter.findMany({ select: { id: true, resource: true, serialNumber: true, buildingId: true } }),
      ])
      dbSnapshot = { buildings, premises, counterparties, leaseContracts, existingMeters }
      databaseConnected = true

      if (args.apply) {
        const author = args.author
          ? await db.user.findUnique({ where: { email: args.author }, select: { id: true, role: true, isActive: true } })
          : await db.user.findFirst({
              where: { role: "ADMIN", isActive: true },
              select: { id: true, role: true, isActive: true },
              orderBy: { createdAt: "asc" },
            })
        if (!author || !author.isActive || author.role !== "ADMIN") {
          throw new Error("Для --apply требуется активный пользователь с ролью ADMIN (укажите --author <email>).")
        }
        authorId = author.id
      }
    }

    const reconciled = reconcileRecords(allRecords, dbSnapshot, {
      mapping,
      defaultBuildingId: args.defaultBuildingId,
    })

    let applyStats = null
    if (args.apply && db && authorId) {
      applyStats = await applyReconciled(db, reconciled, { authorId })
    }

    const summary = buildSummary(reconciled, {
      mode: args.apply ? "apply" : "dry-run",
      databaseConnected,
      period,
      previousPeriod,
      warnings,
      electricityTotals,
    })

    console.log(formatReconciliationReport(summary, applyStats))

    if (args.json) {
      writeFileSync(
        args.json,
        JSON.stringify({ ...summary, ...(applyStats ? { applyStats } : {}) }, null, 2),
        "utf8",
      )
    }
  } finally {
    if (db) await db.$disconnect()
  }
}

const isMain = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
if (isMain) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
}
