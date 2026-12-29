import assert from "node:assert/strict"
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import test from "node:test"
import { STAGE2_CAPABILITIES } from "../lib/capabilities"
import { PRODUCTION_ROLES } from "../lib/role-policy"
import { getStage1Surface, PLATFORM_RESERVED_PREFIXES } from "../lib/stage1-surface"
import { MODULE_ROUTES, allModuleRoutes } from "../lib/surface/registry"
import { findRouteRule, matchRoutePath, type RouteRule } from "../lib/surface/types"

const ROOT = process.cwd()
const MACHINE_PREFIXES = ["/api/ingest/", "/api/connector/"]

test("route patterns: :param is one segment, /* covers the prefix and below", () => {
  assert.equal(matchRoutePath("/api/inquiries/:id", "/api/inquiries/abc"), true)
  assert.equal(matchRoutePath("/api/inquiries/:id", "/api/inquiries"), false)
  assert.equal(matchRoutePath("/api/inquiries/:id", "/api/inquiries/abc/files"), false)
  assert.equal(matchRoutePath("/employee/*", "/employee"), true)
  assert.equal(matchRoutePath("/employee/*", "/employee/requests/1"), true)
  assert.equal(matchRoutePath("/employee/*", "/employees"), false)
  assert.equal(findRouteRule([{ path: "/x", methods: ["GET"], access: "public" }], "/x", "POST"), null)
})

const sample: RouteRule[] = [
  { path: "/api/inquiries", methods: ["POST"], access: "public", capability: "inquiries" },
  { path: "/api/inquiries/:id", methods: ["GET", "PATCH"], access: ["ADMIN", "CONTRACT_OFFICER", "DEPT_HEAD"] },
  { path: "/employee/*", methods: ["GET"], access: ["EMPLOYEE", "DEPT_HEAD"], capability: "employeeCabinet" },
  { path: "/api/me/settings", methods: ["GET"], access: "authenticated" },
  { path: "/api/ingest/messages", methods: ["POST"], access: "machine", capability: "ingest" },
  { path: "/api/users", methods: ["DELETE"], access: "public" },
]

test("module routes: disabled flag is 404 with the feature name, enabled flag applies access", () => {
  const off = getStage1Surface("/api/inquiries", "POST", { env: {}, moduleRoutes: sample })
  assert.deepEqual(off, { kind: "notFound", feature: "inquiries" })
  const on = getStage1Surface("/api/inquiries", "POST", {
    env: { UKETRO_FEATURE_INQUIRIES: "true" },
    moduleRoutes: sample,
  })
  assert.deepEqual(on, { kind: "allow" })
  assert.deepEqual(getStage1Surface("/api/inquiries/7", "PATCH", { env: {}, moduleRoutes: sample }), {
    kind: "allow",
    requiredRoles: ["ADMIN", "CONTRACT_OFFICER", "DEPT_HEAD"],
  })
  assert.deepEqual(
    getStage1Surface("/employee/requests/1", "GET", {
      env: { UKETRO_FEATURE_EMPLOYEE_CABINET: "true" },
      moduleRoutes: sample,
    }),
    { kind: "allow", requiredRoles: ["EMPLOYEE", "DEPT_HEAD"] },
  )
  assert.deepEqual(getStage1Surface("/api/me/settings", "GET", { env: {}, moduleRoutes: sample }), {
    kind: "allow",
    requiredRoles: ["TENANT", "ADMIN", "DEPT_HEAD", "CONTRACT_OFFICER", "EMPLOYEE"],
  })
})

test("module routes cannot override stage 1 rules or open machine routes in the proxy", () => {
  assert.deepEqual(getStage1Surface("/api/users", "DELETE", { env: {}, moduleRoutes: sample }), {
    kind: "notFound",
  })
  assert.deepEqual(getStage1Surface("/api/users", "GET", { env: {}, moduleRoutes: sample }), {
    kind: "allow",
    requiredRoles: ["ADMIN"],
  })
  assert.equal(
    getStage1Surface("/api/ingest/messages", "POST", {
      env: { UKETRO_FEATURE_INGEST: "true" },
      moduleRoutes: sample,
    }).kind,
    "notFound",
  )
})

