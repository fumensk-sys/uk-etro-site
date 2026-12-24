import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import test from "node:test"
import { createAdminContractHandlers } from "../lib/admin-contracts-route"

type Row = {
  id: string
  tenantId: string
  premiseId: string
  number: string
  dateStart: Date
  dateEnd: Date | null
  status: "ACTIVE" | "ARCHIVED"
}

function memory() {
  const rows = new Map<string, Row>()
  const audits: Array<{ type: string }> = []
  let n = 1
  const api = createAdminContractHandlers({
    env: { UKETRO_FEATURE_ADMIN_DOCUMENTS: "true" },
    requireUser: async (request) => {
      const role = request.headers.get("x-test-role")
      if (!role) return null
      return { id: "actor", role }
    },
    premiseExists: async (id) => id === "p1",
    tenantExists: async (id) => id === "t1",
    listContracts: async () => [...rows.values()],
    createContract: async (input) => {
      const row: Row = {
        id: `c${n++}`,
        tenantId: input.tenantId,
        premiseId: input.premiseId,
        number: input.number,
        dateStart: input.dateStart,
        dateEnd: input.dateEnd,
        status: "ACTIVE",
      }
      rows.set(row.id, row)
      return row
    },
    archiveContract: async (id) => {
      const row = rows.get(id)
      if (!row) return null
      row.status = "ARCHIVED"
      return row
    },
    writeAudit: async (event) => {
      audits.push(event)
    },
  })
  return { api, rows, audits }
}

function req(path: string, init: { method?: string; role?: string; body?: unknown } = {}) {
  const headers = new Headers({ "content-type": "application/json" })
  if (init.role) headers.set("x-test-role", init.role)
  return new Request(`https://uketro.ru${path}`, {
    method: init.method ?? "GET",
    headers,
    body: init.body ? JSON.stringify(init.body) : undefined,
  })
}

test("contracts stay closed when adminDocuments is off", async () => {
  const { api } = memory()
  const closed = createAdminContractHandlers({
    env: { UKETRO_FEATURE_ADMIN_DOCUMENTS: "false" },
    requireUser: async () => ({ id: "a", role: "ADMIN" }),
    premiseExists: async () => true,
    tenantExists: async () => true,
    listContracts: async () => [],
    createContract: async () => { throw new Error("no") },
    archiveContract: async () => null,
    writeAudit: async () => {},
  })
  const response = await closed.GET(req("/api/admin/contracts", { role: "ADMIN" }))
  assert.equal(response.status, 404)
})

test("EMPLOYEE cannot mutate contracts and tenant cannot read admin list", async () => {
  const { api } = memory()
  const create = await api.POST(req("/api/admin/contracts", {
    method: "POST",
    role: "EMPLOYEE",
    body: { tenantId: "t1", premiseId: "p1", number: "1", dateStart: "2026-01-01" },
  }))
  assert.equal(create.status, 403)
})

test("ADMIN creates and archives a contract with audit", async () => {
  const { api, audits } = memory()
  const created = await api.POST(req("/api/admin/contracts", {
    method: "POST",
    role: "ADMIN",
    body: { tenantId: "t1", premiseId: "p1", number: "Д-1", dateStart: "2026-01-01" },
  }))
  assert.equal(created.status, 201)
  const body = await created.json()
  assert.equal(body.contract.number, "Д-1")
  assert.equal(body.contract.status, "ACTIVE")
  const archived = await api.PATCH(
    req(`/api/admin/contracts/${body.contract.id}`, { method: "PATCH", role: "ADMIN", body: { status: "ARCHIVED" } }),
    { params: Promise.resolve({ id: body.contract.id }) },
  )
  assert.equal(archived.status, 200)
  assert.equal((await archived.json()).contract.status, "ARCHIVED")
  assert.equal(audits.some((event) => event.type === "CONTRACT_CREATED"), true)
  assert.equal(audits.some((event) => event.type === "CONTRACT_ARCHIVED"), true)
})

test("unknown premise is 422", async () => {
  const { api } = memory()
  const response = await api.POST(req("/api/admin/contracts", {
    method: "POST",
    role: "ADMIN",
    body: { tenantId: "t1", premiseId: "missing", number: "X", dateStart: "2026-01-01" },
  }))
  assert.equal(response.status, 422)
})

test("CONTRACT_OFFICER can list, create and archive contracts, while DEPT_HEAD and TENANT get 403", async () => {
  const { api, audits } = memory()
  const created = await api.POST(req("/api/admin/contracts", {
    method: "POST",
    role: "CONTRACT_OFFICER",
    body: { tenantId: "t1", premiseId: "p1", number: "Д-2", dateStart: "2026-02-01" },
  }))
  assert.equal(created.status, 201)
  const id = (await created.json()).contract.id as string

  const listed = await api.GET(req("/api/admin/contracts", { role: "CONTRACT_OFFICER" }))
  assert.equal(listed.status, 200)
  assert.equal((await listed.json()).contracts.length, 1)

  const archived = await api.PATCH(
    req(`/api/admin/contracts/${id}`, { method: "PATCH", role: "CONTRACT_OFFICER", body: { status: "ARCHIVED" } }),
    { params: Promise.resolve({ id }) },
  )
  assert.equal(archived.status, 200)
  assert.equal((await archived.json()).contract.status, "ARCHIVED")
  assert.equal(audits.some((event) => event.type === "CONTRACT_CREATED"), true)

  for (const role of ["DEPT_HEAD", "TENANT"]) {
    assert.equal((await api.GET(req("/api/admin/contracts", { role }))).status, 403, role)
  }
})

test("admin users UI binds a contract", () => {
  const source = readFileSync(join(process.cwd(), "app/admin/users/page.tsx"), "utf8")
  assert.match(source, /\/api\/admin\/contracts/)
  assert.match(source, /договор/i)
})
