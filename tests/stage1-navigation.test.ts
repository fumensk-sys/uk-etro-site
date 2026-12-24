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

function hrefs(role: Parameters<typeof getStage1NavItems>[0]) {
  return getStage1NavItems(role).map((item) => item.href)
}

test("each role sees only the approved Stage-1 links", () => {
  assert.deepEqual(hrefs("ADMIN"), ["/admin", "/admin/users", "/admin/properties", "/admin/contracts", "/admin/leads", "/admin/requests", "/admin/reports", "/admin/templates"])
  // «Заявки на аренду» с телефонами заявителей (152-ФЗ) и «Объекты»/«Документы»: администратору и договорному отделу.
  assert.deepEqual(hrefs("EMPLOYEE"), ["/admin", "/admin/requests"])
  assert.deepEqual(hrefs("DEPT_HEAD"), ["/admin", "/admin/requests"])
  assert.deepEqual(hrefs("CONTRACT_OFFICER"), ["/admin", "/admin/properties", "/admin/contracts", "/admin/leads", "/admin/requests"])
  assert.deepEqual(hrefs("TENANT"), ["/dashboard", "/dashboard/contracts", "/dashboard/requests"])

  const adminLeads = getStage1NavItems("ADMIN").find((item) => item.href === "/admin/leads")
  const officerLeads = getStage1NavItems("CONTRACT_OFFICER").find((item) => item.href === "/admin/leads")
  assert.equal(adminLeads?.name, "Заявки на аренду")
  assert.equal(officerLeads?.name, "Заявки на аренду")
})

test("sidebar hides duplicate charges link while keeping meters entry for all staff", () => {
  for (const role of ["ADMIN", "DEPT_HEAD", "CONTRACT_OFFICER", "EMPLOYEE"] as const) {
    const items = getStage1NavItems(role, { meters: true })
    assert.equal(items.some((item) => item.href === "/admin/meters" && item.name === "Приборы учёта"), true, role)
    assert.equal(items.some((item) => item.href === "/admin/charges"), false, `${role} should access charges via meters tabs`)
  }
})

test("employee cabinet link appears for EMPLOYEE and DEPT_HEAD only when its flag is on", () => {
  const withCabinet = (role: Parameters<typeof getStage1NavItems>[0]) =>
    getStage1NavItems(role, { employeeCabinet: true }).map((item) => item.href)
  assert.deepEqual(withCabinet("EMPLOYEE"), ["/admin", "/admin/requests", "/employee"])
  assert.deepEqual(withCabinet("DEPT_HEAD"), ["/admin", "/admin/requests", "/employee"])
  assert.equal(withCabinet("CONTRACT_OFFICER").includes("/employee"), false)
  assert.equal(withCabinet("ADMIN").includes("/employee"), false)
  assert.equal(withCabinet("TENANT").includes("/employee"), false)
  assert.equal(getStage1NavItems("EMPLOYEE").some((item) => item.href === "/employee"), false)
})

test("premise availability link appears for staff the layout lets into the section when its flag is on", () => {
  // Layout передаёт premiseAvailability только тем, кому открыт раздел (lib/premises/access.ts).
  const withAvailability = (role: Parameters<typeof getStage1NavItems>[0]) =>
    getStage1NavItems(role, { premiseAvailability: true }).map((item) => item.href)
  assert.deepEqual(withAvailability("ADMIN").slice(0, 4), ["/admin", "/admin/users", "/admin/properties", "/admin/availability"])
  assert.deepEqual(withAvailability("DEPT_HEAD"), ["/admin", "/admin/requests", "/admin/availability"])
  assert.deepEqual(withAvailability("CONTRACT_OFFICER"), [
    "/admin",
    "/admin/properties",
    "/admin/availability",
    "/admin/contracts",
    "/admin/leads",
    "/admin/requests",
  ])
  assert.deepEqual(withAvailability("EMPLOYEE"), ["/admin", "/admin/requests", "/admin/availability"])
  assert.equal(withAvailability("TENANT").includes("/admin/availability"), false)
  assert.equal(getStage1NavItems("ADMIN").some((item) => item.href === "/admin/availability"), false)
  assert.equal(getStage1NavItems("DEPT_HEAD", { premiseAvailability: false }).some((item) => item.href === "/admin/availability"), false)
})

test("protocol settings link is ADMIN-only and appears with the notifications flag", () => {
  const withSettings = (role: Parameters<typeof getStage1NavItems>[0]) =>
    getStage1NavItems(role, { notifications: true }).map((item) => item.href)
  assert.equal(withSettings("ADMIN").includes("/admin/settings"), true)
  for (const role of ["DEPT_HEAD", "CONTRACT_OFFICER", "EMPLOYEE", "TENANT"] as const) {
    assert.equal(withSettings(role).includes("/admin/settings"), false, role)
  }
  assert.equal(getStage1NavItems("ADMIN").some((item) => item.href === "/admin/settings"), false)
})

test("stage-1 navigation excludes closed next-stage modules", () => {
  for (const role of ["ADMIN", "EMPLOYEE", "TENANT"] as const) {
    const set = new Set(hrefs(role))
    for (const href of forbidden) {
      assert.equal(set.has(href), false, `${role} ${href}`)
    }
  }
})
