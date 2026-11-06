import assert from "node:assert/strict"
import test from "node:test"
import type { AuditEntry } from "../lib/audit/log"
import { createWorkTypeHandlers, type WorkTypeRecord } from "../lib/employee/work-types-route"
import { getStage1NavItems } from "../lib/role-policy"
import { getStage1Surface } from "../lib/stage1-surface"

const roles: Record<string, string> = {
  admin: "ADMIN",
  head: "DEPT_HEAD",
  emp: "EMPLOYEE",
  officer: "CONTRACT_OFFICER",
  tenant: "TENANT",
}

function memory(options: { enabled?: boolean; actor?: string | null } = {}) {
  const rows = new Map<string, WorkTypeRecord>()
  const audits: AuditEntry[] = []
  let seq = 0
  const handlers = createWorkTypeHandlers({
    isEnabled: () => options.enabled ?? true,
    requireCurrentUser: async () => {
      const id = options.actor === undefined ? "admin" : options.actor
      return id ? { id, role: roles[id] } : null
    },
    listWorkTypes: async ({ activeOnly }) => [...rows.values()].filter((row) => !activeOnly || row.isActive),
    findWorkTypeById: async (id) => rows.get(id) ?? null,
    findWorkTypeByName: async (name) => [...rows.values()].find((row) => row.name.toLowerCase() === name.toLowerCase()) ?? null,
    createWorkType: async (data, entry) => {
      const now = new Date("2026-10-06T10:00:00Z")
      const row: WorkTypeRecord = {
        id: `w${++seq}`,
        name: data.name ?? "",
        category: data.category ?? "OTHER",
        photosBeforeRequired: data.photosBeforeRequired ?? false,
        photosAfterRequired: data.photosAfterRequired ?? false,
        slaHours: data.slaHours ?? null,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      }
      rows.set(row.id, row)
      audits.push(entry(row))
      return row
    },
    updateWorkType: async (id, data, entry) => {
      const row = { ...rows.get(id)!, ...data } as WorkTypeRecord
      rows.set(id, row)
      audits.push(entry(row))
      return row
    },
  })
  return { handlers, rows, audits }
}

const json = (method: string, body: unknown, url = "http://localhost/api/work-types") =>
  new Request(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
const params = (id: string) => ({ params: Promise.resolve({ id }) })

test("admin creates a work type with separate before/after photo rules and an audit entry", async () => {
  const { handlers, audits } = memory()
  const response = await handlers.POST(
    json("POST", { name: "Сантехника", category: "PLUMBING", photosBeforeRequired: true, photosAfterRequired: true, slaHours: 24 }),
  )
  assert.equal(response.status, 201)
  const { workType } = await response.json()
  assert.equal(workType.photosBeforeRequired, true)
  assert.equal(workType.photosAfterRequired, true)
  assert.equal(workType.slaHours, 24)
  assert.equal(audits[0].action, "workType.create")
  assert.equal(audits[0].entity, "WorkType")
})

test("validation errors and duplicate names use the platform error format", async () => {
  const { handlers } = memory()
  const bad = await handlers.POST(json("POST", { name: "Х", category: "SPACESHIP", slaHours: 0 }))
  assert.equal(bad.status, 400)
  const body = await bad.json()
  assert.equal(body.code, "VALIDATION_ERROR")
  assert.ok(body.details.length >= 2)
  await handlers.POST(json("POST", { name: "Электрика", category: "ELECTRICAL" }))
  const clash = await handlers.POST(json("POST", { name: "электрика", category: "ELECTRICAL" }))
  assert.equal(clash.status, 409)
  assert.equal((await clash.json()).code, "NAME_TAKEN")
  const extra = await handlers.POST(json("POST", { name: "Охрана", category: "SECURITY", price: 100 }))
  assert.equal(extra.status, 400)
})

test("only ADMIN writes; staff reads active types; others are refused", async () => {
  const admin = memory()
  await admin.handlers.POST(json("POST", { name: "Клининг", category: "CLEANING" }))
  const created = [...admin.rows.values()][0]
  const off = await admin.handlers.PATCH(json("PATCH", { isActive: false }, `http://localhost/api/work-types/${created.id}`), params(created.id))
  assert.equal(off.status, 200)
  assert.equal(admin.audits.at(-1)?.action, "workType.deactivate")

  for (const actor of ["head", "emp", "officer"]) {
    const scoped = memory({ actor })
    assert.equal((await scoped.handlers.POST(json("POST", { name: "Ещё", category: "OTHER" }))).status, 403, actor)
    assert.equal((await scoped.handlers.GET(new Request("http://localhost/api/work-types"))).status, 200, actor)
  }
  assert.equal((await memory({ actor: "tenant" }).handlers.GET(new Request("http://localhost/api/work-types"))).status, 403)
  assert.equal((await memory({ actor: null }).handlers.GET(new Request("http://localhost/api/work-types"))).status, 401)
  assert.equal((await memory({ enabled: false }).handlers.GET(new Request("http://localhost/api/work-types"))).status, 404)

  const listed = await admin.handlers.GET(new Request("http://localhost/api/work-types"))
  assert.equal((await listed.json()).items.length, 0)
  const all = await admin.handlers.GET(new Request("http://localhost/api/work-types?all=1"))
  assert.equal((await all.json()).items.length, 1)
})

test("patching an unknown work type is 404", async () => {
  const { handlers } = memory()
  const response = await handlers.PATCH(json("PATCH", { name: "Новое" }), params("nope"))
  assert.equal(response.status, 404)
})

test("work-type routes are registered under the employee cabinet flag", () => {
  const env = { UKETRO_FEATURE_EMPLOYEE_CABINET: "true" }
  assert.deepEqual(getStage1Surface("/admin/work-types", "GET", { env }), { kind: "allow", requiredRoles: ["ADMIN"] })
  assert.deepEqual(getStage1Surface("/api/work-types", "POST", { env }), { kind: "allow", requiredRoles: ["ADMIN"] })
  assert.deepEqual(getStage1Surface("/api/work-types/w1", "PATCH", { env }), { kind: "allow", requiredRoles: ["ADMIN"] })
  assert.equal(getStage1Surface("/api/work-types/w1", "DELETE", { env }).kind, "notFound")
  assert.equal(getStage1Surface("/api/work-types", "GET", { env }).kind, "allow")
  assert.deepEqual(getStage1Surface("/api/work-types", "GET", { env: {} }), { kind: "notFound", feature: "employeeCabinet" })
  assert.ok(getStage1NavItems("ADMIN", { employeeCabinet: true }).some((item) => item.href === "/admin/work-types"))
  assert.equal(getStage1NavItems("ADMIN").some((item) => item.href === "/admin/work-types"), false)
})
