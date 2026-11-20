// Сопоставление записей двух баз и связей между пакетами (docs/MIGRATION.md, разделы 3–4).
// Объединяется только однозначное: ИНН и КПП у контрагентов, наименование и адрес у зданий,
// номер в одном здании у помещений. Всё остальное — в перечень неоднозначных для Заказчика.
import { createHash } from "node:crypto"
import { type DataKind, headerKey, KIND_LABELS } from "./columns"
import type { Dataset, SkippedRecord } from "./dataset"
import { addressKey, isDigitlessNumber, isGuid, isPlaceholderNumber, nameKey, premiseNumberKey } from "./normalize"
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

// Решения из прошлого отчёта по ID группы: по записи (колонки «Источник» и «Ключ» строки)
// или по всей группе (строка без них). Где в строках разные решения, принимается «Раздельно».
export type DecisionEntry = {
  all: Decision | null
  byNode: Map<string, Decision>
  mixedNodes: Set<string>
  mixedAll: boolean
  // Тип группы по колонке «Тип», если узнан
  type: ConflictType | null
  // Строки листа с решением: номер строки и запись (null — строка без «Источник» и «Ключ»)
  rows: Array<{ row: number; node: string | null }>
  // Все записи группы в прошлом отчёте, и в строках без решения: где они теперь, если ID сменился
  nodes: Set<string>
}

export type Decisions = Map<string, DecisionEntry>

export type ConflictSide = {
  members: ConflictMember[]
  decision: Decision | null
  // Почему «Объединить» к стороне не применено или почему решение заменено на «Раздельно»
  problem: string | null
  // Сторона сведена с другими сторонами группы
  applied: boolean
  // В группе есть другая сторона из той же базы
  sameSource: boolean
}

// Вопрос Заказчику о группе записей с общим признаком: какие стороны — одна запись. Сторона —
// записи, уже сопоставленные между собой. Один вопрос на группу, сколько бы в ней ни было сторон:
// иначе 30 одноимённых записей дали бы 435 вопросов о парах.
export type Conflict = {
  id: string
  type: ConflictType
  sides: ConflictSide[]
  // Есть стороны из одной базы: вопрос и о повторе внутри базы
  sameSource: boolean
}

export function conflictDecided(conflict: Conflict): boolean {
  return conflict.sides.some((side) => side.decision !== null)
}

