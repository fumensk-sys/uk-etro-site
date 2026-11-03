// Сопоставление записей двух баз и связей между пакетами (docs/MIGRATION.md, разделы 3–4).
// Объединяется только однозначное: ИНН и КПП у контрагентов, наименование и адрес у зданий,
// номер в одном здании у помещений. Всё остальное — в перечень неоднозначных для Заказчика.
import { createHash } from "node:crypto"
import { type DataKind, headerKey, KIND_LABELS } from "./columns"
import type { Dataset, SkippedRecord } from "./dataset"
import { addressKey, isGuid, nameKey, premiseNumberKey } from "./normalize"
import type {
  AgreementRecord,
  BuildingRecord,
  ContactRecord,
  ContractRecord,
  CounterpartyRecord,
  DocumentRecord,
  PremiseRecord,
  RecordBase,
  SkipReason,
} from "./records"

export type Decision = "merge" | "separate"

export type ConflictType =
  | "INN_KPP_MISMATCH"
  | "NAME_ONLY"
  | "BUILDING_ADDRESS_ONLY"
  | "BUILDING_NAME_ONLY"
  | "PREMISE_NUMBER"

export const CONFLICT_LABELS: Record<ConflictType, string> = {
  INN_KPP_MISMATCH: "Контрагенты: ИНН совпал, КПП разный",
  NAME_ONLY: "Контрагенты: совпало только наименование",
  BUILDING_ADDRESS_ONLY: "Здания: адрес совпал, наименование разное",
  BUILDING_NAME_ONLY: "Здания: наименование совпало, адрес разный",
  PREMISE_NUMBER: "Помещения: один номер в одном здании",
}

export type ConflictMember = {
  node: string
  sourceCode: string
  packageId: string
  line: number
  key: string
  label: string
  details: string
}

export type Conflict = {
  id: string
  type: ConflictType
  // Каждая группа — записи, уже сопоставленные между собой; решение «объединить» сливает группы
  groups: ConflictMember[][]
  decision: Decision | null
  decisionProblem: string | null
}

export type Entity<T extends RecordBase> = {
  id: string
  members: T[]
  primary: T
  sources: string[]
  duplicateWithinSource: boolean
  differences: string[]
}

export type UnconfirmedLink = {
  kind: DataKind
  packageId: string
  line: number
  key: string
  field: string
  ref: string
  target: DataKind
  status: "missing" | "skipped" | "ambiguous"
  detail: string
  blocking: boolean
}

export type ContractMatch = {
  record: ContractRecord
  tenant: Entity<CounterpartyRecord> | null
  premises: Array<Entity<PremiseRecord>>
  loadable: boolean
  reasons: string[]
}

export type MatchResult = {
  counterparties: Array<Entity<CounterpartyRecord>>
  buildings: Array<Entity<BuildingRecord>>
  premises: Array<Entity<PremiseRecord>>
  contracts: ContractMatch[]
  contacts: { records: number; afterMerge: number; unresolved: number }
  agreements: { records: number; resolved: number }
  documents: { records: number; resolved: number }
  tenants: number
  conflicts: Conflict[]
  links: UnconfirmedLink[]
  crossSourceRefs: number
  duplicateNumbers: Array<{ sourceCode: string; number: string; contracts: ContractRecord[] }>
  sameNumberAcrossSources: number
  premiseEntityOf: Map<string, Entity<PremiseRecord>>
  counterpartyEntityOf: Map<string, Entity<CounterpartyRecord>>
  buildingEntityOf: Map<string, Entity<BuildingRecord>>
}

export function nodeOf(record: RecordBase): string {
  return `${record.sourceCode}|${record.key}`
}

function shortHash(value: string, length = 8): string {
  return createHash("sha256").update(value).digest("hex").slice(0, length).toUpperCase()
}

class Groups {
  private parent = new Map<string, string>()

  add(node: string) {
    if (!this.parent.has(node)) this.parent.set(node, node)
  }

  find(node: string): string {
    let root = node
    while (this.parent.get(root) !== root) root = this.parent.get(root) ?? root
    let current = node
    while (current !== root) {
      const next = this.parent.get(current) ?? root
      this.parent.set(current, root)
      current = next
    }
    return root
  }

