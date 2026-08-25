import { existsSync } from "node:fs"
import { resolve } from "node:path"

if (!existsSync(resolve(process.cwd(), "server.js")) && !existsSync(resolve(process.cwd(), ".next", "standalone", "server.js"))) {
  console.error("Standalone runtime is missing. Build on Linux/Node 22 and package it first.")
  process.exit(1)
}
