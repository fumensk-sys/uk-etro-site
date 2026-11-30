import assert from "node:assert/strict"
import test from "node:test"
import { UnsupportedProductionRoleError } from "../lib/role-policy"
import { getAuthenticatedLoginRedirect, safeNextPath } from "../lib/auth/login-redirect"
import { getDefaultRouteForRole } from "../lib/auth"

test("authenticated ADMIN is sent to /admin", () => {
  assert.equal(getAuthenticatedLoginRedirect("ADMIN"), "/admin")
})

test("authenticated TENANT is sent to /dashboard", () => {
  assert.equal(getAuthenticatedLoginRedirect("TENANT"), "/dashboard")
})

test("authenticated EMPLOYEE is sent to /admin while the employee cabinet is off", () => {
  assert.equal(getAuthenticatedLoginRedirect("EMPLOYEE", {}), "/admin")
})

test("authenticated EMPLOYEE is always sent to /employee when the cabinet is on", () => {
  const on = { UKETRO_FEATURE_EMPLOYEE_CABINET: "true" }
  assert.equal(getAuthenticatedLoginRedirect("EMPLOYEE", on), "/employee")
  assert.equal(getDefaultRouteForRole("EMPLOYEE", on), "/employee")
  // Другие роли кабинет мастера не затрагивает.
  assert.equal(getAuthenticatedLoginRedirect("DEPT_HEAD", on), "/admin")
  assert.equal(getDefaultRouteForRole("ADMIN", on), "/admin")
  assert.equal(getDefaultRouteForRole("TENANT", on), "/dashboard")
  // Возврат на /admin после входа мастеру не подставляется; задание из ссылки остаётся.
  assert.equal(safeNextPath("/admin/requests", "EMPLOYEE", on), null)
  assert.equal(safeNextPath("/admin", "EMPLOYEE", on), null)
  assert.equal(safeNextPath("/employee/tasks/t1", "EMPLOYEE", on), "/employee/tasks/t1")
  assert.equal(safeNextPath("/admin/requests", "DEPT_HEAD", on), "/admin/requests")
})

test("LANDLORD and LEAD cannot resolve a login redirect", () => {
  assert.throws(() => getAuthenticatedLoginRedirect("LANDLORD"), UnsupportedProductionRoleError)
  assert.throws(() => getAuthenticatedLoginRedirect("LEAD"), UnsupportedProductionRoleError)
})

// Флаги как в production (.env.example): кабинет арендатора с заявками и документами включён.
const PRODUCTION_FLAGS = { UKETRO_FEATURE_HELPDESK: "true", UKETRO_FEATURE_DOCUMENTS: "true" }

test("login returns to the cabinet page the proxy sent the user from", () => {
  assert.equal(safeNextPath("/dashboard/requests/r1", "TENANT", PRODUCTION_FLAGS), "/dashboard/requests/r1")
  assert.equal(safeNextPath("/dashboard/requests?status=open#top", "TENANT", PRODUCTION_FLAGS), "/dashboard/requests?status=open#top")
  assert.equal(safeNextPath("/admin/requests/r1", "EMPLOYEE", PRODUCTION_FLAGS), "/admin/requests/r1")
})

test("login never redirects to another site", () => {
  for (const next of [
    "https://evil.example/dashboard",
    "//evil.example/dashboard",
    "/\\evil.example/dashboard",
    "/\t/evil.example",
    "\\evil.example",
    "javascript:alert(1)",
    "dashboard",
    "",
  ]) {
    assert.equal(safeNextPath(next, "TENANT", PRODUCTION_FLAGS), null, JSON.stringify(next))
  }
  assert.equal(safeNextPath(["/dashboard"], "TENANT", PRODUCTION_FLAGS), null)
  assert.equal(safeNextPath("/" + "a".repeat(3000), "TENANT", PRODUCTION_FLAGS), null)
})

test("login ignores a return address the role cannot open", () => {
  assert.equal(safeNextPath("/admin/users", "TENANT", PRODUCTION_FLAGS), null)
  assert.equal(safeNextPath("/dashboard/requests", "ADMIN", PRODUCTION_FLAGS), null)
  assert.equal(safeNextPath("/api/users", "ADMIN", PRODUCTION_FLAGS), null)
  assert.equal(safeNextPath("/login", "ADMIN", PRODUCTION_FLAGS), null)
  assert.equal(safeNextPath("/no-such-page", "ADMIN", PRODUCTION_FLAGS), null)
  assert.equal(safeNextPath("/dashboard", "LANDLORD", PRODUCTION_FLAGS), null)
  // Модуль Этапа 2 выключен: его страница отдаёт 404, вход ведёт на страницу роли.
  assert.equal(safeNextPath("/employee", "EMPLOYEE", { UKETRO_FEATURE_EMPLOYEE_CABINET: "false" }), null)
  assert.equal(safeNextPath("/employee", "EMPLOYEE", { UKETRO_FEATURE_EMPLOYEE_CABINET: "true" }), "/employee")
})

