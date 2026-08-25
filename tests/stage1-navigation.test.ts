import assert from "node:assert/strict"
import test from "node:test"
import { getStage1NavItems } from "../lib/role-policy"

const forbidden = [
  "/dashboard/contracts",
  "/dashboard/requests",
  "/dashboard/meters",
  "/dashboard/notifications",
  "/dashboard/settings",
  "/admin/properties",
  "/admin/contracts",
  "/admin/requests",
  "/admin/reports",
  "/admin/settings",
  "/admin/templates",
  "/admin/leads",
  "/landlord",
  "/rate-request",
]

function hrefs(role: "ADMIN" | "EMPLOYEE" | "TENANT") {
  return getStage1NavItems(role).map((item) => item.href)
}

test("each role sees only the approved Stage-1 links", () => {
  assert.deepEqual(hrefs("ADMIN"), ["/admin", "/admin/users"])
  assert.deepEqual(hrefs("EMPLOYEE"), ["/admin"])
  assert.deepEqual(hrefs("TENANT"), ["/dashboard"])
})

test("stage-1 navigation excludes closed next-stage modules", () => {
  for (const role of ["ADMIN", "EMPLOYEE", "TENANT"] as const) {
    const set = new Set(hrefs(role))
    for (const href of forbidden) {
      assert.equal(set.has(href), false, `${role} ${href}`)
    }
  }
})
