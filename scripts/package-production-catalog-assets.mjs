import { createHash } from "node:crypto"
import { copyFileSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join, normalize, resolve, sep } from "node:path"

export function packageCatalogAssets({ sourceRoot, manifestTsv, destinationRoot }) {
  const root = resolve(sourceRoot)
  const dest = resolve(destinationRoot)
  const lines = String(manifestTsv).trim().split(/\r?\n/)
  const seen = new Set()
  for (const line of lines) {
    const [, , rel] = line.split("\t")
    if (!rel || rel.includes("..") || rel.startsWith("/") || rel.includes("\\")) {
      throw new Error("ASSET_PATH_REJECTED")
    }
    const source = resolve(root, rel.replaceAll("/", sep))
    if (!source.startsWith(root + sep) && source !== root) {
      throw new Error("ASSET_PATH_REJECTED")
    }
    const stat = lstatSync(source)
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new Error("ASSET_NOT_REGULAR_FILE")
    }
    const target = join(dest, rel.replaceAll("/", sep))
    mkdirSync(dirname(target), { recursive: true })
    copyFileSync(source, target)
    seen.add(rel)
  }
  const checksum = createHash("sha256").update(String(manifestTsv)).digest("hex").toUpperCase()
  writeFileSync(join(dest, "BUNDLE.sha256"), `${checksum}\n`)
  return { files: seen.size, checksum }
}

const isMain = process.argv[1] && process.argv[1].includes("package-production-catalog-assets")
if (isMain) {
  const sourceRoot = process.argv[2]
  const dest = process.argv[3]
  if (!sourceRoot || !dest) {
    throw new Error("usage: package-production-catalog-assets <sourceRoot> <dest>")
  }
  const tsv = readFileSync(new URL("../data/catalog/catalog-assets.manifest.sha256.tsv", import.meta.url), "utf8")
  packageCatalogAssets({ sourceRoot, manifestTsv: tsv, destinationRoot: dest })
}
