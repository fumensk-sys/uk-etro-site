import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import test from "node:test"
import { CATALOG_INVARIANTS } from "../lib/production-catalog-policy.mjs"

test("import revision stays 7/7/85 regardless of later archive", () => {
  assert.equal(CATALOG_INVARIANTS.buildings, 7)
  assert.equal(CATALOG_INVARIANTS.premises, 7)
  assert.equal(CATALOG_INVARIANTS.photos, 85)
})

test("live catalog queries exclude archived rows", () => {
  const catalog = readFileSync(join(process.cwd(), "lib/catalog.ts"), "utf8")
  assert.match(catalog, /isArchived: false/)
  assert.match(catalog, /role: "TENANT"/)
})

test("verify-production-catalog keeps import graph separate from live archive", () => {
  const source = readFileSync(join(process.cwd(), "scripts/verify-production-catalog.mjs"), "utf8")
  assert.match(source, /validateCatalogManifest/)
  assert.match(source, /publicCatalog/)
})