  union(left: string, right: string) {
    const a = this.find(left)
    const b = this.find(right)
    if (a === b) return
    // Корень — меньшая строка: результат не зависит от порядка строк в файлах
    if (a < b) this.parent.set(b, a)
    else this.parent.set(a, b)
  }

  sets(): Map<string, string[]> {
    const result = new Map<string, string[]>()
    for (const node of this.parent.keys()) {
      const root = this.find(node)
      result.set(root, [...(result.get(root) ?? []), node])
    }
    return result
  }
}

// ---------- Ссылки между пакетами ----------

type Resolution<T> =
  | { status: "ok"; record: T; crossSource: boolean }
  | { status: "skipped"; skipped: SkippedRecord }
  | { status: "missing" }
  | { status: "ambiguous"; count: number }

const SKIP_TEXT: Record<SkipReason | "duplicate", string> = {
  group: "группа справочника",
  deleted: "запись помечена на удаление",
  notRental: "договор не аренды",
  invalid: "запись с ошибкой и не загружается",
  duplicate: "повтор ключа",
}

class RefIndex {
  private byNode = new Map<DataKind, Map<string, RecordBase>>()
  private byPackage = new Map<string, Map<string, RecordBase>>()
  private byKey = new Map<DataKind, Map<string, RecordBase[]>>()
  private skippedByNode = new Map<DataKind, Map<string, SkippedRecord>>()
  private skippedByPackage = new Map<string, Map<string, SkippedRecord>>()
  crossSource = 0

  constructor(private dataset: Dataset) {
    for (const [kind, list] of Object.entries(dataset.records) as Array<[DataKind, RecordBase[]]>) {
      const nodes = new Map<string, RecordBase>()
      const keys = new Map<string, RecordBase[]>()
      for (const record of list) {
        nodes.set(nodeOf(record), record)
        keys.set(record.key, [...(keys.get(record.key) ?? []), record])
        const inPackage = this.byPackage.get(record.packageId) ?? new Map<string, RecordBase>()
        inPackage.set(record.key, record)
        this.byPackage.set(record.packageId, inPackage)
      }
      this.byNode.set(kind, nodes)
      this.byKey.set(kind, keys)
    }
    for (const skipped of dataset.skippedRecords) {
      const nodes = this.skippedByNode.get(skipped.kind) ?? new Map<string, SkippedRecord>()
      if (!nodes.has(`${skipped.sourceCode}|${skipped.key}`)) nodes.set(`${skipped.sourceCode}|${skipped.key}`, skipped)
      this.skippedByNode.set(skipped.kind, nodes)
      const inPackage = this.skippedByPackage.get(skipped.packageId) ?? new Map<string, SkippedRecord>()
      if (!inPackage.has(skipped.key)) inPackage.set(skipped.key, skipped)
      this.skippedByPackage.set(skipped.packageId, inPackage)
    }
  }

  resolve<T extends RecordBase>(target: DataKind, from: RecordBase, field: string, ref: string): Resolution<T> {
    const scopes = this.dataset.links.get(from.packageId)?.get(field)
    if (scopes?.length) {
      const found = scopes.map((id) => this.byPackage.get(id)?.get(ref)).filter((item): item is RecordBase => Boolean(item))
      if (found.length === 1) {
        const crossSource = found[0].sourceCode !== from.sourceCode
        if (crossSource) this.crossSource += 1
        return { status: "ok", record: found[0] as T, crossSource }
      }
      if (found.length > 1) return { status: "ambiguous", count: found.length }
      for (const id of scopes) {
        const skipped = this.skippedByPackage.get(id)?.get(ref)
        if (skipped) return { status: "skipped", skipped }
      }
      return { status: "missing" }
    }
    const node = `${from.sourceCode}|${ref}`
    const own = this.byNode.get(target)?.get(node)
    if (own) return { status: "ok", record: own as T, crossSource: false }
    const ownSkipped = this.skippedByNode.get(target)?.get(node)
    if (ownSkipped) return { status: "skipped", skipped: ownSkipped }
    // GUID уникален во всех базах, поэтому его можно искать и в других источниках; код — нельзя
    if (isGuid(ref)) {
      const other = (this.byKey.get(target)?.get(ref) ?? []).filter((item) => item.sourceCode !== from.sourceCode)
      if (other.length === 1) {
        this.crossSource += 1
        return { status: "ok", record: other[0] as T, crossSource: true }
      }
      if (other.length > 1) return { status: "ambiguous", count: other.length }
      for (const skipped of this.skippedByNode.get(target)?.values() ?? []) {
        if (skipped.key === ref) return { status: "skipped", skipped }
      }
    }
    return { status: "missing" }
  }
}

