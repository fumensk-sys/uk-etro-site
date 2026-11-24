// Отчёт сверки (docs/MIGRATION.md, раздел 6): полный XLSX и Markdown остаются у того, кто запускал
// загрузчик (в них персональные данные), сводка без ПДн — только числа, коды и имена колонок.
import { createHash } from "node:crypto"
import { writeFileSync } from "node:fs"
import { join } from "node:path"
import * as XLSX from "xlsx"
import { headerKey, isKnownHeader, KIND_LABELS } from "./columns"
import type { Dataset, PackageResult } from "./dataset"
import {
  CONFLICT_LABELS,
  type Conflict,
  type ConflictSide,
  type ConflictType,
  conflictDecided,
  conflictProblems,
  type Decision,
  type DecisionEntry,
  type Decisions,
  type MatchResult,
} from "./matching"
import { type CellValue, cellText, normalizeKey } from "./normalize"
import { readWorkbook } from "./readers"
import { DEFAULT_RENTAL_KINDS, type ContractStatus, rentalKindKey } from "./records"

export const RULES_VERSION = "1.3.0"

export type Manifest = {
  rulesVersion: string
  mode: "check" | "apply"
  createdAt: string
  snapshotDate: string
  rentalKinds: string[]
  registrySha256: string | null
  decisionsSha256: string | null
  packages: Array<{ id: string; sourceCode: string; path: string | null; sha256: string | null; sizeBytes: number | null }>
  // Отпечаток входа: те же файлы, правила и решения дают тот же отпечаток — повторно пакет не применяется
  fingerprint: string
}

export function buildManifest(
  dataset: Dataset,
  options: { mode: "check" | "apply"; registrySha256: string | null; decisionsSha256: string | null; createdAt?: string },
): Manifest {
  const packages = dataset.packages
    .map((item) => ({ id: item.id, sourceCode: item.sourceCode, path: item.path, sha256: item.sha256, sizeBytes: item.sizeBytes }))
    .sort((left, right) => left.id.localeCompare(right.id))
  const fingerprint = createHash("sha256")
    .update(
      JSON.stringify({
        rulesVersion: RULES_VERSION,
        snapshotDate: dataset.snapshotDate,
        rentalKinds: [...dataset.rentalKinds].sort(),
        registry: options.registrySha256,
        decisions: options.decisionsSha256,
        // Код источника входит в ключ записей: другой --source-code — другой вход
        sources: dataset.sources.map((source) => [source.id, source.code]).sort(),
        packages: packages.map((item) => [item.id, item.sourceCode, item.sha256]),
      }),
    )
    .digest("hex")
  return {
    rulesVersion: RULES_VERSION,
    mode: options.mode,
    createdAt: options.createdAt ?? new Date().toISOString(),
    snapshotDate: dataset.snapshotDate,
    rentalKinds: dataset.rentalKinds,
    registrySha256: options.registrySha256,
    decisionsSha256: options.decisionsSha256,
    packages,
    fingerprint,
  }
}

// ---------- Сводные числа ----------

export type ReceiptRow = {
  packageId: string
  sha256: string
  status: string
  rowsRead: number | null
  difference: number | null
  comment: string
}

export type Summary = {
  packages: PackageResult[]
  receipt: ReceiptRow[]
  issueCodes: Array<{ code: string; level: string; count: number; packages: string[] }>
  conflictsByType: Array<{ type: ConflictType; label: string; total: number; sides: number; decided: number; notApplied: number }>
  linksByKind: Array<{ kind: string; field: string; status: string; blocking: number; count: number }>
  entities: Array<{ label: string; records: number; entities: number; inTwoSources: number; duplicatesWithinSource: number }>
  premiseDrafts: { drafts: number; noArea: number; noFloor: number; noBuilding: number; areaRecovered: number; markedDeleted: number; buildingLeases: number; otherLeases: number }
  contracts: {
    rental: number
    loadable: number
    withoutTenant: number
    withoutPremises: number
    byStatus: Record<ContractStatus, number>
    notRental: number
    kinds: Array<{ value: string; count: number; rental: boolean; safe: boolean }>
    duplicateNumbers: number
    contractsWithDuplicateNumbers: number
    blockedByNumber: number
    sameNumberAcrossSources: number
  }
  tenants: number
  contacts: MatchResult["contacts"]
  agreements: MatchResult["agreements"]
  documents: {
    listed: number
    found: number
    missing: number
    unrecognized: number
    unreadable: number
    duplicates: number
    unlisted: number
    resolved: number
  }
  crossSourceRefs: number
  premisesWithoutNumber: number
  counterpartyBranches: number
  errors: number
  warnings: number
  registryProblems: string[]
}

// Имя колонки, которое можно показать в сводке без ПДн: известное загрузчику или имя реквизита 1С
// (одно слово из составных частей: «ДоговорКонтрагента», «Parent_Key», «Контрагент.ИНН»).
// ФИО, телефон, наименование, отдельная фамилия или любое значение с пробелами — null: такие
// «имена» бывают, когда строка заголовков содержит данные. Их число показывается, имена — нет.
export function safeColumnName(name: string): string | null {
  const text = name.trim()
  if (!text || text.length > 50 || /\d{5,}/.test(text) || /@/.test(text)) return null
  if (isKnownHeader(text)) return text
  const identifier = /^[A-Za-zА-Яа-яЁё][A-Za-zА-Яа-яЁё0-9_]*(?:\.[A-Za-zА-Яа-яЁё][A-Za-zА-Яа-яЁё0-9_]*)*$/.test(text)
  const compound = /[_.]/.test(text) || /^.+[A-ZА-ЯЁ]/.test(text)
  return identifier && compound ? text : null
}

export function safeColumns(names: string[]): string {
  const unique = [...new Set(names)]
  const shown = unique.map(safeColumnName).filter((name): name is string => Boolean(name))
  const hidden = unique.length - shown.length
  if (!hidden) return shown.join(", ")
  const rest = `${shown.length ? "ещё " : ""}${hidden} (имена — в полном отчёте)`
  return shown.length ? `${shown.join(", ")} и ${rest}` : rest
}

