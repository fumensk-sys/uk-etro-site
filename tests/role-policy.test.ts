import assert from "node:assert/strict"
import test from "node:test"
import { getRoleAccess, UnsupportedProductionRoleError } from "../lib/role-policy"

test("ADMIN receives account-management access", () => {
  assert.deepEqual(getRoleAccess("ADMIN"), {
    dashboard: true,
    users: true,
    helpdeskPlaceholder: false,
  })
})

test("EMPLOYEE receives only the admin shell and helpdesk placeholder", () => {
  assert.deepEqual(getRoleAccess("EMPLOYEE"), {
    dashboard: true,
    users: false,
    helpdeskPlaceholder: true,
  })
})

test("TENANT receives the tenant dashboard only", () => {
  assert.deepEqual(getRoleAccess("TENANT"), {
    dashboard: true,
    users: false,
    helpdeskPlaceholder: false,
  })
})

test("LANDLORD and LEAD are unsupported production roles", () => {
  assert.throws(() => getRoleAccess("LANDLORD"), UnsupportedProductionRoleError)
  assert.throws(() => getRoleAccess("LEAD"), UnsupportedProductionRoleError)
})