// ---------- Главный источник и сборка сущностей ----------

const MAIN_FOR_WORDS: Partial<Record<DataKind, string>> = {
  counterparties: "контрагент",
  buildings: "здан",
  premises: "помещен",
  contracts: "договор",
}

function sourceRank(dataset: Dataset, kind: DataKind) {
  const word = MAIN_FOR_WORDS[kind]
  const ranks = new Map<string, number>()
  dataset.sources.forEach((source, index) => {
    const main = word && headerKey(source.mainFor).includes(word) ? 0 : 1000
    ranks.set(source.code, main + index)
  })
  return (sourceCode: string) => ranks.get(sourceCode) ?? 10000
}

function buildEntities<T extends RecordBase>(
  prefix: string,
  groups: Groups,
  byNode: Map<string, T>,
  rank: (sourceCode: string) => number,
  compare: Array<[string, (record: T) => string]>,
): { entities: Array<Entity<T>>; entityOf: Map<string, Entity<T>> } {
  const entities: Array<Entity<T>> = []
  const entityOf = new Map<string, Entity<T>>()
  for (const nodes of groups.sets().values()) {
    const members = nodes
      .map((node) => byNode.get(node))
      .filter((item): item is T => Boolean(item))
      .sort((left, right) => rank(left.sourceCode) - rank(right.sourceCode) || left.packageId.localeCompare(right.packageId) || left.line - right.line)
    if (!members.length) continue
    const sources = [...new Set(members.map((member) => member.sourceCode))]
    const differences = compare
      .filter(([, value]) => new Set(members.map(value).filter(Boolean)).size > 1)
      .map(([label]) => label)
    const entity: Entity<T> = {
      id: `${prefix}-${shortHash(nodes.slice().sort().join("\n"))}`,
      members,
      primary: members[0],
      sources,
      duplicateWithinSource: sources.length < members.length,
      differences,
    }
    entities.push(entity)
    for (const member of members) entityOf.set(nodeOf(member), entity)
  }
  entities.sort((left, right) => left.id.localeCompare(right.id))
  return { entities, entityOf }
}

function makeConflict(
  type: ConflictType,
  roots: string[],
  members: (root: string) => ConflictMember[],
  decisions: Map<string, Decision>,
): Conflict {
  const groupList = roots
    .slice()
    .sort()
    .map((root) => members(root).sort((left, right) => left.node.localeCompare(right.node)))
  const id = `${type === "PREMISE_NUMBER" ? "П" : type.startsWith("BUILDING") ? "З" : "К"}-${shortHash(
    `${type}\n${groupList.flat().map((member) => member.node).sort().join("\n")}`,
  )}`
  return { id, type, groups: groupList, decision: decisions.get(id) ?? null, decisionProblem: null }
}

function membersOf<T extends RecordBase>(
  groups: Groups,
  list: T[],
  describe: (record: T) => { label: string; details: string },
): (root: string) => ConflictMember[] {
  const byRoot = new Map<string, T[]>()
  for (const record of list) {
    const root = groups.find(nodeOf(record))
    byRoot.set(root, [...(byRoot.get(root) ?? []), record])
  }
  return (root) =>
    (byRoot.get(root) ?? []).map((record) => ({
      node: nodeOf(record),
      sourceCode: record.sourceCode,
      packageId: record.packageId,
      line: record.line,
      key: record.key,
      ...describe(record),
    }))
}

