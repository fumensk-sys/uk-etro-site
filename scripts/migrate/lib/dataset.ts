// Приём пакетов: файл по реестру → таблица → записи. Ничего не пишет на диск и в базу.
import { createHash } from "node:crypto"
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path"
import { type DataKind, FIELDS, headerKey, KIND_ORDER, mapColumns } from "./columns"
import { isEmptyRow, type RawTable, readRaw, SafeReadError, type Table, tableAt } from "./readers"
import {
  DEFAULT_RENTAL_KINDS,
  emptyRecords,
  type Issue,
  parseRows,
  type PremiseRecord,
  type RecordBase,
  type RecordsByKind,
  rentalKindKey,
  SERVICE_BUILDING_NAME,
  SERVICE_BUILDING_REF,
  type SkipReason,
} from "./records"
import { cellText, normalizeKey, parseDate, parseNumber } from "./normalize"
import type { Registry, RegistryPackage, RegistrySource } from "./registry"

export type PackageStatus = "ok" | "missing" | "unreadable" | "badColumns" | "unsupported"

export type DocumentFileCheck = {
  listed: number
  found: number
  missing: number
  unrecognized: number
  unreadable: number
  duplicates: number
  unlisted: number
  // Файлов в папке пакета, кроме описи и служебных (~$…, Thumbs.db): сверяется с колонкой K реестра
  inFolder: number
}

export type PackageResult = {
  id: string
  sourceId: string
  sourceCode: string
  kind: DataKind | null
  kindLabel: string
  fileName: string
  // Путь файла относительно каталога выгрузок (для отчёта)
  path: string | null
  sha256: string | null
  sizeBytes: number | null
  status: PackageStatus
  // Текст для сводки без ПДн: без содержимого файла и имён документов
  message: string
  // Подробности (текст исключения), только для полного отчёта
  detail: string
  headers: string[]
  rowsRead: number
  recordsValid: number
  skipped: Record<SkipReason, number>
  errors: number
  warnings: number
  declaredRecords: number | null
  // Колонка K реестра «Количество файлов» (для пакетов документов)
  declaredFiles: number | null
  unknownColumns: string[]
  missingColumns: string[]
  contractKinds: Record<string, number>
  files?: DocumentFileCheck
}

export type SkippedRecord = {
  kind: DataKind
  sourceCode: string
  packageId: string
  key: string
  reason: SkipReason | "duplicate"
  line: number
}

export type FileKind = "pdf" | "jpeg" | "png" | "gif" | "tiff" | "webp" | "office" | "ole" | "rtf" | "text" | "unknown"

// Прочие объекты аренды (P-212): земля, фасады, оборудование. На платформе это не помещения, но договоры
// на них ссылаются; в черновом режиме из них делаются скрытые объекты учёта.
export type OtherLeaseObject = {
  key: string
  name: string
  type: string
  category: string
  packageId: string
  sourceId: string
  sourceCode: string
  line: number
}

export type DocumentFile = {
  packageId: string
  line: number
  fileName: string
  path: string | null
  exists: boolean
  sizeBytes: number | null
  sha256: string | null
  type: FileKind
  duplicateOf: string | null
  readable: boolean
}

export type Dataset = {
  dir: string
  snapshotDate: string
  sources: RegistrySource[]
  packages: PackageResult[]
  records: RecordsByKind
  skippedRecords: SkippedRecord[]
  issues: Issue[]
  registryProblems: string[]
  // пакет → поле → пакеты, в которых искать ссылку (колонка «Ссылки на другие пакеты» реестра)
  links: Map<string, Map<string, string[]>>
  documentFiles: DocumentFile[]
  unlistedFiles: Array<{ packageId: string; path: string }>
  rentalKinds: string[]
  // Черновой режим: сколько скрытых объектов учёта создано под ссылки договоров
  draftAccounting: { buildingLeases: number; otherObjects: number }
}

export type LoadOptions = {
  dir: string
  registry: Registry
  snapshotDate?: string | null
  rentalKinds?: string[]
  today?: string
  allowIncompletePremises?: boolean
}

const NOT_LOADED_KINDS: Array<[string, string]> = [
  ["фотографии", "Фото помещений переносятся отдельным шагом фотобанка (п. 3.7.4), этот загрузчик их не читает"],
  ["переписка", "Архив переписки загружается через API приёма писем (docs/CONNECTOR.md), не этим загрузчиком"],
]

// rel из path.relative выходит за пределы папки: «..» или «../…», но не имя «..reports»
export function escapesRoot(rel: string): boolean {
  return rel === ".." || rel.startsWith(`..${sep}`) || rel.startsWith("../") || isAbsolute(rel)
}

