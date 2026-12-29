import { NextResponse } from "next/server"
import { ApiError } from "@/lib/api/errors"
import { detectMime, MIME } from "@/lib/files/signature"
import { readLimited } from "@/lib/files/store"
import { requireCapability } from "@/lib/route-guards"
import { serializeAdminProperty, type AdminProperty, type AdminPropertyVisibility } from "@/lib/admin-properties"
import {
  getCampusBuildingGeometry,
  normalizeCampusSiteKey,
  type CampusSiteKey,
} from "@/lib/campus-masterplan-geometry"
import { isCabinetOnlyAddress } from "@/lib/catalog-engineering"
import { publicCatalogPhotoPath } from "@/lib/public-catalog-photos"
import { canManageRentalDesk } from "@/lib/role-policy"
import { buildContentDisposition } from "@/lib/file-utils"

type Actor = { id: string; role: string } | null
type PropertyRow = Parameters<typeof serializeAdminProperty>[0]
type PhotoRow = { id: string; premiseId: string; storageKey: string }
type TenantOption = { id: string; firstName: string; lastName: string; companyName?: string }

export const MAX_PROPERTY_PHOTO_BYTES = 10 * 1024 * 1024

const noStore = { "Cache-Control": "no-store" }

export function createAdminPropertyHandlers(deps: {
  env?: NodeJS.ProcessEnv | Record<string, string | undefined>
  requireUser: (request: Request) => Promise<Actor>
  listProperties: (isArchived: boolean) => Promise<PropertyRow[]>
  createProperty: (input: {
    title: string
    address: string
    number: string
    floor: number
    area: number
    siteKey?: CampusSiteKey | null
    visibility?: AdminPropertyVisibility
  }) => Promise<PropertyRow>
  updateProperty: (
    id: string,
    patch: Partial<{
      title: string
      number: string
      floor: number
      area: number
      isArchived: boolean
      visibility: AdminPropertyVisibility
      address: string
      siteKey: CampusSiteKey | null
      monthlyRent: number
      description: string
      tenantId: string | null
    }>,
    context?: { actorId: string },
  ) => Promise<PropertyRow | null>
  findProperty: (id: string) => Promise<PropertyRow | null>
  savePhoto: (premiseId: string, fileName: string, bytes: Buffer) => Promise<PhotoRow>
  listPhotos: (premiseId: string) => Promise<PhotoRow[]>
  findPhoto: (premiseId: string, photoId: string) => Promise<PhotoRow | null>
  deletePhoto: (photoId: string) => Promise<PhotoRow | null>
  readPhoto: (storageKey: string) => Promise<Buffer | null>
  listTenants?: () => Promise<TenantOption[]>
  tenantExists?: (id: string) => Promise<boolean>
  writeAudit?: (event: {
    type: string
    success: boolean
    actorId: string
    entityId: string
    before?: Record<string, unknown> | null
    after?: Record<string, unknown> | null
  }) => Promise<void>
}) {
  function disabled() {
    return requireCapability("adminProperties", deps.env)
  }

  async function actor(request: Request) {
    const closed = disabled()
    if (closed) return { error: closed }
    const user = await deps.requireUser(request)
    if (!user) {
      return { error: NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401, headers: noStore }) }
    }
    return { user }
  }

  function forbidIfNotManager(user: { role: string }) {
    if (!canManageRentalDesk(user.role)) {
      return NextResponse.json({ error: "FORBIDDEN" }, { status: 403, headers: noStore })
    }
    return null
  }

  async function GET(request: Request) {
    const gate = await actor(request)
    if ("error" in gate && gate.error) return gate.error
    const forbidden = forbidIfNotManager(gate.user!)
    if (forbidden) return forbidden
    const isArchived = new URL(request.url).searchParams.get("archived") === "true"
    const [rows, tenants] = await Promise.all([
      deps.listProperties(isArchived),
      deps.listTenants ? deps.listTenants() : Promise.resolve(undefined),
    ])
    const properties: AdminProperty[] = rows.map(serializeAdminProperty)
    return NextResponse.json(
      tenants ? { properties, tenants } : { properties },
      { headers: noStore },
    )
  }

  async function POST(request: Request) {
    const gate = await actor(request)
    if ("error" in gate && gate.error) return gate.error
    const forbidden = forbidIfNotManager(gate.user!)
    if (forbidden) return forbidden
    const body = (await request.json()) as Record<string, unknown>
    const title = String(body.title ?? "").trim()
    const rawSiteKey = typeof body.siteKey === "string" ? body.siteKey.trim() : ""
    const normalizedSiteKey = rawSiteKey ? normalizeCampusSiteKey(rawSiteKey) : null
    if (rawSiteKey && !normalizedSiteKey) {
      return NextResponse.json({ error: "INVALID_PROPERTY" }, { status: 400, headers: noStore })
    }
    const siteKey: CampusSiteKey | null = normalizedSiteKey
    const campusGeo = siteKey ? getCampusBuildingGeometry(siteKey) : null
    const address = String(body.address ?? "").trim() || campusGeo?.canonicalAddress || ""
    const number = String(body.number ?? "").trim()
    const floor = Number(body.floor)
    const area = Number(body.area)
    const rawVisibility = typeof body.visibility === "string" ? body.visibility.trim().toUpperCase() : ""
    if (rawVisibility && rawVisibility !== "AUTO" && rawVisibility !== "SHOWN" && rawVisibility !== "HIDDEN") {
      return NextResponse.json({ error: "INVALID_PROPERTY" }, { status: 400, headers: noStore })
    }
    const visibility: AdminPropertyVisibility | undefined = isCabinetOnlyAddress(address)
      ? "HIDDEN"
      : rawVisibility
        ? (rawVisibility as AdminPropertyVisibility)
        : undefined
    if (!title || !address || !number || !Number.isFinite(floor) || !Number.isFinite(area) || area <= 0) {
      return NextResponse.json({ error: "INVALID_PROPERTY" }, { status: 400, headers: noStore })
    }
    const row = await deps.createProperty({ title, address, number, floor, area, siteKey, visibility })
    return NextResponse.json({ property: serializeAdminProperty(row) }, { status: 201, headers: noStore })
  }

  async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
    const gate = await actor(request)
    if ("error" in gate && gate.error) return gate.error
    const forbidden = forbidIfNotManager(gate.user!)
    if (forbidden) return forbidden
    const { id } = await context.params
    const existing = await deps.findProperty(id)
    if (!existing) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404, headers: noStore })
    const previousTenantId = existing.tenantId ?? null
    const body = (await request.json()) as Record<string, unknown>
    const patch: Parameters<typeof deps.updateProperty>[1] = {}
    if (typeof body.title === "string" && body.title.trim()) patch.title = body.title.trim()
    if (typeof body.number === "string" && body.number.trim()) patch.number = body.number.trim()
    if ("siteKey" in body) {
      if (body.siteKey === null || body.siteKey === "") {
        patch.siteKey = null
      } else if (typeof body.siteKey === "string") {
        const normalized = normalizeCampusSiteKey(body.siteKey)
        if (!normalized) {
          return NextResponse.json({ error: "INVALID_PROPERTY" }, { status: 400, headers: noStore })
        }
        patch.siteKey = normalized
      } else {
        return NextResponse.json({ error: "INVALID_PROPERTY" }, { status: 400, headers: noStore })
      }
    }
    if (typeof body.address === "string" && body.address.trim()) patch.address = body.address.trim()
    if (body.floor !== undefined) {
      const floor = Number(body.floor)
      if (!Number.isFinite(floor)) return NextResponse.json({ error: "INVALID_PROPERTY" }, { status: 400, headers: noStore })
      patch.floor = floor
    }
    if (body.area !== undefined) {
      const area = Number(body.area)
      if (!Number.isFinite(area) || area <= 0) return NextResponse.json({ error: "INVALID_PROPERTY" }, { status: 400, headers: noStore })
      patch.area = area
    }
    if (typeof body.isArchived === "boolean") patch.isArchived = body.isArchived
    if (body.visibility !== undefined) {
      const rawVisibility = typeof body.visibility === "string" ? body.visibility.trim().toUpperCase() : ""
      if (rawVisibility !== "AUTO" && rawVisibility !== "SHOWN" && rawVisibility !== "HIDDEN") {
        return NextResponse.json({ error: "INVALID_PROPERTY" }, { status: 400, headers: noStore })
      }
      patch.visibility = rawVisibility as AdminPropertyVisibility
    }
    if (body.monthlyRent !== undefined) {
      const monthlyRent = Number(body.monthlyRent)
      if (!Number.isFinite(monthlyRent) || monthlyRent < 0) {
        return NextResponse.json({ error: "INVALID_PROPERTY" }, { status: 400, headers: noStore })
      }
      patch.monthlyRent = monthlyRent
    }
    if (typeof body.description === "string") patch.description = body.description
    if ("tenantId" in body) {
      const tenantId = body.tenantId === null || body.tenantId === "" ? null : String(body.tenantId)
      if (tenantId && deps.tenantExists && !(await deps.tenantExists(tenantId))) {
        return NextResponse.json({ error: "NOT_FOUND" }, { status: 422, headers: noStore })
      }
      patch.tenantId = tenantId
    }
    // Защитный инвариант: для закрытых корпусов ЛК (в т.ч. ул. Планетная, 30 к6) visibility = HIDDEN нельзя снять.
    const effectiveAddress = patch.address ?? existing.address ?? existing.building?.address ?? ""
    if (isCabinetOnlyAddress(effectiveAddress)) {
      patch.visibility = "HIDDEN"
    }
    const updated = await deps.updateProperty(id, patch, { actorId: gate.user!.id })
    if (!updated) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404, headers: noStore })
    if ("tenantId" in patch && deps.writeAudit) {
      await deps.writeAudit({
        type: "PREMISE_TENANT_CHANGED",
        success: true,
        actorId: gate.user!.id,
        entityId: id,
        before: { tenantId: previousTenantId },
        after: { tenantId: updated.tenantId ?? null },
      })
    }
    return NextResponse.json({ property: serializeAdminProperty(updated) }, { headers: noStore })
  }

  async function POST_PHOTO(request: Request, context: { params: Promise<{ id: string }> }) {
    const gate = await actor(request)
    if ("error" in gate && gate.error) return gate.error
    const forbidden = forbidIfNotManager(gate.user!)
    if (forbidden) return forbidden
    const { id } = await context.params
    const existing = await deps.findProperty(id)
    if (!existing) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404, headers: noStore })
    const form = await request.formData().catch(() => null)
    if (!form) {
      return NextResponse.json({ error: "IMAGE_REQUIRED" }, { status: 400, headers: noStore })
    }
    const file = form.get("file")
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "IMAGE_REQUIRED" }, { status: 400, headers: noStore })
    }
    if (file.size <= 0) {
      return NextResponse.json({ error: "IMAGE_REQUIRED" }, { status: 400, headers: noStore })
    }
    if (file.size > MAX_PROPERTY_PHOTO_BYTES) {
      return NextResponse.json({ error: "FILE_TOO_LARGE" }, { status: 413, headers: noStore })
    }
    let bytes: Buffer
    try {
      bytes = await readLimited(file, MAX_PROPERTY_PHOTO_BYTES)
    } catch (error) {
      if (error instanceof ApiError && error.status === 413) {
        return NextResponse.json({ error: "FILE_TOO_LARGE" }, { status: 413, headers: noStore })
      }
      throw error
    }
    const detectedMime = detectMime(bytes)
    if (bytes.byteLength === 0 || (detectedMime !== MIME.jpeg && detectedMime !== MIME.png)) {
      return NextResponse.json({ error: "IMAGE_REQUIRED" }, { status: 400, headers: noStore })
    }
    const photo = await deps.savePhoto(id, file.name, bytes)
    return NextResponse.json({ photo }, { status: 201, headers: noStore })
  }

  async function GET_PHOTOS(request: Request, context: { params: Promise<{ id: string }> }) {
    const gate = await actor(request)
    if ("error" in gate && gate.error) return gate.error
    const forbidden = forbidIfNotManager(gate.user!)
    if (forbidden) return forbidden
    const { id } = await context.params
    const photos = (await deps.listPhotos(id)).map((photo) => ({
      ...photo,
      publicSrc: publicCatalogPhotoPath(photo.storageKey),
    }))
    return NextResponse.json({ photos }, { headers: noStore })
  }

  async function GET_PHOTO(request: Request, context: { params: Promise<{ id: string; photoId: string }> }) {
    const gate = await actor(request)
    if ("error" in gate && gate.error) return gate.error
    const forbidden = forbidIfNotManager(gate.user!)
    if (forbidden) return forbidden
    const { id, photoId } = await context.params
    const photo = await deps.findPhoto(id, photoId)
    if (!photo) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404, headers: noStore })
    const bytes = await deps.readPhoto(photo.storageKey)
    if (!bytes) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404, headers: noStore })
    const detectedMime = detectMime(bytes)
    const contentType =
      detectedMime === MIME.png
        ? "image/png"
        : detectedMime === MIME.jpeg
          ? "image/jpeg"
          : photo.storageKey.endsWith(".png")
            ? "image/png"
            : "image/jpeg"
    const fileName =
      photo.storageKey.split("/").pop() || `${photo.id}.${contentType === "image/png" ? "png" : "jpeg"}`
    return new NextResponse(bytes, {
      headers: {
        "Content-Type": contentType,
        "Content-Disposition": buildContentDisposition(fileName, "attachment", "photo"),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    })
  }

  async function DELETE_PHOTO(request: Request, context: { params: Promise<{ id: string; photoId: string }> }) {
    const gate = await actor(request)
    if ("error" in gate && gate.error) return gate.error
    const forbidden = forbidIfNotManager(gate.user!)
    if (forbidden) return forbidden
    const { id, photoId } = await context.params
    const photo = await deps.findPhoto(id, photoId)
    if (!photo) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404, headers: noStore })
    await deps.deletePhoto(photoId)
    return NextResponse.json({ ok: true }, { headers: noStore })
  }

  return { GET, POST, PATCH, POST_PHOTO, GET_PHOTOS, GET_PHOTO, DELETE_PHOTO }
}
