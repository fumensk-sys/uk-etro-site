// Инвентаризация API для аудита RBAC/IDOR (Этап 2, п. 3.7; сценарий 12 ТЗ).
//
//   node node_modules/tsx/dist/cli.mjs scripts/audit/rbac-inventory.ts [--json]
//
// Для каждого app/api/**/route.ts и экспортируемого метода: решение поверхности proxy (lib/stage1-surface.ts)
// при всех включённых флагах и способ проверки в обработчике (withAuth/withMachine/withPublic/сессия).
// Вывод — markdown-таблица для docs/RBAC_AUDIT.md; та же функция используется тестом tests/rbac-inventory.test.ts.
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative, sep } from "node:path"
import { capabilityEnvName, type Capability } from "../../lib/capabilities"
import { getStage1Surface } from "../../lib/stage1-surface"

export type RouteEntry = {
  file: string
  path: string
  method: string
  surface: "notFound" | "public" | "roles"
  roles: string[]
  guard: string
}

const CAPABILITIES: Capability[] = ["documents","helpdesk","adminProperties","adminDocuments","leads","reports","ratings","excelExport","landlord","oneC","sbis","webhooks","dragAndDrop","complexEmailTemplates","meters","tenantNotifications","tenantSettings","services","inquiries","employeeCabinet","paidWorks","notifications","premiseAvailability","mail","ingest","migration","departments","audit","edoSbis","requestSubtasks"]

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (name === "route.ts") out.push(full)
  }
  return out
}

/** Пример пути для проверки поверхности: [id] → «x1», [...slug] → «a/b». */
function samplePath(file: string, root: string): { pattern: string; sample: string } {
  const parts = relative(root, file).split(sep).slice(0, -1)
  const pattern = "/" + ["app", ...parts].slice(1).join("/")
  const sample = pattern.replace(/\[\.\.\.[^\]]+\]/g, "a/b").replace(/\[[^\]]+\]/g, "x1")
  return { pattern: pattern.replace(/\[\.\.\.([^\]]+)\]/g, "*$1").replace(/\[([^\]]+)\]/g, ":$1"), sample }
}

function exportedMethods(source: string): string[] {
  return METHODS.filter((method) =>
    new RegExp(`export\\s+(?:const\\s+${method}\\b|(?:async\\s+)?function\\s+${method}\\b|\\{[^}]*\\b${method}\\b[^}]*\\})`).test(source),
  )
}

/** Как обработчик проверяет вызывающего (по тексту маршрута и подключённого модуля). */
function guardOf(source: string): string {
  if (/withMachine|machineRoutes|connector|ingest/i.test(source)) return "machine (IP + HMAC + nonce + Bearer)"
  if (/withAuth|Routes\(|routes\.|Handlers|handlers\.|createRoute|Route\b/.test(source)) return "обработчик модуля"
  if (/getCurrentUser|requireUser|requireRole|readSession|assertCanAccess|getSession/.test(source)) return "сессия в обработчике"
  if (/withPublic/.test(source)) return "public (лимит)"
  return "—"
}

export function buildInventory(root = process.cwd()): RouteEntry[] {
  const env = Object.fromEntries(CAPABILITIES.map((name) => [capabilityEnvName(name), "true"]))
  const apiRoot = join(root, "app")
  const entries: RouteEntry[] = []
  for (const file of walk(join(apiRoot, "api")).sort()) {
    const source = readFileSync(file, "utf8")
    const { pattern, sample } = samplePath(file, apiRoot)
    for (const method of exportedMethods(source)) {
      const decision = getStage1Surface(sample, method, { env })
      const roles = decision.kind === "notFound" ? [] : [...(decision.requiredRoles ?? [])]
      entries.push({
        file: relative(root, file).split(sep).join("/"),
        path: pattern,
        method,
        surface: decision.kind === "notFound" ? "notFound" : roles.length > 0 ? "roles" : "public",
        roles,
        guard: guardOf(source),
      })
    }
  }
  return entries
}

if (process.argv[1]?.endsWith("rbac-inventory.ts")) {
  const entries = buildInventory()
  if (process.argv.includes("--json")) console.log(JSON.stringify(entries, null, 2))
  else {
    console.log("| Метод | Путь | Proxy | Роли | Проверка в обработчике |")
    console.log("|---|---|---|---|---|")
    for (const entry of entries) {
      const surface = entry.surface === "roles" ? "сессия" : entry.surface === "public" ? "без сессии" : "закрыт (404)"
      console.log(`| ${entry.method} | \`${entry.path}\` | ${surface} | ${entry.roles.join(", ") || "—"} | ${entry.guard} |`)
    }
  }
}
