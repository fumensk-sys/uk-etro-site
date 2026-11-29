// Строки файла → нормализованные записи по видам данных, с замечаниями к каждой строке.
import { createHash } from "node:crypto"
import { type ColumnMap, type DataKind, FIELDS } from "./columns"
import {
  type CellValue,
  cellText,
  cleanText,
  nameKey,
  normalizeEmails,
  normalizeInn,
  normalizeKey,
  normalizeKeyList,
  normalizeKpp,
  normalizeOgrn,
  normalizePhones,
  parseBoolean,
  parseDate,
  parseNumber,
} from "./normalize"

export type IssueLevel = "error" | "warning"

export type Issue = {
  level: IssueLevel
  packageId: string
  line: number | null
  field?: string
  code: string
  message: string
}

export type RecordBase = {
  packageId: string
  sourceId: string
  sourceCode: string
  line: number
  // Ключ записи внутри источника: GUID, код или естественный ключ (docs/MIGRATION.md, раздел 3)
  key: string
  keyKind: "externalId" | "code" | "natural"
  deleted: boolean
  // Отпечаток нормализованных полей: по нему повторная загрузка отличает «без изменений» от «обновлено»
  hash: string
}

export type CounterpartyKind = "LEGAL" | "IP" | "PERSON"

export type CounterpartyRecord = RecordBase & {
  code: string | null
  name: string
  fullName: string
  kind: CounterpartyKind | null
  inn: string | null
  innValid: boolean
  kpp: string | null
  kppValid: boolean
  ogrn: string | null
  legalAddress: string
  postalAddress: string
  phones: string[]
  emails: string[]
  comment: string
}

export type ContactRecord = RecordBase & {
  counterpartyRef: string
  fullName: string
  position: string
  phones: string[]
  emails: string[]
}

export type BuildingRecord = RecordBase & {
  name: string
  address: string
  totalArea: number | null
  floors: number | null
}

export type PremiseRecord = RecordBase & {
  buildingRef: string
  number: string
  floor: number
  area: number
  title: string
  purpose: string
  occupied: boolean | null
  vacateDate: string | null
  monthlyRate: number | null
  // Что не заполнено в выгрузке (AREA/FLOOR/BUILDING): такое помещение грузится только скрытым черновиком
  incomplete: string[]
  // Пакет, из которого восстановлена площадь (например P-210), иначе null
  areaSource: string | null
}

export type ContractStatus = "ACTIVE" | "EXPIRED" | "TERMINATED"

export type ContractRecord = RecordBase & {
  number: string
  date: string
  organization: string
  counterpartyRef: string
  contractKind: string
  rental: boolean
  premisesRefs: string[]
  startDate: string | null
  endDate: string | null
  terminationDate: string | null
  status: ContractStatus
  monthlyAmount: number | null
  currency: string
  title: string
}

export type ContractPremiseRecord = RecordBase & {
  contractRef: string
  premiseRef: string
  area: number | null
  monthlyRate: number | null
  startDate: string | null
  endDate: string | null
}

export type AgreementRecord = RecordBase & {
  contractRef: string
  number: string
  date: string
  summary: string
  startDate: string | null
  newEndDate: string | null
  newMonthlyAmount: number | null
}

export type DocumentRecord = RecordBase & {
  fileName: string
  docKind: string
  number: string
  date: string | null
  contractRef: string | null
  agreementRef: string | null
  counterpartyRef: string | null
  comment: string
}

export type RecordsByKind = {
  counterparties: CounterpartyRecord[]
  contacts: ContactRecord[]
  buildings: BuildingRecord[]
  premises: PremiseRecord[]
  contracts: ContractRecord[]
  contractPremises: ContractPremiseRecord[]
  agreements: AgreementRecord[]
  documents: DocumentRecord[]
}

export type SkipReason = "group" | "deleted" | "notRental" | "invalid"

export type ParseContext = {
  kind: DataKind
  packageId: string
  sourceId: string
  sourceCode: string
  columns: ColumnMap
  // Колонка «Идентификатор записи» реестра говорит, что ключ — код, а не GUID
  keyIsCode: boolean
  snapshotDate: string
  rentalKinds: Set<string>
  allowIncompletePremises?: boolean
  // GUID/код помещения → последняя ненулевая площадь из пакета ставок
  areaFallback?: Map<string, { area: number; packageId: string }>
}

