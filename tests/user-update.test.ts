import assert from "node:assert/strict"
import test from "node:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { parseUserUpdate } from "../lib/users/user-update"

test("PUT allowlist rejects role and password but accepts email", () => {
  assert.equal(parseUserUpdate({ role: "ADMIN" }, "TENANT").ok, false)
  assert.equal(parseUserUpdate({ password: "x" }, "TENANT").ok, false)
  const email = parseUserUpdate({ email: "a@b.c" }, "TENANT")
  assert.equal(email.ok, true)
})

test("premiseId is only valid for TENANT", () => {
  const admin = parseUserUpdate({ premiseId: "p1" }, "ADMIN")
  assert.equal(admin.ok, false)
  if (!admin.ok) assert.equal(admin.status, 422)
  const tenant = parseUserUpdate({ premiseId: "p1" }, "TENANT")
  assert.equal(tenant.ok, true)
})

test("name phone and isActive are accepted together", () => {
  const parsed = parseUserUpdate(
    { firstName: "Анна", lastName: "Иванова", phone: "+7", isActive: true },
    "EMPLOYEE",
  )
  assert.equal(parsed.ok, true)
  if (parsed.ok) {
    assert.equal(parsed.patch.firstName, "Анна")
    assert.equal(parsed.patch.isActive, true)
  }
})

test("admin users card has edit action with premise binding for tenants", () => {
  const source = readFileSync(join(process.cwd(), "app/admin/users/page.tsx"), "utf8")
  assert.match(source, /Редактировать/)
  assert.match(source, /\/api\/helpdesk\/premises/)
  assert.match(source, /premiseId/)
})

test("role changes stay inside staff and department is only for staff", () => {
  const staff = parseUserUpdate({ role: "DEPT_HEAD", departmentId: "d1" }, "EMPLOYEE")
  assert.deepEqual(staff, { ok: true, patch: { role: "DEPT_HEAD", departmentId: "d1" } })
  assert.deepEqual(parseUserUpdate({ departmentId: null }, "CONTRACT_OFFICER"), { ok: true, patch: { departmentId: null } })
  for (const [body, role] of [
    [{ role: "TENANT" }, "EMPLOYEE"],
    [{ role: "ADMIN" }, "TENANT"],
    [{ role: "LANDLORD" }, "ADMIN"],
    [{ role: 7 }, "ADMIN"],
  ] as const) {
    const parsed = parseUserUpdate(body, role)
    assert.equal(parsed.ok, false)
    if (!parsed.ok) assert.equal(parsed.status, 400)
  }
  const tenant = parseUserUpdate({ departmentId: "d1" }, "TENANT")
  assert.equal(tenant.ok, false)
  if (!tenant.ok) assert.equal(tenant.status, 422)
  assert.equal(parseUserUpdate({ departmentId: "" }, "EMPLOYEE").ok, false)
})
