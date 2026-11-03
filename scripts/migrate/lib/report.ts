// Отчёт сверки (docs/MIGRATION.md, раздел 6): полный XLSX и Markdown остаются у того, кто запускал
// загрузчик (в них персональные данные), сводка без ПДн — только числа, коды и имена колонок.
import { createHash } from "node:crypto"
import { writeFileSync } from "node:fs"
import { join } from "node:path"
import * as XLSX from "xlsx"
import { headerKey, KIND_LABELS } from "./columns"
import type { Dataset, PackageResult } from "./dataset"
import { CONFLICT_LABELS, type ConflictType, type Decision, type MatchResult } from "./matching"
import { cellText } from "./normalize"
import type { ContractStatus } from "./records"

export const RULES_VERSION = "1.0.0"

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
        packages: packages.map((item) => [item.id, item.sha256]),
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
  conflictsByType: Array<{ type: ConflictType; label: string; total: number; decided: number }>
  linksByKind: Array<{ kind: string; field: string; status: string; blocking: number; count: number }>
  entities: Array<{ label: string; records: number; entities: number; inTwoSources: number; duplicatesWithinSource: number }>
  contracts: {
    rental: number
    loadable: number
    withoutTenant: number
    withoutPremises: number
    byStatus: Record<ContractStatus, number>
    notRental: number
    kinds: Array<{ value: string; count: number; rental: boolean }>
    duplicateNumbers: number
    contractsWithDuplicateNumbers: number
    sameNumberAcrossSources: number
  }
  tenants: number
  contacts: MatchResult["contacts"]
  agreements: MatchResult["agreements"]
  documents: { listed: number; found: number; missing: number; unrecognized: number; duplicates: number; unlisted: number; resolved: number }
  crossSourceRefs: number
  errors: number
  warnings: number
  registryProblems: string[]
}

// Имя колонки в сводке без ПДн. Если в файле нет строки заголовков, «заголовками» становятся данные
// первой строки: такие значения (e-mail, GUID, длинные числа, длинный текст) в сводку не попадают.
export function safeColumnName(name: string): string {
  const looksLikeData = name.length > 60 || /@/.test(name) || /\d{5,}/.test(name) || /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(name)
  return looksLikeData ? "(значение, похожее на данные)" : name
}

