import { NextResponse } from "next/server"
import { requireCapability } from "@/lib/route-guards"
import { buildContentDisposition } from "@/lib/file-utils"
import {
  assertCanReadTenantDocument,
  isTenantDocumentType,
  serializeTenantDocument,
  type TenantDocumentType,
} from "@/lib/tenant-documents"

const noStore = { "Cache-Control": "no-store" }

type Actor = { id: string; role: string } | null
type DocRow = {
  id: string
  tenantId: string
  type: string
  title: string
  fileName: string
  storageKey: string
  createdAt: Date
}

export function createTenantDocumentHandlers(deps: {
  env?: NodeJS.ProcessEnv | Record<string, string | undefined>
  requireUser: (request: Request) => Promise<Actor>
  listDocuments: (user: { id: string; role: string }) => Promise<DocRow[]>
  createDocument: (input: {
    tenantId: string
    type: TenantDocumentType
    title: string
    fileName: string
    bytes: Buffer
  }) => Promise<DocRow>
  findDocument: (id: string) => Promise<DocRow | null>
  deleteDocument: (id: string) => Promise<DocRow | null>
  readDocument: (storageKey: string) => Promise<Buffer | null>
  tenantExists: (id: string) => Promise<boolean>
}) {
  async function actor(request: Request): Promise<{ error: NextResponse } | { user: { id: string; role: string } }> {
    const disabled = requireCapability("documents", deps.env)
    if (disabled) return { error: disabled }
    const user = await deps.requireUser(request)
    if (!user) {
      return { error: NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401, headers: noStore }) }
    }
    return { user }
  }

  async function GET(request: Request): Promise<NextResponse> {
    const gate = await actor(request)
    if ("error" in gate) return gate.error
    if (gate.user.role !== "ADMIN" && gate.user.role !== "TENANT") {
      return NextResponse.json({ error: "FORBIDDEN" }, { status: 403, headers: noStore })
    }
    const rows = await deps.listDocuments(gate.user)
    const sorted = [...rows].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    return NextResponse.json({ documents: sorted.map(serializeTenantDocument) }, { headers: noStore })
  }

  async function POST(request: Request): Promise<NextResponse> {
    const gate = await actor(request)
    if ("error" in gate) return gate.error
    if (gate.user.role !== "ADMIN") {
      return NextResponse.json({ error: "FORBIDDEN" }, { status: 403, headers: noStore })
    }
    const form = await request.formData()
    const tenantId = String(form.get("tenantId") ?? "")
    const title = String(form.get("title") ?? "").trim()
    const type = String(form.get("type") ?? "")
    const file = form.get("file")
    if (!tenantId || !title || !isTenantDocumentType(type) || !(file instanceof File) || file.type !== "application/pdf") {
      return NextResponse.json({ error: "INVALID_DOCUMENT" }, { status: 400, headers: noStore })
    }
    if (!(await deps.tenantExists(tenantId))) {
      return NextResponse.json({ error: "TENANT_NOT_FOUND" }, { status: 404, headers: noStore })
    }
    const row = await deps.createDocument({
      tenantId,
      type,
      title,
      fileName: file.name,
      bytes: Buffer.from(await file.arrayBuffer()),
    })
    return NextResponse.json({ document: serializeTenantDocument(row) }, { status: 201, headers: noStore })
  }

  async function DELETE(request: Request, context: { params: Promise<{ id: string }> }): Promise<NextResponse> {
    const gate = await actor(request)
    if ("error" in gate) return gate.error
    if (gate.user.role !== "ADMIN") {
      return NextResponse.json({ error: "FORBIDDEN" }, { status: 403, headers: noStore })
    }
    const { id } = await context.params
    const row = await deps.findDocument(id)
    if (!row) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404, headers: noStore })
    await deps.deleteDocument(id)
    return NextResponse.json({ ok: true }, { headers: noStore })
  }

  async function DOWNLOAD(request: Request, context: { params: Promise<{ id: string }> }): Promise<NextResponse> {
    const gate = await actor(request)
    if ("error" in gate) return gate.error
    const { id } = await context.params
    const row = await deps.findDocument(id)
    if (!row) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404, headers: noStore })
    try {
      assertCanReadTenantDocument(gate.user, row)
    } catch {
      // Чужой документ неотличим от несуществующего: 404 не подтверждает, что id существует (аудит 3.7).
      return NextResponse.json({ error: "NOT_FOUND" }, { status: 404, headers: noStore })
    }
    const bytes = await deps.readDocument(row.storageKey)
    if (!bytes) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404, headers: noStore })
    const inline = new URL(request.url).searchParams.get("inline") === "1"
    return new NextResponse(bytes, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": buildContentDisposition(row.fileName, inline ? "inline" : "attachment"),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    })
  }

  return { GET, POST, DELETE, DOWNLOAD }
}
