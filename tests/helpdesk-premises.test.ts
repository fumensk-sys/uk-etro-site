import assert from "node:assert/strict"
import test from "node:test"
import { createHelpdeskPremisesHandler } from "../lib/helpdesk-premises-route"

const catalog = [
  { id: "p1", number: "1", title: "Офис", floor: 2, area: 40, status: "FREE", tenantId: null, building: { name: "A", address: "ул. 1" } },
  { id: "p2", number: "2", title: "Склад", floor: 1, area: 80, status: "OCCUPIED", tenantId: "t1", building: { name: "B", address: "ул. 2" } },
]

function handler(env: Record<string, string>, user: { id: string; role: string } | null) {
  return createHelpdeskPremisesHandler({
    env,
    requireUser: async () => user,
    listPremises: async () => catalog,
  })
}

test("helpdesk premises stay closed when helpdesk is disabled", async () => {
  const response = await handler({ UKETRO_FEATURE_HELPDESK: "false" }, { id: "a", role: "ADMIN" })()
  assert.equal(response.status, 404)
  assert.equal((await response.json()).error, "FEATURE_DISABLED")
})

test("anonymous caller cannot read helpdesk premises", async () => {
  const response = await handler({ UKETRO_FEATURE_HELPDESK: "true" }, null)()
  assert.equal(response.status, 401)
})

test("admin and employee see the catalog even if adminProperties is off", async () => {
  const env = { UKETRO_FEATURE_HELPDESK: "true", UKETRO_FEATURE_ADMIN_PROPERTIES: "false" }
  for (const role of ["ADMIN", "EMPLOYEE"] as const) {
    const response = await handler(env, { id: "a", role })()
    assert.equal(response.status, 200)
    const body = await response.json()
    assert.equal(body.premises.length, 2)
    assert.equal(response.headers.get("Cache-Control"), "no-store")
  }
})

test("tenant only sees assigned premises", async () => {
  const response = await handler({ UKETRO_FEATURE_HELPDESK: "true" }, { id: "t1", role: "TENANT" })()
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.deepEqual(body.premises.map((item: { id: string }) => item.id), ["p2"])
})