// Значение «ВидДоговора» в сводке: известный вид аренды, имя перечисления 1С («СПокупателем») или
// значение, которое встречается не меньше чем в трёх строках. Редкие значения — только числом.
function safeKindValue(value: string, count: number): boolean {
  const text = value.trim()
  if (!text) return true
  if (text.length > 60 || /\d{5,}/.test(text) || /@/.test(text)) return false
  if (DEFAULT_RENTAL_KINDS.some((kind) => rentalKindKey(kind) === rentalKindKey(text))) return true
  if (safeColumnName(text)) return true
  return count >= 3
}

function receiptRow(item: PackageResult): ReceiptRow {
  const difference = item.declaredRecords === null || item.status !== "ok" ? null : item.rowsRead - item.declaredRecords
  let status = ""
  const comments: string[] = []
  switch (item.status) {
    case "missing":
      status = "Ожидается"
      comments.push(item.message)
      break
    case "unreadable":
    case "badColumns":
      status = "Ошибка формата"
      comments.push(item.message)
      break
    case "unsupported":
      comments.push(item.message)
      break
    case "ok": {
      // Пакет документов принимается, только если файлы сходятся с описью и с колонкой K реестра (п. 3.8.3)
      const files = item.files
      const fileProblems = files
        ? [
            files.missing ? `нет файла: ${files.missing}` : "",
            files.unreadable ? `не читаются: ${files.unreadable}` : "",
            files.unrecognized ? `не распознаны: ${files.unrecognized}` : "",
            files.unlisted ? `без строки в описи: ${files.unlisted}` : "",
            files.duplicates ? `повторы одного файла: ${files.duplicates}` : "",
          ].filter(Boolean)
        : []
      const filesDifference = files && item.declaredFiles !== null ? files.inFolder - item.declaredFiles : 0
      status = item.errors || fileProblems.length || filesDifference ? "Получен" : "Принят"
      if (item.errors) comments.push(`Строк с ошибками: ${item.errors}, подробности в отчёте сверки`)
      if (difference) comments.push(`Прочитано на ${Math.abs(difference)} ${difference > 0 ? "больше" : "меньше"}, чем заявлено`)
      if (fileProblems.length) comments.push(`Файлы: ${fileProblems.join(", ")}; список в отчёте сверки, лист «Файлы»`)
      if (files && filesDifference) {
        comments.push(`Файлов в папке ${files.inFolder}, заявлено ${item.declaredFiles}`)
      }
      if (item.unknownColumns.length) comments.push(`Колонки не распознаны: ${safeColumns(item.unknownColumns)}`)
      break
    }
  }
  return {
    packageId: item.id,
    sha256: item.sha256 ?? "",
    status,
    rowsRead: item.status === "ok" ? item.rowsRead : null,
    difference,
    comment: comments.join("; "),
  }
}

export function buildSummary(dataset: Dataset, match: MatchResult): Summary {
  const codes = new Map<string, { code: string; level: string; count: number; packages: Set<string> }>()
  for (const issue of dataset.issues) {
    const id = `${issue.level}|${issue.code}`
    const entry = codes.get(id) ?? { code: issue.code, level: issue.level, count: 0, packages: new Set<string>() }
    entry.count += 1
    entry.packages.add(issue.packageId)
    codes.set(id, entry)
  }
  const conflictsByType = (Object.keys(CONFLICT_LABELS) as ConflictType[])
    .map((type) => {
      const list = match.conflicts.filter((conflict) => conflict.type === type)
      return {
        type,
        label: CONFLICT_LABELS[type],
        total: list.length,
        sides: list.reduce((sum, conflict) => sum + conflict.sides.length, 0),
        decided: list.filter(conflictDecided).length,
        notApplied: list.filter((conflict) => conflictProblems(conflict).length > 0).length,
      }
    })
    .filter((row) => row.total > 0)
  const links = new Map<string, { kind: string; field: string; status: string; blocking: number; count: number }>()
  for (const link of match.links) {
    const id = `${link.kind}|${link.field}|${link.status}`
    const entry = links.get(id) ?? { kind: KIND_LABELS[link.kind], field: link.field, status: link.status, blocking: 0, count: 0 }
    entry.count += 1
    if (link.blocking) entry.blocking += 1
    links.set(id, entry)
  }
  const entityRow = (label: string, records: number, list: Array<{ sources: string[]; duplicateWithinSource: boolean }>) => ({
    label,
    records,
    entities: list.length,
    inTwoSources: list.filter((entity) => entity.sources.length > 1).length,
    duplicatesWithinSource: list.filter((entity) => entity.duplicateWithinSource).length,
  })
  const byStatus: Record<ContractStatus, number> = { ACTIVE: 0, EXPIRED: 0, TERMINATED: 0 }
  for (const item of match.contracts) byStatus[item.record.status] += 1
  const kinds = new Map<string, number>()
  for (const item of dataset.packages) {
    for (const [value, count] of Object.entries(item.contractKinds)) kinds.set(value, (kinds.get(value) ?? 0) + count)
  }
  const rentalSet = new Set(dataset.rentalKinds)
  const documents = { listed: 0, found: 0, missing: 0, unrecognized: 0, unreadable: 0, duplicates: 0, unlisted: 0, resolved: match.documents.resolved }
  for (const item of dataset.packages) {
    if (!item.files) continue
    documents.listed += item.files.listed
    documents.found += item.files.found
    documents.missing += item.files.missing
    documents.unrecognized += item.files.unrecognized
    documents.unreadable += item.files.unreadable
    documents.duplicates += item.files.duplicates
    documents.unlisted += item.files.unlisted
  }
  return {
    packages: dataset.packages,
    receipt: dataset.packages.map(receiptRow),
    issueCodes: [...codes.values()]
      .map((entry) => ({ ...entry, packages: [...entry.packages].sort() }))
      .sort((left, right) => left.level.localeCompare(right.level) || right.count - left.count),
    conflictsByType,
    linksByKind: [...links.values()].sort((left, right) => right.count - left.count),
    entities: [
      entityRow(KIND_LABELS.counterparties, dataset.records.counterparties.length, match.counterparties),
      entityRow(KIND_LABELS.buildings, dataset.records.buildings.length, match.buildings),
      entityRow(KIND_LABELS.premises, dataset.records.premises.length, match.premises),
    ],
    premiseDrafts: {
      drafts: dataset.records.premises.filter((premise) => premise.incomplete.length).length,
      noArea: dataset.records.premises.filter((premise) => premise.incomplete.includes("AREA")).length,
      noFloor: dataset.records.premises.filter((premise) => premise.incomplete.includes("FLOOR")).length,
      noBuilding: dataset.records.premises.filter((premise) => premise.incomplete.includes("BUILDING")).length,
      areaRecovered: dataset.records.premises.filter((premise) => premise.areaSource).length,
      markedDeleted: dataset.records.premises.filter((premise) => premise.deleted).length,
      buildingLeases: dataset.draftAccounting.buildingLeases,
      otherLeases: dataset.draftAccounting.otherObjects,
    },
    contracts: {
      rental: match.contracts.length,
      loadable: match.contracts.filter((item) => item.loadable).length,
      withoutTenant: match.contracts.filter((item) => !item.tenant).length,
      withoutPremises: match.contracts.filter((item) => item.premises.length === 0).length,
      byStatus,
      notRental: dataset.packages.reduce((sum, item) => sum + item.skipped.notRental, 0),
      kinds: [...kinds.entries()]
        .map(([value, count]) => ({ value, count, rental: rentalSet.has(rentalKindKey(value)), safe: safeKindValue(value, count) }))
        .sort((left, right) => right.count - left.count),
      duplicateNumbers: match.duplicateNumbers.length,
      contractsWithDuplicateNumbers: match.duplicateNumbers.reduce((sum, item) => sum + item.contracts.length, 0),
      blockedByNumber: match.blockedByNumber,
      sameNumberAcrossSources: match.sameNumberAcrossSources,
    },
    tenants: match.tenants,
    contacts: match.contacts,
    agreements: match.agreements,
    documents,
    crossSourceRefs: match.crossSourceRefs,
    premisesWithoutNumber: match.premisesWithoutNumber,
    counterpartyBranches: match.counterpartyBranches,
    errors: dataset.issues.filter((issue) => issue.level === "error").length,
    warnings: dataset.issues.filter((issue) => issue.level === "warning").length,
    registryProblems: dataset.registryProblems,
  }
}

