import { mkdir, readFile, unlink, writeFile } from "node:fs/promises"
import path from "node:path"
import { randomUUID } from "node:crypto"
import type { Prisma, PrismaClient } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import { getCapability } from "@/lib/capabilities"
import { detectMime, MIME } from "@/lib/files/signature"
import { getUploadsDirectory } from "@/lib/file-storage"
import { propertyPhotoKey, type AdminPropertyVisibility } from "@/lib/admin-properties"
import { createAdminPropertyHandlers } from "@/lib/admin-properties-route"
import {
  getCampusBuildingGeometry,
  type CampusSiteKey,
} from "@/lib/campus-masterplan-geometry"
import { isCabinetOnlyStorefrontAddress } from "@/lib/catalog"
import { resolveCampusSiteKey } from "@/lib/catalog-engineering"
import { tenantChangeData } from "@/lib/premises/availability"
import { revalidateCatalog } from "@/lib/premises/revalidate"
import { auditTenantCycleClosed, lockTenancy } from "@/lib/premises/tenancy"

type PropertyUpdatePatch = Partial<{
  title: string
  number: string
  floor: number
  area: number
  isArchived: boolean
  visibility: AdminPropertyVisibility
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
    ...(patch.visibility !== undefined ? { visibility: patch.visibility } : {}),
    ...(patch.monthlyRent !== undefined ? { monthlyRent: patch.monthlyRent } : {}),
    ...(patch.description !== undefined ? { description: patch.description } : {}),
    ...(patch.tenantId !== undefined ? tenantChangeData(current, patch.tenantId, availabilityEnabled) : {}),
  }
}

async function resolveOrCreateCampusBuilding(
  tx: Prisma.TransactionClient,
  siteKey: CampusSiteKey,
  fallback: { area: number; floor?: number },
) {
  const geo = getCampusBuildingGeometry(siteKey)
  if (!geo) {
    throw new Error(`UNKNOWN_CAMPUS_SITE_KEY:${siteKey}`)
  }

  const candidates = await tx.building.findMany({
    select: { id: true, name: true, address: true },
    orderBy: { id: "asc" },
  })
  const existing = candidates.find(
    (b) =>
      resolveCampusSiteKey({
        address: b.address,
        buildingAddress: b.address,
        buildingName: b.name,
      }) === siteKey,
  )
  if (existing) {
    return existing
  }

  return tx.building.create({
    data: {
      name: geo.canonicalName,
      address: geo.canonicalAddress,
      totalArea: Math.max(1, fallback.area),
      floors: Math.max(1, geo.floors || Math.trunc(fallback.floor ?? 1) || 1),
    },
    select: { id: true, name: true, address: true },
  })
}

/**
 * Изменение помещения из «Объектов»: строка блокируется на время транзакции, смена
 * арендатора с незакрытым циклом готовности пишется в журнал (premise.availabilityChange).
 * При выборе корпуса на 3D-генплане (`siteKey`) помещение безопасно перепривязывается к нужному
 * Building без повреждения соседних помещений в старом корпусе.
 */
