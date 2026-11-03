// Чтение реестра источников и пакетов (docs/MIGRATION-REGISTRY.md).
// Колонки ищутся по заголовкам строки 4, поэтому порядок колонок в книге не важен.
import { readFileSync } from "node:fs"
import * as XLSX from "xlsx"
import { type DataKind, headerKey, KIND_LABELS } from "./columns"
import { type CellValue, cellText, parseDate, parseNumber } from "./normalize"
import { readWorkbook } from "./readers"

export const DEFAULT_SOURCE_CODES: Record<string, string> = {
  S1: "1c:etro",
  S2: "1c:uk",
  S3: "xlsx:premises",
  S4: "photobank",
  S5: "files",
  S6: "exchange-archive",
}

export type RegistrySource = {
  id: string
  name: string
  type: string
  configuration: string
  organization: string
  mainFor: string
  code: string
}

export type RegistryPackage = {
  id: string
  sourceId: string
  kindLabel: string
  kind: DataKind | null
  format: string
  encoding: string
  fileName: string
  periodFrom: string | null
  periodTo: string | null
  snapshotDate: string | null
  declaredRecords: number | null
  declaredFiles: number | null
  sizeMb: number | null
  idField: string
  links: string
  comment: string
  row: number
}

export type FieldOverride = { packageId: string; column: string; platformField: string }

export type Registry = {
  sources: RegistrySource[]
  packages: RegistryPackage[]
  overrides: FieldOverride[]
  problems: string[]
}

const PACKAGE_HEADERS: Record<string, string[]> = {
  id: ["id пакета"],
  sourceId: ["id источника"],
  kindLabel: ["вид данных"],
  format: ["формат"],
  encoding: ["кодировка"],
  fileName: ["имя файла"],
  periodFrom: ["период данных: с", "период с"],
  periodTo: ["период данных: по", "период по"],
  snapshotDate: ["дата среза"],
  declaredRecords: ["количество записей"],
  declaredFiles: ["количество файлов"],
  sizeMb: ["размер"],
  idField: ["идентификатор записи"],
  links: ["ссылки на другие пакеты"],
  comment: ["комментарий заказчика"],
}

const SOURCE_HEADERS: Record<string, string[]> = {
  id: ["id источника"],
  name: ["наименование источника"],
  type: ["тип источника"],
  configuration: ["конфигурация"],
  organization: ["организация"],
  mainFor: ["главный источник"],
}

const FIELD_HEADERS: Record<string, string[]> = {
  packageId: ["id пакета"],
  column: ["поле (колонка) в выгрузке", "поле в выгрузке"],
  platformField: ["поле платформы"],
}

const HEADER_ROW = 4

function locateColumns(header: CellValue[], spec: Record<string, string[]>): Map<string, number> {
  const located = new Map<string, number>()
  header.forEach((cell, index) => {
    const key = headerKey(cellText(cell))
    for (const [field, prefixes] of Object.entries(spec)) {
      if (located.has(field)) continue
      if (prefixes.some((prefix) => key.startsWith(headerKey(prefix)))) {
        located.set(field, index)
        break
      }
    }
  })
  return located
}

function sheetRows(workbook: XLSX.WorkBook, name: string): CellValue[][] | null {
  const sheet = workbook.Sheets[name]
  if (!sheet) return null
  return XLSX.utils.sheet_to_json<CellValue[]>(sheet, { header: 1, raw: true, defval: null, blankrows: true })
}

function isExampleRow(row: CellValue[]) {
  return cellText(row[0]).toUpperCase() === "ПРИМЕР"
}

const KIND_BY_LABEL = new Map<string, DataKind>(
  Object.entries(KIND_LABELS).map(([kind, label]) => [headerKey(label), kind as DataKind]),
)

export function kindFromLabel(label: string, comment = "", fileName = ""): DataKind | null {
  const key = headerKey(label)
  const direct = KIND_BY_LABEL.get(key)
  if (direct) return direct
  if (key === headerKey("Документы") || key.startsWith(headerKey("Документы"))) return "documents"
  if (key === headerKey("Дополнительные соглашения") || key === headerKey("ДопСоглашения")) return "agreements"
  // «Иное» с пояснением: помещения по договорам
  const hint = headerKey(`${comment} ${fileName}`)
  if (hint.includes(headerKey("помещения по договорам"))) return "contractPremises"
  return null
}

