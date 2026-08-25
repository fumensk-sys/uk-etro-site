import { validateRuntimeConfig } from "../lib/runtime-config.mjs"

export function verifyRuntime(env = process.env) {
  return validateRuntimeConfig(env)
}

const isMain = process.argv[1] && String(process.argv[1]).includes("verify-runtime")
if (isMain) {
  verifyRuntime()
}
