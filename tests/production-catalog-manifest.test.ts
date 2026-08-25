import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { CATALOG_INVARIANTS, DIRECTORY_TREE_HASHES } from "../lib/production-catalog-policy.mjs"
import { readCatalogManifest, validateCatalogManifest } from "../scripts/import-production-catalog.mjs"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")

test("committed catalog manifest matches invariants and sha256 sidecar", () => {
  const { catalog, actualSha, tsv } = readCatalogManifest(root)
  validateCatalogManifest(catalog, tsv)
  const jsonBytes = readFileSync(join(root, "data/catalog/production-catalog-20260824.json"))
  const sidecar = readFileSync(join(root, "data/catalog/production-catalog-20260824.sha256"), "utf8").trim()
  assert.equal(createHash("sha256").update(jsonBytes).digest("hex").toUpperCase(), sidecar)
  assert.equal(actualSha, sidecar)
  assert.equal(catalog.buildings.length, 7)
  assert.equal(catalog.premises.length, 7)
  assert.equal(catalog.photos.length, 85)
  assert.equal(catalog.provenanceSqliteSha256, CATALOG_INVARIANTS.provenanceSqliteSha256)
  assert.equal(Object.keys(DIRECTORY_TREE_HASHES).length, 7)
})
