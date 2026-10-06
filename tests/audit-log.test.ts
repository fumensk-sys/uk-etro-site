import assert from "node:assert/strict"
import test from "node:test"
import { buildAuditRow, diffAuditPayload, sanitizeAuditPayload } from "../lib/audit/log"

test("audit payload drops secrets and keeps dates as ISO strings", () => {
  const clean = sanitizeAuditPayload({
    role: "ADMIN",
    password: "x",
    passwordHash: "y",
    resetToken: "z",
    nested: { authorization: "Bearer q", ok: 1 },
    when: new Date("2026-10-06T00:00:00Z"),
    skipped: undefined,
  })
  assert.deepEqual(clean, { role: "ADMIN", nested: { ok: 1 }, when: "2026-10-06T00:00:00.000Z" })
})

test("with before and after only changed fields are stored", () => {
  assert.deepEqual(
    diffAuditPayload({ role: "EMPLOYEE", departmentId: null, isActive: true }, { role: "DEPT_HEAD", departmentId: null, isActive: true }),
    { before: { role: "EMPLOYEE" }, after: { role: "DEPT_HEAD" } },
  )
  assert.deepEqual(diffAuditPayload(null, { name: "А" }), { before: null, after: { name: "А" } })
})

test("audit row trims meta and keeps reason", () => {
  const row = buildAuditRow({
    actorId: "a",
    action: "user.roleChange",
    entity: "User",
    entityId: "u",
    before: { role: "EMPLOYEE" },
    after: { role: "ADMIN" },
    reason: "перевод",
    meta: { ip: "127.0.0.1", userAgent: "x".repeat(600) },
  })
  assert.equal(row.reason, "перевод")
  assert.equal(row.ipAddress, "127.0.0.1")
  assert.equal(row.userAgent?.length, 512)
  assert.deepEqual(row.after, { role: "ADMIN" })
})
