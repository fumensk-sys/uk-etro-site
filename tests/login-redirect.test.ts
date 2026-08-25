import assert from "node:assert/strict"
import test from "node:test"
import { UnsupportedProductionRoleError } from "../lib/role-policy"
import { getAuthenticatedLoginRedirect } from "../lib/auth/login-redirect"

test("authenticated ADMIN is sent to /admin", () => {
  assert.equal(getAuthenticatedLoginRedirect("ADMIN"), "/admin")
})

test("authenticated TENANT is sent to /dashboard", () => {
  assert.equal(getAuthenticatedLoginRedirect("TENANT"), "/dashboard")
})

test("authenticated EMPLOYEE is sent to /admin", () => {
  assert.equal(getAuthenticatedLoginRedirect("EMPLOYEE"), "/admin")
})

test("LANDLORD and LEAD cannot resolve a login redirect", () => {
  assert.throws(() => getAuthenticatedLoginRedirect("LANDLORD"), UnsupportedProductionRoleError)
  assert.throws(() => getAuthenticatedLoginRedirect("LEAD"), UnsupportedProductionRoleError)
})
