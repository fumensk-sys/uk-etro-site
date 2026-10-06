import assert from "node:assert/strict"
import test from "node:test"
import { getCapability, type Capability } from "../lib/capabilities"

const ALL_CAPABILITIES: Capability[] = [
  "documents",
  "helpdesk",
  "adminProperties",
  "adminDocuments",
  "reports",
  "ratings",
  "excelExport",
  "landlord",
  "oneC",
  "sbis",
  "webhooks",
  "dragAndDrop",
  "complexEmailTemplates",
  "meters",
  "tenantNotifications",
  "tenantSettings",
  "adminSettings",
  "employeeCabinet",
]

test("missing stage-2 flag is fail-closed", () => {
  assert.deepEqual(getCapability("documents", {}), {
    enabled: false,
    reason: "next-stage",
  })
})

test("only the exact string true enables a capability", () => {
  assert.equal(getCapability("documents", { UKETRO_FEATURE_DOCUMENTS: "TRUE" }).enabled, false)
  assert.equal(getCapability("documents", { UKETRO_FEATURE_DOCUMENTS: "1" }).enabled, false)
  assert.equal(getCapability("documents", { UKETRO_FEATURE_DOCUMENTS: "True" }).enabled, false)
  assert.equal(getCapability("documents", { UKETRO_FEATURE_DOCUMENTS: "yes" }).enabled, false)
  assert.equal(getCapability("documents", { UKETRO_FEATURE_DOCUMENTS: "true" }).enabled, true)
})

test("every known capability is fail-closed when its flag is absent", () => {
  for (const name of ALL_CAPABILITIES) {
    assert.deepEqual(getCapability(name, {}), {
      enabled: false,
      reason: "next-stage",
    })
  }
})

test("enabled capability reports stage-1 reason", () => {
  assert.deepEqual(getCapability("helpdesk", { UKETRO_FEATURE_HELPDESK: "true" }), {
    enabled: true,
    reason: "stage-1",
  })
})
