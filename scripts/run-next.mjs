import { spawn } from "node:child_process"
import { resolve } from "node:path"

const command = process.argv[2]
if (command !== "dev") {
  console.error("scripts/run-next.mjs is development-only. Use scripts/start-standalone.mjs for production.")
  process.exit(1)
}
const nextBin = resolve(process.cwd(), "node_modules", "next", "dist", "bin", "next")
const child = spawn(process.execPath, [nextBin, "dev", "--webpack", "-H", "127.0.0.1", "-p", process.env.PORT || "3000"], {
  cwd: process.cwd(),
  stdio: "inherit",
})
child.on("exit", (code) => process.exit(code ?? 0))
