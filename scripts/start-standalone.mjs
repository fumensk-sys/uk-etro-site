import { spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { resolve } from "node:path"
import { validateRuntimeConfig } from "../lib/runtime-config.mjs"

const config = validateRuntimeConfig(process.env)
const server = resolve(process.cwd(), "server.js")
if (!existsSync(server)) {
  throw new Error("standalone server.js is missing")
}
const child = spawn(process.execPath, [server], {
  stdio: "inherit",
  env: { ...process.env, HOSTNAME: config.hostname, PORT: String(config.port) },
})
child.on("exit", (code) => process.exit(code ?? 0))