export async function updateAdminProperty(
  id: string,
  patch: PropertyUpdatePatch & { address?: string; siteKey?: CampusSiteKey | null },
  context: { actorId: string | null } = { actorId: null },
  db: PrismaClient = prisma,
) {
  return db.$transaction(async (tx) => {
    const current = await lockTenancy(tx, id)
    if (!current) return null

    let nextBuildingId: string | undefined

    if (patch.siteKey) {
      const target = await resolveOrCreateCampusBuilding(tx, patch.siteKey, {
        area: patch.area ?? 1,
        floor: patch.floor,
      })
      if (target.id !== current.buildingId) {
        nextBuildingId = target.id
      }
    } else if (patch.address) {
      const resolvedSiteKey = resolveCampusSiteKey(patch.address)
      const currentBuilding = await tx.building.findUnique({
        where: { id: current.buildingId },
        select: { id: true, name: true, address: true, _count: { select: { premises: true } } },
      })
      const currentSiteKey = currentBuilding
        ? resolveCampusSiteKey({
            address: currentBuilding.address,
            buildingAddress: currentBuilding.address,
            buildingName: currentBuilding.name,
          })
        : null

      if (resolvedSiteKey && resolvedSiteKey !== currentSiteKey) {
        const target = await resolveOrCreateCampusBuilding(tx, resolvedSiteKey, {
          area: patch.area ?? 1,
          floor: patch.floor,
        })
        nextBuildingId = target.id
      } else if (currentBuilding && currentBuilding._count.premises > 1 && patch.address !== currentBuilding.address) {
        const created = await tx.building.create({
          data: {
            name: patch.title ?? currentBuilding.name,
            address: patch.address,
            totalArea: Math.max(1, patch.area ?? 1),
            floors: Math.max(1, Math.trunc(patch.floor ?? 1) || 1),
          },
          select: { id: true },
        })
        nextBuildingId = created.id
      } else {
        await tx.building.update({ where: { id: current.buildingId }, data: { address: patch.address } })
      }
    }

    const effectiveAddress = patch.address ?? (await tx.building.findUnique({ where: { id: nextBuildingId ?? current.buildingId }, select: { address: true } }))?.address ?? ""
    const effectivePatch: PropertyUpdatePatch = isCabinetOnlyStorefrontAddress(effectiveAddress)
      ? { ...patch, visibility: "HIDDEN" }
      : patch

    const updated = await tx.premise.update({
      where: { id },
      data: {
        ...buildAdminPropertyUpdateData(effectivePatch, current),
        ...(nextBuildingId ? { buildingId: nextBuildingId } : {}),
      },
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
  writeAudit: async (event) => {
    const [{ writeSecurityAudit }, { audit }] = await Promise.all([
      import("@/lib/security/audit-log"),
      import("@/lib/audit/log"),
    ])
    await writeSecurityAudit({
      type: event.type as "PREMISE_TENANT_CHANGED",
      success: event.success,
      userId: event.actorId,
      metadata: {
        entityId: event.entityId,
        before: event.before ?? null,
        after: event.after ?? null,
      },
    })
    await audit({
      actorId: event.actorId,
      action: "premise.tenantChange",
      entity: "Premise",
      entityId: event.entityId,
      before: event.before ?? null,
      after: event.after ?? null,
    })
  },
  requireUser: (request) => requireCurrentUser(request),
  listProperties: (isArchived) =>
    prisma.premise.findMany({
      where: { isArchived },
      include: { building: { select: { name: true, address: true } } },
      orderBy: { number: "asc" },
    }),
  async createProperty(input) {
    const created = await prisma.$transaction(async (tx) => {
      const effectiveSiteKey = input.siteKey ?? resolveCampusSiteKey(input.address)
      const normalizedAddress = input.address.trim().toLowerCase().replace(/\s+/g, " ")
      const existingByAddress = !effectiveSiteKey
        ? (await tx.building.findMany({ select: { id: true, name: true, address: true }, orderBy: { id: "asc" } })).find(
            (b) => b.address.trim().toLowerCase().replace(/\s+/g, " ") === normalizedAddress,
          )
        : null
      const building = effectiveSiteKey
        ? await resolveOrCreateCampusBuilding(tx, effectiveSiteKey, {
            area: input.area,
            floor: input.floor,
          })
        : existingByAddress ??
          (await tx.building.create({
            data: {
              name: input.title,
              address: input.address,
              totalArea: input.area,
              floors: Math.max(1, Math.trunc(input.floor) || 1),
            },
          }))
      const visibility: AdminPropertyVisibility = isCabinetOnlyStorefrontAddress(building.address)
        ? "HIDDEN"
        : input.visibility ?? "AUTO"
      return tx.premise.create({
        data: {
          buildingId: building.id,
          number: input.number,
          title: input.title,
          floor: input.floor,
          area: input.area,
          status: "FREE",
          visibility,
          monthlyRent: 1,
        },
        include: { building: { select: { name: true, address: true } } },
      })
    })
    revalidateCatalog()
    return created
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
  async savePhoto(premiseId, _fileName, bytes) {
    const ext = detectMime(bytes) === MIME.png ? ".png" : ".jpeg"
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
