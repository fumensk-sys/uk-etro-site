import { createHealthHandlers } from "@/lib/health"
import { validateRuntimeConfig } from "@/lib/runtime-config.mjs"

const handlers = createHealthHandlers({
  releaseId: process.env.RELEASE_ID || "unknown",
  async validateConfig() {
    validateRuntimeConfig(process.env)
  },
})

export const GET = handlers.ready.GET