function applyDecisions(conflicts: Conflict[], groups: Groups, guard?: (conflict: Conflict) => string | null) {
  for (const conflict of conflicts) {
    if (conflict.decision !== "merge") continue
    const problem = guard?.(conflict) ?? null
    if (problem) {
      conflict.decisionProblem = problem
      continue
    }
    const nodes = conflict.groups.flat().map((member) => member.node)
    for (const node of nodes.slice(1)) groups.union(nodes[0], node)
  }
}

// ---------- Контрагенты ----------

function exactCounterpartyKey(record: CounterpartyRecord): string | null {
  if (!record.innValid || !record.inn) return null
  if (record.inn.length === 12) return `inn:${record.inn}`
  if (record.kppValid && record.kpp) return `inn:${record.inn}:kpp:${record.kpp}`
  return null
}

function matchCounterparties(dataset: Dataset, decisions: Map<string, Decision>, conflicts: Conflict[]) {
  const list = dataset.records.counterparties
  const groups = new Groups()
  const byNode = new Map<string, CounterpartyRecord>()
  for (const record of list) {
    groups.add(nodeOf(record))
    byNode.set(nodeOf(record), record)
  }
  const exact = new Map<string, string>()
  for (const record of list) {
    const key = exactCounterpartyKey(record)
    if (!key) continue
    const first = exact.get(key)
    if (first) groups.union(first, nodeOf(record))
    else exact.set(key, nodeOf(record))
  }

  const describe = (record: CounterpartyRecord) => ({
    label: record.name,
    details: [record.inn ? `ИНН ${record.inn}` : "без ИНН", record.kpp ? `КПП ${record.kpp}` : "", record.legalAddress]
      .filter(Boolean)
      .join(", "),
  })
  const members = membersOf(groups, list, describe)
  const found: Conflict[] = []

  const byInn = new Map<string, Set<string>>()
  for (const record of list) {
    if (!record.innValid || record.inn?.length !== 10) continue
    const roots = byInn.get(record.inn) ?? new Set<string>()
    roots.add(groups.find(nodeOf(record)))
    byInn.set(record.inn, roots)
  }
  for (const roots of byInn.values()) {
    if (roots.size > 1) found.push(makeConflict("INN_KPP_MISMATCH", [...roots], members, decisions))
  }

  const byName = new Map<string, Set<string>>()
  const withoutInn = new Set<string>()
  for (const record of list) {
    const key = nameKey(record.name)
    if (key.length < 3) continue
    const root = groups.find(nodeOf(record))
    const roots = byName.get(key) ?? new Set<string>()
    roots.add(root)
    byName.set(key, roots)
    if (!record.innValid) withoutInn.add(root)
  }
  for (const roots of byName.values()) {
    if (roots.size > 1 && [...roots].some((root) => withoutInn.has(root))) {
      found.push(makeConflict("NAME_ONLY", [...roots], members, decisions))
    }
  }

  applyDecisions(found, groups, (conflict) => {
    const inns = new Set(
      conflict.groups
        .flat()
        .map((member) => byNode.get(member.node))
        .filter((record): record is CounterpartyRecord => Boolean(record?.innValid))
        .map((record) => record.inn),
    )
    return inns.size > 1 ? "Решение не применено: в группе разные ИНН" : null
  })
  conflicts.push(...found)

  return buildEntities("К", groups, byNode, sourceRank(dataset, "counterparties"), [
    ["Наименование", (record) => nameKey(record.name)],
    ["КПП", (record) => record.kpp ?? ""],
    ["ОГРН", (record) => record.ogrn ?? ""],
    ["Юридический адрес", (record) => addressKey(record.legalAddress)],
  ])
}

// ---------- Здания и помещения ----------