export const SERVICE_BUILDING_REF = "__unresolved_building__"
export const SERVICE_BUILDING_NAME = "Корпус требует уточнения (1С)"

export type SkippedKey = { key: string; reason: SkipReason; line: number }

export type ParseResult = {
  records: RecordBase[]
  issues: Issue[]
  skipped: Record<SkipReason, number>
  // Ключи пропущенных записей: ссылка на них в отчёте — «на пропущенную запись», а не «не найдена»
  skippedKeys: SkippedKey[]
  // Только для договоров: значение «ВидДоговора» → число строк
  contractKinds: Record<string, number>
}

export const DEFAULT_RENTAL_KINDS = ["аренда", "договораренды", "арендапомещений", "субаренда"]

export function rentalKindKey(value: string): string {
  return value.toLowerCase().replace(/ё/g, "е").replace(/[\s._\-]/g, "")
}

function hashOf(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 32)
}

const KIND_WORDS: Array<[RegExp, CounterpartyKind]> = [
  [/^(юрлицо|юридическоелицо|организация|юл)$/, "LEGAL"],
  [/^(ип|индивидуальныйпредприниматель)$/, "IP"],
  [/^(физлицо|физическоелицо|фл|частноелицо)$/, "PERSON"],
]

function counterpartyKind(raw: string, inn: string | null, ogrn: string | null, name: string): CounterpartyKind | null {
  const key = rentalKindKey(raw)
  let kind: CounterpartyKind | null = null
  for (const [pattern, value] of KIND_WORDS) if (pattern.test(key)) kind = value
  if (!kind) {
    if (inn?.length === 10) kind = "LEGAL"
    else if (inn?.length === 12) kind = ogrn?.length === 15 || /^ип\s/i.test(name) ? "IP" : "PERSON"
  }
  if (kind === "PERSON" && (ogrn?.length === 15 || /^ип\s/i.test(name))) kind = "IP"
  return kind
}

const STATUS_WORDS: Array<[RegExp, ContractStatus]> = [
  [/^(действует|действующий|активен|активный|открыт)$/, "ACTIVE"],
  [/^(завершен|истек|закрыт|исполнен|недействует|окончен)$/, "EXPIRED"],
  [/^(расторгнут|прекращен)$/, "TERMINATED"],
]

function contractStatus(raw: string, endDate: string | null, terminationDate: string | null, snapshot: string): ContractStatus {
  const key = rentalKindKey(raw)
  for (const [pattern, value] of STATUS_WORDS) if (pattern.test(key)) return value
  if (terminationDate && terminationDate <= snapshot) return "TERMINATED"
  if (endDate && endDate < snapshot) return "EXPIRED"
  return "ACTIVE"
}

function currencyCode(raw: string): string {
  const code = raw.toUpperCase().replace(/[.\s]/g, "")
  return !code || /^(РУБ|РУБЛЬ|РУБЛИ|RUB|RUR|643)$/.test(code) ? "RUB" : code
}