// Путь внутри каталога выгрузок. Выход за его пределы (.., абсолютный путь на другой диск) запрещён.
export function insideDir(dir: string, name: string): string | null {
  const root = resolve(dir)
  const full = resolve(root, name.replace(/\\/g, "/"))
  const rel = relative(root, full)
  if (rel === "" || escapesRoot(rel)) return null
  return full
}

// Служебные файлы Windows, macOS и Office: блокировка открытой в Excel книги «~$Опись.xlsx», эскизы
export function isSystemFile(name: string): boolean {
  const base = basename(name).toLowerCase()
  return base.startsWith("~$") || base.startsWith("._") || base === "thumbs.db" || base === "desktop.ini" || base === ".ds_store"
}

function sha256File(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex")
}

function wildcard(mask: string): RegExp {
  const escaped = mask.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")
  return new RegExp(`^${escaped}$`, "i")
}

function walk(dir: string, depth: number, out: string[], limit = 200000) {
  if (depth < 0 || out.length >= limit) return
  let entries: string[]
  try {
    entries = readdirSync(dir)
  } catch {
    return
  }
  for (const entry of entries) {
    if (out.length >= limit) return
    const full = join(dir, entry)
    let isDir = false
    try {
      isDir = statSync(full).isDirectory()
    } catch {
      continue
    }
    if (isDir) walk(full, depth - 1, out, limit)
    else if (!isSystemFile(entry)) out.push(full)
  }
}

const TABLE_EXTENSIONS = new Set([".xlsx", ".xlsm", ".xls", ".csv", ".txt", ".json"])

type Located = { path: string | null; problem: string | null; isDirectory: boolean }

// Файл пакета: точное имя, маска в последней части пути или (если не нашёлся) то же имя глубже по папкам.
// Пакеты вида «Иное» с колонками «ОбъектАренды», «Период», «Площадь» (ставки): из них берём последнюю ненулевую площадь помещения
function loadAreaFallback(dir: string, registry: Registry): { areas: Map<string, { area: number; packageId: string }>; packages: Map<string, number> } {
  const areas = new Map<string, { area: number; packageId: string; period: string }>()
  const packages = new Map<string, number>()
  for (const item of registry.packages) {
    if (item.kind) continue
    const located = locate(dir, item.fileName)
    if (!located.path || located.isDirectory) continue
    let table: Table
    try {
      table = tableAt(readRaw(located.path, { format: item.format, encoding: item.encoding }))
    } catch {
      continue
    }
    const keys = table.headers.map((header) => headerKey(header))
    const objectIndex = keys.indexOf(headerKey("ОбъектАренды"))
    const areaIndex = keys.indexOf(headerKey("Площадь"))
    const periodIndex = keys.indexOf(headerKey("Период"))
    if (objectIndex < 0 || areaIndex < 0 || periodIndex < 0) continue
    const found = new Set<string>()
    for (const row of table.rows) {
      const object = normalizeKey(row[objectIndex])
      const area = parseNumber(row[areaIndex]).value
      if (!object || area === null || area <= 0) continue
      const period = parseDate(row[periodIndex]).value ?? ""
      const current = areas.get(object)
      if (!current || period >= current.period) areas.set(object, { area, packageId: item.id, period })
      found.add(object)
    }
    packages.set(item.id, found.size)
  }
  return { areas: new Map([...areas].map(([key, value]) => [key, { area: value.area, packageId: value.packageId }])), packages }
}

function locate(dir: string, fileName: string): Located {
  const name = fileName.trim()
  if (!name) return { path: null, problem: "В реестре не указано имя файла", isDirectory: false }
  const direct = insideDir(dir, name)
  if (!direct) return { path: null, problem: "Имя файла ведёт за пределы каталога выгрузок", isDirectory: false }
  if (/[*?]/.test(name)) {
    const parent = dirname(direct)
    const pattern = wildcard(basename(name.replace(/\\/g, "/")))
    let matches: string[] = []
    try {
      matches = existsSync(parent) ? readdirSync(parent).filter((entry) => pattern.test(entry) && !isSystemFile(entry)) : []
    } catch {
      return { path: null, problem: "Папка пакета не открывается", isDirectory: false }
    }
    if (matches.length === 1) return { path: join(parent, matches[0]), problem: null, isDirectory: false }
    if (matches.length === 0) return { path: null, problem: "По маске не найдено ни одного файла", isDirectory: false }
    return { path: null, problem: `Маска подходит к ${matches.length} файлам, для пакета нужен один`, isDirectory: false }
  }
  if (existsSync(direct)) {
    try {
      return { path: direct, problem: null, isDirectory: statSync(direct).isDirectory() }
    } catch {
      return { path: null, problem: "Файл не открывается: нет доступа", isDirectory: false }
    }
  }
  const found: string[] = []
  walk(resolve(dir), 3, found)
  const target = basename(name.replace(/\\/g, "/")).toLowerCase()
  const same = found.filter((path) => basename(path).toLowerCase() === target)
  if (same.length === 1) return { path: same[0], problem: null, isDirectory: false }
  if (same.length > 1) return { path: null, problem: `Файл с таким именем есть в ${same.length} папках`, isDirectory: false }
  return { path: null, problem: "Файл не найден в каталоге выгрузок", isDirectory: false }
}

