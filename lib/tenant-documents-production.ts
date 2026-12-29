import { mkdir, readFile, unlink, writeFile } from "node:fs/promises"
import path from "node:path"
import { randomUUID } from "node:crypto"
import { prisma } from "@/lib/prisma"
import { audit } from "@/lib/audit/log"
import { requireCurrentUser } from "@/lib/auth-server"
import { getUploadsDirectory } from "@/lib/file-storage"
import { canManageRentalDesk } from "@/lib/role-policy"
import { tenantDocumentKey } from "@/lib/tenant-documents"
import { createTenantDocumentHandlers } from "@/lib/tenant-documents-route"
import { sendMailSafe } from "@/lib/mailer"

function resolveDoc(storageKey: string) {
  const root = path.resolve(getUploadsDirectory())
  const resolved = path.resolve(root, ...storageKey.split("/"))
  const relative = path.relative(root, resolved)
  if (!storageKey.startsWith("documents/") || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error("INVALID_DOCUMENT_KEY")
  }
  return resolved
}

export const tenantDocumentHandlers = createTenantDocumentHandlers({
  requireUser: (request) => requireCurrentUser(request),
  listDocuments: async (user) => {
    const where = canManageRentalDesk(user.role) ? {} : { tenantId: user.id }
    return prisma.tenantDocument.findMany({ where, orderBy: { createdAt: "desc" } })
  },
  listTenants: async () => {
    const rows = await prisma.user.findMany({
      where: { isActive: true, role: "TENANT" },
      select: { id: true, firstName: true, lastName: true, companyName: true },
      orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
    })
    return rows.map((row) => ({
      id: row.id,
      firstName: row.firstName,
      lastName: row.lastName,
      companyName: row.companyName ?? "",
    }))
  },
  async createDocument(input) {
    const storedName = `${Date.now()}-${randomUUID()}.pdf`
    const storageKey = tenantDocumentKey(input.tenantId, storedName)
    const filePath = resolveDoc(storageKey)
    await mkdir(path.dirname(filePath), { recursive: true })
    await writeFile(filePath, input.bytes)
    const row = await prisma.tenantDocument.create({
      data: {
        tenantId: input.tenantId,
        type: input.type,
        title: input.title,
        fileName: input.fileName,
        storageKey,
      },
    })
    const tenant = await prisma.user.findUnique({ where: { id: input.tenantId }, select: { email: true } })
    if (tenant?.email) {
      void sendMailSafe({
        to: tenant.email,
        subject: "Новый документ ООО «УК ЭТРО»",
        text: `Вам загружен документ «${input.title}».`,
        html: `<p>Вам загружен документ «${input.title}».</p>`,
      })
    }
    return row
  },
  findDocument: (id) => prisma.tenantDocument.findUnique({ where: { id } }),
  async deleteDocument(id) {
    const row = await prisma.tenantDocument.findUnique({ where: { id } })
    if (!row) return null
    await prisma.tenantDocument.delete({ where: { id } })
    try {
      await unlink(resolveDoc(row.storageKey))
    } catch {
      // already gone
    }
    return row
  },
  async readDocument(storageKey) {
    try {
      return await readFile(resolveDoc(storageKey))
    } catch {
      return null
    }
  },
  async tenantExists(id) {
    const tenant = await prisma.user.findFirst({ where: { id, role: "TENANT" }, select: { id: true } })
    return Boolean(tenant)
  },
  audit: (entry) => audit(entry),
})
