import { mkdir, readFile, unlink, writeFile } from "node:fs/promises"
import path from "node:path"
import { randomUUID } from "node:crypto"
import type { PrismaClient } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import { getCapability } from "@/lib/capabilities"
import { getUploadsDirectory } from "@/lib/file-storage"
import { propertyPhotoKey } from "@/lib/admin-properties"
import { createAdminPropertyHandlers } from "@/lib/admin-properties-route"
import { tenantChangeData } from "@/lib/premises/availability"
import { revalidateCatalog } from "@/lib/premises/revalidate"
import { auditTenantCycleClosed, lockTenancy } from "@/lib/premises/tenancy"

type PropertyUpdatePatch = Partial<{
  title: string
  number: string
  floor: number
  area: number
  isArchived: boolean
  monthlyRent: number
  description: string
  tenantId: string | null
}>

/**
 * Данные обновления помещения. Смена арендатора закрывает цикл готовности (ТЗ 3.7): без
 * текущего арендатора (current) цикл закрывается при любом tenantId в запросе. С модулем 3.7
 * тот же арендатор не меняет занятость, выставленную в «Доступности» (tenantChangeData).
 */
export function buildAdminPropertyUpdateData(
  patch: PropertyUpdatePatch,
  current?: { tenantId: string | null },
  availabilityEnabled = getCapability("premiseAvailability").enabled,
) {
  return {
    ...(patch.title !== undefined ? { title: patch.title } : {}),
    ...(patch.number !== undefined ? { number: patch.number } : {}),
    ...(patch.floor !== undefined ? { floor: patch.floor } : {}),
    ...(patch.area !== undefined ? { area: patch.area } : {}),
    ...(patch.isArchived !== undefined ? { isArchived: patch.isArchived } : {}),
    ...(patch.monthlyRent !== undefined ? { monthlyRent: patch.monthlyRent } : {}),
    ...(patch.description !== undefined ? { description: patch.description } : {}),
    ...(patch.tenantId !== undefined ? tenantChangeData(current, patch.tenantId, availabilityEnabled) : {}),
  }
}

/**
 * Изменение помещения из «Объектов»: строка блокируется на время транзакции, смена
 * арендатора с незакрытым циклом готовности пишется в журнал (premise.availabilityChange).
 */
export async function updateAdminProperty(
  id: string,
  patch: PropertyUpdatePatch & { address?: string },
  context: { actorId: string | null } = { actorId: null },
  db: PrismaClient = prisma,
) {
  return db.$transaction(async (tx) => {
    const current = await lockTenancy(tx, id)
    if (!current) return null
    if (patch.address) {
      await tx.building.update({ where: { id: current.buildingId }, data: { address: patch.address } })
    }
    const updated = await tx.premise.update({
      where: { id },
      data: buildAdminPropertyUpdateData(patch, current),
      include: { building: { select: { name: true, address: true } } },
    })
    await auditTenantCycleClosed(tx, current, updated, context.actorId)
    return updated
  })
}

function resolveStoredPhoto(storageKey: string) {
  const root = path.resolve(getUploadsDirectory())
  const resolved = path.resolve(root, ...storageKey.split("/"))
  const relative = path.relative(root, resolved)
  if (!storageKey.startsWith("properties/") || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error("INVALID_PHOTO_KEY")
  }
  return resolved
}

export const adminPropertyHandlers = createAdminPropertyHandlers({
  tenantExists: async (id) => Boolean(await prisma.user.findFirst({ where: { id, role: "TENANT" }, select: { id: true } })),
  writeAudit: async (event) => {
    const { writeSecurityAudit } = await import("@/lib/security/audit-log")
    await writeSecurityAudit({ type: event.type as "PREMISE_TENANT_CHANGED", success: event.success })
  },
  requireUser: (request) => requireCurrentUser(request),
  listProperties: (isArchived) =>
    prisma.premise.findMany({
      where: { isArchived },
      include: { building: { select: { name: true, address: true } } },
      orderBy: { number: "asc" },
    }),
  async createProperty(input) {
    return prisma.$transaction(async (tx) => {
      const building = await tx.building.create({
        data: {
          name: input.title,
          address: input.address,
          totalArea: input.area,
          floors: Math.max(1, Math.trunc(input.floor) || 1),
        },
      })
      return tx.premise.create({
        data: {
          buildingId: building.id,
          number: input.number,
          title: input.title,
          floor: input.floor,
          area: input.area,
          status: "FREE",
          monthlyRent: 1,
        },
        include: { building: { select: { name: true, address: true } } },
      })
    })
  },
  async updateProperty(id, patch, context) {
    const updated = await updateAdminProperty(id, patch, { actorId: context?.actorId ?? null })
    // Арендатор, архив и описание видны на сайте: кеш каталога сбрасывается сразу.
    if (updated) revalidateCatalog()
    return updated
  },
  findProperty: (id) =>
    prisma.premise.findUnique({
      where: { id },
      include: { building: { select: { name: true, address: true } } },
    }),
  async savePhoto(premiseId, fileName, bytes) {
    const ext = fileName.toLowerCase().endsWith(".png") ? ".png" : ".jpeg"
    const storedName = `${Date.now()}-${randomUUID()}${ext}`
    const storageKey = propertyPhotoKey(premiseId, storedName)
    const filePath = resolveStoredPhoto(storageKey)
    await mkdir(path.dirname(filePath), { recursive: true })
    await writeFile(filePath, bytes)
    const photo = await prisma.premisePhoto.create({
      data: { premiseId, url: storageKey, sortOrder: 0 },
    })
    return { id: photo.id, premiseId, storageKey }
  },
  async listPhotos(premiseId) {
    const rows = await prisma.premisePhoto.findMany({ where: { premiseId }, orderBy: { sortOrder: "asc" } })
    return rows.map((row) => ({ id: row.id, premiseId: row.premiseId, storageKey: row.url }))
  },
  async findPhoto(premiseId, photoId) {
    const row = await prisma.premisePhoto.findFirst({ where: { id: photoId, premiseId } })
    return row ? { id: row.id, premiseId: row.premiseId, storageKey: row.url } : null
  },
  async deletePhoto(photoId) {
    const row = await prisma.premisePhoto.findUnique({ where: { id: photoId } })
    if (!row) return null
    await prisma.premisePhoto.delete({ where: { id: photoId } })
    try {
      await unlink(resolveStoredPhoto(row.url))
    } catch {
      // file may already be gone
    }
    return { id: row.id, premiseId: row.premiseId, storageKey: row.url }
  },
  async readPhoto(storageKey) {
    try {
      return await readFile(resolveStoredPhoto(storageKey))
    } catch {
      return null
    }
  },
})
