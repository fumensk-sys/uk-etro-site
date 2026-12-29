import { NextResponse } from "next/server"
import { ApiError } from "@/lib/api/errors"
import type { AuditEntry } from "@/lib/audit/log"
import { detectMime, MIME } from "@/lib/files/signature"
import { readLimited } from "@/lib/files/store"
import { canManageRentalDesk } from "@/lib/role-policy"
import { requireCapability } from "@/lib/route-guards"
import { buildContentDisposition } from "@/lib/file-utils"
import {
  assertCanReadTenantDocument,
  isTenantDocumentType,
  serializeTenantDocument,
  type TenantDocumentType,
} from "@/lib/tenant-documents"

export const MAX_TENANT_DOCUMENT_BYTES = 25 * 1024 * 1024

const noStore = { "Cache-Control": "no-store" }

type Actor = { id: string; role: string } | null
type TenantOption = { id: string; firstName: string; lastName: string; companyName?: string }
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
  listTenants?: () => Promise<TenantOption[]>
  tenantExists: (id: string) => Promise<boolean>
  audit?: (entry: AuditEntry) => Promise<void>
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
    const isManager = canManageRentalDesk(gate.user.role)
    if (!isManager && gate.user.role !== "TENANT") {
      return NextResponse.json({ error: "FORBIDDEN" }, { status: 403, headers: noStore })
    }
    const [rows, tenants] = await Promise.all([
      deps.listDocuments(gate.user),
      isManager && deps.listTenants ? deps.listTenants() : Promise.resolve(undefined),
    ])
    const sorted = [...rows].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    const documents = sorted.map(serializeTenantDocument)
    if (!isManager) {
      return NextResponse.json({ documents }, { headers: noStore })
    }
    return NextResponse.json(
      {
        documents,
        canDelete: gate.user.role === "ADMIN",
        ...(tenants ? { tenants } : {}),
      },
      { headers: noStore },
    )
  }

  async function POST(request: Request): Promise<NextResponse> {
    const gate = await actor(request)
    if ("error" in gate) return gate.error
    if (!canManageRentalDesk(gate.user.role)) {
      return NextResponse.json({ error: "FORBIDDEN" }, { status: 403, headers: noStore })
    }
    const form = await request.formData().catch(() => null)
    if (!form) {
      return NextResponse.json({ error: "INVALID_DOCUMENT" }, { status: 400, headers: noStore })
    }
    const tenantId = String(form.get("tenantId") ?? "")
    const title = String(form.get("title") ?? "").trim()
    const type = String(form.get("type") ?? "")
    const file = form.get("file")
    if (!tenantId || !title || !isTenantDocumentType(type) || !(file instanceof File)) {
      return NextResponse.json({ error: "INVALID_DOCUMENT" }, { status: 400, headers: noStore })
    }
    if (file.size <= 0) {
      return NextResponse.json({ error: "INVALID_DOCUMENT" }, { status: 400, headers: noStore })
    }
    if (file.size > MAX_TENANT_DOCUMENT_BYTES) {
      return NextResponse.json({ error: "FILE_TOO_LARGE" }, { status: 413, headers: noStore })
    }
    let bytes: Buffer
    try {
      bytes = await readLimited(file, MAX_TENANT_DOCUMENT_BYTES)
    } catch (error) {
      if (error instanceof ApiError && error.status === 413) {
        return NextResponse.json({ error: "FILE_TOO_LARGE" }, { status: 413, headers: noStore })
      }
      throw error
    }
    if (bytes.byteLength === 0 || detectMime(bytes) !== MIME.pdf) {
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
      bytes,
    })
    if (deps.audit) {
      await deps.audit({
        actorId: gate.user.id,
        action: "tenantDocument.create",
        entity: "TenantDocument",
        entityId: row.id,
        after: {
          tenantId: row.tenantId,
          type: row.type,
          title: row.title,
          fileName: row.fileName,
        },
      })
    }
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