export function parseRows(context: ParseContext, rows: CellValue[][], lineNumbers: number[]): ParseResult {
  const issues: Issue[] = []
  const records: RecordBase[] = []
  const skipped: Record<SkipReason, number> = { group: 0, deleted: 0, notRental: 0, invalid: 0 }
  const skippedKeys: SkippedKey[] = []
  const contractKinds: Record<string, number> = {}
  const fieldIndex = context.columns.fields

  rows.forEach((row, rowIndex) => {
    const line = lineNumbers[rowIndex] ?? rowIndex + 2
    const rowIssues: Issue[] = []
    const raw = (key: string): CellValue => {
      const index = fieldIndex.get(key)
      return index === undefined ? null : row[index] ?? null
    }
    const text = (key: string) => cleanText(raw(key))
    const issue = (level: IssueLevel, code: string, message: string, field?: string) =>
      rowIssues.push({ level, packageId: context.packageId, line, field, code, message })
    const date = (key: string) => {
      const parsed = parseDate(raw(key))
      if (parsed.problem) issue("warning", "BAD_DATE", parsed.problem, key)
      return parsed.value
    }
    const number = (key: string) => {
      const parsed = parseNumber(raw(key))
      if (parsed.problem) issue("warning", "BAD_NUMBER", parsed.problem, key)
      return parsed.value
    }
    const flag = (key: string) => {
      const parsed = parseBoolean(raw(key))
      if (parsed.problem) issue("warning", "BAD_FLAG", parsed.problem, key)
      return parsed.value
    }
    const emails = (key: string) => {
      const parsed = normalizeEmails(raw(key))
      if (parsed.invalid.length) issue("warning", "BAD_EMAIL", `Не e-mail: ${parsed.invalid.join(", ")}`, key)
      return parsed.values
    }
    const phones = (key: string) => {
      const parsed = normalizePhones(raw(key))
      if (parsed.invalid.length) issue("warning", "BAD_PHONE", `Не телефон: ${parsed.invalid.join(", ")}`, key)
      return parsed.values
    }
    const ref = (key: string) => normalizeKey(raw(key))

    if (flag("isGroup")) {
      skipped.group += 1
      return
    }
    const deleted = flag("deleted") === true

    // Ключ записи
    const guid = normalizeKey(raw("externalId"))
    const code = normalizeKey(raw("code"))
    let key: string | null = context.keyIsCode ? code ?? guid : guid ?? code
    let keyKind: RecordBase["keyKind"] = key === null ? "natural" : key === guid ? "externalId" : "code"

    const base = (naturalKey: string | null): RecordBase | null => {
      if (!key && naturalKey) {
        key = naturalKey
        keyKind = "natural"
      }
      if (!key) {
        issue("error", "NO_KEY", "Нет ключа записи: ни «Ссылка», ни «Код», ни естественного ключа")
        return null
      }
      return {
        packageId: context.packageId,
        sourceId: context.sourceId,
        sourceCode: context.sourceCode,
        line,
        key,
        keyKind,
        deleted,
        hash: "",
      }
    }

    let record: RecordBase | null = null
    switch (context.kind) {
      case "counterparties": {
        const name = text("name")
        const fullName = text("fullName") || name
        const inn = normalizeInn(raw("inn"))
        const kpp = normalizeKpp(raw("kpp"))
        const ogrn = normalizeOgrn(raw("ogrn"))
        if (inn.problem) issue("warning", "BAD_INN", inn.problem, "inn")
        if (kpp.problem) issue("warning", "BAD_KPP", kpp.problem, "kpp")
        if (ogrn.problem) issue("warning", "BAD_OGRN", ogrn.problem, "ogrn")
        if (!name) issue("error", "NO_NAME", "Нет наименования", "name")
        const kind = counterpartyKind(text("kind"), inn.value, ogrn.value, name)
        if (kind === "LEGAL" && inn.valid && !kpp.value) issue("warning", "NO_KPP", "У организации нет КПП", "kpp")
        const natural = inn.valid ? `inn:${inn.value}:${kpp.valid ? kpp.value : ""}` : null
        const head = name ? base(natural) : null
        if (head) {
          const item: CounterpartyRecord = {
            ...head,
            code,
            name,
            fullName,
            kind,
            inn: inn.value,
            innValid: inn.valid,
            kpp: kpp.value,
            kppValid: kpp.valid,
            ogrn: ogrn.valid ? ogrn.value : null,
            legalAddress: text("legalAddress"),
            postalAddress: text("postalAddress"),
            phones: phones("phones"),
            emails: emails("emails"),
            comment: text("comment"),
          }
          record = item
        }
        break
      }
      case "contacts": {
        const counterpartyRef = ref("counterpartyRef")
        const fullName =
          text("fullName") || [text("lastName"), text("firstName"), text("middleName")].filter(Boolean).join(" ")
        if (!counterpartyRef) issue("error", "NO_REF", "Не указан контрагент", "counterpartyRef")
        if (!fullName) issue("error", "NO_NAME", "Нет ФИО", "fullName")
        const head = counterpartyRef && fullName ? base(`cp:${counterpartyRef}:fio:${nameKey(fullName)}`) : null
        if (head && counterpartyRef) {
          const item: ContactRecord = {
            ...head,
            counterpartyRef,
            fullName,
            position: text("position"),
            phones: phones("phones"),
            emails: emails("emails"),
          }
          record = item
        }
        break
      }
      case "buildings": {
        const name = text("name")
        if (!name) issue("error", "NO_NAME", "Нет наименования здания", "name")
        const head = name ? base(`name:${nameKey(name)}`) : null
        if (head) {
          const floors = number("floors")
          const item: BuildingRecord = {
            ...head,
            name,
            address: text("address"),
            totalArea: number("totalArea"),
            floors: floors === null ? null : Math.round(floors),
          }
          record = item
        }
        break
      }
      case "premises": {
        const allow = context.allowIncompletePremises === true
        const rawBuilding = ref("buildingRef")
        const numberValue = text("number")
        const rawFloor = number("floor")
        let rawArea = number("area")
        let areaSource: string | null = null
        if (rawArea === null || rawArea <= 0) {
          const fallback = [guid, code].map((candidate) => (candidate ? context.areaFallback?.get(candidate) : undefined)).find(Boolean)
          if (fallback) {
            rawArea = fallback.area
            areaSource = fallback.packageId
            issue("warning", "AREA_RECOVERED", `Площадь восстановлена из пакета ${fallback.packageId} (последняя ненулевая)`, "area")
          }
        }
        const incomplete: string[] = []
        if (!rawBuilding) incomplete.push("BUILDING")
        if (rawFloor === null) incomplete.push("FLOOR")
        if (rawArea === null || rawArea <= 0) incomplete.push("AREA")
        const level: IssueLevel = allow ? "warning" : "error"
        const suffix = allow ? ": помещение загрузится скрытым черновиком" : ""
        if (!rawBuilding) issue(level, allow ? "INCOMPLETE_BUILDING" : "NO_REF", `Не указано здание${suffix}`, "buildingRef")
        if (!numberValue) issue("error", "NO_NUMBER", "Нет номера помещения", "number")
        if (rawFloor === null) issue(level, allow ? "INCOMPLETE_FLOOR" : "NO_FLOOR", `Нет этажа${suffix}`, "floor")
        if (rawArea === null || rawArea <= 0) issue(level, allow ? "INCOMPLETE_AREA" : "NO_AREA", `Нет площади или она не больше нуля${suffix}`, "area")
        const valid = numberValue && (allow || incomplete.length === 0)
        const buildingRef = rawBuilding ?? SERVICE_BUILDING_REF
        const floor = rawFloor ?? 0
        const area = rawArea !== null && rawArea > 0 ? rawArea : 0
        const head = valid ? base(`bld:${buildingRef}:num:${numberValue.toLowerCase()}`) : null
        if (head && valid) {
          const item: PremiseRecord = {
            ...head,
            buildingRef,
            number: numberValue,
            floor: Math.round(floor),
            area,
            incomplete,
            areaSource,
            title: text("title"),
            purpose: text("purpose"),
            occupied: flag("occupied"),
            vacateDate: date("vacateDate"),
            monthlyRate: number("monthlyRate"),
          }
          record = item
        }
        break
      }
      case "contracts": {
        const kindText = text("contractKind")
        const hasKindColumn = fieldIndex.has("contractKind")
        if (hasKindColumn) contractKinds[kindText] = (contractKinds[kindText] ?? 0) + 1
        const rental = hasKindColumn ? context.rentalKinds.has(rentalKindKey(kindText)) : true
        // Неарендные строки отсеиваем до проверки обязательных полей: у них часто нет даты и номера
        if (!rental) {
          skipped.notRental += 1
          if (key) skippedKeys.push({ key, reason: "notRental", line })
          return
        }
        const numberValue = text("number")
        const contractDate = date("date")
        const counterpartyRef = ref("counterpartyRef")
        if (!numberValue) issue("error", "NO_NUMBER", "Нет номера договора", "number")
        if (!contractDate) issue("error", "NO_DATE", "Нет даты договора", "date")
        if (!counterpartyRef) issue("error", "NO_REF", "Не указан контрагент", "counterpartyRef")
        const startDate = date("startDate") ?? contractDate
        const endDate = date("endDate")
        const terminationDate = date("terminationDate")
        const valid = numberValue && contractDate && counterpartyRef
        const head = valid ? base(`num:${numberValue}`) : null
        if (head && contractDate && counterpartyRef) {
          const item: ContractRecord = {
            ...head,
            number: numberValue,
            date: contractDate,
            organization: text("organization"),
            counterpartyRef,
            contractKind: kindText,
            rental,
            premisesRefs: normalizeKeyList(raw("premisesRefs")),
            startDate,
            endDate,
            terminationDate,
            status: contractStatus(text("status"), endDate, terminationDate, context.snapshotDate),
            monthlyAmount: number("monthlyAmount"),
            currency: currencyCode(text("currency")),
            title: text("title"),
          }
          record = item
        }
        break
      }
      case "contractPremises": {
        const contractRef = ref("contractRef")
        const premiseRef = ref("premiseRef")
        if (!contractRef) issue("error", "NO_REF", "Не указан договор", "contractRef")
        if (!premiseRef) issue("error", "NO_REF", "Не указано помещение", "premiseRef")
        if (contractRef && premiseRef) {
          key = `${contractRef}|${premiseRef}`
          keyKind = "natural"
          const head = base(null)
          if (head) {
            const item: ContractPremiseRecord = {
              ...head,
              contractRef,
              premiseRef,
              area: number("area"),
              monthlyRate: number("monthlyRate"),
              startDate: date("startDate"),
              endDate: date("endDate"),
            }
            record = item
          }
        }
        break
      }
      case "agreements": {
        const contractRef = ref("contractRef")
        const numberValue = text("number")
        const agreementDate = date("date")
        if (!contractRef) issue("error", "NO_REF", "Не указан договор", "contractRef")
        if (!numberValue) issue("error", "NO_NUMBER", "Нет номера соглашения", "number")
        if (!agreementDate) issue("error", "NO_DATE", "Нет даты соглашения", "date")
        const head = contractRef && numberValue && agreementDate ? base(`ctr:${contractRef}:num:${numberValue}`) : null
        if (head && contractRef && agreementDate) {
          const item: AgreementRecord = {
            ...head,
            contractRef,
            number: numberValue,
            date: agreementDate,
            summary: text("summary"),
            startDate: date("startDate"),
            newEndDate: date("newEndDate"),
            newMonthlyAmount: number("newMonthlyAmount"),
          }
          record = item
        }
        break
      }
      case "documents": {
        const fileName = cellText(raw("fileName")).replace(/\\/g, "/")
        const docKind = text("docKind")
        const contractRef = ref("contractRef")
        const agreementRef = ref("agreementRef")
        const counterpartyRef = ref("counterpartyRef")
        if (!fileName) issue("error", "NO_FILE", "Нет имени файла", "fileName")
        if (!contractRef && !agreementRef && !counterpartyRef) {
          issue("error", "NO_REF", "Не указано, к чему относится документ", "contractRef")
        }
        if (fileName) {
          key = `file:${fileName.toLowerCase()}`
          keyKind = "natural"
          const head = base(null)
          if (head) {
            const item: DocumentRecord = {
              ...head,
              fileName,
              docKind,
              number: text("number"),
              date: date("date"),
              contractRef,
              agreementRef,
              counterpartyRef,
              comment: text("comment"),
            }
            record = item
          }
        }
        break
      }
    }

    issues.push(...rowIssues)
    if (!record) {
      skipped.invalid += 1
      if (key) skippedKeys.push({ key, reason: "invalid", line })
      return
    }
    // Помеченные на удаление помещения при черновом режиме остаются: на них могут ссылаться договоры (лишние отсеет загрузчик)
    if (deleted && !(context.kind === "premises" && context.allowIncompletePremises)) {
      skipped.deleted += 1
      skippedKeys.push({ key: record.key, reason: "deleted", line })
      return
    }
    if (context.kind === "contracts" && !(record as ContractRecord).rental) {
      skipped.notRental += 1
      skippedKeys.push({ key: record.key, reason: "notRental", line })
      return
    }
    const { hash: _ignored, line: _line, packageId: _package, ...content } = record
    record.hash = hashOf(content)
    records.push(record)
  })

  return { records, issues, skipped, skippedKeys, contractKinds }
}

export function emptyRecords(): RecordsByKind {
  return {
    counterparties: [],
    contacts: [],
    buildings: [],
    premises: [],
    contracts: [],
    contractPremises: [],
    agreements: [],
    documents: [],
  }
}

export function requiredFieldLabels(kind: DataKind): string[] {
  return FIELDS[kind].filter((def) => def.required).map((def) => def.label)
}