test("registry holds one file per module and every rule is well formed", () => {
  assert.deepEqual(Object.keys(MODULE_ROUTES).sort(), [
    "edo", "employee", "inquiries", "mail", "meters", "migration", "notifications",
    "paidWorks", "platform", "premises", "requests", "services",
  ])
  const capabilities = new Set<string>([...STAGE2_CAPABILITIES, "meters", "helpdesk", "leads", "documents", "edoSbis", "requestSubtasks"])
  const roles = new Set<string>(PRODUCTION_ROLES)
  for (const [module, rules] of Object.entries(MODULE_ROUTES)) {
    for (const rule of rules) {
      assert.match(rule.path, /^\/[a-z0-9\-/:*]*$/i, `${module}: ${rule.path}`)
      assert.ok(rule.methods.length > 0, `${module}: ${rule.path} without methods`)
      if (rule.capability) assert.ok(capabilities.has(rule.capability), `${module}: ${rule.capability}`)
      if (Array.isArray(rule.access)) {
        assert.ok(rule.access.length > 0, `${module}: ${rule.path} empty roles`)
        for (const role of rule.access) assert.ok(roles.has(role), `${module}: ${role}`)
      }
      if (module !== "platform") {
        for (const prefix of PLATFORM_RESERVED_PREFIXES.filter((item) => item !== "/api/ingest" && item !== "/api/connector")) {
          assert.ok(!matchRoutePath(`${prefix}/*`, rule.path.replace(/\/\*$/, "")), `${module}: ${rule.path} is a platform path`)
        }
      }
      if (rule.access === "machine") {
        assert.equal(module, "mail", `${rule.path}: machine routes live in the mail module`)
        assert.ok(MACHINE_PREFIXES.some((prefix) => rule.path.startsWith(prefix)), `${rule.path}: machine routes live under /api/ingest/ or /api/connector/`)
      } else {
        assert.ok(!rule.path.startsWith("/api/ingest") && !rule.path.startsWith("/api/connector/"), `${rule.path}: machine prefixes are machine-only`)
      }
    }
  }
})

function listRouteFiles(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) return listRouteFiles(full)
    return name === "route.ts" ? [full] : []
  })
}

test("every app/api/ingest and app/api/connector route is registered as machine and wrapped in withMachine", () => {
  const machinePaths = allModuleRoutes().filter((rule) => rule.access === "machine")
  const files = [...listRouteFiles(join(ROOT, "app", "api", "ingest")), ...listRouteFiles(join(ROOT, "app", "api", "connector"))]
  assert.ok(files.some((file) => file.includes("connector")), "connector routes are checked")
  for (const file of files) {
    const urlPath = file
      .slice(join(ROOT, "app").length, -"/route.ts".length)
      .replace(/\\/g, "/")
      .replace(/\[\.\.\.[^\]]+\]/g, "*")
      .replace(/\[([^\]]+)\]/g, ":$1")
    const source = readFileSync(file, "utf8")
    const handlers = [...source.matchAll(/export\s+const\s+(GET|POST|PUT|PATCH|DELETE)\s*=\s*([^\n]+)/g)]
    assert.doesNotMatch(source, /export\s+(async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE)/, `${file}: use withMachine`)
    for (const [, method, init] of handlers) {
      assert.match(init, /^withMachine\(/, `${file}: ${method} must be created by withMachine`)
      assert.ok(
        machinePaths.some((rule) => matchRoutePath(rule.path, urlPath) && (rule.methods as string[]).includes(method)),
        `${urlPath} ${method}: register in lib/surface/modules/mail.ts with access "machine"`,
      )
    }
  }
})