// ---------- Markdown ----------

const STATUS_TEXT: Record<PackageResult["status"], string> = {
  ok: "прочитан",
  missing: "нет файла",
  unreadable: "не читается",
  badColumns: "нет обязательных колонок",
  unsupported: "не обрабатывается",
}

const LINK_STATUS_TEXT: Record<string, string> = {
  missing: "не найдена",
  skipped: "на пропущенную запись",
  ambiguous: "неоднозначна",
  crossSource: "найдена только в другой базе",
}

function cell(value: unknown): string {
  return cellText(value === undefined ? null : (value as string | number | null))
    .replace(/\|/g, "\\|")
    .replace(/\n/g, " ")
}

function table(headers: string[], rows: unknown[][]): string {
  if (!rows.length) return "_нет_\n"
  return [
    `| ${headers.join(" | ")} |`,
    `|${headers.map(() => "---").join("|")}|`,
    ...rows.map((row) => `| ${row.map(cell).join(" | ")} |`),
  ].join("\n") + "\n"
}

function summaryMarkdown(summary: Summary, manifest: Manifest): string {
  const lines: string[] = []
  const add = (text = "") => lines.push(text)
  add(`Срез данных: ${manifest.snapshotDate}. Правила преобразования: ${manifest.rulesVersion}. Отпечаток входа: \`${manifest.fingerprint.slice(0, 16)}\`.`)
  add(`Ошибок в строках: ${summary.errors}, предупреждений: ${summary.warnings}.`)
  add()
  if (summary.registryProblems.length) {
    add("## Замечания к реестру")
    add()
    for (const problem of summary.registryProblems) add(`- ${problem}`)
    add()
  }
  add("## Пакеты")
  add()
  add(
    table(
      ["Пакет", "Источник", "Вид данных", "Статус", "Строк", "Заявлено", "К переносу", "Помечены на удаление", "Не аренда", "С ошибкой", "Ошибок", "Предупр."],
      summary.packages.map((item) => [
        item.id,
        `${item.sourceId} (${item.sourceCode})`,
        item.kindLabel,
        item.status === "ok" ? STATUS_TEXT.ok : `${STATUS_TEXT[item.status]}: ${item.message}`,
        item.status === "ok" ? item.rowsRead : "",
        item.declaredRecords ?? "",
        item.status === "ok" ? item.recordsValid : "",
        item.skipped.deleted || "",
        item.skipped.notRental || "",
        item.skipped.invalid || "",
        item.errors || "",
        item.warnings || "",
      ]),
    ),
  )
  // Нет обязательных — метки полей загрузчика; нераспознанные — только безопасные имена и число
  const columnRows = summary.packages
    .filter((item) => item.unknownColumns.length || item.missingColumns.length)
    .map((item) => [item.id, item.missingColumns.join(", "), safeColumns(item.unknownColumns)])
  if (columnRows.length) {
    add("### Колонки")
    add()
    add("Нераспознанные колонки загрузчик пропускает. Если в них нужные данные, впишите соответствие на листе «Поля пакетов» реестра.")
    add()
    add(table(["Пакет", "Нет обязательных", "Не распознаны"], columnRows))
  }
  add("## Сопоставление двух баз")
  add()
  add(
    table(
      ["Вид данных", "Записей", "Станет на платформе", "Есть в двух базах", "Дубли внутри базы"],
      summary.entities.map((row) => [row.label, row.records, row.entities, row.inTwoSources, row.duplicatesWithinSource]),
    ),
  )
  add(`Арендаторов (контрагентов с договором аренды, который загрузится): ${summary.tenants}.`)
  add(`Контактных лиц: ${summary.contacts.records}, после объединения внутри контрагентов: ${summary.contacts.afterMerge}, без контрагента: ${summary.contacts.unresolved}.`)
  if (summary.crossSourceRefs) add(`Ссылок, найденных в пакете другой базы по GUID: ${summary.crossSourceRefs}.`)
  if (summary.premisesWithoutNumber) {
    add(
      `Помещений с номером-заглушкой («б/н», «нет номера», «н/д», «-», «0», пусто): ${summary.premisesWithoutNumber}; по номеру они не сопоставляются ни между базами, ни внутри базы.`,
    )
  }
  if (summary.counterpartyBranches) {
    add(
      `Организаций с разными КПП в одной базе (головная и филиалы): ${summary.counterpartyBranches}; такие карточки загрузятся отдельными контрагентами, вопроса по ним нет.`,
    )
  }
  add()
  add("### Неоднозначные записи")
  add()
  add(
    summary.conflictsByType.length
      ? table(
          ["Тип", "Групп", "Сторон в них", "С решением", "Решение не применено"],
          summary.conflictsByType.map((row) => [row.label, row.total, row.sides, row.decided, row.notApplied || ""]),
        )
      : "_нет_\n",
  )
  const drafts = summary.premiseDrafts
  if (drafts.drafts || drafts.areaRecovered || drafts.markedDeleted) {
    add("## Помещения: черновики и восстановление")
    add()
    add(`Площадь восстановлена из пакета ставок: ${drafts.areaRecovered}. Скрытых черновиков (требуют уточнения Заказчиком): ${drafts.drafts} — без площади ${drafts.noArea}, без этажа ${drafts.noFloor}, без здания ${drafts.noBuilding}. Помечено на удаление в 1С (загрузятся архивными): ${drafts.markedDeleted}.`)
    add(`Объектов учёта под договоры: аренда здания целиком (P-203) — ${drafts.buildingLeases}, прочие объекты аренды (P-212, земля/фасад/оборудование) — ${drafts.otherLeases}. Они создаются скрытыми (visibility HIDDEN), номер «здание целиком» или «объект-XXXXXXXX», и нужны, чтобы договоры и допсоглашения по ним загрузились; список — лист «Требуют уточнения Заказчиком» с отметками BUILDING_LEASE / OTHER_LEASE_OBJECT.`)
    add()
  }
  add("## Договоры")
  add()
  const contracts = summary.contracts
  add(`Договоров аренды: ${contracts.rental}, загрузятся: ${contracts.loadable}, без контрагента: ${contracts.withoutTenant}, без помещения: ${contracts.withoutPremises}.`)
  add(`По статусу на дату среза: действует ${contracts.byStatus.ACTIVE}, истёк ${contracts.byStatus.EXPIRED}, расторгнут ${contracts.byStatus.TERMINATED}.`)
  add(`Пропущено как не аренда: ${contracts.notRental}.`)
  if (contracts.duplicateNumbers) {
    add(
      `Повторяющихся номеров внутри одной базы: ${contracts.duplicateNumbers}, договоров с такими номерами: ${contracts.contractsWithDuplicateNumbers}. Уникальность номера платформа не требует (ключ — ID записи 1С), такие договоры загружаются все; не загрузятся из-за повтора: ${contracts.blockedByNumber} (список — лист «Номера договоров» полного отчёта).`,
    )
  }
  if (contracts.sameNumberAcrossSources) add(`Одинаковый номер в разных базах: ${contracts.sameNumberAcrossSources} (это разные договоры, на экранах рядом с номером показывается источник).`)
  add()
  if (contracts.kinds.length) {
    add("### Виды договоров в выгрузке")
    add()
    add("Переносятся только виды из списка аренды. Список задаётся ключом `--rental-kinds`. Редкие значения (меньше трёх строк) показаны только числом: это может быть текст из карточки договора.")
    add()
    const shown = contracts.kinds.filter((row) => row.safe)
    const hidden = contracts.kinds.filter((row) => !row.safe)
    const rows: unknown[][] = shown.map((row) => [row.value || "(пусто)", row.count, row.rental ? "да" : "нет"])
    if (hidden.length) {
      const rental = hidden.filter((row) => row.rental).reduce((sum, row) => sum + row.count, 0)
      const total = hidden.reduce((sum, row) => sum + row.count, 0)
      rows.push([`другие значения: ${hidden.length} (в полном отчёте)`, total, rental ? `да: ${rental}` : "нет"])
    }
    add(table(["Значение «ВидДоговора»", "Строк", "Переносится"], rows))
  }
  add(`Дополнительных соглашений: ${summary.agreements.records}, с найденным договором: ${summary.agreements.resolved}.`)
  add()
  if (summary.documents.listed) {
    add("## Документы")
    add()
    const docs = summary.documents
    add(`В описях: ${docs.listed}, файлов найдено: ${docs.found}, нет файла: ${docs.missing}, не читаются: ${docs.unreadable}, не распознаны: ${docs.unrecognized}, повторы одного файла: ${docs.duplicates}, файлы без строки в описи: ${docs.unlisted}, с найденным договором или контрагентом: ${docs.resolved}.`)
    add("Нераспознанные и отсутствующие файлы не считаются перенесёнными (п. 3.8.3).")
    add()
  }
  add("## Неподтверждённые связи")
  add()
  add(
    table(
      ["Что", "Поле", "Ссылка", "Всего", "Запись не загрузится"],
      summary.linksByKind.map((row) => [row.kind, row.field, LINK_STATUS_TEXT[row.status] ?? row.status, row.count, row.blocking]),
    ),
  )
  add("## Замечания по кодам")
  add()
  add(
    table(
      ["Код", "Уровень", "Количество", "Пакеты"],
      summary.issueCodes.map((row) => [row.code, row.level === "error" ? "ошибка" : "предупреждение", row.count, row.packages.join(", ")]),
    ),
  )
  return lines.join("\n")
}

