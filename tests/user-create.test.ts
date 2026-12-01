import assert from "node:assert/strict"
import test from "node:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { parseUserCreate } from "../lib/users/user-create"

const base = {
  firstName: "Иван",
  lastName: "Петров",
  email: "ivan@company.ru",
  phone: "+70000000001",
  role: "TENANT",
  password: "temporary-pass-12",
}

test("create without binding stays valid", () => {
  const parsed = parseUserCreate(base)
  assert.equal(parsed.ok, true)
  if (parsed.ok) assert.equal(parsed.value.premiseId, undefined)
})

test("TENANT may include premise and optional contract", () => {
  const parsed = parseUserCreate({
    ...base,
    premiseId: "p1",
    contract: { number: "Д-1", dateStart: "2026-01-01", dateEnd: "2026-12-31" },
  })
  assert.equal(parsed.ok, true)
  if (parsed.ok) {
    assert.equal(parsed.value.premiseId, "p1")
    assert.equal(parsed.value.contract?.number, "Д-1")
  }
})

test("staff roles reject premise or contract with 422", () => {
  for (const role of ["EMPLOYEE", "ADMIN", "DEPT_HEAD", "CONTRACT_OFFICER"]) {
    const parsed = parseUserCreate({ ...base, role, premiseId: "p1" })
    assert.equal(parsed.ok, false)
    if (!parsed.ok) assert.equal(parsed.status, 422)
  }
})

test("unknown fields are 422 and role is not escalated past allowlist", () => {
  const extra = parseUserCreate({ ...base, extra: true })
  assert.equal(extra.ok, false)
  if (!extra.ok) assert.equal(extra.status, 422)
  const land = parseUserCreate({ ...base, role: "LANDLORD" })
  assert.equal(land.ok, false)
})

test("contract without premiseId is 422", () => {
  const parsed = parseUserCreate({ ...base, contract: { number: "Д-1", dateStart: "2026-01-01" } })
  assert.equal(parsed.ok, false)
  if (!parsed.ok) assert.equal(parsed.status, 422)
})

test("create form shows TENANT binding fields and staff rights hint", () => {
  const source = readFileSync(join(process.cwd(), "app/admin/users/page.tsx"), "utf8")
  assert.match(source, /htmlFor=\"premiseId\"/)
  assert.match(source, /Договор \(необязательно\)/)
  assert.match(source, /Сотрудник: свои задания/)
  assert.match(source, /autoComplete="new-password"/)
  assert.match(source, /name="temporaryPassword"/)
})
