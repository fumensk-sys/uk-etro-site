import { canManageRentalDesk } from "./role-policy"

export const TENANT_DOCUMENT_TYPES = ["CONTRACT", "ACT", "INVOICE"] as const
export type TenantDocumentType = (typeof TENANT_DOCUMENT_TYPES)[number]

export function isTenantDocumentType(value: string): value is TenantDocumentType {
  return (TENANT_DOCUMENT_TYPES as readonly string[]).includes(value)
}

export function assertCanReadTenantDocument(
  user: { id: string; role: string },
  document: { tenantId: string },
) {
  if (canManageRentalDesk(user.role)) return true
  if (user.role === "TENANT" && user.id === document.tenantId) return true
  throw new Error("FORBIDDEN")
}

export function serializeTenantDocument(row: {
  id: string
  tenantId: string
  type: string
  title: string
  fileName: string
  createdAt: Date
}) {
  return {
    id: row.id,
    tenantId: row.tenantId,
    type: row.type,
    title: row.title,
    fileName: row.fileName,
    mimeType: "application/pdf",
    createdAt: row.createdAt.toISOString(),
    downloadUrl: `/api/tenant-documents/${row.id}/download`,
  }
}

export function tenantDocumentKey(tenantId: string, storedName: string) {
  const id = tenantId.replace(/[^a-zA-Z0-9_-]/g, "")
  const name = storedName.replace(/[^a-zA-Z0-9._-]/g, "")
  if (!id || !name || name.includes("..")) {
    throw new Error("INVALID_DOCUMENT_KEY")
  }
  return `documents/${id}/${name}`
}