export function renderSummaryMarkdown(summary: Summary, manifest: Manifest): string {
  return [
    "# Сводка проверки выгрузок 1С (без персональных данных)",
    "",
    "Только числа, коды замечаний и имена колонок. Эту сводку можно передавать в чаты проекта; полный отчёт с наименованиями и ИНН остаётся на компьютере, где запускалась проверка.",
    "",
    summaryMarkdown(summary, manifest),
    "## Для реестра (колонки R–V листа «Пакеты»)",
    "",
    table(
      ["ID пакета", "SHA-256", "Статус приёма", "Прочитано записей", "Расхождение", "Комментарий Исполнителя"],
      summary.receipt.map((row) => [row.packageId, row.sha256, row.status, row.rowsRead ?? "", row.difference ?? "", row.comment]),
    ),
  ].join("\n")
}

const MD_LIMIT = 50

export function renderFullMarkdown(dataset: Dataset, match: MatchResult, summary: Summary, manifest: Manifest): string {
  const lines: string[] = [
    "# Отчёт сверки выгрузок 1С",
    "",
    "Содержит наименования, ИНН и адреса: не передавайте его за пределы рабочего места и не кладите в репозиторий. Полные списки — в XLSX рядом.",
    "",
    summaryMarkdown(summary, manifest),
  ]
  if (match.conflicts.length) {
    lines.push("## Неоднозначные записи (первые " + Math.min(MD_LIMIT, match.conflicts.length) + ")", "")
    for (const conflict of match.conflicts.slice(0, MD_LIMIT)) {
      lines.push(`### ${conflict.id}: ${CONFLICT_LABELS[conflict.type]}, сторон: ${conflict.sides.length}`, "")
      conflict.sides.forEach((side, index) => {
        const decision = side.decision ? ` (решение: ${decisionText(side.decision)})` : ""
        for (const member of side.members) {
          lines.push(`- сторона ${index + 1}${decision}: ${member.label} (${member.details}; ${member.sourceCode}, ${member.packageId}, строка ${member.line})`)
        }
        const note = sideNote(side)
        if (note) lines.push(`  - ${note}`)
      })
      lines.push("")
    }
  }
  if (match.links.length) {
    lines.push("## Неподтверждённые связи (первые " + Math.min(MD_LIMIT, match.links.length) + ")", "")
    lines.push(
      table(
        ["Пакет", "Строка", "Поле", "Ссылка", "Что не так", "Не загрузится"],
        match.links.slice(0, MD_LIMIT).map((link) => [link.packageId, link.line, link.field, link.ref, link.detail, link.blocking ? "да" : ""]),
      ),
    )
  }
  const errors = dataset.issues.filter((issue) => issue.level === "error")
  if (errors.length) {
    lines.push("## Ошибки в строках (первые " + Math.min(MD_LIMIT, errors.length) + ")", "")
    lines.push(table(["Пакет", "Строка", "Поле", "Код", "Описание"], errors.slice(0, MD_LIMIT).map((issue) => [issue.packageId, issue.line ?? "", issue.field ?? "", issue.code, issue.message])))
  }
  return lines.join("\n")
}