function matchBuildings(dataset: Dataset, decisions: Map<string, Decision>, conflicts: Conflict[]) {
  const list = dataset.records.buildings
  const groups = new Groups()
  const byNode = new Map<string, BuildingRecord>()
  for (const record of list) {
    groups.add(nodeOf(record))
    byNode.set(nodeOf(record), record)
  }
  const exact = new Map<string, string>()
  for (const record of list) {
    const address = addressKey(record.address)
    const name = nameKey(record.name)
    if (!address || !name) continue
    const key = `${name}|${address}`
    const first = exact.get(key)
    if (first) groups.union(first, nodeOf(record))
    else exact.set(key, nodeOf(record))
  }
  const members = membersOf(groups, list, (record) => ({ label: record.name, details: record.address || "без адреса" }))
  const found: Conflict[] = []
  const collect = (type: ConflictType, value: (record: BuildingRecord) => string) => {
    const roots = new Map<string, Set<string>>()
    const sources = new Map<string, Set<string>>()
    for (const record of list) {
      const key = value(record)
      if (!key) continue
      roots.set(key, (roots.get(key) ?? new Set<string>()).add(groups.find(nodeOf(record))))
      sources.set(key, (sources.get(key) ?? new Set<string>()).add(record.sourceCode))
    }
    for (const [key, set] of roots) {
      // Внутри одной базы несколько корпусов по одному адресу — норма, сравниваем только разные базы
      if (set.size > 1 && (sources.get(key)?.size ?? 0) > 1) found.push(makeConflict(type, [...set], members, decisions))
    }
  }
  collect("BUILDING_ADDRESS_ONLY", (record) => addressKey(record.address))
  collect("BUILDING_NAME_ONLY", (record) => nameKey(record.name))
  applyDecisions(found, groups)
  conflicts.push(...found)
  return buildEntities("З", groups, byNode, sourceRank(dataset, "buildings"), [
    ["Адрес", (record) => addressKey(record.address)],
    ["Общая площадь", (record) => (record.totalArea === null ? "" : String(record.totalArea))],
  ])
}

function matchPremises(
  dataset: Dataset,
  index: RefIndex,
  buildingOf: Map<string, Entity<BuildingRecord>>,
  decisions: Map<string, Decision>,
  conflicts: Conflict[],
  links: UnconfirmedLink[],
) {
  const groups = new Groups()
  const byNode = new Map<string, PremiseRecord>()
  const placed: Array<{ record: PremiseRecord; building: Entity<BuildingRecord> }> = []
  for (const record of dataset.records.premises) {
    const resolved = index.resolve<BuildingRecord>("buildings", record, "buildingRef", record.buildingRef)
    const link = linkProblem("premises", record, "buildingRef", "Здание", record.buildingRef, "buildings", resolved, true)
    if (link) {
      links.push(link)
      continue
    }
    if (resolved.status !== "ok") continue
    const building = buildingOf.get(nodeOf(resolved.record))
    if (!building) continue
    groups.add(nodeOf(record))
    byNode.set(nodeOf(record), record)
    placed.push({ record, building })
  }
  const byNumber = new Map<string, PremiseRecord[]>()
  for (const { record, building } of placed) {
    const key = `${building.id}|${premiseNumberKey(record.number)}`
    byNumber.set(key, [...(byNumber.get(key) ?? []), record])
  }
  const premiseList = placed.map((item) => item.record)
  const found: Conflict[] = []
  for (const records of byNumber.values()) {
    if (records.length < 2) continue
    const sources = records.map((record) => record.sourceCode)
    if (new Set(sources).size === sources.length) {
      for (const record of records.slice(1)) groups.union(nodeOf(records[0]), nodeOf(record))
    }
  }
  const members = membersOf(groups, premiseList, (record) => ({
    label: `№ ${record.number}`,
    details: `этаж ${record.floor}, ${record.area} м²`,
  }))
  for (const records of byNumber.values()) {
    const sources = records.map((record) => record.sourceCode)
    if (records.length > 1 && new Set(sources).size !== sources.length) {
      const roots = [...new Set(records.map((record) => groups.find(nodeOf(record))))]
      found.push(makeConflict("PREMISE_NUMBER", roots, members, decisions))
    }
  }
  applyDecisions(found, groups)
  conflicts.push(...found)
  return buildEntities("П", groups, byNode, sourceRank(dataset, "premises"), [
    ["Площадь", (record) => String(record.area)],
    ["Этаж", (record) => String(record.floor)],
  ])
}

// ---------- Замечания по ссылкам ----------

