import assert from "node:assert/strict"
import test from "node:test"
import type { AuditEntry } from "../lib/audit/log"
import { createDepartmentHandlers, type DepartmentRecord } from "../lib/departments/departments-route"
import { getStage1NavItems } from "../lib/role-policy"
import { getStage1Surface } from "../lib/stage1-surface"

const users: Record<string, { role: string; isActive: boolean }> = {
  admin: { role: "ADMIN", isActive: true },
  head: { role: "DEPT_HEAD", isActive: true },
  emp: { role: "EMPLOYEE", isActive: true },
  gone: { role: "EMPLOYEE", isActive: false },
  tenant: { role: "TENANT", isActive: true },
}

function memory(options: { enabled?: boolean; actor?: string | null } = {}) {
  const rows = new Map<string, DepartmentRecord>()
  const audits: AuditEntry[] = []
  let seq = 0
  const handlers = createDepartmentHandlers({
    isEnabled: () => options.enabled ?? true,
    requireCurrentUser: async () => {
      const id = options.actor === undefined ? "admin" : options.actor
      return id ? { id, role: users[id].role } : null
    },
    listDepartments: async () => [...rows.values()],
    findDepartmentById: async (id) => rows.get(id) ?? null,
    findDepartmentByName: async (name) =>
      [...rows.values()].find((row) => row.name.toLowerCase() === name.toLowerCase()) ?? null,
    findUserRole: async (id) => users[id] ?? null,
    createDepartment: async (data, entry) => {
      const now = new Date("2026-10-06T10:00:00Z")
      const row: DepartmentRecord = {
        id: `d${++seq}`,
        name: data.name ?? "",
        kind: data.kind ?? "OTHER",
        email: data.email ?? null,
        headId: data.headId ?? null,
        deputyId: data.deputyId ?? null,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      }
      rows.set(row.id, row)
      audits.push(entry(row))
      return row
    },
    updateDepartment: async (id, data, entry) => {
      const row = { ...rows.get(id)!, ...data } as DepartmentRecord
      rows.set(id, row)
      audits.push(entry(row))
      return row
    },
  })
  return { handlers, rows, audits }
}

function post(body: unknown) {
  return new Request("http://localhost/api/departments", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
}

function patchReq(body: unknown) {
  return new Request("http://localhost/api/departments/d1", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
}

const params = { params: Promise.resolve({ id: "d1" }) }

test("departments API: flag off 404, no session 401, non-admin roles 403", async () => {
  assert.equal((await memory({ enabled: false }).handlers.GET(new Request("http://x"))).status, 404)
  assert.equal((await memory({ actor: null }).handlers.GET(new Request("http://x"))).status, 401)
  for (const actor of ["head", "emp", "tenant"]) {
    const api = memory({ actor })
    assert.equal((await api.handlers.GET(new Request("http://x"))).status, 403, actor)
    assert.equal((await api.handlers.POST(post({ name: "Охрана", kind: "SECURITY" }))).status, 403, actor)
  }
})

test("create validates input, people and duplicate names, and writes department.create", async () => {
  const api = memory()
  const bad = await api.handlers.POST(post({ name: "x", kind: "NOPE", extra: 1 }))
  assert.equal(bad.status, 400)
  const badBody = await bad.json()
  assert.equal(badBody.code, "VALIDATION_ERROR")
  assert.ok(Array.isArray(badBody.details))

  for (const headId of ["tenant", "gone", "missing"]) {
    const res = await api.handlers.POST(post({ name: "Эксплуатация", kind: "MAINTENANCE", headId }))
    assert.equal(res.status, 422, headId)
  }
  const same = await api.handlers.POST(post({ name: "Эксплуатация", kind: "MAINTENANCE", headId: "head", deputyId: "head" }))
  assert.equal(same.status, 422)

  const ok = await api.handlers.POST(post({ name: "Эксплуатация", kind: "MAINTENANCE", headId: "head", deputyId: "emp" }))
  assert.equal(ok.status, 201)
  const created = (await ok.json()).department
  assert.equal(created.kindLabel, "Эксплуатация")
  assert.equal(api.audits.length, 1)
  assert.equal(api.audits[0].action, "department.create")
  assert.equal(api.audits[0].actorId, "admin")
  assert.equal(api.audits[0].entityId, created.id)

  const clash = await api.handlers.POST(post({ name: "эксплуатация", kind: "OTHER" }))
  assert.equal(clash.status, 409)
})

test("update keeps before/after in the journal and deactivation is a separate action", async () => {
  const api = memory()
  await api.handlers.POST(post({ name: "Клининг", kind: "CLEANING" }))
  assert.equal((await api.handlers.PATCH(patchReq({}), params)).status, 400)
  assert.equal((await api.handlers.PATCH(patchReq({ headId: "tenant" }), params)).status, 422)

  const renamed = await api.handlers.PATCH(patchReq({ name: "Клининг и уборка", headId: "head" }), params)
  assert.equal(renamed.status, 200)
  assert.equal(api.audits[1].action, "department.update")
  assert.deepEqual(api.audits[1].before?.name, "Клининг")
  assert.deepEqual(api.audits[1].after?.headId, "head")

  const off = await api.handlers.PATCH(patchReq({ isActive: false }), params)
  assert.equal(off.status, 200)
  assert.equal(api.audits[2].action, "department.deactivate")
  assert.equal(api.rows.get("d1")?.isActive, false)

  const missing = await api.handlers.PATCH(patchReq({ isActive: true }), { params: Promise.resolve({ id: "nope" }) })
  assert.equal(missing.status, 404)
})

test("surface and menu: departments are ADMIN-only and hidden behind the flag", () => {
  for (const [path, method] of [["/admin/departments", "GET"], ["/api/departments", "POST"], ["/api/departments/d1", "PATCH"]]) {
    assert.deepEqual(getStage1Surface(path, method, { env: {} }), { kind: "notFound", feature: "departments" })
    assert.deepEqual(getStage1Surface(path, method, { env: { UKETRO_FEATURE_DEPARTMENTS: "true" } }), {
      kind: "allow",
      requiredRoles: ["ADMIN"],
    })
  }
  assert.ok(!getStage1NavItems("ADMIN").some((item) => item.href === "/admin/departments"))
  assert.equal(getStage1NavItems("ADMIN", { departments: true })[2].href, "/admin/departments")
  assert.ok(!getStage1NavItems("DEPT_HEAD", { departments: true }).some((item) => item.href === "/admin/departments"))
})

test("деактивация подразделения не упирается в бывшего руководителя, который уже деактивирован", async () => {
  const api = memory()
  const created = await api.handlers.POST(post({ name: "Эксплуатация-2", kind: "MAINTENANCE", headId: "head", deputyId: "emp" }))
  assert.equal(created.status, 201)
  // Руководителя потом деактивировали: подразделение всё равно можно закрыть.
  users.head.isActive = false
  try {
    const off = await api.handlers.PATCH(patchReq({ isActive: false }), params)
    assert.equal(off.status, 200)
    assert.equal((await off.json()).department.isActive, false)
    assert.equal(api.audits.at(-1)?.action, "department.deactivate")
    // Новым руководителем деактивированный человек назначен быть не может.
    assert.equal((await api.handlers.PATCH(patchReq({ headId: "gone" }), params)).status, 422)
    // Руководитель и замещающий — разные люди и при замене одного из них.
    assert.equal((await api.handlers.PATCH(patchReq({ headId: "emp" }), params)).status, 422)
  } finally {
    users.head.isActive = true
  }
})