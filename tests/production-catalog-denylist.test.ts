import assert from "node:assert/strict"
import test from "node:test"
import {
  PRODUCTION_DENIED_PREMISE_IDS,
  filterProductionPremises,
  isDeniedDzerzhinskogoAddress,
  isProductionPremiseAllowed,
} from "../lib/production-catalog-policy.mjs"
import { filterPublicCatalog } from "../lib/catalog"

test("policy rejects the four production-denied premise IDs", () => {
  assert.equal(PRODUCTION_DENIED_PREMISE_IDS.length, 4)
  for (const id of PRODUCTION_DENIED_PREMISE_IDS) {
    assert.equal(isProductionPremiseAllowed(id), false)
  }
  assert.equal(isProductionPremiseAllowed("cmslcffhf0003dfcori8sn78p"), true)
})

test("public catalog filter drops denied IDs and Dzerzhinskogo 1/3", () => {
  const filtered = filterPublicCatalog([
    { id: "cmslcffhf0003dfcori8sn78p", address: "Планетная ул., 30" },
    { id: PRODUCTION_DENIED_PREMISE_IDS[0], address: "ok" },
    { id: "safe", address: "пр-т Дзержинского, 1/3" },
    { id: "also-safe", address: "пр-т Дзержинского, 1/4" },
  ])
  assert.deepEqual(filtered.map((item: { id: string }) => item.id), ["cmslcffhf0003dfcori8sn78p", "also-safe"])
  assert.equal(isDeniedDzerzhinskogoAddress("пр-т Дзержинского, 1/3"), true)
  assert.equal(isDeniedDzerzhinskogoAddress("пр-т Дзержинского, 1/4"), false)
  assert.deepEqual(
    filterProductionPremises([{ id: PRODUCTION_DENIED_PREMISE_IDS[1] }, { id: "ok" }]).map((item: { id: string }) => item.id),
    ["ok"],
  )
})
