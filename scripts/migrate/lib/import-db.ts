// Загрузка проверенных выгрузок 1С в PostgreSQL (ТЗ 3.8.3–3.8.4).
//
// Порядок: проверка (runCheck, те же правила сопоставления и решения, что в отчёте сверки) → запись по видам.
// Идемпотентность: каждая запись ищется по ключу источника (externalSystem + externalId или ImportEntityMap);
// отпечаток полей (sourceHash) отличает «без изменений» от «обновлено». Повторный запуск дублей не создаёт.
// Безопасность данных:
//  - импорт не создаёт учётных записей и не открывает доступ: контрагенты и договоры — реестр (Counterparty,
//    LeaseContract), связь с кабинетом арендатора ставит сотрудник;
//  - помещения создаются скрытыми из публичной выдачи (visibility HIDDEN), цена — 0 до решения УК;
//  - здание/помещение, похожее на уже существующее на сайте, не объединяется автоматически: попадает в перечень
//    «на решение» (ТЗ 3.8.3); связь задаётся файлом --links;
//  - запись идёт только в базу, имя которой подтверждено --confirm.
import { createHash, randomUUID } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { mkdir, rename, writeFile } from "node:fs/promises"
import { dirname, join, posix } from "node:path"
import { Prisma, PrismaClient, type ExternalSystem } from "@prisma/client"
import { detectMime, EXTENSION } from "../../../lib/files/signature"
import { resolveStoragePath } from "../../../lib/files/store"
import { CheckError, runCheck, type CheckOptions } from "./check"
import type { Dataset } from "./dataset"
import { nodeOf, type Entity, type MatchResult } from "./matching"
import { addressKey, isPlaceholderNumber, nameKey } from "./normalize"
import type { BuildingRecord, CounterpartyRecord, PremiseRecord, RecordBase } from "./records"

export type ImportMode = "trial" | "final"

export type ImportOptions = CheckOptions & {
  /** Имя базы из DATABASE_URL — защита от записи не туда. */
  confirm: string
  mode?: ImportMode
  withFiles?: boolean
  /** JSON: { "buildings": { "<источник>|<ключ>": "<id здания на сайте>" }, "premises": { … } }. */
  links?: string
  databaseUrl?: string
  db?: PrismaClient
  actorLabel?: string
  /** Тесты: каталог хранилища файлов. */
  storageRoot?: string
}

export type KindCounters = { read: number; created: number; updated: number; unchanged: number; skipped: number; errors: number }
const KINDS = ["counterparties", "contacts", "buildings", "premises", "contracts", "contractPremises", "agreements", "documents"] as const
export type ImportKind = (typeof KINDS)[number]

export type PendingDecision = { kind: "building" | "premise"; sourceKey: string; candidateId: string; reason: string }
export type ImportProblem = { kind: ImportKind; sourceKey: string; code: string }

export type ImportSummary = {
  runId: string
  mode: ImportMode
  fingerprint: string
  counters: Record<ImportKind, KindCounters>
  pendingDecisions: PendingDecision[]
  problems: ImportProblem[]
  unconfirmedLinks: number
  conflicts: number
}

export class ImportError extends Error {}

const zero = (): KindCounters => ({ read: 0, created: 0, updated: 0, unchanged: 0, skipped: 0, errors: 0 })

