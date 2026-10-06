import assert from "node:assert/strict"
import test from "node:test"
import {
  getRoleAccess,
  getStage1NavItems,
  isCreatableRole,
  isStaffRole,
  STAFF_ROLES,
  UnsupportedProductionRoleError,
} from "../lib/role-policy"
import { getAuthenticatedLoginRedirect } from "../lib/auth/login-redirect"
import { getDefaultRouteForRole, isSupportedAuthRole } from "../lib/auth"

test("ADMIN receives account-management access", () => {
  assert.deepEqual(getRoleAccess("ADMIN"), {
    dashboard: true,
    users: true,
    helpdeskPlaceholder: false,
  })
})

test("EMPLOYEE receives helpdesk without account management", () => {
  assert.deepEqual(getRoleAccess("EMPLOYEE"), {
    dashboard: true,
    users: false,
    helpdeskPlaceholder: false,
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

test("DEPT_HEAD and CONTRACT_OFFICER are staff roles without account management", () => {
  for (const role of ["DEPT_HEAD", "CONTRACT_OFFICER"]) {
    assert.deepEqual(getRoleAccess(role), {
      dashboard: true,
      users: false,
      helpdeskPlaceholder: false,
    })
    assert.equal(isStaffRole(role), true)
    assert.equal(isCreatableRole(role), true)
    assert.equal(getAuthenticatedLoginRedirect(role), "/admin")
    assert.equal(getDefaultRouteForRole(role), "/admin")
    assert.equal(isSupportedAuthRole(role), true)
    assert.deepEqual(
      getStage1NavItems(role as "DEPT_HEAD" | "CONTRACT_OFFICER").map((item) => item.href),
      ["/admin", "/admin/leads", "/admin/requests"],
    )
  }
})

test("staff roles are exactly ADMIN, DEPT_HEAD, CONTRACT_OFFICER and EMPLOYEE", () => {
  assert.deepEqual([...STAFF_ROLES], ["ADMIN", "DEPT_HEAD", "CONTRACT_OFFICER", "EMPLOYEE"])
  for (const role of ["TENANT", "LANDLORD", "LEAD", "", null, undefined]) {
    assert.equal(isStaffRole(role), false)
  }
  assert.equal(isCreatableRole("LANDLORD"), false)
  assert.equal(isSupportedAuthRole("LEAD"), false)
})
