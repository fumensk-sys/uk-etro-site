import { writeFile } from "node:fs/promises"
import path from "node:path"
import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import { writeSecurityAudit } from "@/lib/security/audit-log"
import { getUploadsDirectory } from "@/lib/file-storage"
import { createDocumentReplaceHandler } from "@/lib/document-replace-route"

function resolveStored(storageKey: string) {
  const root = path.resolve(getUploadsDirectory())
  const resolved = path.resolve(root, ...storageKey.split("/"))
  const relative = path.relative(root, resolved)
  if (!storageKey.startsWith("documents/") || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error("INVALID_STORAGE_KEY")
  }
  return resolved
}

export const POST = createDocumentReplaceHandler({
  requireUser: (request) => requireCurrentUser(request),
  findDocument: (id) => prisma.tenantDocument.findUnique({
    where: { id },
    select: { id: true, tenantId: true, fileName: true, storageKey: true },
  }),
  async replaceBytes(storageKey, fileName, bytes) {
    await writeFile(resolveStored(storageKey), bytes)
    await prisma.tenantDocument.update({
      where: { storageKey },
      data: { fileName },
    })
  },
  writeAudit: async (event) => {
    await writeSecurityAudit({
      type: event.type as "DOCUMENT_REPLACED",
      success: event.success,
      userId: event.userId,
    })
  },
})