export function readRegistry(filePath: string, sourceCodes: Record<string, string> = {}): Registry {
  // Даты реестра (дата среза, период) — так же без часового пояса, как в пакетах
  const workbook = readWorkbook(readFileSync(filePath))
  const problems: string[] = []
  const codes = { ...DEFAULT_SOURCE_CODES, ...sourceCodes }

  const sources: RegistrySource[] = []
  const sourceRows = sheetRows(workbook, "Источники")
  if (!sourceRows) {
    problems.push("В реестре нет листа «Источники»")
  } else {
    const columns = locateColumns(sourceRows[HEADER_ROW - 1] ?? [], SOURCE_HEADERS)
    for (let index = HEADER_ROW; index < sourceRows.length; index += 1) {
      const row = sourceRows[index]
      if (!row || isExampleRow(row)) continue
      const id = cellText(row[columns.get("id") ?? 0]).toUpperCase()
      if (!id) continue
      const text = (field: string) => (columns.has(field) ? cellText(row[columns.get(field)!]) : "")
      sources.push({
        id,
        name: text("name"),
        type: text("type"),
        configuration: text("configuration"),
        organization: text("organization"),
        mainFor: text("mainFor"),
        code: codes[id] ?? `src:${id.toLowerCase()}`,
      })
    }
  }

  const packages: RegistryPackage[] = []
  const packageRows = sheetRows(workbook, "Пакеты")
  if (!packageRows) {
    problems.push("В реестре нет листа «Пакеты»")
  } else {
    const columns = locateColumns(packageRows[HEADER_ROW - 1] ?? [], PACKAGE_HEADERS)
    for (const field of ["id", "sourceId", "kindLabel", "fileName"]) {
      if (!columns.has(field)) problems.push(`На листе «Пакеты» нет колонки «${PACKAGE_HEADERS[field][0]}»`)
    }
    for (let index = HEADER_ROW; index < packageRows.length; index += 1) {
      const row = packageRows[index]
      if (!row || isExampleRow(row)) continue
      const cell = (field: string) => (columns.has(field) ? row[columns.get(field)!] : null)
      const id = cellText(cell("id")).toUpperCase()
      if (!id) continue
      const kindLabel = cellText(cell("kindLabel"))
      const comment = cellText(cell("comment"))
      const fileName = cellText(cell("fileName"))
      packages.push({
        id,
        sourceId: cellText(cell("sourceId")).toUpperCase(),
        kindLabel,
        kind: kindFromLabel(kindLabel, comment, fileName),
        format: cellText(cell("format")),
        encoding: cellText(cell("encoding")),
        fileName,
        periodFrom: parseDate(cell("periodFrom")).value,
        periodTo: parseDate(cell("periodTo")).value,
        snapshotDate: parseDate(cell("snapshotDate")).value,
        declaredRecords: parseNumber(cell("declaredRecords")).value,
        declaredFiles: parseNumber(cell("declaredFiles")).value,
        sizeMb: parseNumber(cell("sizeMb")).value,
        idField: cellText(cell("idField")),
        links: cellText(cell("links")),
        comment,
        row: index + 1,
      })
    }
  }

  const overrides: FieldOverride[] = []
  const fieldRows = sheetRows(workbook, "Поля пакетов")
  if (fieldRows) {
    const columns = locateColumns(fieldRows[HEADER_ROW - 1] ?? [], FIELD_HEADERS)
    for (let index = HEADER_ROW; index < fieldRows.length; index += 1) {
      const row = fieldRows[index]
      if (!row || isExampleRow(row)) continue
      const cell = (field: string) => (columns.has(field) ? cellText(row[columns.get(field)!]) : "")
      const packageId = cell("packageId").toUpperCase()
      const column = cell("column")
      const platformField = cell("platformField")
      if (packageId && column && platformField) overrides.push({ packageId, column, platformField })
    }
  }

  const seen = new Set<string>()
  for (const item of packages) {
    if (seen.has(item.id)) problems.push(`Пакет ${item.id} записан в реестре дважды`)
    seen.add(item.id)
    if (!sources.some((source) => source.id === item.sourceId)) {
      problems.push(`Пакет ${item.id}: источник ${item.sourceId || "(пусто)"} не найден на листе «Источники»`)
    }
  }
  return { sources, packages, overrides, problems }
}

// Без реестра: пакеты по именам файлов вида P-001_S1_Контрагенты.xlsx. XML тоже берётся в пакеты,
// чтобы получить «Ошибку формата» с понятной причиной, а не пропасть молча
export function packagesFromFileNames(fileNames: string[]): RegistryPackage[] {
  const result: RegistryPackage[] = []
  for (const fileName of fileNames) {
    const base = fileName.split(/[\\/]/).pop() ?? fileName
    const match = /^(P-\d+)_(S\d+)_(.+)\.(xlsx|xlsm|xls|csv|txt|json|xml)$/i.exec(base)
    if (!match) continue
    const kindLabel = match[3].replace(/_/g, " ")
    result.push({
      id: match[1].toUpperCase(),
      sourceId: match[2].toUpperCase(),
      kindLabel,
      kind: kindFromLabel(kindLabel, "", base),
      format: match[4].toUpperCase(),
      encoding: "",
      fileName,
      periodFrom: null,
      periodTo: null,
      snapshotDate: null,
      declaredRecords: null,
      declaredFiles: null,
      sizeMb: null,
      idField: "",
      links: "",
      comment: "",
      row: 0,
    })
  }
  return result
}