function decisionText(decision: Decision) {
  return decision === "merge" ? "Объединить" : "Раздельно"
}

function sideNote(side: ConflictSide): string | null {
  return side.problem ?? (side.applied ? "объединено" : side.sameSource ? "повтор внутри одной базы" : null)
}

// ---------- XLSX ----------

function sheet(headers: string[], rows: unknown[][], widths: number[]): XLSX.WorkSheet {
  const data = [headers, ...rows.map((row) => row.map((value) => (value === undefined ? null : value)))]
  const worksheet = XLSX.utils.aoa_to_sheet(data)
  worksheet["!cols"] = widths.map((wch) => ({ wch }))
  if (rows.length) worksheet["!autofilter"] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length, c: headers.length - 1 } }) }
  return worksheet
}

export const DECISIONS_SHEET = "Неоднозначные"

export function buildWorkbook(dataset: Dataset, match: MatchResult, summary: Summary, manifest: Manifest): XLSX.WorkBook {
  const workbook = XLSX.utils.book_new()
  const overview: unknown[][] = [
    ["Срез данных", manifest.snapshotDate],
    ["Правила преобразования", manifest.rulesVersion],
    ["Отпечаток входа", manifest.fingerprint],
    ["Режим", manifest.mode === "check" ? "проверка без записи в базу" : "загрузка"],
    ["Ошибок в строках", summary.errors],
    ["Предупреждений", summary.warnings],
    [],
    ["Вид данных", "Записей", "Станет на платформе", "Есть в двух базах", "Дубли внутри базы"],
    ...summary.entities.map((row) => [row.label, row.records, row.entities, row.inTwoSources, row.duplicatesWithinSource]),
    ["Договоры аренды", summary.contracts.rental, summary.contracts.loadable, "", ""],
    ["Арендаторы", "", summary.tenants, "", ""],
    [],
    ["Как принять решение по неоднозначным записям"],
    [`На листе «${DECISIONS_SHEET}» каждый ID — группа записей с общим признаком, «Сторона» — запись группы. В колонке «Решение» выберите «Объединить» или «Раздельно».`],
    ["В паре (две стороны) достаточно решения в одной строке. В группе из трёх и более сторон отметьте «Объединить» у всех сторон, которые являются одной записью, остальные останутся отдельными."],
    ["Принимаются только эти два слова. Стороны без решения остаются раздельными; «Раздельно» важнее любого «Объединить»."],
    ["Затем запустите проверку снова с ключом --decisions <путь к этому файлу>. Если решение не применено, причина — в колонке «Примечание»."],
  ]
  const overviewSheet = XLSX.utils.aoa_to_sheet(overview)
  overviewSheet["!cols"] = [{ wch: 34 }, { wch: 18 }, { wch: 20 }, { wch: 18 }, { wch: 18 }]
  XLSX.utils.book_append_sheet(workbook, overviewSheet, "Сводка")

  XLSX.utils.book_append_sheet(
    workbook,
    sheet(
      ["ID пакета", "Источник", "Код источника", "Вид данных", "Файл", "Статус", "Описание", "Подробности", "Строк", "Заявлено", "К переносу", "Группы", "Помечены на удаление", "Не аренда", "С ошибкой", "Ошибок", "Предупреждений", "Нет обязательных колонок", "Нераспознанные колонки"],
      dataset.packages.map((item) => [
        item.id,
        item.sourceId,
        item.sourceCode,
        item.kindLabel,
        item.path ?? item.fileName,
        STATUS_TEXT[item.status],
        item.message,
        item.detail || null,
        item.status === "ok" ? item.rowsRead : null,
        item.declaredRecords,
        item.status === "ok" ? item.recordsValid : null,
        item.skipped.group,
        item.skipped.deleted,
        item.skipped.notRental,
        item.skipped.invalid,
        item.errors,
        item.warnings,
        item.missingColumns.join(", "),
        item.unknownColumns.join(", "),
      ]),
      [10, 9, 14, 22, 36, 18, 40, 40, 8, 9, 10, 8, 10, 9, 9, 8, 10, 24, 40],
    ),
    "Пакеты",
  )

  XLSX.utils.book_append_sheet(
    workbook,
    sheet(
      ["ID пакета", "SHA-256 (Исполнитель)", "Статус приёма (Исполнитель)", "Прочитано записей (Исполнитель)", "Расхождение: прочитано − заявлено", "Комментарий Исполнителя"],
      summary.receipt.map((row) => [row.packageId, row.sha256, row.status, row.rowsRead, row.difference, row.comment]),
      [10, 66, 16, 16, 16, 60],
    ),
    "Для реестра",
  )

  const conflictRows: unknown[][] = []
  for (const conflict of match.conflicts) {
    conflict.sides.forEach((side, index) => {
      for (const member of side.members) {
        conflictRows.push([
          conflict.id,
          CONFLICT_LABELS[conflict.type],
          index + 1,
          member.sourceCode,
          member.packageId,
          member.line,
          member.key,
          member.label,
          member.details,
          side.decision ? decisionText(side.decision) : null,
          sideNote(side),
        ])
      }
    })
  }
  XLSX.utils.book_append_sheet(
    workbook,
    sheet(
      ["ID", "Тип", "Сторона", "Источник", "Пакет", "Строка", "Ключ", "Наименование", "Реквизиты", "Решение", "Примечание"],
      conflictRows,
      [12, 38, 7, 12, 8, 7, 38, 40, 50, 14, 40],
    ),
    DECISIONS_SHEET,
  )

  const duplicates: unknown[][] = []
  for (const [label, list] of [
    [KIND_LABELS.counterparties, match.counterparties],
    [KIND_LABELS.buildings, match.buildings],
    [KIND_LABELS.premises, match.premises],
  ] as const) {
    for (const entity of list) {
      if (entity.members.length < 2) continue
      for (const member of entity.members) {
        const record = member as unknown as Record<string, unknown>
        duplicates.push([
          label,
          entity.id,
          entity.sources.length > 1 ? "между базами" : "внутри базы",
          member.sourceCode,
          member.packageId,
          member.line,
          member.key,
          String(record.name ?? record.number ?? ""),
          String(record.inn ?? record.address ?? ""),
          entity.differences.join(", "),
        ])
      }
    }
  }
  XLSX.utils.book_append_sheet(
    workbook,
    sheet(["Вид данных", "Запись на платформе", "Где повтор", "Источник", "Пакет", "Строка", "Ключ", "Наименование или номер", "ИНН или адрес", "Расходятся поля"], duplicates, [20, 14, 14, 12, 8, 7, 38, 40, 30, 30]),
    "Объединённые",
  )

  XLSX.utils.book_append_sheet(
    workbook,
    sheet(
      ["Что", "Пакет", "Строка", "Ключ записи", "Поле", "Ссылка", "Ищется в", "Что не так", "Запись не загрузится"],
      match.links.map((link) => [KIND_LABELS[link.kind], link.packageId, link.line, link.key, link.field, link.ref, KIND_LABELS[link.target], link.detail, link.blocking ? "да" : null]),
      [22, 8, 7, 38, 14, 38, 20, 50, 10],
    ),
    "Связи",
  )

  const contractMatch = new Map(match.contracts.map((item) => [item.record, item]))
  XLSX.utils.book_append_sheet(
    workbook,
    sheet(
      ["Источник", "Номер", "Ключ", "Пакет", "Строка", "Дата", "Контрагент (ключ)", "Загрузится", "Почему нет"],
      match.duplicateNumbers.flatMap((item) =>
        item.contracts.map((record) => {
          const matched = contractMatch.get(record)
          return [item.sourceCode, item.number, record.key, record.packageId, record.line, record.date, record.counterpartyRef, matched?.loadable ? "да" : "нет", matched?.reasons.join(", ") || null]
        }),
      ),
      [12, 16, 38, 8, 7, 12, 38, 10, 40],
    ),
    "Номера договоров",
  )

  XLSX.utils.book_append_sheet(
    workbook,
    sheet(
      ["Пакет", "Строка", "Уровень", "Код", "Поле", "Описание"],
      dataset.issues.map((issue) => [issue.packageId, issue.line, issue.level === "error" ? "ошибка" : "предупреждение", issue.code, issue.field ?? null, issue.message]),
      [8, 7, 14, 18, 16, 80],
    ),
    "Замечания",
  )

  if (dataset.documentFiles.length || dataset.unlistedFiles.length) {
    const fileRows: unknown[][] = []
    for (const file of dataset.documentFiles) {
      const problem = !file.exists ? "нет файла" : file.type === "unknown" || file.sizeBytes === 0 ? "не распознан" : file.duplicateOf ? `повтор файла ${file.duplicateOf}` : null
      if (problem) fileRows.push([file.packageId, file.line, file.fileName, problem, file.type, file.sizeBytes, file.sha256])
    }
    for (const file of dataset.unlistedFiles) fileRows.push([file.packageId, null, file.path, "нет строки в описи", null, null, null])
    XLSX.utils.book_append_sheet(
      workbook,
      sheet(["Пакет", "Строка", "Файл", "Что не так", "Тип по содержимому", "Размер, байт", "SHA-256"], fileRows, [8, 7, 50, 24, 12, 12, 66]),
      "Файлы",
    )
  }

  const kinds = summary.contracts.kinds.map((row) => [row.value || "(пусто)", row.count, row.rental ? "да" : "нет"])
  if (kinds.length) XLSX.utils.book_append_sheet(workbook, sheet(["Значение «ВидДоговора»", "Строк", "Переносится как аренда"], kinds, [40, 10, 22]), "Виды договоров")
  const drafts = dataset.records.premises
    .filter((premise) => premise.incomplete.length || premise.areaSource)
    .map((premise) => [premise.packageId, premise.line, premise.key, premise.number, premise.incomplete.join(", "), premise.areaSource ?? "", premise.deleted ? "да" : ""])
  if (drafts.length) {
    XLSX.utils.book_append_sheet(
      workbook,
      sheet(["Пакет", "Строка", "Ключ", "Номер", "Не заполнено (AREA/FLOOR/BUILDING/BUILDING_LEASE/OTHER_LEASE_OBJECT)", "Площадь восстановлена из", "Помечено на удаление"], drafts, [8, 7, 38, 20, 52, 24, 14]),
      "Требуют уточнения Заказчиком",
    )
  }
  return workbook
}

