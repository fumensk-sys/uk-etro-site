import { NextResponse } from "next/server"

export function createHealthHandlers(deps: {
  releaseId: string
  validateConfig?: () => Promise<void> | void
  pingDb?: () => Promise<void>
  checkMigration?: () => Promise<void>
  probeStorage?: () => Promise<void>
}) {
  async function live() {
    return NextResponse.json({ ok: true, releaseId: deps.releaseId })
  }

  async function ready() {
    try {
      await deps.validateConfig?.()
      await deps.pingDb?.()
      await deps.checkMigration?.()
      await deps.probeStorage?.()
      return NextResponse.json({ ok: true, releaseId: deps.releaseId })
    } catch {
      return NextResponse.json({ error: "NOT_READY" }, { status: 503, headers: { "Cache-Control": "no-store" } })
    }
  }

  return { live: { GET: live }, ready: { GET: ready } }
}
