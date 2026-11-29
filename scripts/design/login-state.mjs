#!/usr/bin/env node
// Design Harness: сохраняет сессию Playwright для design:shots в design/shots/.auth/<имя>.json (вне git).
//
//   DESIGN_BASE_URL=http://127.0.0.1:3010 DESIGN_PASSWORD=… node scripts/design/login-state.mjs master master@demo.uketro.test
import { mkdirSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { request } from "@playwright/test"

const [name, email] = process.argv.slice(2)
const password = process.env.DESIGN_PASSWORD
if (!name || !email || !password) {
  console.error("Использование: DESIGN_PASSWORD=… node scripts/design/login-state.mjs <имя> <email>")
  process.exit(2)
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..")
const baseURL = (process.env.DESIGN_BASE_URL || "http://127.0.0.1:3000").replace(/\/$/, "")
const authDir = path.join(root, "design", "shots", ".auth")
mkdirSync(authDir, { recursive: true })

const context = await request.newContext({ baseURL })
const response = await context.post("/api/auth/login", { headers: { Origin: baseURL }, data: { email, password } })
if (!response.ok()) {
  console.error(`Вход не удался: HTTP ${response.status()}`)
  process.exit(1)
}
const file = path.join(authDir, `${name}.json`)
await context.storageState({ path: file })
await context.dispose()
console.log(`Сессия сохранена: ${path.relative(root, file)}`)