// Опись документов: сам файл из реестра или единственная таблица (или таблица со словом «опись») в папке пакета.
function locateInventory(folder: string): { path: string | null; problem: string | null } {
  let tables: string[]
  try {
    tables = readdirSync(folder)
      .filter((entry) => TABLE_EXTENSIONS.has(extname(entry).toLowerCase()) && !isSystemFile(entry))
      .map((entry) => join(folder, entry))
      .filter((path) => statSync(path).isFile())
  } catch {
    return { path: null, problem: "Папка пакета не открывается" }
  }
  if (tables.length === 1) return { path: tables[0], problem: null }
  const named = tables.filter((path) => /опись/i.test(basename(path)))
  if (named.length === 1) return { path: named[0], problem: null }
  return { path: null, problem: tables.length ? "В папке несколько таблиц, опись не определить" : "В папке пакета нет описи" }
}

export function sniffFile(bytes: Uint8Array): FileKind {
  const at = (offset: number, ...values: number[]) => values.every((value, index) => bytes[offset + index] === value)
  if (at(0, 0x25, 0x50, 0x44, 0x46)) return "pdf"
  if (at(0, 0xff, 0xd8, 0xff)) return "jpeg"
  if (at(0, 0x89, 0x50, 0x4e, 0x47)) return "png"
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return "gif"
  if (at(0, 0x49, 0x49, 0x2a, 0x00) || at(0, 0x4d, 0x4d, 0x00, 0x2a)) return "tiff"
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "webp"
  if (at(0, 0x50, 0x4b, 0x03, 0x04)) return "office"
  if (at(0, 0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1)) return "ole"
  if (at(0, 0x7b, 0x5c, 0x72, 0x74, 0x66)) return "rtf"
  if (bytes.length > 0) {
    const head = bytes.subarray(0, Math.min(bytes.length, 512))
    if (head.every((byte) => byte === 0x09 || byte === 0x0a || byte === 0x0d || byte >= 0x20)) return "text"
  }
  return "unknown"
}

// Колонка «Ссылки на другие пакеты»: «Контрагент → P-001; Помещения → P-004», «Владелец – P-001, P-011».
// Часть из одних номеров пакетов («…; P-011») относится к полю предыдущей части, пояснения в скобках
// («P-001 (S1)») не мешают. Неразобранные части считаются, чтобы о них предупредить.
// Ссылки из колонки реестра: «Поле → P-001», через «;» или с новой строки. part — номер части
// (непустого куска между «;»): по нему замечания называют место, не повторяя текст ячейки.
// unparsed получает номера частей, которые не удалось разобрать.
export function parseLinks(text: string, unparsed?: number[]): Array<{ field: string; packageId: string; part: number }> {
  const result: Array<{ field: string; packageId: string; part: number }> = []
  const PACKAGES = /^P-\d+(?:\s*(?:,|и|\/)\s*P-\d+)*$/i
  let lastField: string | null = null
  let number = 0
  for (const raw of text.split(/[;\n]+/)) {
    if (raw.trim()) number += 1
    const part = raw.replace(/\([^()]*\)/g, " ").replace(/\s+/g, " ").trim()
    // «нет», «-»: ссылок нет
    if (!part || /^(?:нет|[-–—]+|не требуется|не применимо|отсутству\S*|n\/?a)$/i.test(part)) continue
    let field: string | null = null
    let list = ""
    const match = /^(.+?)\s*(?:→|->|=>|:|\s[-—–]\s)\s*(P-\d+(?:\s*(?:,|и|\/)\s*P-\d+)*)$/i.exec(part)
    if (match) {
      field = match[1].trim()
      list = match[2]
    } else if (PACKAGES.test(part) && lastField) {
      field = lastField
      list = part
    }
    if (!field) {
      unparsed?.push(number)
      continue
    }
    lastField = field
    for (const id of list.match(/P-\d+/gi) ?? []) result.push({ field, packageId: id.toUpperCase(), part: number })
  }
  return result
}

function partList(parts: number[]): { many: boolean; text: string } {
  const unique = [...new Set(parts)]
  return { many: unique.length > 1, text: unique.join(", ") }
}

const HEADER_SCAN_ROWS = 30

