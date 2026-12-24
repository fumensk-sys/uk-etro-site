import { NextResponse } from "next/server"
import { canManageRentalDesk } from "@/lib/role-policy"
import { requireCapability } from "@/lib/route-guards"

const noStore = { "Cache-Control": "no-store" }

export function createDocumentReplaceHandler(deps: {
  env?: NodeJS.ProcessEnv | Record<string, string | undefined>
  requireUser: (request: Request) => Promise<{ id: string; role: string } | null>
  findDocument: (id: string) => Promise<{ id: string; tenantId: string; fileName: string; storageKey: string } | null>
  replaceBytes: (storageKey: string, fileName: string, bytes: Buffer) => Promise<void>
  writeAudit: (event: { type: string; success: boolean; userId?: string }) => Promise<void>
}) {
  return async function POST(request: Request, context: { params: Promise<{ id: string }> }): Promise<NextResponse> {
    const disabled = requireCapability("documents", deps.env)
    if (disabled) return disabled
    const user = await deps.requireUser(request)
    if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401, headers: noStore })
    if (!canManageRentalDesk(user.role)) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403, headers: noStore })
    const { id } = await context.params
    const row = await deps.findDocument(id)
    if (!row) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404, headers: noStore })
    const form = await request.formData()
    const file = form.get("file")
    if (!(file instanceof File) || file.type !== "application/pdf" || file.size === 0) {
      return NextResponse.json({ error: "PDF_REQUIRED" }, { status: 400, headers: noStore })
    }
    await deps.replaceBytes(row.storageKey, file.name, Buffer.from(await file.arrayBuffer()))
    await deps.writeAudit({ type: "DOCUMENT_REPLACED", success: true, userId: row.tenantId })
    return NextResponse.json({ ok: true, fileName: file.name }, { headers: noStore })
  }
}
