import { createHealthHandlers } from "@/lib/health"

const handlers = createHealthHandlers({
  releaseId: process.env.RELEASE_ID || "unknown",
})

export const GET = handlers.live.GET