export type ReportFiles = { fullXlsx: string; fullMarkdown: string; summaryMarkdown: string; manifest: string }

export function writeReports(outDir: string, dataset: Dataset, match: MatchResult, manifest: Manifest): ReportFiles {
  const summary = buildSummary(dataset, match)
  const files: ReportFiles = {
    fullXlsx: join(outDir, "Отчёт-сверки.xlsx"),
    fullMarkdown: join(outDir, "Отчёт-сверки.md"),
    summaryMarkdown: join(outDir, "Сводка-без-ПДн.md"),
    manifest: join(outDir, "manifest.json"),
  }
  const workbook = buildWorkbook(dataset, match, summary, manifest)
  const buffer = XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer
  writeFileSync(files.fullXlsx, withDecisionList(buffer, workbook, match.conflicts))
  // BOM: без него PowerShell 5.1 и Блокнот старых Windows показывают UTF-8 искажённым
  writeFileSync(files.fullMarkdown, "\uFEFF" + renderFullMarkdown(dataset, match, summary, manifest), "utf-8")
  writeFileSync(files.summaryMarkdown, "\uFEFF" + renderSummaryMarkdown(summary, manifest), "utf-8")
  writeFileSync(files.manifest, JSON.stringify(manifest, null, 2), "utf-8")
  return files
}