// Строка заголовков: первая из первых 30 непустых, где узнано больше всего колонок (не меньше двух).
// Без строки заголовков первая строка данных стала бы «именами колонок» и попала бы в сводку.
function findHeaderRow(raw: RawTable, kind: DataKind, overrides: Map<string, string>): number | null {
  let best: { index: number; count: number } | null = null
  let seen = 0
  for (let index = 0; index < raw.matrix.length && seen < HEADER_SCAN_ROWS; index += 1) {
    const row = raw.matrix[index]
    if (isEmptyRow(row)) continue
    seen += 1
    const headers = row.map((cell) => (cell === null || cell === undefined ? "" : String(cell).trim()))
    const count = mapColumns(kind, headers, overrides).fields.size
    if (!best || count > best.count) best = { index, count }
    // JSON: имена колонок — ключи объектов, других строк заголовков не бывает
    if (raw.fixedHeader) break
  }
  return best && best.count >= 2 ? best.index : null
}

function linkField(kind: DataKind, label: string, headers: string[], columns: Map<string, number>): string | null {
  const key = headerKey(label)
  for (const [field, index] of columns) if (headerKey(headers[index] ?? "") === key) return field
  for (const def of FIELDS[kind]) {
    if (headerKey(def.label) === key || headerKey(def.key) === key) return def.key
    if ((def.synonyms ?? []).some((synonym) => headerKey(synonym) === key)) return def.key
  }
  return null
}

function readError(error: unknown, format: string): { message: string; detail: string } {
  const detail = [error, (error as { cause?: unknown } | null)?.cause]
    .filter((item): item is Error => item instanceof Error)
    .map((item) => item.message)
    .join(": ")
  if (error instanceof SafeReadError) return { message: `Файл не читается: ${error.message}`, detail }
  return { message: `Файл не читается: повреждён или не в формате ${format || "из реестра"}`, detail }
}

function emptySkipped(): Record<SkipReason, number> {
  return { group: 0, deleted: 0, notRental: 0, invalid: 0 }
}

