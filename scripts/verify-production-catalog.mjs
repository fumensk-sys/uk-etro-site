import { readCatalogManifest, validateCatalogManifest } from "./import-production-catalog.mjs"
import { CATALOG_INVARIANTS } from "../lib/production-catalog-policy.mjs"

export function publicCatalog(premises) {
  return (premises ?? []).filter((row) => row && row.isArchived !== true)
}

export function verifyCatalogFiles(base) {
  const { catalog, actualSha, tsv } = readCatalogManifest(base)
  validateCatalogManifest(catalog, tsv)
  return {
    ok: true,
    manifestSha256: actualSha,
    invariants: CATALOG_INVARIANTS,
  }
}

const isMain = process.argv[1] && process.argv[1].includes("verify-production-catalog")
if (isMain) {
  const result = verifyCatalogFiles()
  process.stdout.write(`${result.manifestSha256}\n`)
}