const DECISION_WORDS = ["Объединить", "Раздельно"]

// Выпадающий список «Объединить / Раздельно» в колонке «Решение». SheetJS CE не пишет проверку данных,
// поэтому она добавляется в XML листа; если что-то не так, книга сохраняется без списка.
function withDecisionList(buffer: Buffer, workbook: XLSX.WorkBook, conflicts: MatchResult["conflicts"]): Buffer {
  const rows = conflicts.reduce((sum, conflict) => sum + conflict.sides.reduce((count, side) => count + side.members.length, 0), 0)
  const index = workbook.SheetNames.indexOf(DECISIONS_SHEET)
  if (!rows || index < 0) return buffer
  try {
    const zip = XLSX.CFB.read(buffer, { type: "buffer" })
    const path = zip.FullPaths.findIndex((name: string) => name.endsWith(`/xl/worksheets/sheet${index + 1}.xml`))
    const entry = path >= 0 ? zip.FileIndex[path] : null
    if (!entry?.content) return buffer
    const xml = Buffer.from(entry.content as Uint8Array).toString("utf-8")
    if (!xml.includes("<v>Решение</v>") || xml.includes("<dataValidations")) return buffer
    const column = XLSX.utils.encode_col(9)
    const validation =
      `<dataValidations count="1"><dataValidation type="list" allowBlank="1" showErrorMessage="1" errorTitle="Решение" ` +
      `error="Выберите «Объединить» или «Раздельно»" sqref="${column}2:${column}${rows + 1}">` +
      `<formula1>"${DECISION_WORDS.join(",")}"</formula1></dataValidation></dataValidations>`
    // Порядок элементов листа по схеме: после autoFilter и mergeCells, до hyperlinks и ignoredErrors
    const at = xml.search(/<(hyperlinks|printOptions|pageMargins|pageSetup|headerFooter|rowBreaks|colBreaks|ignoredErrors|drawing|legacyDrawing|tableParts|extLst)\b|<\/worksheet>/)
    if (at < 0) return buffer
    entry.content = Buffer.from(xml.slice(0, at) + validation + xml.slice(at), "utf-8")
    entry.size = (entry.content as Buffer).length
    return XLSX.CFB.write(zip, { type: "buffer", fileType: "zip", compression: true }) as Buffer
  } catch {
    return buffer
  }
}

// Решения Заказчика: лист «Неоднозначные» прошлого отчёта, колонки «ID» и «Решение»; «Источник» и
// «Ключ» строки указывают сторону группы. Строка без них относится ко всей группе.
// Принимаются только «Объединить» и «Раздельно» (регистр, ё и точка в конце не важны): «Объединять
// не нужно» не должно читаться как «Объединить». Текст нераспознанного решения в замечания не попадает.
export function parseDecision(text: string): Decision | null {
  const key = text.trim().toLowerCase().replace(/ё/g, "е").replace(/[.!]+$/, "").trim()
  if (key === "объединить") return "merge"
  if (key === "раздельно") return "separate"
  return null
}

// ID группы, как его пишет отчёт: буква вида данных и восемь знаков отпечатка состава
const GROUP_ID = /^[КЗП]-[0-9A-F]{8}$/

