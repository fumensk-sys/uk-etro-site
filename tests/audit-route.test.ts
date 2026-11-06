import assert from "node:assert/strict"
import test from "node:test"
import type { Actor } from "../lib/api/with-auth"
import { buildAuditWhere, createAuditHandlers, type AuditRow } from "../lib/audit/audit-route"
import { getStage1NavItems } from "../lib/role-policy"
import { getStage1Surface } from "../lib/stage1-surface"

const actor = (role: Actor["role"]): Actor => ({ id: "a1", role, email: "", firstName: "", lastName: "", departmentId: null, sessionId: "s" })
const ctx = { params: Promise.resolve({} as Record<string, never>) }
const row: AuditRow = {
  id: "l1",
  createdAt: new Date("2026-10-06T10:00:00Z"),
  action: "user.roleChange",
  entity: "User",
  entityId: "u2",
  before: { role: "EMPLOYEE" },
  after: { role: "DEPT_HEAD" },
  reason: null,
  ipAddress: null,
  actor: { id: "a1", firstName: "Анна", lastName: "Админ", role: "ADMIN" },
}

test("audit API: ADMIN only, flag audit, paginated rows with actor name", async () => {
  const env: Record<string, string> = { UKETRO_FEATURE_AUDIT: "true" }
  let seen: { skip: number; take: number } | null = null
  const make = (role: Actor["role"], flag = env) =>
    createAuditHandlers({
      env: flag,
      loadActor: async () => actor(role),
      findPage: async (_where, skip, take) => {
        seen = { skip, take }
        return { rows: [row], total: 61 }
      },
    })
  assert.equal((await make("ADMIN", {}).GET(new Request("http://x/api/audit"), ctx)).status, 404)
  for (const role of ["DEPT_HEAD", "CONTRACT_OFFICER", "EMPLOYEE", "TENANT"] as const) {
    assert.equal((await make(role).GET(new Request("http://x/api/audit"), ctx)).status, 404, role)
  }
  const res = await make("ADMIN").GET(new Request("http://x/api/audit?page=2&pageSize=30"), ctx)
  assert.equal(res.status, 200)
  const body = await res.json()
  assert.equal(body.total, 61)
  assert.equal(body.page, 2)
  assert.deepEqual(seen, { skip: 30, take: 30 })
  assert.deepEqual(body.items[0].actor, { id: "a1", name: "Анна Админ", role: "ADMIN" })
  assert.equal(body.items[0].createdAt, "2026-10-06T10:00:00.000Z")

  const bad = await make("ADMIN").GET(new Request("http://x/api/audit?from=yesterday"), ctx)
  assert.equal(bad.status, 400)
  assert.equal((await make("ADMIN").GET(new Request("http://x/api/audit?sql=1"), ctx)).status, 400)
})

test("audit filters map to Prisma where", () => {
  assert.deepEqual(buildAuditWhere({}), {})
  assert.deepEqual(
    buildAuditWhere({ entity: "User", entityId: "u2", actorId: "a1", action: "user.", from: "2026-10-01T00:00:00Z", to: "2026-10-06T23:59:59+07:00" }),
    {
      entity: "User",
      entityId: "u2",
      actorId: "a1",
      action: { startsWith: "user." },
      createdAt: { gte: new Date("2026-10-01T00:00:00Z"), lte: new Date("2026-10-06T23:59:59+07:00") },
    },
  )
})

test("audit surface and menu are ADMIN-only behind the flag", () => {
  for (const path of ["/admin/audit", "/api/audit"]) {
    assert.deepEqual(getStage1Surface(path, "GET", { env: {} }), { kind: "notFound", feature: "audit" })
    assert.deepEqual(getStage1Surface(path, "GET", { env: { UKETRO_FEATURE_AUDIT: "true" } }), { kind: "allow", requiredRoles: ["ADMIN"] })
  }
  assert.ok(!getStage1NavItems("ADMIN").some((item) => item.href === "/admin/audit"))
  assert.equal(getStage1NavItems("ADMIN", { audit: true }).at(-1)?.href, "/admin/audit")
})
