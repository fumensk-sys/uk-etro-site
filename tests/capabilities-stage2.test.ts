import assert from "node:assert/strict"
import test from "node:test"
import { capabilityEnvName, getCapability, STAGE2_CAPABILITIES } from "../lib/capabilities"

test("stage 2 module flags follow the UKETRO_FEATURE_<UPPER_SNAKE> rule", () => {
  assert.deepEqual([...STAGE2_CAPABILITIES], [
    "services",
    "inquiries",
    "employeeCabinet",
    "paidWorks",
    "notifications",
    "premiseAvailability",
    "mail",
    "ingest",
    "migration",
    "departments",
    "audit",
  ])
  for (const name of STAGE2_CAPABILITIES) {
    const snake = name.replace(/[A-Z]/g, (letter) => `_${letter}`).toUpperCase()
    assert.equal(capabilityEnvName(name), `UKETRO_FEATURE_${snake}`)
  }
})

test("stage 2 module flags are fail-closed", () => {
  for (const name of STAGE2_CAPABILITIES) {
    assert.equal(getCapability(name, {}).enabled, false, name)
    assert.equal(getCapability(name, { [capabilityEnvName(name)]: "1" }).enabled, false, name)
    assert.equal(getCapability(name, { [capabilityEnvName(name)]: "true" }).enabled, true, name)
  }
})
