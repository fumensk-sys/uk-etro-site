// Проверочный прогон: реестр и файлы → сопоставление → отчёт. Базу данных не трогает.
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"
import { escapesRoot, isSystemFile, loadDataset, type Dataset } from "./dataset"
import { conflictProblems, type Decisions, matchDataset, type MatchResult } from "./matching"
import { DEFAULT_SOURCE_CODES, packagesFromFileNames, readRegistry, type Registry } from "./registry"
import { parseDate } from "./normalize"
import { buildManifest, buildSummary, explainDecisions, type Manifest, readDecisions, type ReportFiles, type Summary, writeReports } from "./report"

export type CheckOptions = {
  registry?: string
  dir?: string
  out?: string
  snapshotDate?: string
  rentalKinds?: string[]
  allowIncompletePremises?: boolean
  sourceCodes?: Record<string, string>
  decisions?: string
  // Дополнительные корни, внутрь которых нельзя (по умолчанию — репозиторий загрузчика и текущей папки).
  // Папки внутри любого git-репозитория или копии проекта отклоняются всегда.
  repoRoots?: string[]
  now?: Date
}

export type CheckResult = {
  files: ReportFiles
  manifest: Manifest
  summary: Summary
  match: MatchResult
  dataset: Dataset
  warnings: string[]
}

export class CheckError extends Error {}

// Корень проекта (package.json и prisma/schema.prisma) или любого git-репозитория выше start
export function findRepoRoot(start: string): string | null {
  let current = resolve(start)
  for (;;) {
    const project = existsSync(join(current, "package.json")) && existsSync(join(current, "prisma", "schema.prisma"))
    if (project || existsSync(join(current, ".git"))) return current
    const parent = dirname(current)
    if (parent === current) return null
    current = parent
  }
}

// Ближайшая существующая папка пути и её настоящий путь (symlink, junction, subst)
function existingAncestors(path: string): string[] {
  let current = resolve(path)
  while (!existsSync(current)) {
    const parent = dirname(current)
    if (parent === current) break
    current = parent
  }
  const result = [current]
  try {
    const real = realpathSync.native(current)
    if (real !== current) result.push(real)
  } catch {
    // нет доступа — остаётся путь как есть
  }
  return result
}

function contains(root: string, path: string): boolean {
  const rel = relative(resolve(root), resolve(path))
  return rel === "" || !escapesRoot(rel)
}

// Выгрузки и отчёты содержат персональные и коммерческие данные: в git они попасть не должны.
// Проверка смотрит саму файловую систему по пути (поэтому ловит \\IT-02\D$\…, subst и junction)
// и сравнивает настоящие пути с известными корнями.
export function repositoryAround(path: string, roots: string[]): string | null {
  const candidates = existingAncestors(path)
  for (const candidate of candidates) {
    const found = findRepoRoot(candidate)
    if (found) return found
  }
  const realRoots = roots.flatMap((root) => existingAncestors(root))
  for (const root of realRoots) {
    if (contains(root, path) || candidates.some((candidate) => contains(root, candidate))) return root
  }
  return null
}

function defaultRoots(): string[] {
  // Папка самого загрузчика (scripts/migrate/lib) и текущая папка запуска
  const here = typeof __dirname === "string" ? __dirname : process.cwd()
  return [findRepoRoot(here), findRepoRoot(process.cwd())].filter((root): root is string => Boolean(root))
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
      if (isSystemFile(entry)) continue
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
  const decisionsPath = options.decisions ? resolve(options.decisions) : null
  const roots = [...(options.repoRoots ?? defaultRoots())]
  const guarded: Array<[string | null, string]> = [
    [dir, "Каталог выгрузок"],
    [out, "Папка отчёта (--out)"],
    [registryPath, "Реестр (--registry)"],
    [decisionsPath, "Файл решений (--decisions)"],
  ]
  for (const [path, label] of guarded) {
    if (!path) continue
    const root = repositoryAround(path, roots)
    if (root) throw new CheckError(`${label} внутри репозитория ${root}. Выгрузки, реестр и отчёты храните в папке вне репозитория`)
  }
  if (options.snapshotDate && (!/^\d{4}-\d{2}-\d{2}$/.test(options.snapshotDate) || parseDate(options.snapshotDate).value !== options.snapshotDate)) {
    throw new CheckError("Дата среза — существующая дата в виде ГГГГ-ММ-ДД")
  }

  const sourceCodes = options.sourceCodes ?? {}
  let registry: Registry
  try {
    registry = registryPath ? readRegistry(registryPath, sourceCodes) : registryFromFileNames(dir, sourceCodes)
  } catch {
    throw new CheckError(registryPath ? "Реестр не читается: файл повреждён или не XLSX" : "Каталог выгрузок не читается")
  }
  if (!registry.packages.length) throw new CheckError("В реестре нет ни одного пакета (строки ниже примера на листе «Пакеты»)")

  let decisions: Decisions = new Map()
  let decisionsSha256: string | null = null
  if (decisionsPath) {
    if (!existsSync(decisionsPath)) throw new CheckError(`Файл решений не найден: ${decisionsPath}`)
    let read: ReturnType<typeof readDecisions>
    try {
      read = readDecisions(readFileSync(decisionsPath))
    } catch {
      throw new CheckError("Файл решений не читается: нужен Отчёт-сверки.xlsx с листом «Неоднозначные»")
    }
    decisions = read.decisions
    decisionsSha256 = sha256(decisionsPath)
    warnings.push(...read.problems)
  }

  const dataset = loadDataset({ dir, registry, snapshotDate: options.snapshotDate ?? null, rentalKinds: options.rentalKinds, allowIncompletePremises: options.allowIncompletePremises })
  dataset.registryProblems.push(...warnings)
  const match = matchDataset(dataset, decisions)
  // Решения групп, которых больше нет, и строки с чужой записью: по каждому ID и номера строк
  const notes = explainDecisions(decisions, match.conflicts)
  const more = (limit: number, tail: string) => (notes.length > limit ? [`И ещё решений не применено: ${notes.length - limit}${tail}`] : [])
  dataset.registryProblems.push(...notes.slice(0, 50), ...more(50, ""))
  warnings.push(...notes.slice(0, 10), ...more(10, "; все — в замечаниях к реестру"))
  const refused = match.conflicts.filter((conflict) => conflictProblems(conflict).length > 0)
  if (refused.length) {
    const ids = refused.slice(0, 50).map((conflict) => conflict.id).join(", ") + (refused.length > 50 ? ` и ещё ${refused.length - 50}` : "")
    warnings.push(`Групп, где решение не применено или заменено на «Раздельно»: ${refused.length} (${ids}); причины — в колонке «Примечание» листа «Неоднозначные»`)
  }
  const manifest = buildManifest(dataset, {
    mode: "check",
    registrySha256: registryPath ? sha256(registryPath) : null,
    decisionsSha256,
    createdAt: now.toISOString(),
  })
  mkdirSync(out, { recursive: true })
  const files = writeReports(out, dataset, match, manifest)
  return { files, manifest, summary: buildSummary(dataset, match), match, dataset, warnings }
}
