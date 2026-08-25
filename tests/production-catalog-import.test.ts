import assert from "node:assert/strict"
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import {
  createProductionCatalogImporter,
  readCatalogManifest,
} from "../scripts/import-production-catalog.mjs"
import { packageCatalogAssets } from "../scripts/package-production-catalog-assets.mjs"

function memoryGraph() {
  const buildings: string[] = []
  const premises: string[] = []
  const photos: string[] = []
  const revisions: string[] = []
  return {
    buildings,
    premises,
    photos,
    revisions,
    store: {
      async readGraph() {
        return { buildings: [...buildings], premises: [...premises], photos: [...photos] }
      },
      async acquireLock() {},
      async releaseLock() {},
      async transaction(work: (tx: {
        insertBuilding: (row: { id: string; landlordId: null }) => Promise<void>
        insertPremise: (row: { id: string; monthlyRent: number }) => Promise<void>
        insertPhoto: (row: { id: string }) => Promise<void>
        writeRevision: (row: { manifestSha256: string }) => Promise<void>
      }) => Promise<void>) {
        await work({
          async insertBuilding(row) {
            assert.equal(row.landlordId, null)
            buildings.push(row.id)
          },
          async insertPremise(row) {
            assert.equal(Number.isInteger(Math.round(row.monthlyRent * 100)), true)
            premises.push(row.id)
          },
          async insertPhoto(row) {
            photos.push(row.id)
          },
          async writeRevision(row) {
            revisions.push(row.manifestSha256)
          },
        })
      },
    },
  }
}

test("importer inserts explicit IDs on empty graph and noops on exact graph", async () => {
  const { catalog, actualSha, tsv } = readCatalogManifest()
  const graph = memoryGraph()
  const importer = createProductionCatalogImporter({
    ...graph.store,
    async readManifest() {
      return { catalog, actualSha, tsv }
    },
  })
  const approval = { confirmed: true, change: "17to7", manifestSha256: actualSha }
  const first = await importer({ approval })
  assert.equal(first.status, "inserted")
  assert.equal(graph.buildings.length, 7)
  assert.equal(graph.premises.length, 7)
  assert.equal(graph.photos.length, 85)
  assert.equal(graph.revisions[0], actualSha)
  const second = await importer({ approval })
  assert.equal(second.status, "noop")
  assert.equal(graph.buildings.length, 7)
})

test("importer requires owner approval and rejects a different graph", async () => {
  const { catalog, actualSha, tsv } = readCatalogManifest()
  const graph = memoryGraph()
  graph.buildings.push("other")
  const importer = createProductionCatalogImporter({
    ...graph.store,
    async readManifest() {
      return { catalog, actualSha, tsv }
    },
  })
  await assert.rejects(() => importer({}), /CATALOG_OWNER_APPROVAL_REQUIRED/)
  await assert.rejects(
    () => importer({ approval: { confirmed: true, change: "17to7", manifestSha256: actualSha } }),
    /CATALOG_GRAPH_CONFLICT/,
  )
})

test("asset packager copies only manifest files and rejects traversal", () => {
  const temp = mkdtempSync(join(tmpdir(), "uketro-assets-"))
  const source = join(temp, "src")
  const dest = join(temp, "dest")
  mkdirSync(join(source, "properties", "object-1"), { recursive: true })
  writeFileSync(join(source, "properties", "object-1", "a.png"), "ok")
  const tsv = "A".repeat(64) + "\t2\tproperties/object-1/a.png\n"
  const result = packageCatalogAssets({ sourceRoot: source, manifestTsv: tsv, destinationRoot: dest })
  assert.equal(result.files, 1)
  assert.throws(
    () =>
      packageCatalogAssets({
        sourceRoot: source,
        manifestTsv: "B".repeat(64) + "\t1\t../secret\n",
        destinationRoot: dest,
      }),
    /ASSET_PATH_REJECTED/,
  )
})
