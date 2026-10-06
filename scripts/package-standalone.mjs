import { cpSync, existsSync, mkdirSync } from "node:fs"
import { join } from "node:path"

const dest = process.argv[2] || join(process.cwd(), "dist", "standalone")
const src = join(process.cwd(), ".next", "standalone")
if (!existsSync(src)) {
  throw new Error("Run npm run build first")
}
mkdirSync(dest, { recursive: true })
cpSync(src, dest, { recursive: true })
if (existsSync(join(process.cwd(), "public"))) {
  cpSync(join(process.cwd(), "public"), join(dest, "public"), { recursive: true })
}
if (existsSync(join(process.cwd(), ".next", "static"))) {
  mkdirSync(join(dest, ".next"), { recursive: true })
  cpSync(join(process.cwd(), ".next", "static"), join(dest, ".next", "static"), { recursive: true })
}
mkdirSync(join(dest, "scripts"), { recursive: true })
mkdirSync(join(dest, "lib"), { recursive: true })
for (const script of ["start-standalone.mjs", "verify-runtime.mjs", "verify-standalone.mjs"]) {
  cpSync(join(process.cwd(), "scripts", script), join(dest, "scripts", script))
}
// runtime-config.mjs импортирует stage2-env.mjs: оба нужны scripts/start-standalone.mjs.
for (const file of ["runtime-config.mjs", "stage2-env.mjs"]) {
  cpSync(join(process.cwd(), "lib", file), join(dest, "lib", file))
}