export function conflictProblems(conflict: Conflict): string[] {
  return conflict.sides.map((side) => side.problem).filter((problem): problem is string => Boolean(problem))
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
  // crossSource — ссылка найдена только в пакете другой базы по GUID (формат такого не допускает)
  status: "missing" | "skipped" | "ambiguous" | "crossSource"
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
  // Договоры, которые не загрузятся только из-за повтора номера в своей базе
  blockedByNumber: number
  // Помещения с номером-заглушкой («б/н», «нет номера», «-», «0»): по номеру не сопоставляются
  premisesWithoutNumber: number
  // ИНН с разными верными КПП в одной базе (филиалы): загружаются отдельными контрагентами без вопроса
  counterpartyBranches: number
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
  private members = new Map<string, string[]>()

  add(node: string) {
    if (this.parent.has(node)) return
    this.parent.set(node, node)
    this.members.set(node, [node])
  }

  // Все записи группы, в которой node
  nodes(node: string): string[] {
    return this.members.get(this.find(node)) ?? [node]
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
    const [root, child] = a < b ? [a, b] : [b, a]
    this.parent.set(child, root)
    this.members.set(root, [...(this.members.get(root) ?? []), ...(this.members.get(child) ?? [])])
    this.members.delete(child)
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
  // implicit — найдено по GUID в другой базе без указания в реестре
  | { status: "ok"; record: T; crossSource: boolean; implicit?: boolean }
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
        return { status: "ok", record: other[0] as T, crossSource: true, implicit: true }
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

function makeConflict(type: ConflictType, sides: ConflictMember[][], decisions: Decisions): Conflict {
  const sorted = sides
    .map((side) => side.slice().sort((left, right) => left.node.localeCompare(right.node)))
    .sort((left, right) => left[0].node.localeCompare(right[0].node))
  // ID — от всех записей группы: тот же состав — тот же ID при каждом прогоне
  const id = `${type === "PREMISE_NUMBER" ? "П" : type.startsWith("BUILDING") ? "З" : "К"}-${shortHash(
    `${type}\n${sorted.flat().map((member) => member.node).sort().join("\n")}`,
  )}`
  const sidesPerSource = new Map<string, number>()
  for (const side of sorted) for (const source of sourcesOfSide(side)) sidesPerSource.set(source, (sidesPerSource.get(source) ?? 0) + 1)
  const entry = decisions.get(id)
  const result: ConflictSide[] = sorted.map((members) => {
    const own = new Set(members.map((member) => entry?.byNode.get(member.node)).filter((item): item is Decision => Boolean(item)))
    const mixed = own.size > 1 || members.some((member) => entry?.mixedNodes.has(member.node)) || (!own.size && Boolean(entry?.mixedAll))
    const decision: Decision | null = mixed ? "separate" : ([...own][0] ?? entry?.all ?? null)
    return {
      members,
      decision,
      problem: mixed ? "В строках разные решения, принято «Раздельно»" : null,
      applied: false,
      sameSource: [...sourcesOfSide(members)].some((source) => (sidesPerSource.get(source) ?? 0) > 1),
    }
  })
  return { id, type, sides: result, sameSource: result.some((side) => side.sameSource) }
}

// Стороны группы: записи с общим признаком, по стороне на уже сопоставленную запись
function sidesOf(roots: Iterable<string>, members: (root: string) => ConflictMember[]): ConflictMember[][] {
  return [...new Set(roots)]
    .sort()
    .map(members)
    .filter((side) => side.length > 0)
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

function sourcesOfSide(side: ConflictMember[]): Set<string> {
  return new Set(side.map((member) => member.sourceCode))
}

function intersects(left: Set<string>, right: Set<string>): boolean {
  const [small, large] = left.size <= right.size ? [left, right] : [right, left]
  for (const item of small) if (large.has(item)) return true
  return false
}

// Только стороны, у которых в группе есть сторона из других баз
function crossSourceSides(sides: ConflictMember[][]): ConflictMember[][] {
  const sets = new Map<string, Set<string>>()
  for (const side of sides) {
    const sources = sourcesOfSide(side)
    sets.set([...sources].sort().join(","), sources)
  }
  return sides.filter((side) => {
    const own = sourcesOfSide(side)
    return [...sets.values()].some((other) => !intersects(own, other))
  })
}

function sourceOfNode(node: string): string {
  return node.slice(0, node.indexOf("|"))
}

function nodesBySource(nodes: string[]): Map<string, string[]> {
  const result = new Map<string, string[]>()
  for (const node of nodes) {
    const source = sourceOfNode(node)
    result.set(source, [...(result.get(source) ?? []), node])
  }
  return result
}

const TYPE_ORDER: ConflictType[] = ["INN_KPP_MISMATCH", "NAME_ONLY", "BUILDING_ADDRESS_ONLY", "BUILDING_NAME_ONLY", "PREMISE_NUMBER"]

// Группа, где у сторон есть «Раздельно»: в одной записи не могут оказаться такая сторона и любая другая
type Separation = { id: string; sideOf: Map<string, number>; separate: Set<number> }

// Решения применяются по группам в порядке типа и ID:
// - в паре решение одной строки относится к обеим сторонам, «Раздельно» важнее «Объединить»;
// - в группе из трёх и более сторон сводятся стороны с «Объединить» (нужно не меньше двух),
//   сторона с «Раздельно» не сводится ни с одной другой стороной группы;
// - «Объединить» не применяется, если в одной записи оказались бы стороны с «Раздельно» любой группы,
//   две записи одной базы, которые в этой группе не сравнивались (свело бы другое решение), или этого
//   не допускает проверка вида данных (guard): разные ИНН, разные КПП.
function applyDecisions(
  conflicts: Conflict[],
  groups: Groups,
  guard?: (conflict: Conflict, left: string[], right: string[]) => string | null,
) {
  const separations: Separation[] = []
  const plans: Array<{ conflict: Conflict; merge: ConflictSide[] }> = []
  for (const conflict of conflicts) {
    const { sides } = conflict
    const separate = sides.filter((side) => side.decision === "separate")
    let merge = sides.filter((side) => side.decision === "merge")
    if (sides.length === 2) {
      if (separate.length) {
        for (const side of merge) side.problem = side.problem ?? "Не объединено: у другой стороны пары решение «Раздельно»"
        merge = []
      } else if (merge.length) {
        merge = sides
      }
    } else if (merge.length === 1) {
      merge[0].problem = merge[0].problem ?? "Не объединено: «Объединить» отмечено только у одной стороны группы, нужно не меньше двух"
      merge = []
    }
    if (separate.length) {
      const sideOf = new Map<string, number>()
      sides.forEach((side, index) => {
        for (const member of side.members) sideOf.set(member.node, index)
      })
      separations.push({ id: conflict.id, sideOf, separate: new Set(separate.map((side) => sides.indexOf(side))) })
    }
    if (merge.length > 1) plans.push({ conflict, merge })
  }
  const separationsOf = new Map<string, Separation[]>()
  for (const separation of separations) {
    for (const node of separation.sideOf.keys()) separationsOf.set(node, [...(separationsOf.get(node) ?? []), separation])
  }
  const separationBlocker = (left: string[], right: string[]): Separation | null => {
    if (!separations.length) return null
    const merged = new Set([...left, ...right])
    const present = new Map<Separation, Set<number>>()
    for (const node of merged) {
      for (const separation of separationsOf.get(node) ?? []) {
        const found = present.get(separation) ?? new Set<number>()
        found.add(separation.sideOf.get(node) ?? -1)
        present.set(separation, found)
      }
    }
    for (const [separation, found] of present) {
      if (found.size > 1 && [...found].some((index) => separation.separate.has(index))) return separation
    }
    return null
  }
  plans.sort(
    (left, right) =>
      TYPE_ORDER.indexOf(left.conflict.type) - TYPE_ORDER.indexOf(right.conflict.type) || left.conflict.id.localeCompare(right.conflict.id),
  )
  for (const { conflict, merge } of plans) {
    const [anchor, ...rest] = merge
    const anchorNode = anchor.members[0].node
    // Записи сторон этой группы, уже сведённые с первой: их совпадение решено явно
    const explicit = new Set(anchor.members.map((member) => member.node))
    for (const side of rest) {
      const sideNode = side.members[0].node
      const sideNodes = new Set(side.members.map((member) => member.node))
      if (groups.find(anchorNode) === groups.find(sideNode)) {
        side.applied = true
        for (const node of sideNodes) explicit.add(node)
        continue
      }
      const left = groups.nodes(anchorNode)
      const right = groups.nodes(sideNode)
      const blocker = separationBlocker(left, right)
      let problem: string | null = blocker ? `Не объединено: противоречит решению «Раздельно» по ${blocker.id}` : null
      if (!problem) {
        // База, записи которой есть с обеих сторон: хотя бы одна запись каждой стороны должна быть в этой группе
        const rightBySource = nodesBySource(right)
        const explicitLeft = new Map<string, boolean>()
        for (const node of left) {
          const source = sourceOfNode(node)
          if (rightBySource.has(source)) explicitLeft.set(source, explicitLeft.get(source) === true || explicit.has(node))
        }
        for (const [source, leftExplicit] of explicitLeft) {
          if (!leftExplicit || !(rightBySource.get(source) ?? []).some((node) => sideNodes.has(node))) {
            problem = "Не объединено: в одну запись попали бы две записи одной базы, которые в этой группе не сравнивались (из-за другого решения)"
            break
          }
        }
      }
      problem = problem ?? guard?.(conflict, left, right) ?? null
      if (problem) {
        side.problem = problem
        continue
      }
      groups.union(anchorNode, sideNode)
      side.applied = true
      for (const node of sideNodes) explicit.add(node)
    }
    if (rest.some((side) => side.applied)) anchor.applied = true
  }
}

// ---------- Контрагенты ----------

function exactCounterpartyKey(record: CounterpartyRecord): string | null {
  if (!record.innValid || !record.inn) return null
  if (record.inn.length === 12) return `inn:${record.inn}`
  if (record.kppValid && record.kpp) return `inn:${record.inn}:kpp:${record.kpp}`
  return null
}

function matchCounterparties(dataset: Dataset, decisions: Decisions, conflicts: Conflict[]) {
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

  // ИНН организации совпал, КПП разный или пустой: головная организация и филиал, смена КПП
  const byInn = new Map<string, Set<string>>()
  for (const record of list) {
    if (!record.innValid || record.inn?.length !== 10) continue
    byInn.set(record.inn, (byInn.get(record.inn) ?? new Set<string>()).add(groups.find(nodeOf(record))))
  }
  const hasKpp = (side: ConflictMember[]) => side.some((member) => {
    const record = byNode.get(member.node)
    return Boolean(record?.kppValid && record.kpp)
  })
  let branches = 0
  for (const roots of byInn.values()) {
    const all = sidesOf(roots, members)
    if (all.length < 2) continue
    // Разные верные КПП одной базы — головная организация и филиалы, 1С ведёт их отдельными
    // карточками. Если КПП есть у всех, сторона сравнивается только со сторонами из других баз
    // (смена КПП между базами). Без КПП запись может оказаться любой из них — тогда вопрос обо всех.
    const sides = all.every(hasKpp) ? crossSourceSides(all) : all
    if (sides.length < all.length) branches += 1
    if (sides.length > 1) found.push(makeConflict("INN_KPP_MISMATCH", sides, decisions))
  }

  // Совпало только наименование, и хотя бы у одной стороны нет верного ИНН
  const innsOf = (side: ConflictMember[]) =>
    new Set(side.map((member) => byNode.get(member.node)).filter((record) => record?.innValid && record.inn).map((record) => record!.inn))
  const byName = new Map<string, Set<string>>()
  for (const record of list) {
    const key = nameKey(record.name)
    if (key.length < 3) continue
    byName.set(key, (byName.get(key) ?? new Set<string>()).add(groups.find(nodeOf(record))))
  }
  for (const roots of byName.values()) {
    const sides = sidesOf(roots, members)
    if (sides.length > 1 && sides.some((side) => innsOf(side).size === 0)) found.push(makeConflict("NAME_ONLY", sides, decisions))
  }

  const kppsOf = (nodes: string[]) =>
    new Set(nodes.map((node) => byNode.get(node)).filter((record) => record?.kppValid && record.kpp).map((record) => record!.kpp))
  applyDecisions(found, groups, (conflict, left, right) => {
    const inns = new Set(
      [...left, ...right]
        .map((node) => byNode.get(node))
        .filter((record): record is CounterpartyRecord => Boolean(record?.innValid && record.inn))
        .map((record) => record.inn),
    )
    if (inns.size > 1) return "Не объединено: у записей разные ИНН"
    // Разные КПП сводит только решение по паре «ИНН совпал, КПП разный»
    if (conflict.type !== "INN_KPP_MISMATCH" && kppsOf([...left, ...right]).size > Math.max(kppsOf(left).size, kppsOf(right).size)) {
      return "Не объединено: у записей разные КПП, решение принимается в паре «ИНН совпал, КПП разный»"
    }
    return null
  })
  conflicts.push(...found)

  const result = buildEntities("К", groups, byNode, sourceRank(dataset, "counterparties"), [
    ["Наименование", (record) => nameKey(record.name)],
    ["КПП", (record) => record.kpp ?? ""],
    ["ОГРН", (record) => record.ogrn ?? ""],
    ["Юридический адрес", (record) => addressKey(record.legalAddress)],
  ])
  return { ...result, branches }
}

// ---------- Здания и помещения ----------

function matchBuildings(dataset: Dataset, decisions: Decisions, conflicts: Conflict[]) {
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
    for (const record of list) {
      const key = value(record)
      if (key) roots.set(key, (roots.get(key) ?? new Set<string>()).add(groups.find(nodeOf(record))))
    }
    // Внутри одной базы несколько корпусов по одному адресу — норма: в группе только стороны,
    // для которых есть сторона из других баз
    for (const set of roots.values()) {
      const sides = crossSourceSides(sidesOf(set, members))
      if (sides.length > 1) found.push(makeConflict(type, sides, decisions))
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
  decisions: Decisions,
  conflicts: Conflict[],
  links: UnconfirmedLink[],
) {
  const groups = new Groups()
  const byNode = new Map<string, PremiseRecord>()
  const placed: Array<{ record: PremiseRecord; building: Entity<BuildingRecord> }> = []
  for (const record of dataset.records.premises) {
    const resolved = index.resolve<BuildingRecord>("buildings", record, "buildingRef", record.buildingRef)
    const link = linkProblem("premises", record, "buildingRef", "Здание", record.buildingRef, "buildings", resolved, true, links)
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
  let withoutNumber = 0
  for (const { record, building } of placed) {
    // «б/н», «нет номера», «-», «0»: такие номера не сопоставляются ни между базами, ни внутри базы
    if (isPlaceholderNumber(record.number)) {
      withoutNumber += 1
      continue
    }
    const key = `${building.id}|${premiseNumberKey(record.number)}`
    byNumber.set(key, [...(byNumber.get(key) ?? []), record])
  }
  const premiseList = placed.map((item) => item.record)
  const found: Conflict[] = []
  // Сами сводятся только номера с цифрами, по одному помещению из каждой базы
  const automatic = (records: PremiseRecord[]) =>
    new Set(records.map((record) => record.sourceCode)).size === records.length && !isDigitlessNumber(records[0].number)
  for (const records of byNumber.values()) {
    if (records.length < 2 || !automatic(records)) continue
    for (const record of records.slice(1)) groups.union(nodeOf(records[0]), nodeOf(record))
  }
  const members = membersOf(groups, premiseList, (record) => ({
    label: `№ ${record.number}`,
    details: `этаж ${record.floor}, ${record.area} м²`,
  }))
  for (const records of byNumber.values()) {
    if (records.length < 2 || automatic(records)) continue
    const sides = sidesOf(records.map((record) => groups.find(nodeOf(record))), members)
    if (sides.length > 1) found.push(makeConflict("PREMISE_NUMBER", sides, decisions))
  }
  applyDecisions(found, groups)
  conflicts.push(...found)
  const result = buildEntities("П", groups, byNode, sourceRank(dataset, "premises"), [
    ["Площадь", (record) => String(record.area)],
    ["Этаж", (record) => String(record.floor)],
  ])
  return { ...result, withoutNumber }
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
  notes?: UnconfirmedLink[],
): UnconfirmedLink | null {
  if (resolved.status === "ok") {
    if (resolved.implicit && notes) {
      notes.push({
        kind,
        packageId: record.packageId,
        line: record.line,
        key: record.key,
        field: fieldLabel,
        ref,
        target,
        status: "crossSource",
        detail: `найдена по GUID только в пакете другой базы (${resolved.record.packageId}); если так и должно быть, укажите пакет в колонке «Ссылки на другие пакеты» реестра`,
        blocking: false,
      })
    }
    return null
  }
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

export function matchDataset(dataset: Dataset, decisions: Decisions = new Map()): MatchResult {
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
    const link = linkProblem("contacts", record, "counterpartyRef", "Контрагент", record.counterpartyRef, "counterparties", resolved, true, links)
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
    const link = linkProblem("contractPremises", row, "contractRef", "Договор", row.contractRef, "contracts", contract, true, links)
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
    const tenantLink = linkProblem("contracts", record, "counterpartyRef", "Контрагент", record.counterpartyRef, "counterparties", tenantRef, true, links)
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
      const link = linkProblem(from === record ? "contracts" : "contractPremises", from, field, "Помещение", ref, "premises", resolved, false, links)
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

  // Номер договора уникален внутри базы (Contract: source + contractNumber): из договоров с одним
  // номером загрузится первый по дате, остальные — после решения по номерам
  const loadableByNumber = new Map<string, ContractMatch[]>()
  for (const item of contracts) {
    if (!item.loadable) continue
    const key = `${item.record.sourceCode}|${item.record.number}`
    loadableByNumber.set(key, [...(loadableByNumber.get(key) ?? []), item])
  }
  let blockedByNumber = 0
  for (const list of loadableByNumber.values()) {
    if (list.length < 2) continue
    list.sort(
      (left, right) =>
        left.record.date.localeCompare(right.record.date) ||
        left.record.packageId.localeCompare(right.record.packageId) ||
        left.record.line - right.record.line,
    )
    for (const item of list.slice(1)) {
      item.loadable = false
      item.reasons.push("номер договора повторяется в базе")
      blockedByNumber += 1
    }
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
    const link = linkProblem("agreements", record, "contractRef", "Договор", record.contractRef, "contracts", resolved, true, links)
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
      const link = linkProblem("documents", record, field, label, ref, target, resolved, false, links)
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
    blockedByNumber,
    premisesWithoutNumber: premises.withoutNumber,
    counterpartyBranches: counterparties.branches,
    premiseEntityOf: premises.entityOf,
    counterpartyEntityOf: counterparties.entityOf,
    buildingEntityOf: buildings.entityOf,
  }
}
