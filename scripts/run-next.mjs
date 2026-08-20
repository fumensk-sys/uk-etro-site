import { spawn } from "node:child_process"
import { networkInterfaces } from "node:os"
import { existsSync } from "node:fs"
import { resolve } from "node:path"

const command = process.argv[2]
const host = command === "start" ? process.env.HOST || "127.0.0.1" : "0.0.0.0"
const port = process.env.PORT || "3000"
const cwd = process.cwd()

if (!command || !["dev", "start"].includes(command)) {
  console.error('Usage: node scripts/run-next.mjs <dev|start>')
  process.exit(1)
}

if (command === "start") {
  const buildIdPath = resolve(cwd, ".next", "BUILD_ID")

  if (!existsSync(buildIdPath)) {
    console.error('Production build not found. Run "npm run build" before "npm start".')
    process.exit(1)
  }
}

function getLocalIps() {
  const nets = networkInterfaces()
  const ips = new Set()

  for (const addresses of Object.values(nets)) {
    for (const address of addresses ?? []) {
      if (address.family === "IPv4" && !address.internal) {
        ips.add(address.address)
      }
    }
  }

  return [...ips]
}

const nextBin = resolve(cwd, "node_modules", "next", "dist", "bin", "next")
const lanIps = getLocalIps()
const childEnv = { ...process.env }

for (const key of [
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
  "http_proxy",
  "https_proxy",
  "all_proxy",
]) {
  delete childEnv[key]
}

console.log("App available at:")
console.log(`- http://localhost:${port}`)

for (const ip of lanIps) {
  console.log(`- http://${ip}:${port}`)
}

const nextArgs =
  command === "dev"
    ? [nextBin, command, "--webpack", "-H", host, "-p", String(port)]
    : [nextBin, command, "-H", host, "-p", String(port)]

const child = spawn(process.execPath, nextArgs, {
  cwd,
  stdio: "inherit",
  env: childEnv,
})

child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal)
    return
  }

  process.exit(code ?? 0)
})

child.on("error", (error) => {
  console.error("Failed to start Next.js:", error)
  process.exit(1)
})

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    if (!child.killed) {
      child.kill(signal)
    }
  })
}