function linkProblem<T extends RecordBase>(
  kind: DataKind,
  record: RecordBase,
  field: string,
  fieldLabel: string,
  ref: string,
  target: DataKind,
  resolved: Resolution<T>,
  blocking: boolean,
): UnconfirmedLink | null {
  if (resolved.status === "ok") return null
  const detail =
    resolved.status === "skipped"
      ? `${SKIP_TEXT[resolved.skipped.reason]} (${resolved.skipped.packageId}, строка ${resolved.skipped.line})`
      : resolved.status === "ambiguous"
        ? `найдено ${resolved.count} записей с таким ключом`
        : `в пакетах «${KIND_LABELS[target]}» нет записи с таким ключом`
  return {
    kind,
    packageId: record.packageId,
    line: record.line,
    key: record.key,
    field: fieldLabel,
    ref,
    target,
    status: resolved.status,
    detail,
    blocking,
  }
}

// ---------- Всё вместе ----------

export function matchDataset(dataset: Dataset, decisions: Map<string, Decision> = new Map()): MatchResult {
  const conflicts: Conflict[] = []
  const links: UnconfirmedLink[] = []
  const index = new RefIndex(dataset)

  const counterparties = matchCounterparties(dataset, decisions, conflicts)
  const buildings = matchBuildings(dataset, decisions, conflicts)
  const premises = matchPremises(dataset, index, buildings.entityOf, decisions, conflicts, links)

  // Контакты: только внутри сопоставленного контрагента; повтор — по e-mail или ФИО
  const contactKeys = new Map<string, Set<string>>()
  let contactsUnresolved = 0
  let contactsAfterMerge = 0
  for (const record of dataset.records.contacts as ContactRecord[]) {
    const resolved = index.resolve<CounterpartyRecord>("counterparties", record, "counterpartyRef", record.counterpartyRef)
    const link = linkProblem("contacts", record, "counterpartyRef", "Контрагент", record.counterpartyRef, "counterparties", resolved, true)
    if (link) {
      links.push(link)
      contactsUnresolved += 1
      continue
    }
    if (resolved.status !== "ok") continue
    const entity = counterparties.entityOf.get(nodeOf(resolved.record))
    if (!entity) continue
    const seen = contactKeys.get(entity.id) ?? new Set<string>()
    const keys = [...record.emails.map((email) => `e:${email}`), `n:${nameKey(record.fullName)}`]
    if (!keys.some((key) => seen.has(key))) contactsAfterMerge += 1
    for (const key of keys) seen.add(key)
    contactKeys.set(entity.id, seen)
  }

  // Помещения договоров: колонка «Помещения» и пакет «Помещения по договорам»
  const extraPremises = new Map<string, Array<{ ref: string; from: RecordBase }>>()
  for (const row of dataset.records.contractPremises) {
    const contract = index.resolve<ContractRecord>("contracts", row, "contractRef", row.contractRef)
    const link = linkProblem("contractPremises", row, "contractRef", "Договор", row.contractRef, "contracts", contract, true)
    if (link) {
      links.push(link)
      continue
    }
    if (contract.status !== "ok") continue
    const node = nodeOf(contract.record)
    extraPremises.set(node, [...(extraPremises.get(node) ?? []), { ref: row.premiseRef, from: row }])
  }

  const contracts: ContractMatch[] = []
  for (const record of dataset.records.contracts) {
    const reasons: string[] = []
    const tenantRef = index.resolve<CounterpartyRecord>("counterparties", record, "counterpartyRef", record.counterpartyRef)
    const tenantLink = linkProblem("contracts", record, "counterpartyRef", "Контрагент", record.counterpartyRef, "counterparties", tenantRef, true)
    if (tenantLink) {
      links.push(tenantLink)
      reasons.push("нет контрагента")
    }
    const tenant = tenantRef.status === "ok" ? counterparties.entityOf.get(nodeOf(tenantRef.record)) ?? null : null
    const premiseEntities = new Map<string, Entity<PremiseRecord>>()
    const refs = [
      ...record.premisesRefs.map((ref) => ({ ref, from: record as RecordBase, field: "premisesRefs" })),
      ...(extraPremises.get(nodeOf(record)) ?? []).map((item) => ({ ...item, field: "premiseRef" })),
    ]
    const problems: UnconfirmedLink[] = []
    for (const { ref, from, field } of refs) {
      const resolved = index.resolve<PremiseRecord>("premises", from, field, ref)
      const link = linkProblem(from === record ? "contracts" : "contractPremises", from, field, "Помещение", ref, "premises", resolved, false)
      if (link) {
        problems.push(link)
        continue
      }
      if (resolved.status !== "ok") continue
      const entity = premises.entityOf.get(nodeOf(resolved.record))
      if (entity) premiseEntities.set(entity.id, entity)
      else
        problems.push({
          kind: "contracts",
          packageId: from.packageId,
          line: from.line,
          key: from.key,
          field: "Помещение",
          ref,
          target: "premises",
          status: "skipped",
          detail: "помещение не загружается: не найдено его здание",
          blocking: false,
        })
    }
    if (premiseEntities.size === 0) {
      reasons.push(refs.length ? "ни одно помещение не найдено" : "не указаны помещения")
      for (const problem of problems) problem.blocking = true
    }
    links.push(...problems)
    contracts.push({ record, tenant, premises: [...premiseEntities.values()], loadable: reasons.length === 0, reasons })
  }

  const tenantIds = new Set(contracts.filter((item) => item.loadable && item.tenant).map((item) => item.tenant!.id))

  // Номера договоров: внутри одной базы повтор мешает уникальности (source, contractNumber)
  const numbers = new Map<string, ContractRecord[]>()
  for (const record of dataset.records.contracts) {
    const key = `${record.sourceCode}|${record.number}`
    numbers.set(key, [...(numbers.get(key) ?? []), record])
  }
  const duplicateNumbers = [...numbers.values()]
    .filter((list) => list.length > 1)
    .map((list) => ({ sourceCode: list[0].sourceCode, number: list[0].number, contracts: list }))
  const sourcesByNumber = new Map<string, Set<string>>()
  for (const record of dataset.records.contracts) {
    sourcesByNumber.set(record.number, (sourcesByNumber.get(record.number) ?? new Set<string>()).add(record.sourceCode))
  }
  const sameNumberAcrossSources = [...sourcesByNumber.values()].filter((set) => set.size > 1).length

  let agreementsResolved = 0
  for (const record of dataset.records.agreements as AgreementRecord[]) {
    const resolved = index.resolve<ContractRecord>("contracts", record, "contractRef", record.contractRef)
    const link = linkProblem("agreements", record, "contractRef", "Договор", record.contractRef, "contracts", resolved, true)
    if (link) links.push(link)
    else agreementsResolved += 1
  }

  let documentsResolved = 0
  for (const record of dataset.records.documents as DocumentRecord[]) {
    const candidates: Array<[string, string, string | null, DataKind]> = [
      ["contractRef", "Договор", record.contractRef, "contracts"],
      ["agreementRef", "ДопСоглашение", record.agreementRef, "agreements"],
      ["counterpartyRef", "Контрагент", record.counterpartyRef, "counterparties"],
    ]
    const problems: UnconfirmedLink[] = []
    let ok = false
    for (const [field, label, ref, target] of candidates) {
      if (!ref) continue
      const resolved = index.resolve(target, record, field, ref)
      const link = linkProblem("documents", record, field, label, ref, target, resolved, false)
      if (link) problems.push(link)
      else ok = true
    }
    if (!ok) for (const problem of problems) problem.blocking = true
    links.push(...problems)
    if (ok) documentsResolved += 1
  }

  return {
    counterparties: counterparties.entities,
    buildings: buildings.entities,
    premises: premises.entities,
    contracts,
    contacts: { records: dataset.records.contacts.length, afterMerge: contactsAfterMerge, unresolved: contactsUnresolved },
    agreements: { records: dataset.records.agreements.length, resolved: agreementsResolved },
    documents: { records: dataset.records.documents.length, resolved: documentsResolved },
    tenants: tenantIds.size,
    conflicts,
    links,
    crossSourceRefs: index.crossSource,
    duplicateNumbers,
    sameNumberAcrossSources,
    premiseEntityOf: premises.entityOf,
    counterpartyEntityOf: counterparties.entityOf,
    buildingEntityOf: buildings.entityOf,
  }
}
