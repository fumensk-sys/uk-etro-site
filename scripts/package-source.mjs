import { execFileSync } from "node:child_process"
import { writeFileSync } from "node:fs"

const status = execFileSync("git", ["status", "--porcelain"], { encoding: "utf8" })
if (status.trim()) {
  throw new Error("REFUSING_DIRTY_TREE")
}
const head = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim()
const out = process.argv[2] || `uketro-source-${head.slice(0, 12)}.zip`
execFileSync("git", ["archive", "--format=zip", "-o", out, "HEAD"])
writeFileSync(`${out}.sha256.txt`, `${head}\n`)
