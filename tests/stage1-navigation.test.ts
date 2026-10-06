import assert from "node:assert/strict"
import test from "node:test"
import { getStage1NavItems } from "../lib/role-policy"

const forbidden = [
  "/dashboard/meters",
  "/dashboard/notifications",
  "/dashboard/settings",
  "/admin/settings",
  "/landlord",
  "/rate-request",
]

function hrefs(role: "ADMIN" | "EMPLOYEE" | "TENANT") {
  return getStage1NavItems(role).map((item) => item.href)
}

test("each role sees only the approved Stage-1 links", () => {
  assert.deepEqual(hrefs("ADMIN"), ["/admin", "/admin/users", "/admin/properties", "/admin/contracts", "/admin/leads", "/admin/requests", "/admin/reports", "/admin/templates"])
  assert.deepEqual(hrefs("EMPLOYEE"), ["/admin", "/admin/leads", "/admin/requests"])
  assert.deepEqual(hrefs("TENANT"), ["/dashboard", "/dashboard/contracts", "/dashboard/requests"])
})

test("employee cabinet link appears for EMPLOYEE only when its flag is on", () => {
  assert.deepEqual(
    getStage1NavItems("EMPLOYEE", { employeeCabinet: true }).map((item) => item.href),
    ["/admin", "/admin/leads", "/admin/requests", "/employee"],
  )
  assert.deepEqual(getStage1NavItems("ADMIN", { employeeCabinet: true }).map((item) => item.href), hrefs("ADMIN"))
  assert.deepEqual(getStage1NavItems("TENANT", { employeeCabinet: true }).map((item) => item.href), hrefs("TENANT"))
})

test("stage-1 navigation excludes closed next-stage modules", () => {
  for (const role of ["ADMIN", "EMPLOYEE", "TENANT"] as const) {
    const set = new Set(hrefs(role))
    for (const href of forbidden) {
      assert.equal(set.has(href), false, `${role} ${href}`)
    }
  }
})