export function databaseNameOf(url: string): string {
  try {
    return decodeURIComponent(new URL(url).pathname.replace(/^\//, ""))
  } catch {
    return ""
  }
}

export function externalSystemOf(sourceCode: string): ExternalSystem {
  if (sourceCode === "files" || sourceCode.startsWith("1c:doc")) return "ONE_C_DOC"
  if (sourceCode.startsWith("1c:")) return "ONE_C_BUH"
  if (sourceCode.startsWith("exchange")) return "EXCHANGE"
  return "PORTAL"
}

const externalIdOf = (record: RecordBase) => `${record.sourceCode}:${record.key}`
const hashOf = (...parts: unknown[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex")
const entityHash = <T extends RecordBase>(entity: Entity<T>) => hashOf(entity.members.map((member) => member.hash).sort())

function dateOrNull(value: string | null | undefined): Date | null {
  return value ? new Date(`${value}T00:00:00Z`) : null
}
function decimalOrNull(value: number | null | undefined): Prisma.Decimal | null {
  return value === null || value === undefined ? null : new Prisma.Decimal(value.toFixed(2))
}

type Links = { buildings: Record<string, string>; premises: Record<string, string> }
function readLinks(file: string | undefined): Links {
  if (!file) return { buildings: {}, premises: {} }
  if (!existsSync(file)) throw new ImportError(`Файл связей не найден: ${file}`)
  const raw = JSON.parse(readFileSync(file, "utf8")) as Partial<Links>
  return { buildings: raw.buildings ?? {}, premises: raw.premises ?? {} }
}

export async function runImport(options: ImportOptions): Promise<{ summary: ImportSummary; reportPath: string }> {
  const url = options.databaseUrl ?? process.env.DATABASE_URL ?? ""
  const dbName = databaseNameOf(url)
  if (!dbName || dbName !== options.confirm) {
    throw new ImportError(`Имя базы в DATABASE_URL («${dbName || "не задано"}») не совпадает с --confirm «${options.confirm}». Запись не выполнена.`)
  }
  const check = runCheck(options)
  const db = options.db ?? new PrismaClient({ datasources: { db: { url } } })
  const mode = options.mode ?? "trial"
  const links = readLinks(options.links)
  const fingerprint = check.manifest.fingerprint ?? hashOf(check.manifest)
  const counters = Object.fromEntries(KINDS.map((kind) => [kind, zero()])) as Record<ImportKind, KindCounters>
  const pendingDecisions: PendingDecision[] = []
  const problems: ImportProblem[] = []
  const run = await db.importRun.create({
    data: { kind: "1c", mode, fingerprint, status: "RUNNING", summary: {}, actorLabel: (options.actorLabel ?? "").slice(0, 100) },
  })

  try {
    const ctx: Ctx = { db, match: check.match, dataset: check.dataset, counters, pendingDecisions, problems, links, storageRoot: options.storageRoot }
    const counterpartyIds = await importCounterparties(ctx)
    await importContacts(ctx, counterpartyIds)
    const buildingIds = await importBuildings(ctx)
    const premiseIds = await importPremises(ctx, buildingIds)
    const leaseIds = await importContracts(ctx, counterpartyIds, premiseIds)
    const amendmentIds = await importAgreements(ctx, leaseIds)
    if (options.withFiles) await importDocuments(ctx, leaseIds, amendmentIds, counterpartyIds)

    const summary: ImportSummary = {
      runId: run.id,
      mode,
      fingerprint,
      counters,
      pendingDecisions,
      problems,
      unconfirmedLinks: check.match.links.length,
      conflicts: check.match.conflicts.length,
    }
    await db.importRun.update({ where: { id: run.id }, data: { status: "SUCCEEDED", finishedAt: new Date(), summary: summary as unknown as Prisma.InputJsonValue } })
    const reportPath = writeImportReport(dirname(check.files.manifest), summary)
    return { summary, reportPath }
  } catch (error) {
    await db.importRun.update({ where: { id: run.id }, data: { status: "FAILED", finishedAt: new Date(), summary: { counters, error: error instanceof Error ? error.message.slice(0, 500) : "unknown" } } })
    throw error
  } finally {
    if (!options.db) await db.$disconnect()
  }
}

type Ctx = {
  db: PrismaClient
  match: MatchResult
  dataset: Dataset
  counters: Record<ImportKind, KindCounters>
  pendingDecisions: PendingDecision[]
  problems: ImportProblem[]
  links: Links
  storageRoot?: string
}

// ===== контрагенты и контакты =====

async function importCounterparties(ctx: Ctx): Promise<Map<string, string>> {
  const ids = new Map<string, string>() // node → Counterparty.id
  const c = ctx.counters.counterparties
  for (const entity of ctx.match.counterparties) {
    c.read += 1
    const p: CounterpartyRecord = entity.primary
    const externalSystem = externalSystemOf(p.sourceCode)
    const externalId = externalIdOf(p)
    const sourceHash = entityHash(entity)
    const data = {
      name: p.name.slice(0, 500),
      fullName: (p.fullName || p.name).slice(0, 1000),
      kind: p.kind,
      inn: p.inn,
      kpp: p.kpp,
      ogrn: p.ogrn,
      legalAddress: p.legalAddress,
      postalAddress: p.postalAddress,
      phones: [...new Set(entity.members.flatMap((m) => m.phones))].slice(0, 20),
      emails: [...new Set(entity.members.flatMap((m) => m.emails))].slice(0, 20),
      comment: p.comment.slice(0, 2000),
      isArchived: entity.members.every((m) => m.deleted),
      sourceHash,
    }
    const existing = await ctx.db.counterparty.findUnique({ where: { externalSystem_externalId: { externalSystem, externalId } }, select: { id: true, sourceHash: true } })
    let id: string
    if (!existing) {
      id = (await ctx.db.counterparty.create({ data: { ...data, externalSystem, externalId }, select: { id: true } })).id
      c.created += 1
    } else {
      id = existing.id
      if (existing.sourceHash === sourceHash) c.unchanged += 1
      else {
        await ctx.db.counterparty.update({ where: { id }, data })
        c.updated += 1
      }
    }
    for (const member of entity.members) ids.set(nodeOf(member), id)
  }
  return ids
}

async function importContacts(ctx: Ctx, counterpartyIds: Map<string, string>) {
  const c = ctx.counters.contacts
  for (const record of ctx.dataset.records.contacts) {
    c.read += 1
    const counterpartyId = counterpartyIds.get(`${record.sourceCode}|${record.counterpartyRef}`)
    if (!counterpartyId) {
      c.skipped += 1
      ctx.problems.push({ kind: "contacts", sourceKey: externalIdOf(record), code: "COUNTERPARTY_NOT_FOUND" })
      continue
    }
    const externalSystem = externalSystemOf(record.sourceCode)
    const externalId = externalIdOf(record)
    const data = {
      counterpartyId,
      fullName: record.fullName.slice(0, 300) || "—",
      position: record.position.slice(0, 300),
      phones: record.phones.slice(0, 20),
      emails: record.emails.slice(0, 20),
      isArchived: record.deleted,
      sourceHash: record.hash,
    }
    await upsertByExternal(c, () => ctx.db.counterpartyContact.findUnique({ where: { externalSystem_externalId: { externalSystem, externalId } }, select: { id: true, sourceHash: true } }), async () => {
      await ctx.db.counterpartyContact.create({ data: { ...data, externalSystem, externalId } })
    }, async (id) => {
      await ctx.db.counterpartyContact.update({ where: { id }, data })
    }, record.hash)
  }
}

async function upsertByExternal(
  counters: KindCounters,
  find: () => Promise<{ id: string; sourceHash: string | null } | null>,
  create: () => Promise<unknown>,
  update: (id: string) => Promise<unknown>,
  hash: string,
): Promise<"created" | "updated" | "unchanged"> {
  const existing = await find()
  if (!existing) {
    await create()
    counters.created += 1
    return "created"
  }
  if (existing.sourceHash === hash) {
    counters.unchanged += 1
    return "unchanged"
  }
  await update(existing.id)
  counters.updated += 1
  return "updated"
}

// ===== здания и помещения (существующие модели платформы, через ImportEntityMap) =====

async function mapped(ctx: Ctx, entity: "building" | "premise", record: RecordBase) {
  return ctx.db.importEntityMap.findUnique({ where: { entity_sourceCode_externalKey: { entity, sourceCode: record.sourceCode, externalKey: record.key } } })
}

async function remember(ctx: Ctx, entity: string, record: RecordBase, targetId: string, sourceHash: string) {
  await ctx.db.importEntityMap.upsert({
    where: { entity_sourceCode_externalKey: { entity, sourceCode: record.sourceCode, externalKey: record.key } },
    create: { entity, sourceCode: record.sourceCode, externalKey: record.key, targetId, sourceHash },
    update: { targetId, sourceHash },
  })
}

async function importBuildings(ctx: Ctx): Promise<Map<string, string>> {
  const ids = new Map<string, string>()
  const c = ctx.counters.buildings
  const portal = await ctx.db.building.findMany({ select: { id: true, name: true, address: true } })
  const byName = new Map(portal.map((b) => [nameKey(b.name), b.id]))
  const byAddress = new Map(portal.filter((b) => b.address.trim()).map((b) => [addressKey(b.address), b.id]))
  for (const entity of ctx.match.buildings) {
    c.read += 1
    const p: BuildingRecord = entity.primary
    const sourceHash = entityHash(entity)
    const data = { name: p.name.slice(0, 300), address: p.address || p.name, totalArea: p.totalArea ?? 0, floors: Math.max(1, Math.round(p.floors ?? 1)) }
    const known = await mapped(ctx, "building", p)
    let id: string | null = null
    if (known) {
      id = known.targetId
      if (known.sourceHash === sourceHash) c.unchanged += 1
      else {
        await ctx.db.building.update({ where: { id }, data })
        await remember(ctx, "building", p, id, sourceHash)
        c.updated += 1
      }
    } else {
      const linked = ctx.links.buildings[nodeOf(p)]
      const candidate = byName.get(nameKey(p.name)) ?? (p.address ? byAddress.get(addressKey(p.address)) : undefined)
      if (linked) {
        id = linked
        await remember(ctx, "building", p, id, sourceHash)
        c.updated += 1
      } else if (candidate) {
        ctx.pendingDecisions.push({ kind: "building", sourceKey: nodeOf(p), candidateId: candidate, reason: "Совпадает наименование или адрес со зданием на сайте" })
        c.skipped += 1
      } else {
        id = (await ctx.db.building.create({ data, select: { id: true } })).id
        await remember(ctx, "building", p, id, sourceHash)
        c.created += 1
      }
    }
    if (id) for (const member of entity.members) ids.set(nodeOf(member), id)
  }
  return ids
}

export function premiseNumberFor(record: PremiseRecord): string {
  return isPlaceholderNumber(record.number) || !record.number.trim() ? `б/н-${record.key.replace(/-/g, "").slice(0, 8)}` : record.number.trim().slice(0, 50)
}

async function importPremises(ctx: Ctx, buildingIds: Map<string, string>): Promise<Map<string, string>> {
  const ids = new Map<string, string>()
  const c = ctx.counters.premises
  for (const entity of ctx.match.premises) {
    c.read += 1
    const p: PremiseRecord = entity.primary
    const buildingId = entity.members.map((m) => buildingIds.get(`${m.sourceCode}|${m.buildingRef}`)).find(Boolean)
    if (!buildingId) {
      c.skipped += 1
      ctx.problems.push({ kind: "premises", sourceKey: nodeOf(p), code: "BUILDING_NOT_IMPORTED" })
      continue
    }
    const sourceHash = entityHash(entity)
    const occupied = p.occupied === true
    const fields = {
      floor: p.floor,
      area: p.area,
      title: p.title.slice(0, 300),
      status: occupied ? ("OCCUPIED" as const) : ("FREE" as const),
      plannedVacateAt: dateOrNull(p.vacateDate),
      isArchived: entity.members.every((m) => m.deleted),
    }
    const known = await mapped(ctx, "premise", p)
    let id: string | null = null
    if (known) {
      id = known.targetId
      if (known.sourceHash === sourceHash) c.unchanged += 1
      else {
        // Видимость, цена и описание — решения УК на сайте: импорт их не перезаписывает.
        await ctx.db.premise.update({ where: { id }, data: fields })
        await remember(ctx, "premise", p, id, sourceHash)
        c.updated += 1
      }
    } else {
      const number = premiseNumberFor(p)
      const linked = ctx.links.premises[nodeOf(p)]
      const clash = await ctx.db.premise.findUnique({ where: { buildingId_number: { buildingId, number } }, select: { id: true } })
      if (linked) {
        id = linked
        await remember(ctx, "premise", p, id, sourceHash)
        c.updated += 1
      } else if (clash) {
        ctx.pendingDecisions.push({ kind: "premise", sourceKey: nodeOf(p), candidateId: clash.id, reason: "В здании уже есть помещение с этим номером" })
        c.skipped += 1
      } else {
        id = (
          await ctx.db.premise.create({
            data: { ...fields, buildingId, number, monthlyRent: 0, description: p.purpose.slice(0, 500), visibility: "HIDDEN" },
            select: { id: true },
          })
        ).id
        await remember(ctx, "premise", p, id, sourceHash)
        c.created += 1
      }
    }
    if (id) for (const member of entity.members) ids.set(nodeOf(member), id)
  }
  return ids
}

// ===== договоры, помещения по договорам, допсоглашения =====

async function importContracts(ctx: Ctx, counterpartyIds: Map<string, string>, premiseIds: Map<string, string>): Promise<Map<string, string>> {
  const ids = new Map<string, string>() // node договора → LeaseContract.id
  const c = ctx.counters.contracts
  const cp = ctx.counters.contractPremises
  const extraPremises = new Map<string, typeof ctx.dataset.records.contractPremises>()
  for (const row of ctx.dataset.records.contractPremises) {
    const key = `${row.sourceCode}|${row.contractRef}`
    extraPremises.set(key, [...(extraPremises.get(key) ?? []), row])
  }
  for (const contract of ctx.match.contracts) {
    c.read += 1
    const r = contract.record
    if (!contract.loadable || !contract.tenant) {
      c.skipped += 1
      continue
    }
    const counterpartyId = counterpartyIds.get(nodeOf(contract.tenant.primary))
    if (!counterpartyId) {
      c.skipped += 1
      ctx.problems.push({ kind: "contracts", sourceKey: nodeOf(r), code: "COUNTERPARTY_NOT_IMPORTED" })
      continue
    }
    const externalSystem = externalSystemOf(r.sourceCode)
    const externalId = externalIdOf(r)
    const data = {
      number: r.number.slice(0, 100),
      date: dateOrNull(r.date)!,
      counterpartyId,
      kind: r.contractKind.slice(0, 100),
      title: r.title.slice(0, 500),
      startDate: dateOrNull(r.startDate),
      endDate: dateOrNull(r.endDate),
      terminationDate: dateOrNull(r.terminationDate),
      status: r.status,
      monthlyAmount: decimalOrNull(r.monthlyAmount),
      currency: (r.currency || "RUB").slice(0, 10),
      isArchived: r.deleted,
      sourceHash: r.hash,
    }
    let leaseId = ""
    await upsertByExternal(
      c,
      async () => {
        const found = await ctx.db.leaseContract.findUnique({ where: { externalSystem_externalId: { externalSystem, externalId } }, select: { id: true, sourceHash: true } })
        if (found) leaseId = found.id
        return found
      },
      async () => {
        leaseId = (await ctx.db.leaseContract.create({ data: { ...data, externalSystem, externalId }, select: { id: true } })).id
      },
      (id) => ctx.db.leaseContract.update({ where: { id }, data }),
      r.hash,
    )
    ids.set(nodeOf(r), leaseId)

    // Помещения договора: из колонки «Помещения» и из пакета «Помещения по договорам».
    const wanted = new Map<string, { area: number | null; monthlyRate: number | null; startDate: string | null; endDate: string | null }>()
    for (const premise of contract.premises) {
      const premiseId = premise.members.map((m) => premiseIds.get(nodeOf(m))).find(Boolean)
      if (premiseId) wanted.set(premiseId, { area: null, monthlyRate: null, startDate: null, endDate: null })
    }
    for (const row of extraPremises.get(nodeOf(r)) ?? []) {
      const premiseId = premiseIds.get(`${row.sourceCode}|${row.premiseRef}`)
      if (!premiseId) continue
      wanted.set(premiseId, { area: row.area, monthlyRate: row.monthlyRate, startDate: row.startDate, endDate: row.endDate })
    }
    const unresolved = contract.premises.length - [...wanted.keys()].length
    if (unresolved > 0) ctx.problems.push({ kind: "contractPremises", sourceKey: nodeOf(r), code: "PREMISE_NOT_IMPORTED" })
    const current = await ctx.db.leaseContractPremise.findMany({ where: { leaseContractId: leaseId }, select: { id: true, premiseId: true, area: true, monthlyRate: true, startDate: true, endDate: true } })
    for (const [premiseId, extra] of wanted) {
      cp.read += 1
      const data2 = { area: extra.area, monthlyRate: decimalOrNull(extra.monthlyRate), startDate: dateOrNull(extra.startDate), endDate: dateOrNull(extra.endDate) }
      const existing = current.find((row) => row.premiseId === premiseId)
      if (!existing) {
        await ctx.db.leaseContractPremise.create({ data: { leaseContractId: leaseId, premiseId, ...data2 } })
        cp.created += 1
      } else if (
        existing.area !== data2.area ||
        String(existing.monthlyRate ?? "") !== String(data2.monthlyRate ?? "") ||
        existing.startDate?.getTime() !== data2.startDate?.getTime() ||
        existing.endDate?.getTime() !== data2.endDate?.getTime()
      ) {
        await ctx.db.leaseContractPremise.update({ where: { id: existing.id }, data: data2 })
        cp.updated += 1
      } else cp.unchanged += 1
    }
    // Помещения, которых больше нет в источнике, отвязываются (сам договор и помещение остаются).
    const stale = current.filter((row) => !wanted.has(row.premiseId)).map((row) => row.id)
    if (stale.length) await ctx.db.leaseContractPremise.deleteMany({ where: { id: { in: stale } } })
  }
  return ids
}

async function importAgreements(ctx: Ctx, leaseIds: Map<string, string>): Promise<Map<string, string>> {
  const ids = new Map<string, string>()
  const c = ctx.counters.agreements
  for (const record of ctx.dataset.records.agreements) {
    c.read += 1
    const leaseContractId = leaseIds.get(`${record.sourceCode}|${record.contractRef}`)
    if (!leaseContractId) {
      c.skipped += 1
      ctx.problems.push({ kind: "agreements", sourceKey: externalIdOf(record), code: "CONTRACT_NOT_IMPORTED" })
      continue
    }
    const externalSystem = externalSystemOf(record.sourceCode)
    const externalId = externalIdOf(record)
    const data = {
      leaseContractId,
      number: record.number.slice(0, 100),
      date: dateOrNull(record.date)!,
      summary: record.summary.slice(0, 2000),
      startDate: dateOrNull(record.startDate),
      newEndDate: dateOrNull(record.newEndDate),
      newMonthlyAmount: decimalOrNull(record.newMonthlyAmount),
      isArchived: record.deleted,
      sourceHash: record.hash,
    }
    let id = ""
    await upsertByExternal(
      c,
      async () => {
        const found = await ctx.db.leaseAmendment.findUnique({ where: { externalSystem_externalId: { externalSystem, externalId } }, select: { id: true, sourceHash: true } })
        if (found) id = found.id
        return found
      },
      async () => {
        id = (await ctx.db.leaseAmendment.create({ data: { ...data, externalSystem, externalId }, select: { id: true } })).id
      },
      (existingId) => ctx.db.leaseAmendment.update({ where: { id: existingId }, data }),
      record.hash,
    )
    ids.set(`${record.sourceCode}|${record.key}`, id)
  }
  return ids
}

// ===== документы (сканы) =====

const KIND_OF_DOC: Array<[RegExp, string]> = [
  [/доп|соглаш/i, "amendment"],
  [/акт/i, "act"],
  [/сч[её]т/i, "invoice"],
  [/договор/i, "contract"],
]

function byKeyAnySource(map: Map<string, string>, sourceCode: string, ref: string | null): string | null {
  if (!ref) return null
  const same = map.get(`${sourceCode}|${ref}`)
  if (same) return same
  // Документы ДО ссылаются на GUID договоров бухгалтерской базы (сопоставление ИНН + номер + дата на стороне выгрузки).
  for (const [node, id] of map) if (node.endsWith(`|${ref}`)) return id
  return null
}

async function importDocuments(ctx: Ctx, leaseIds: Map<string, string>, amendmentIds: Map<string, string>, counterpartyIds: Map<string, string>) {
  const c = ctx.counters.documents
  const files = new Map(ctx.dataset.documentFiles.map((file) => [`${file.packageId}:${file.line}`, file]))
  for (const record of ctx.dataset.records.documents) {
    c.read += 1
    const file = files.get(`${record.packageId}:${record.line}`)
    const sourceKey = `${record.packageId}:${record.line}`
    if (!file || !file.exists || !file.readable || !file.path || !file.sha256) {
      c.errors += 1
      ctx.problems.push({ kind: "documents", sourceKey, code: "FILE_UNREADABLE" })
      continue
    }
    const leaseContractId = byKeyAnySource(leaseIds, record.sourceCode, record.contractRef)
    const amendmentId = byKeyAnySource(amendmentIds, record.sourceCode, record.agreementRef)
    // Договор не загрузился (например, нет помещений): скан остаётся у арендатора этого договора
    const viaContract = record.contractRef ? ctx.dataset.records.contracts.find((item) => item.key === record.contractRef)?.counterpartyRef : null
    const counterpartyId =
      byKeyAnySource(counterpartyIds, record.sourceCode, record.counterpartyRef) ??
      (leaseContractId ? null : byKeyAnySource(counterpartyIds, record.sourceCode, viaContract ?? null))
    if (!leaseContractId && !counterpartyId) {
      c.skipped += 1
      ctx.problems.push({ kind: "documents", sourceKey, code: "OWNER_NOT_IMPORTED" })
      continue
    }
    const externalSystem = externalSystemOf(record.sourceCode)
    const externalId = `${file.sha256}:${leaseContractId ?? counterpartyId}`
    const existing = await ctx.db.externalDocument.findUnique({ where: { externalSystem_externalId: { externalSystem, externalId } }, select: { id: true } })
    if (existing) {
      c.unchanged += 1
      continue
    }
    // Путь в описи — относительно папки пакета документов (там же лежит сама опись).
    const pkg = ctx.dataset.packages.find((item) => item.id === file.packageId)
    const absolute = pkg?.path ? join(ctx.dataset.dir, dirname(pkg.path), file.path) : join(ctx.dataset.dir, file.path)
    if (!existsSync(absolute)) {
      c.errors += 1
      ctx.problems.push({ kind: "documents", sourceKey, code: "FILE_UNREADABLE" })
      continue
    }
    const bytes = readFileSync(absolute)
    const mime = detectMime(bytes)
    if (!mime) {
      // Нераспознанный формат (TIFF, DOC и т. п.) не считается перенесённым (ТЗ 3.8.3).
      c.errors += 1
      ctx.problems.push({ kind: "documents", sourceKey, code: "FILE_TYPE_UNSUPPORTED" })
      continue
    }
    const storageKey = posix.join("imports", new Date().toISOString().slice(0, 7), `${randomUUID()}${EXTENSION[mime]}`)
    const target = ctx.storageRoot ? join(ctx.storageRoot, storageKey) : resolveStoragePath(storageKey)
    await mkdir(dirname(target), { recursive: true })
    const temporary = `${target}.${randomUUID()}.tmp`
    await writeFile(temporary, bytes, { flag: "wx" })
    await rename(temporary, target)
    const kind = KIND_OF_DOC.find(([pattern]) => pattern.test(record.docKind))?.[1] ?? "other"
    await ctx.db.$transaction(async (tx) => {
      const stored = await tx.storedFile.create({
        data: {
          ownerKind: leaseContractId ? "leaseContract" : "counterparty",
          ownerId: leaseContractId ?? counterpartyId,
          purpose: `import:${kind}`,
          originalName: (file.fileName.split(/[\\/]/).pop() ?? "document").slice(0, 255),
          mime,
          size: bytes.byteLength,
          sha256: file.sha256!,
          storageKey,
          visibility: "PRIVATE",
          status: "READY",
          uploadedById: null,
        },
        select: { id: true },
      })
      await tx.externalDocument.create({
        data: {
          kind,
          number: record.number.slice(0, 100),
          date: dateOrNull(record.date),
          title: record.comment.slice(0, 500),
          fileId: stored.id,
          sha256: file.sha256!,
          leaseContractId,
          amendmentId,
          counterpartyId,
          externalSystem,
          externalId,
        },
      })
    })
    c.created += 1
  }
}

// ===== отчёт =====

export function renderImportReport(summary: ImportSummary): string {
  const rows = KINDS.map((kind) => {
    const k = summary.counters[kind]
    return `| ${kind} | ${k.read} | ${k.created} | ${k.updated} | ${k.unchanged} | ${k.skipped} | ${k.errors} |`
  })
  const problemCounts = new Map<string, number>()
  for (const problem of summary.problems) problemCounts.set(`${problem.kind}: ${problem.code}`, (problemCounts.get(`${problem.kind}: ${problem.code}`) ?? 0) + 1)
  return [
    `# Отчёт загрузки 1С (${summary.mode === "final" ? "итоговая" : "пробная"})`,
    "",
    `Запуск ${summary.runId}, отпечаток входа ${summary.fingerprint.slice(0, 16)}. Повторный запуск с тем же отпечатком ничего не меняет.`,
    "",
    "| Вид | Прочитано | Создано | Обновлено | Без изменений | Пропущено | Ошибки |",
    "|---|---|---|---|---|---|---|",
    ...rows,
    "",
    `Неподтверждённые связи (из сверки): ${summary.unconfirmedLinks}; неоднозначные группы: ${summary.conflicts}.`,
    `На решение Заказчика (похоже на объект сайта): ${summary.pendingDecisions.length}.`,
    "",
    "## Замечания по видам",
    ...[...problemCounts].map(([key, count]) => `- ${key}: ${count}`),
    "",
    "Ключи записей и кандидаты — в Отчёт-загрузки.json (содержит идентификаторы, без ПДн). Связи задаются файлом --links.",
  ].join("\n")
}

function writeImportReport(outDir: string, summary: ImportSummary): string {
  mkdirSync(outDir, { recursive: true })
  const md = join(outDir, "Отчёт-загрузки.md")
  writeFileSync(md, renderImportReport(summary), "utf8")
  writeFileSync(join(outDir, "Отчёт-загрузки.json"), JSON.stringify(summary, null, 2), "utf8")
  return md
}

export { CheckError }