function safeColumns(names: string[]): string {
  return [...new Set(names.map(safeColumnName))].join(", ")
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
    case "ok":
      status = item.errors ? "Получен" : "Принят"
      if (item.errors) comments.push(`Строк с ошибками: ${item.errors}, подробности в отчёте сверки`)
      if (difference) comments.push(`Прочитано на ${Math.abs(difference)} ${difference > 0 ? "больше" : "меньше"}, чем заявлено`)
      if (item.unknownColumns.length) comments.push(`Колонки не распознаны: ${safeColumns(item.unknownColumns)}`)
      break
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
      return { type, label: CONFLICT_LABELS[type], total: list.length, decided: list.filter((conflict) => conflict.decision).length }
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
  const documents = { listed: 0, found: 0, missing: 0, unrecognized: 0, duplicates: 0, unlisted: 0, resolved: match.documents.resolved }
  for (const item of dataset.packages) {
    if (!item.files) continue
    documents.listed += item.files.listed
    documents.found += item.files.found
    documents.missing += item.files.missing
    documents.unrecognized += item.files.unrecognized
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
    contracts: {
      rental: match.contracts.length,
      loadable: match.contracts.filter((item) => item.loadable).length,
      withoutTenant: match.contracts.filter((item) => !item.tenant).length,
      withoutPremises: match.contracts.filter((item) => item.premises.length === 0).length,
      byStatus,
      notRental: dataset.packages.reduce((sum, item) => sum + item.skipped.notRental, 0),
      kinds: [...kinds.entries()]
        .map(([value, count]) => ({ value, count, rental: rentalSet.has(value.toLowerCase().replace(/ё/g, "е").replace(/[\s._-]/g, "")) }))
        .sort((left, right) => right.count - left.count),
      duplicateNumbers: match.duplicateNumbers.length,
      contractsWithDuplicateNumbers: match.duplicateNumbers.reduce((sum, item) => sum + item.contracts.length, 0),
      sameNumberAcrossSources: match.sameNumberAcrossSources,
    },
    tenants: match.tenants,
    contacts: match.contacts,
    agreements: match.agreements,
    documents,
    crossSourceRefs: match.crossSourceRefs,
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
  add()
  add("### Неоднозначные записи")
  add()
  add(
    summary.conflictsByType.length
      ? table(["Тип", "Всего", "С решением"], summary.conflictsByType.map((row) => [row.label, row.total, row.decided]))
      : "_нет_\n",
  )
  add("## Договоры")
  add()
  const contracts = summary.contracts
  add(`Договоров аренды: ${contracts.rental}, загрузятся: ${contracts.loadable}, без контрагента: ${contracts.withoutTenant}, без помещения: ${contracts.withoutPremises}.`)
  add(`По статусу на дату среза: действует ${contracts.byStatus.ACTIVE}, истёк ${contracts.byStatus.EXPIRED}, расторгнут ${contracts.byStatus.TERMINATED}.`)
  add(`Пропущено как не аренда: ${contracts.notRental}.`)
  if (contracts.duplicateNumbers) {
    add(
      `Повторяющихся номеров внутри одной базы: ${contracts.duplicateNumbers}, договоров с такими номерами: ${contracts.contractsWithDuplicateNumbers}. Сейчас платформа требует уникальный номер внутри источника, поэтому загрузятся не все из них.`,
    )
  }
  if (contracts.sameNumberAcrossSources) add(`Одинаковый номер в разных базах: ${contracts.sameNumberAcrossSources} (это разные договоры, на экранах рядом с номером показывается источник).`)
  add()
  if (contracts.kinds.length) {
    add("### Виды договоров в выгрузке")
    add()
    add("Переносятся только виды из списка аренды. Список задаётся ключом `--rental-kinds`.")
    add()
    add(table(["Значение «ВидДоговора»", "Строк", "Переносится"], contracts.kinds.map((row) => [row.value || "(пусто)", row.count, row.rental ? "да" : "нет"])))
  }
  add(`Дополнительных соглашений: ${summary.agreements.records}, с найденным договором: ${summary.agreements.resolved}.`)
  add()
  if (summary.documents.listed) {
    add("## Документы")
    add()
    const docs = summary.documents
    add(`В описях: ${docs.listed}, файлов найдено: ${docs.found}, нет файла: ${docs.missing}, не распознаны: ${docs.unrecognized}, повторы одного файла: ${docs.duplicates}, файлы без строки в описи: ${docs.unlisted}, с найденным договором или контрагентом: ${docs.resolved}.`)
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
      lines.push(`### ${conflict.id}: ${CONFLICT_LABELS[conflict.type]}${conflict.decision ? ` — решение: ${decisionText(conflict.decision)}` : ""}`, "")
      conflict.groups.forEach((group, index) => {
        for (const member of group) lines.push(`- группа ${index + 1}: ${member.label} (${member.details}; ${member.sourceCode}, ${member.packageId}, строка ${member.line})`)
      })
      if (conflict.decisionProblem) lines.push(`- ${conflict.decisionProblem}`)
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
    [`На листе «${DECISIONS_SHEET}» в колонке «Решение» напишите «Объединить» или «Раздельно» (достаточно в одной строке записи).`],
    ["Затем запустите проверку снова с ключом --decisions <путь к этому файлу>: решения применятся, а записи без решения останутся раздельными."],
  ]
  const overviewSheet = XLSX.utils.aoa_to_sheet(overview)
  overviewSheet["!cols"] = [{ wch: 34 }, { wch: 18 }, { wch: 20 }, { wch: 18 }, { wch: 18 }]
  XLSX.utils.book_append_sheet(workbook, overviewSheet, "Сводка")

  XLSX.utils.book_append_sheet(
    workbook,
    sheet(
      ["ID пакета", "Источник", "Код источника", "Вид данных", "Файл", "Статус", "Описание", "Строк", "Заявлено", "К переносу", "Группы", "Помечены на удаление", "Не аренда", "С ошибкой", "Ошибок", "Предупреждений", "Нет обязательных колонок", "Нераспознанные колонки"],
      dataset.packages.map((item) => [
        item.id,
        item.sourceId,
        item.sourceCode,
        item.kindLabel,
        item.path ?? item.fileName,
        STATUS_TEXT[item.status],
        item.message,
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
      [10, 9, 14, 22, 36, 18, 40, 8, 9, 10, 8, 10, 9, 9, 8, 10, 24, 40],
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
    conflict.groups.forEach((group, index) => {
      for (const member of group) {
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
          conflict.decision ? decisionText(conflict.decision) : null,
          conflict.decisionProblem,
        ])
      }
    })
  }
  XLSX.utils.book_append_sheet(
    workbook,
    sheet(
      ["ID", "Тип", "Группа", "Источник", "Пакет", "Строка", "Ключ", "Наименование", "Реквизиты", "Решение", "Примечание"],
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

  XLSX.utils.book_append_sheet(
    workbook,
    sheet(
      ["Источник", "Номер", "Ключ", "Пакет", "Строка", "Дата", "Контрагент (ключ)"],
      match.duplicateNumbers.flatMap((item) => item.contracts.map((record) => [item.sourceCode, item.number, record.key, record.packageId, record.line, record.date, record.counterpartyRef])),
      [12, 16, 38, 8, 7, 12, 38],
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
  const buffer = XLSX.write(buildWorkbook(dataset, match, summary, manifest), { type: "buffer", bookType: "xlsx" }) as Buffer
  writeFileSync(files.fullXlsx, buffer)
  writeFileSync(files.fullMarkdown, renderFullMarkdown(dataset, match, summary, manifest), "utf-8")
  writeFileSync(files.summaryMarkdown, renderSummaryMarkdown(summary, manifest), "utf-8")
  writeFileSync(files.manifest, JSON.stringify(manifest, null, 2), "utf-8")
  return files
}

// Решения Заказчика: лист «Неоднозначные» прошлого отчёта, колонки «ID» и «Решение»
export function readDecisions(bytes: Uint8Array): { decisions: Map<string, Decision>; problems: string[] } {
  const workbook = XLSX.read(Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes), { type: "buffer" })
  const worksheet = workbook.Sheets[DECISIONS_SHEET]
  const decisions = new Map<string, Decision>()
  const problems: string[] = []
  if (!worksheet) return { decisions, problems: [`В файле решений нет листа «${DECISIONS_SHEET}»`] }
  const rows = XLSX.utils.sheet_to_json<unknown[]>(worksheet, { header: 1, raw: true, defval: null })
  const header = (rows[0] ?? []).map((value) => headerKey(cellText(value as string | null)))
  const idColumn = header.indexOf("id")
  const decisionColumn = header.indexOf(headerKey("Решение"))
  if (idColumn < 0 || decisionColumn < 0) return { decisions, problems: ["В файле решений нет колонок «ID» и «Решение»"] }
  rows.slice(1).forEach((row, index) => {
    const id = cellText(row[idColumn] as string | null)
    const text = headerKey(cellText(row[decisionColumn] as string | null))
    if (!id || !text) return
    const decision: Decision | null = text.startsWith("объедин") ? "merge" : text.startsWith("раздельн") || text.startsWith("необъедин") ? "separate" : null
    if (!decision) {
      problems.push(`Строка ${index + 2}: решение «${cellText(row[decisionColumn] as string | null)}» не распознано, нужно «Объединить» или «Раздельно»`)
      return
    }
    const previous = decisions.get(id)
    if (previous && previous !== decision) problems.push(`${id}: в разных строках разные решения, принято первое`)
    else decisions.set(id, decision)
  })
  return { decisions, problems }
}