export function readDecisions(bytes: Uint8Array): { decisions: Decisions; problems: string[] } {
  const workbook = readWorkbook(bytes)
  const worksheet = workbook.Sheets[DECISIONS_SHEET]
  const decisions: Decisions = new Map()
  const problems: string[] = []
  if (!worksheet) return { decisions, problems: [`В файле решений нет листа «${DECISIONS_SHEET}»`] }
  const rows = XLSX.utils.sheet_to_json<unknown[]>(worksheet, { header: 1, raw: true, defval: null })
  const header = (rows[0] ?? []).map((value) => headerKey(cellText(value as string | null)))
  const idColumn = header.indexOf("id")
  const decisionColumn = header.indexOf(headerKey("Решение"))
  const sourceColumn = header.indexOf(headerKey("Источник"))
  const keyColumn = header.indexOf(headerKey("Ключ"))
  const typeColumn = header.indexOf(headerKey("Тип"))
  if (idColumn < 0 || decisionColumn < 0) return { decisions, problems: ["В файле решений нет колонок «ID» и «Решение»"] }
  const types = new Map(Object.entries(CONFLICT_LABELS).map(([type, label]) => [label, type as ConflictType]))
  const groups = new Map<string, { nodes: Set<string>; type: ConflictType | null }>()
  const unrecognized: number[] = []
  const badIds: number[] = []
  rows.slice(1).forEach((row, index) => {
    const id = cellText(row[idColumn] as string | null).toUpperCase()
    if (!id) return
    // ID попадает в замечания и сводку, поэтому принимается только в том виде, как его пишет отчёт
    if (!GROUP_ID.test(id)) {
      if (cellText(row[decisionColumn] as string | null)) badIds.push(index + 2)
      return
    }
    // Запись строки: «Источник» и «Ключ», как в отчёте; GUID — без учёта регистра
    const source = sourceColumn >= 0 ? cellText(row[sourceColumn] as string | null) : ""
    const key = keyColumn >= 0 ? (normalizeKey(row[keyColumn] as CellValue) ?? "") : ""
    const node = source && key ? `${source}|${key}` : null
    const group = groups.get(id) ?? { nodes: new Set<string>(), type: null }
    if (node) group.nodes.add(node)
    group.type = group.type ?? (typeColumn >= 0 ? (types.get(cellText(row[typeColumn] as string | null)) ?? null) : null)
    groups.set(id, group)
    const text = cellText(row[decisionColumn] as string | null)
    if (!text) return
    const decision = parseDecision(text)
    if (!decision) {
      unrecognized.push(index + 2)
      return
    }
    const entry: DecisionEntry = decisions.get(id) ?? {
      all: null,
      byNode: new Map(),
      mixedNodes: new Set(),
      mixedAll: false,
      type: null,
      rows: [],
      nodes: new Set(),
    }
    entry.rows.push({ row: index + 2, node })
    if (node) {
      const previous = entry.byNode.get(node)
      if (previous && previous !== decision) entry.mixedNodes.add(node)
      else entry.byNode.set(node, decision)
    } else if (entry.all && entry.all !== decision) {
      entry.mixedAll = true
    } else {
      entry.all = decision
    }
    decisions.set(id, entry)
  })
  for (const [id, entry] of decisions) {
    entry.nodes = groups.get(id)?.nodes ?? new Set()
    entry.type = groups.get(id)?.type ?? null
  }
  const lines = (list: number[]) => list.slice(0, 20).join(", ") + (list.length > 20 ? ` и ещё ${list.length - 20}` : "")
  if (unrecognized.length) {
    problems.push(`Решение не распознано в строках ${lines(unrecognized)} листа «${DECISIONS_SHEET}»: нужно ровно «Объединить» или «Раздельно»`)
  }
  if (badIds.length) {
    problems.push(`ID группы не распознан в строках ${lines(badIds)} листа «${DECISIONS_SHEET}»: решение этих строк не применено, ID должен остаться как в отчёте`)
  }
  return { decisions, problems }
}

function rowsText(rows: number[], forms: [string, string]): string {
  const sorted = [...new Set(rows)].sort((left, right) => left - right)
  const shown = sorted.slice(0, 10).join(", ") + (sorted.length > 10 ? ` и ещё ${sorted.length - 10}` : "")
  return `${sorted.length > 1 ? forms[1] : forms[0]} ${shown} листа «${DECISIONS_SHEET}»`
}

// Решения прошлого отчёта, которые не применились: группы с таким ID больше нет (сменился состав),
// или «Источник» и «Ключ» строки не совпадают ни с одной записью группы (например, ключ перепечатан).
// Только ID групп и номера строк: такие замечания попадают в сводку без ПДн.
export function explainDecisions(decisions: Decisions, conflicts: Conflict[]): string[] {
  const byId = new Map(conflicts.map((conflict) => [conflict.id, conflict]))
  const groupsOf = new Map<string, Conflict[]>()
  for (const conflict of conflicts) {
    for (const side of conflict.sides) for (const member of side.members) groupsOf.set(member.node, [...(groupsOf.get(member.node) ?? []), conflict])
  }
  const stale: string[] = []
  const foreign: string[] = []
  for (const [id, entry] of [...decisions].sort(([left], [right]) => left.localeCompare(right))) {
    const conflict = byId.get(id)
    if (!conflict) {
      const now = new Set<string>()
      for (const node of entry.nodes) {
        for (const other of groupsOf.get(node) ?? []) if (!entry.type || other.type === entry.type) now.add(other.id)
      }
      const rows = rowsText(entry.rows.map((item) => item.row), ["строка", "строки"])
      const ids = [...now].sort()
      stale.push(
        ids.length
          ? `Решение группы ${id} (${rows}) не применено: состав группы изменился, её записи теперь в ${ids.length > 1 ? "группах" : "группе"} ${ids.join(", ")}. Решите ${ids.length > 1 ? "их" : "её"} заново в новом отчёте`
          : `Решение группы ${id} (${rows}) не применено: такой группы больше нет, её записи сопоставлены без вопроса или их нет в выгрузке`,
      )
      continue
    }
    const nodes = new Set(conflict.sides.flatMap((side) => side.members.map((member) => member.node)))
    const lost = entry.rows.filter((item) => item.node && !nodes.has(item.node)).map((item) => item.row)
    if (lost.length) {
      foreign.push(
        `Группа ${id}: в ${rowsText(lost, ["строке", "строках"])} «Источник» и «Ключ» не совпадают ни с одной записью группы, решение ${lost.length > 1 ? "этих строк" : "этой строки"} не применено`,
      )
    }
  }
  return [...stale, ...foreign]
}