function todayIso() {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`
}

export function loadDataset(options: LoadOptions): Dataset {
  const { registry } = options
  const dir = resolve(options.dir)
  const snapshotDate =
    options.snapshotDate ??
    registry.packages.map((item) => item.snapshotDate).filter((value): value is string => Boolean(value)).sort().pop() ??
    options.today ??
    todayIso()
  const rentalKinds = (options.rentalKinds?.length ? options.rentalKinds : DEFAULT_RENTAL_KINDS).map(rentalKindKey)
  const rentalSet = new Set(rentalKinds)
  const sourceById = new Map(registry.sources.map((source) => [source.id, source]))
  const records = emptyRecords()
  const issues: Issue[] = []
  const skippedRecords: SkippedRecord[] = []
  const registryProblems = [...registry.problems]
  const links = new Map<string, Map<string, string[]>>()
  const documentFiles: DocumentFile[] = []
  const unlistedFiles: Array<{ packageId: string; path: string }> = []
  const packages: PackageResult[] = []
  const knownPackages = new Set(registry.packages.map((item) => item.id))
  const areaFallback = loadAreaFallback(dir, registry)
  // Прочие объекты аренды читаются только в черновом режиме: из них делаются скрытые объекты учёта
  const otherLeaseObjects = options.allowIncompletePremises ? readOtherLeaseObjects(dir, registry, sourceById) : []
  const premisesPackages = new Map<string, string>()
  for (const item of registry.packages) {
    if (item.kind === "premises" && !premisesPackages.has(item.sourceId)) premisesPackages.set(item.sourceId, item.id)
  }
  let draftAccounting = { buildingLeases: 0, otherObjects: 0 }

  // Сначала то, на что ссылаются: так в отчёте пакеты идут в порядке загрузки
  const ordered = [...registry.packages].sort((left, right) => {
    const leftIndex = left.kind ? KIND_ORDER.indexOf(left.kind) : KIND_ORDER.length
    const rightIndex = right.kind ? KIND_ORDER.indexOf(right.kind) : KIND_ORDER.length
    return leftIndex - rightIndex || left.id.localeCompare(right.id)
  })

  for (const item of ordered) {
    const source = sourceById.get(item.sourceId)
    const result: PackageResult = {
      id: item.id,
      sourceId: item.sourceId,
      sourceCode: source?.code ?? `src:${item.sourceId.toLowerCase() || "unknown"}`,
      kind: item.kind,
      kindLabel: item.kindLabel,
      fileName: item.fileName,
      path: null,
      sha256: null,
      sizeBytes: null,
      status: "ok",
      message: "",
      detail: "",
      headers: [],
      rowsRead: 0,
      recordsValid: 0,
      skipped: emptySkipped(),
      errors: 0,
      warnings: 0,
      declaredRecords: item.declaredRecords,
      declaredFiles: item.declaredFiles,
      unknownColumns: [],
      missingColumns: [],
      contractKinds: {},
    }
    packages.push(result)
    if (!item.kind) {
      const note = NOT_LOADED_KINDS.find(([label]) => headerKey(item.kindLabel).startsWith(label))
      result.status = "unsupported"
      result.message = note ? note[1] : `Вид данных «${item.kindLabel}» загрузчик не обрабатывает`
      if (areaFallback.packages.has(item.id)) result.message += `; используется только для восстановления площади помещений (${areaFallback.packages.get(item.id)} шт.)`
      continue
    }
    const located = locate(dir, item.fileName)
    let tablePath = located.path
    let documentsRoot: string | null = null
    if (tablePath && item.kind === "documents") {
      if (located.isDirectory) {
        documentsRoot = tablePath
        const inventory = locateInventory(tablePath)
        tablePath = inventory.path
        if (!tablePath) {
          result.status = "missing"
          result.message = inventory.problem ?? "Нет описи"
          continue
        }
      } else {
        documentsRoot = dirname(tablePath)
      }
    } else if (tablePath && located.isDirectory) {
      result.status = "missing"
      result.message = "В реестре указана папка, а для этого вида данных нужен файл"
      continue
    }
    if (!tablePath) {
      result.status = "missing"
      result.message = located.problem ?? "Файл не найден"
      continue
    }
    result.path = relative(dir, tablePath)
    try {
      result.sizeBytes = statSync(tablePath).size
      result.sha256 = sha256File(tablePath)
    } catch (error) {
      result.status = "unreadable"
      result.message = "Файл не открывается: занят другой программой или нет доступа"
      result.detail = error instanceof Error ? error.message : String(error)
      continue
    }

    let raw: RawTable
    try {
      raw = readRaw(tablePath, { format: item.format, encoding: item.encoding })
    } catch (error) {
      result.status = "unreadable"
      Object.assign(result, readError(error, item.format))
      continue
    }

    const overrides = new Map<string, string>()
    for (const override of registry.overrides) {
      if (override.packageId === item.id) overrides.set(override.column, override.platformField)
    }
    const headerIndex = findHeaderRow(raw, item.kind, overrides)
    if (headerIndex === null) {
      result.status = "badColumns"
      result.missingColumns = FIELDS[item.kind].filter((def) => def.required).map((def) => def.label)
      result.message = `Не найдена строка заголовков: в первых ${HEADER_SCAN_ROWS} строках нет двух известных колонок`
      continue
    }
    const table: Table = tableAt(raw, headerIndex)
    result.headers = table.headers
    result.rowsRead = table.rows.length
    const skippedAbove = raw.matrix.slice(0, headerIndex).filter((row) => !isEmptyRow(row)).length
    if (skippedAbove) {
      issues.push({
        level: "warning",
        packageId: item.id,
        line: raw.lineNumbers[headerIndex] ?? null,
        code: "HEADER_NOT_FIRST",
        message: `Строка заголовков не первая: ${skippedAbove} строк выше неё не читаются`,
      })
    }
    if (table.extraCellRows) {
      issues.push({
        level: "warning",
        packageId: item.id,
        line: null,
        code: "EXTRA_CELLS",
        message: `В ${table.extraCellRows} строках значений больше, чем колонок в заголовке; лишние значения не читаются`,
      })
    }
    const columns = mapColumns(item.kind, table.headers, overrides)
    result.unknownColumns = columns.unknown
    result.missingColumns = columns.missing.map((def) => def.label)
    const hasKey = columns.fields.has("externalId") || columns.fields.has("code")
    const keyRequired = item.kind !== "contractPremises" && item.kind !== "documents" && item.kind !== "contacts"
    if (columns.missing.length) {
      result.status = "badColumns"
      result.message = `Нет обязательных колонок: ${result.missingColumns.join(", ")}`
      continue
    }
    if (keyRequired && !hasKey) {
      issues.push({
        level: "warning",
        packageId: item.id,
        line: null,
        code: "NO_KEY_COLUMN",
        message: "Нет колонки «Ссылка» или «Код»: повторная загрузка будет искать записи по естественному ключу",
      })
    }

    const parsed = parseRows(
      {
        kind: item.kind,
        packageId: item.id,
        sourceId: item.sourceId,
        sourceCode: result.sourceCode,
        columns,
        keyIsCode: /код/i.test(item.idField) && !/guid|ссылк/i.test(item.idField),
        snapshotDate: item.snapshotDate ?? snapshotDate,
        rentalKinds: rentalSet,
        allowIncompletePremises: options.allowIncompletePremises === true,
        areaFallback: areaFallback.areas,
      },
      table.rows,
      table.lineNumbers,
    )
    issues.push(...parsed.issues)
    ;(records[item.kind] as RecordBase[]).push(...parsed.records)
    for (const skipped of parsed.skippedKeys) {
      skippedRecords.push({ kind: item.kind, sourceCode: result.sourceCode, packageId: item.id, ...skipped })
    }
    result.recordsValid = parsed.records.length
    result.skipped = parsed.skipped
    result.contractKinds = parsed.contractKinds

    const fieldLinks = new Map<string, string[]>()
    const unparsed: number[] = []
    const parsedLinks = parseLinks(item.links, unparsed)
    if (unparsed.length) {
      const { many, text } = partList(unparsed)
      registryProblems.push(
        `Пакет ${item.id}: в колонке «Ссылки на другие пакеты» не ${many ? "разобраны части" : "разобрана часть"} ${text} (части разделяются «;»). Пишите «Поле → P-001»`,
      )
    }
    const missingFields: number[] = []
    for (const link of parsedLinks) {
      const field = linkField(item.kind, link.field, table.headers, columns.fields)
      if (!field) {
        missingFields.push(link.part)
        continue
      }
      if (!knownPackages.has(link.packageId)) {
        registryProblems.push(`Пакет ${item.id}: ссылка на пакет ${link.packageId}, которого нет в реестре`)
        continue
      }
      fieldLinks.set(field, [...(fieldLinks.get(field) ?? []), link.packageId])
    }
    if (missingFields.length) {
      const { many, text } = partList(missingFields)
      registryProblems.push(
        `Пакет ${item.id}: в колонке «Ссылки на другие пакеты» ${many ? `поля из частей ${text} не найдены` : `поле из части ${text} не найдено`} в файле`,
      )
    }
    if (fieldLinks.size) links.set(item.id, fieldLinks)

    if (item.kind === "documents" && documentsRoot) {
      result.files = checkDocumentFiles(item, documentsRoot, tablePath, parsed.records as RecordsByKind["documents"], documentFiles, unlistedFiles)
    }
  }

  if (options.allowIncompletePremises) draftAccounting = finishDraftPremises(records, skippedRecords, otherLeaseObjects, premisesPackages)
  removeDuplicateKeys(records, issues, skippedRecords)

  const valid = new Map<string, number>()
  for (const list of Object.values(records) as RecordBase[][]) {
    for (const record of list) valid.set(record.packageId, (valid.get(record.packageId) ?? 0) + 1)
  }
  for (const result of packages) {
    if (result.status === "ok") result.recordsValid = valid.get(result.id) ?? 0
    for (const issue of issues) {
      if (issue.packageId !== result.id) continue
      if (issue.level === "error") result.errors += 1
      else result.warnings += 1
    }
  }

  return {
    dir,
    snapshotDate,
    sources: registry.sources,
    packages,
    records,
    skippedRecords,
    issues,
    registryProblems,
    links,
    documentFiles,
    unlistedFiles,
    rentalKinds,
    draftAccounting,
  }
}

function checkDocumentFiles(
  item: RegistryPackage,
  root: string,
  inventoryPath: string,
  documents: RecordsByKind["documents"],
  out: DocumentFile[],
  unlisted: Array<{ packageId: string; path: string }>,
): DocumentFileCheck {
  const check: DocumentFileCheck = { listed: 0, found: 0, missing: 0, unrecognized: 0, unreadable: 0, duplicates: 0, unlisted: 0, inFolder: 0 }
  const inventory = resolve(inventoryPath)
  const seenPaths = new Set<string>([inventory])
  const bySha = new Map<string, string>()
  for (const document of documents) {
    if (document.packageId !== item.id) continue
    check.listed += 1
    const full = insideDir(root, document.fileName)
    const entry: DocumentFile = {
      packageId: item.id,
      line: document.line,
      fileName: document.fileName,
      path: full ? relative(root, full) : null,
      exists: false,
      sizeBytes: null,
      sha256: null,
      type: "unknown",
      duplicateOf: null,
      readable: false,
    }
    out.push(entry)
    let bytes: Buffer
    try {
      if (!full || !existsSync(full) || !statSync(full).isFile()) {
        check.missing += 1
        continue
      }
      seenPaths.add(resolve(full))
      entry.exists = true
      bytes = readFileSync(full)
    } catch {
      // Файл есть, но не читается (занят, нет прав): в отчёт — без пути и без текста ошибки
      if (entry.exists) check.unreadable += 1
      else check.missing += 1
      continue
    }
    entry.readable = true
    entry.sizeBytes = bytes.length
    entry.sha256 = createHash("sha256").update(bytes).digest("hex")
    entry.type = sniffFile(bytes)
    check.found += 1
    if (entry.type === "unknown" || bytes.length === 0) check.unrecognized += 1
    const previous = bySha.get(entry.sha256)
    if (previous) {
      entry.duplicateOf = previous
      check.duplicates += 1
    } else {
      bySha.set(entry.sha256, document.fileName)
    }
  }
  const all: string[] = []
  walk(root, 5, all)
  for (const path of all) {
    if (resolve(path) === inventory) continue
    check.inFolder += 1
    if (seenPaths.has(resolve(path))) continue
    check.unlisted += 1
    unlisted.push({ packageId: item.id, path: relative(root, path) })
  }
  return check
}

// Один ключ в одном источнике дважды: первая запись остаётся, повтор без изменений не считается ошибкой.
// Черновой режим: помеченные на удаление помещения без ссылок из договоров отбрасываем, для безадресных добавляем служебное здание

// Пакеты «Иное» вида «Прочие объекты аренды» (P-212): «Ссылка; Наименование; Тип; Категория».
// Загрузчик эти пакеты не переносит, но по их GUID договоры ссылаются на землю/фасад/оборудование.
function readOtherLeaseObjects(dir: string, registry: Registry, sourceById: Map<string, RegistrySource>): OtherLeaseObject[] {
  const result: OtherLeaseObject[] = []
  for (const item of registry.packages) {
    if (item.kind) continue
    if (!/прочие\s*объекты\s*аренды/i.test(`${item.kindLabel} ${item.fileName}`)) continue
    const located = locate(dir, item.fileName)
    if (!located.path || located.isDirectory) continue
    let table: Table
    try {
      table = tableAt(readRaw(located.path, { format: item.format, encoding: item.encoding }))
    } catch {
      continue
    }
    const keys = table.headers.map((header) => headerKey(header))
    const keyIndex = keys.indexOf(headerKey("Ссылка"))
    const nameIndex = keys.indexOf(headerKey("Наименование"))
    if (keyIndex < 0 || nameIndex < 0) continue
    const typeIndex = keys.indexOf(headerKey("Тип"))
    const categoryIndex = keys.indexOf(headerKey("Категория"))
    const source = sourceById.get(item.sourceId)
    table.rows.forEach((row, index) => {
      const key = normalizeKey(row[keyIndex])
      if (!key) return
      result.push({
        key,
        name: cellText(row[nameIndex]),
        type: typeIndex >= 0 ? cellText(row[typeIndex]) : "",
        category: categoryIndex >= 0 ? cellText(row[categoryIndex]) : "",
        packageId: item.id,
        sourceId: item.sourceId,
        sourceCode: source?.code ?? `src:${item.sourceId.toLowerCase()}`,
        line: table.lineNumbers[index] ?? index + 2,
      })
    })
  }
  return result
}

// Договор может ссылаться на здание целиком (GUID из P-203) или на прочий объект аренды (GUID из P-212).
// Без объекта учёта такой договор не загружается целиком. В черновом режиме создаём скрытое помещение-
// «объект учёта» с отметкой в incomplete (BUILDING_LEASE / OTHER_LEASE_OBJECT), чтобы договор и его
// допсоглашения загрузились; настоящие помещения и их отметки не затрагиваются.
// packageId берётся из пакета помещений того же источника: реестр разрешает ссылку «Помещения → P-204»,
// и запись из другого пакета (P-203/P-212) по этой области видимости не нашлась бы.
export function addAccountingPremises(
  records: RecordsByKind,
  otherObjects: OtherLeaseObject[],
  premisesPackages: Map<string, string> = new Map(),
): { buildingLeases: number; otherObjects: number } {
  const referenced = new Set<string>()
  for (const contract of records.contracts) for (const ref of contract.premisesRefs) referenced.add(ref)
  for (const row of records.contractPremises) referenced.add(row.premiseRef)
  const premiseKeys = new Set(records.premises.map((premise) => premise.key))
  const buildings = new Map(records.buildings.map((building) => [building.key, building]))
  const others = new Map(otherObjects.map((item) => [item.key, item]))
  const counters = { buildingLeases: 0, otherObjects: 0 }
  const add = (premise: PremiseRecord) => {
    const { hash: _hash, line: _line, packageId: _package, ...content } = premise
    premise.hash = createHash("sha256").update(JSON.stringify(content)).digest("hex").slice(0, 32)
    records.premises.push(premise)
    premiseKeys.add(premise.key)
  }
  for (const ref of referenced) {
    if (!ref || premiseKeys.has(ref)) continue
    const building = buildings.get(ref)
    if (building) {
      add({
        packageId: premisesPackages.get(building.sourceId) ?? building.packageId,
        sourceId: building.sourceId,
        sourceCode: building.sourceCode,
        line: 0,
        key: ref,
        keyKind: "externalId",
        deleted: false,
        hash: "",
        buildingRef: ref,
        number: "здание целиком",
        floor: 0,
        area: 0,
        incomplete: ["AREA", "FLOOR", "BUILDING_LEASE"],
        areaSource: null,
        title: building.name,
        purpose: "Аренда здания целиком (выгрузка 1С)",
        occupied: null,
        vacateDate: null,
        monthlyRate: null,
      })
      counters.buildingLeases += 1
      continue
    }
    const other = others.get(ref)
    if (!other) continue
    add({
      packageId: premisesPackages.get(other.sourceId) ?? other.packageId,
      sourceId: other.sourceId,
      sourceCode: other.sourceCode,
      line: 0,
      key: ref,
      keyKind: "externalId",
      deleted: false,
      hash: "",
      buildingRef: SERVICE_BUILDING_REF,
      number: `объект-${ref.replace(/-/g, "").slice(0, 8)}`,
      floor: 0,
      area: 0,
      incomplete: ["BUILDING", "AREA", "FLOOR", "OTHER_LEASE_OBJECT"],
      areaSource: null,
      title: other.name,
      purpose: ([other.type, other.category].filter(Boolean).join(" / ") || "Прочий объект аренды (выгрузка 1С)").slice(0, 500),
      occupied: null,
      vacateDate: null,
      monthlyRate: null,
    })
    counters.otherObjects += 1
  }
  return counters
}

function finishDraftPremises(
  records: RecordsByKind,
  skipped: SkippedRecord[],
  otherObjects: OtherLeaseObject[],
  premisesPackages: Map<string, string>,
): { buildingLeases: number; otherObjects: number } {
  const referenced = new Set<string>()
  for (const contract of records.contracts) for (const ref of contract.premisesRefs) referenced.add(ref)
  for (const row of records.contractPremises) referenced.add(row.premiseRef)
  records.premises = records.premises.filter((premise) => {
    if (!premise.deleted || referenced.has(premise.key)) return true
    skipped.push({ kind: "premises", sourceCode: premise.sourceCode, packageId: premise.packageId, key: premise.key, reason: "deleted", line: premise.line })
    return false
  })
  const accounting = addAccountingPremises(records, otherObjects, premisesPackages)
  const buildingKeys = new Set(records.buildings.map((building) => building.key))
  for (const premise of records.premises) {
    if (premise.buildingRef === SERVICE_BUILDING_REF || buildingKeys.has(premise.buildingRef)) continue
    premise.buildingRef = SERVICE_BUILDING_REF
    if (!premise.incomplete.includes("BUILDING")) premise.incomplete.push("BUILDING")
    const { hash: _hash, line: _line, packageId: _package, ...content } = premise
    premise.hash = createHash("sha256").update(JSON.stringify(content)).digest("hex").slice(0, 32)
  }
  const seen = new Set<string>()
  for (const premise of records.premises) {
    if (premise.buildingRef !== SERVICE_BUILDING_REF || seen.has(premise.sourceCode)) continue
    seen.add(premise.sourceCode)
    const packageId = records.buildings.find((building) => building.sourceCode === premise.sourceCode)?.packageId ?? premise.packageId
    const head = { packageId, sourceId: premise.sourceId, sourceCode: premise.sourceCode, line: 0, key: SERVICE_BUILDING_REF, keyKind: "natural" as const, deleted: false }
    const content = { ...head, name: SERVICE_BUILDING_NAME, address: "", totalArea: null, floors: null }
    const { line: _line, packageId: _package, ...hashed } = content
    records.buildings.push({ ...content, hash: createHash("sha256").update(JSON.stringify(hashed)).digest("hex").slice(0, 32) })
  }
  return accounting
}

function removeDuplicateKeys(records: RecordsByKind, issues: Issue[], skipped: SkippedRecord[]) {
  for (const kind of KIND_ORDER) {
    const list = records[kind] as RecordBase[]
    const seen = new Map<string, RecordBase>()
    const kept: RecordBase[] = []
    for (const record of list) {
      const id = `${record.sourceCode}|${record.key}`
      const first = seen.get(id)
      if (!first) {
        seen.set(id, record)
        kept.push(record)
        continue
      }
      skipped.push({ kind, sourceCode: record.sourceCode, packageId: record.packageId, key: record.key, reason: "duplicate", line: record.line })
      if (first.hash === record.hash) continue
      issues.push({
        level: "error",
        packageId: record.packageId,
        line: record.line,
        code: "DUPLICATE_KEY",
        message: `Ключ уже встречался (пакет ${first.packageId}, строка ${first.line}) с другими значениями; строка пропущена`,
      })
    }
    ;(records[kind] as RecordBase[]).length = 0
    ;(records[kind] as RecordBase[]).push(...kept)
  }
}
