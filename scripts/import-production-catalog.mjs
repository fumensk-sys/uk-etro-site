import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import {
  CATALOG_INVARIANTS,
  DENIED_ASSET_DIRECTORIES,
  PRODUCTION_DENIED_PREMISE_IDS,
  isDeniedDzerzhinskogoAddress,
  kopecksToRubles,
  rublesToKopecks,
} from "../lib/production-catalog-policy.mjs"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")

export function readCatalogManifest(base = root) {
  const jsonPath = join(base, "data/catalog/production-catalog-20260824.json")
  const shaPath = join(base, "data/catalog/production-catalog-20260824.sha256")
  const tsvPath = join(base, "data/catalog/catalog-assets.manifest.sha256.tsv")
  const jsonBytes = readFileSync(jsonPath)
  const expectedSha = readFileSync(shaPath, "utf8").trim().toUpperCase()
  const actualSha = createHash("sha256").update(jsonBytes).digest("hex").toUpperCase()
  if (actualSha !== expectedSha) {
    throw new Error("CATALOG_MANIFEST_HASH_MISMATCH")
  }
  const catalog = JSON.parse(jsonBytes.toString("utf8"))
  const tsv = readFileSync(tsvPath, "utf8")
  return { catalog, actualSha, tsv }
}

export function validateCatalogManifest(catalog, tsv) {
  const errors = []
  if (catalog.buildings?.length !== 7) errors.push("buildings")
  if (catalog.premises?.length !== 7) errors.push("premises")
  if (catalog.photos?.length !== 85) errors.push("photos")
  const area = Number(catalog.premises.reduce((sum, item) => sum + item.area, 0).toFixed(1))
  const rent = catalog.premises.reduce((sum, item) => sum + item.monthlyRentKopecks, 0)
  if (area !== CATALOG_INVARIANTS.totalArea) errors.push("area")
  if (rent !== CATALOG_INVARIANTS.totalMonthlyRentKopecks) errors.push("rent")
  for (const premise of catalog.premises) {
    const count = catalog.photos.filter((photo) => photo.premiseId === premise.id).length
    if (count < 5) errors.push("photos-per-premise")
    if (PRODUCTION_DENIED_PREMISE_IDS.includes(premise.id)) errors.push("denied-premise")
    if (String(premise.id).startsWith("cmr7")) errors.push("demo-premise")
    const building = catalog.buildings.find((item) => item.id === premise.buildingId)
    if (building && isDeniedDzerzhinskogoAddress(building.address)) errors.push("denied-address")
    const rubles = kopecksToRubles(premise.monthlyRentKopecks)
    if (rublesToKopecks(rubles) !== premise.monthlyRentKopecks) errors.push("kopeck-roundtrip")
  }
  if (catalog.provenanceSqliteSha256 !== CATALOG_INVARIANTS.provenanceSqliteSha256) {
    errors.push("provenance")
  }
  const lines = tsv.trim().split(/\r?\n/)
  if (lines.length !== 85) errors.push("tsv-count")
  let bytes = 0
  let previous = ""
  for (const line of lines) {
    const [digest, size, rel] = line.split("\t")
    if (!/^[0-9A-F]{64}$/.test(digest)) errors.push("tsv-sha")
    bytes += Number(size)
    if (rel <= previous) errors.push("tsv-sort")
    previous = rel
    if (DENIED_ASSET_DIRECTORIES.some((dir) => rel.includes(`/${dir}/`) || rel.endsWith(`/${dir}`))) {
      errors.push("denied-asset-dir")
    }
    if (rel.includes("..")) errors.push("traversal")
  }
  if (bytes !== CATALOG_INVARIANTS.assetBytes) errors.push("tsv-bytes")
  if (errors.length) {
    throw new Error(`CATALOG_MANIFEST_INVALID:${[...new Set(errors)].join(",")}`)
  }
}

export function requireOwnerApproval(approval) {
  if (
    !approval ||
    approval.confirmed !== true ||
    approval.change !== "17to7" ||
    typeof approval.manifestSha256 !== "string" ||
    approval.manifestSha256.length !== 64
  ) {
    throw new Error("CATALOG_OWNER_APPROVAL_REQUIRED")
  }
}

function graphSignature(catalog) {
  return {
    buildings: catalog.buildings.map((item) => item.id).sort(),
    premises: catalog.premises.map((item) => item.id).sort(),
    photos: catalog.photos.map((item) => item.id).sort(),
  }
}

export function createProductionCatalogImporter(deps) {
  return async function importProductionCatalog(input = {}) {
    const { catalog, actualSha, tsv } = deps.readManifest ? await deps.readManifest() : readCatalogManifest(input.base)
    if (input.expectedManifestSha && input.expectedManifestSha !== actualSha) {
      throw new Error("CATALOG_MANIFEST_HASH_MISMATCH")
    }
    validateCatalogManifest(catalog, tsv)
    requireOwnerApproval(input.approval)
    await deps.acquireLock()
    try {
      const existing = await deps.readGraph()
      const expected = graphSignature(catalog)
      const same =
        JSON.stringify(existing.buildings.sort()) === JSON.stringify(expected.buildings) &&
        JSON.stringify(existing.premises.sort()) === JSON.stringify(expected.premises) &&
        JSON.stringify(existing.photos.sort()) === JSON.stringify(expected.photos)
      if (same) {
        return { status: "noop", manifestSha256: actualSha }
      }
      if (existing.buildings.length || existing.premises.length || existing.photos.length) {
        throw new Error("CATALOG_GRAPH_CONFLICT")
      }
      await deps.transaction(async (tx) => {
        for (const building of catalog.buildings) {
          await tx.insertBuilding({
            id: building.id,
            name: building.name,
            address: building.address,
            totalArea: building.totalArea,
            floors: building.floors,
            landlordId: null,
          })
        }
        for (const premise of catalog.premises) {
          await tx.insertPremise({
            id: premise.id,
            buildingId: premise.buildingId,
            number: premise.number,
            title: premise.title,
            floor: premise.floor,
            area: premise.area,
            status: premise.status,
            monthlyRent: kopecksToRubles(premise.monthlyRentKopecks),
            description: premise.description,
            isArchived: false,
          })
        }
        for (const photo of catalog.photos) {
          await tx.insertPhoto(photo)
        }
        await tx.writeRevision({
          catalogVersion: catalog.version,
          manifestSha256: actualSha,
        })
      })
      return { status: "inserted", manifestSha256: actualSha }
    } finally {
      await deps.releaseLock()
    }
  }
}
