import { existsSync } from "node:fs"
import { resolve } from "node:path"

const buildIdPath = resolve(process.cwd(), ".next", "BUILD_ID")

if (!existsSync(buildIdPath)) {
  console.error('Production build not found. Run "npm run build" before "npm start".')
  process.exit(1)
}
