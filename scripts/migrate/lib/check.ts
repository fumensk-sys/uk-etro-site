// Проверочный прогон: реестр и файлы → сопоставление → отчёт. Базу данных не трогает.
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs"
import { dirname, isAbsolute, join, relative, resolve } from "node:path"
import { loadDataset } from "./dataset"
import { type Decision, matchDataset, type MatchResult } from "./matching"
import { DEFAULT_SOURCE_CODES, packagesFromFileNames, readRegistry, type Registry } from "./registry"
import { buildManifest, buildSummary, type Manifest, readDecisions, type ReportFiles, type Summary, writeReports } from "./report"

export type CheckOptions = {
  registry?: string
  dir?: string
  out?: string
  snapshotDate?: string
  rentalKinds?: string[]
  sourceCodes?: Record<string, string>
  decisions?: string
  // Корень репозитория: внутрь него отчёты и выгрузки класть нельзя
  repoRoot?: string | null
  now?: Date
}

export type CheckResult = {
  files: ReportFiles
  manifest: Manifest
  summary: Summary
  match: MatchResult
  warnings: string[]
}

export class CheckError extends Error {}

export function findRepoRoot(start: string): string | null {
  let current = resolve(start)
  for (;;) {
    if (existsSync(join(current, "package.json")) && existsSync(join(current, "prisma", "schema.prisma"))) return current
    const parent = dirname(current)
    if (parent === current) return null
    current = parent
  }
}

function inside(root: string, path: string): boolean {
  const rel = relative(resolve(root), resolve(path))
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel))
}

function stamp(date: Date) {
  const pad = (value: number) => String(value).padStart(2, "0")
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
}

function sha256(path: string) {
  return createHash("sha256").update(readFileSync(path)).digest("hex")
}

// Без реестра: пакеты по именам файлов P-001_S1_Контрагенты.xlsx (папки документов — P-008_S1_Документы)
function registryFromFileNames(dir: string, sourceCodes: Record<string, string>): Registry {
  const names: string[] = []
  const visit = (folder: string, depth: number) => {
    for (const entry of readdirSync(folder)) {
      const full = join(folder, entry)
      const isDirectory = statSync(full).isDirectory()
      if (!isDirectory || /^P-\d+_S\d+_[^.]+$/i.test(entry)) names.push(relative(dir, full))
      if (isDirectory && depth > 0 && !/^P-\d+_S\d+_/i.test(entry)) visit(full, depth - 1)
    }
  }
  visit(dir, 2)
  const packages = packagesFromFileNames(names)
  for (const name of names) {
    const match = /^(P-\d+)_(S\d+)_([^.]+)$/i.exec(name.split(/[\\/]/).pop() ?? "")
    if (!match || !/документ/i.test(match[3])) continue
    packages.push({
      ...packagesFromFileNames([`${match[0]}.xlsx`])[0],
      fileName: name,
      format: "",
      kind: "documents",
      kindLabel: "Документы (файлы)",
    })
  }
  const codes = { ...DEFAULT_SOURCE_CODES, ...sourceCodes }
  const sourceIds = [...new Set(packages.map((item) => item.sourceId))].sort()
  return {
    sources: sourceIds.map((id) => ({ id, name: id, type: "", configuration: "", organization: "", mainFor: "", code: codes[id] ?? `src:${id.toLowerCase()}` })),
    packages,
    overrides: [],
    problems: ["Реестр не указан: пакеты определены по именам файлов, заявленное число записей не сверяется"],
  }
}

export function runCheck(options: CheckOptions): CheckResult {
  const warnings: string[] = []
  const registryPath = options.registry ? resolve(options.registry) : null
  if (registryPath && !existsSync(registryPath)) throw new CheckError(`Реестр не найден: ${registryPath}`)
  const dir = resolve(options.dir ?? (registryPath ? dirname(registryPath) : ""))
  if (!options.dir && !registryPath) throw new CheckError("Укажите реестр (--registry) или каталог выгрузок (--dir)")
  if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new CheckError(`Каталог выгрузок не найден: ${dir}`)
  const now = options.now ?? new Date()
  const out = resolve(options.out ?? join(dir, "_reports", `check-${stamp(now)}`))
  const repoRoot = options.repoRoot === undefined ? findRepoRoot(process.cwd()) : options.repoRoot
  if (repoRoot) {
    // Выгрузки и отчёты содержат персональные и коммерческие данные: в git они попасть не должны
    if (inside(repoRoot, dir)) throw new CheckError("Каталог выгрузок внутри репозитория. Перенесите выгрузки в папку вне репозитория")
    if (inside(repoRoot, out)) throw new CheckError("Папка отчёта внутри репозитория. Укажите --out вне репозитория")
  }
  if (options.snapshotDate && !/^\d{4}-\d{2}-\d{2}$/.test(options.snapshotDate)) {
    throw new CheckError("Дата среза — в виде ГГГГ-ММ-ДД")
  }

  const sourceCodes = options.sourceCodes ?? {}
  const registry = registryPath ? readRegistry(registryPath, sourceCodes) : registryFromFileNames(dir, sourceCodes)
  if (!registry.packages.length) throw new CheckError("В реестре нет ни одного пакета (строки ниже примера на листе «Пакеты»)")

  let decisions = new Map<string, Decision>()
  let decisionsSha256: string | null = null
  if (options.decisions) {
    const path = resolve(options.decisions)
    if (!existsSync(path)) throw new CheckError(`Файл решений не найден: ${path}`)
    const read = readDecisions(readFileSync(path))
    decisions = read.decisions
    decisionsSha256 = sha256(path)
    warnings.push(...read.problems)
  }

  const dataset = loadDataset({ dir, registry, snapshotDate: options.snapshotDate ?? null, rentalKinds: options.rentalKinds })
  dataset.registryProblems.push(...warnings)
  const match = matchDataset(dataset, decisions)
  const known = new Set(match.conflicts.map((conflict) => conflict.id))
  const stale = [...decisions.keys()].filter((id) => !known.has(id))
  if (stale.length) {
    const note = `Решений не применено: ${stale.length} (таких неоднозначных записей больше нет: изменились выгрузки или они уже сопоставлены)`
    dataset.registryProblems.push(note)
    warnings.push(note)
  }
  const manifest = buildManifest(dataset, {
    mode: "check",
    registrySha256: registryPath ? sha256(registryPath) : null,
    decisionsSha256,
    createdAt: now.toISOString(),
  })
  mkdirSync(out, { recursive: true })
  const files = writeReports(out, dataset, match, manifest)
  return { files, manifest, summary: buildSummary(dataset, match), match, warnings }
}
