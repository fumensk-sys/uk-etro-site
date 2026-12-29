import assert from "node:assert/strict"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, before, test } from "node:test"
import { PrismaClient } from "@prisma/client"

process.env.UPLOAD_DIR = mkdtempSync(join(tmpdir(), "uketro-itest-pra-sec01-"))
process.env.UKETRO_FEATURE_DOCUMENTS = "true"
process.env.UKETRO_FEATURE_ADMIN_PROPERTIES = "true"
process.env.APP_BASE_URL = "http://127.0.0.1:3000"

const prisma = new PrismaClient()
const tag = `pra-sec01-${Date.now()}`
const ORIGIN = "http://127.0.0.1:3000"

const VALID_PDF = Buffer.from("%PDF-1.4\n1 0 obj << >> endobj\n%%EOF\n")
const VALID_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9])

let officerId = ""
let tenantId = ""
let buildingId = ""
let premiseId = ""
let officerCookie = ""

let tenantDocumentHandlers: typeof import("../../lib/tenant-documents-production").tenantDocumentHandlers
let adminPropertyHandlers: typeof import("../../lib/admin-properties-production").adminPropertyHandlers
let publicCatalogPhotoGet: typeof import("../../lib/public-catalog-photos-production").GET
let publicCatalogPhotoHash: typeof import("../../lib/public-catalog-photos").publicCatalogPhotoHash

before(async () => {
  const { createUserSession } = await import("../../lib/auth/session-service")
  const officer = await prisma.user.create({
    data: {
      email: `officer-${tag}@itest.local`,
      password: "x",
      firstName: "Ольга",
      lastName: "Договорная",
      phone: "+70000000010",
      role: "CONTRACT_OFFICER",
    },
  })
  officerId = officer.id
  const sess = await createUserSession({
    userId: officer.id,
    role: "CONTRACT_OFFICER",
    sessionVersion: 1,
    ipAddress: null,
    userAgent: null,
  })
  officerCookie = `uketro_session=${sess.cookieValue}`

  const tenant = await prisma.user.create({
    data: {
      email: `tenant-${tag}@itest.local`,
      password: "x",
      firstName: "Иван",
      lastName: "Арендатор",
      phone: "+70000000011",
      role: "TENANT",
    },
  })
  tenantId = tenant.id

  const building = await prisma.building.create({
    data: {
      name: `Корпус ${tag}`,
      address: "ул. Планетная, 30 к1",
      totalArea: 500,
      floors: 3,
    },
  })
  buildingId = building.id

  const premise = await prisma.premise.create({
    data: {
      buildingId,
      number: `П-${tag}`,
      title: "Помещение витрины",
      floor: 1,
      area: 50,
      status: "FREE",
      visibility: "SHOWN",
      monthlyRent: 50_000,
    },
  })
  premiseId = premise.id

  tenantDocumentHandlers = (await import("../../lib/tenant-documents-production")).tenantDocumentHandlers
  adminPropertyHandlers = (await import("../../lib/admin-properties-production")).adminPropertyHandlers
  publicCatalogPhotoGet = (await import("../../lib/public-catalog-photos-production")).GET
  publicCatalogPhotoHash = (await import("../../lib/public-catalog-photos")).publicCatalogPhotoHash
})

after(async () => {
  const userIds = [officerId, tenantId].filter(Boolean)
  await prisma.tenantDocument.deleteMany({ where: { tenantId } }).catch(() => undefined)
  await prisma.premisePhoto.deleteMany({ where: { premiseId } }).catch(() => undefined)
  await prisma.auditLog.deleteMany({ where: { actorId: { in: userIds } } }).catch(() => undefined)
  await prisma.securityAuditEvent.deleteMany({ where: { userId: { in: userIds } } }).catch(() => undefined)
  await prisma.authSession.deleteMany({ where: { userId: { in: userIds } } }).catch(() => undefined)
  if (premiseId) await prisma.premise.deleteMany({ where: { id: premiseId } }).catch(() => undefined)
  if (buildingId) await prisma.building.deleteMany({ where: { id: buildingId } }).catch(() => undefined)
  if (userIds.length > 0) await prisma.user.deleteMany({ where: { id: { in: userIds } } }).catch(() => undefined)
  await prisma.$disconnect()
  if (process.env.UPLOAD_DIR) {
    rmSync(process.env.UPLOAD_DIR, { recursive: true, force: true })
  }
})

function authedReq(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers)
  headers.set("cookie", officerCookie)
  headers.set("origin", ORIGIN)
  return new Request(`${ORIGIN}${path}`, { ...init, headers })
}

test("BUG-02 (PG): все 7 подтверждённых индексов присутствуют в PostgreSQL после миграции", async () => {
  const expectedIndexes = [
    "User_role_isActive_idx",
    "Contract_tenantId_status_idx",
    "Contract_premiseId_idx",
    "Request_status_slaDeadline_idx",
    "Request_assignedToId_status_idx",
    "Request_authorId_isPlanned_createdAt_idx",
    "Request_premiseId_idx",
    "RequestEvent_requestId_toStatus_createdAt_idx",
    "MailMessage_state_triageStatus_receivedAt_idx",
  ]
  const rows = await prisma.$queryRaw<Array<{ indexname: string }>>`
    SELECT indexname
    FROM pg_indexes
    WHERE schemaname = current_schema()
  `
  const found = new Set(rows.map((r) => r.indexname))
  for (const idxName of expectedIndexes) {
    assert.ok(found.has(idxName), `отсутствует индекс ${idxName}`)
  }
})

test("SEC-01 (PG): tenant-documents проверяет magic bytes/размер и пишет AuditLog tenantDocument.create", async () => {
  const fakeForm = new FormData()
  fakeForm.set("tenantId", tenantId)
  fakeForm.set("title", "Поддельный акт")
  fakeForm.set("type", "ACT")
  fakeForm.set("file", new File([Buffer.from("<html>evil</html>")], "evil.pdf", { type: "application/pdf" }))
  const fakeRes = await tenantDocumentHandlers.POST(authedReq("/api/tenant-documents", { method: "POST", body: fakeForm }))
  assert.equal(fakeRes.status, 400)

  const validForm = new FormData()
  validForm.set("tenantId", tenantId)
  validForm.set("title", "Акт за декабрь")
  validForm.set("type", "ACT")
  validForm.set("file", new File([VALID_PDF], "act-dec.pdf", { type: "application/pdf" }))
  const validRes = await tenantDocumentHandlers.POST(authedReq("/api/tenant-documents", { method: "POST", body: validForm }))
  assert.equal(validRes.status, 201)
  const docId = ((await validRes.json()) as { document: { id: string } }).document.id

  const auditRow = await prisma.auditLog.findFirst({
    where: { entity: "TenantDocument", entityId: docId, action: "tenantDocument.create" },
  })
  assert.ok(auditRow, "должна создаваться запись AuditLog tenantDocument.create")
  assert.equal(auditRow.actorId, officerId)
})

test("SEC-01 (PG): admin-properties проверяет magic bytes фото, ставит nosniff (включая публичный маршрут) и пишет реальный actorId/entityId в аудит", async () => {
  // 1. Поддельное фото отклоняется
  const fakePhotoForm = new FormData()
  fakePhotoForm.set("file", new File([Buffer.from("<script>alert(1)</script>")], "fake.jpg", { type: "image/jpeg" }))
  const fakePhotoRes = await adminPropertyHandlers.POST_PHOTO(
    authedReq(`/api/admin/properties/${premiseId}/photos`, { method: "POST", body: fakePhotoForm }),
    { params: Promise.resolve({ id: premiseId }) },
  )
  assert.equal(fakePhotoRes.status, 400)

  // 2. Валидное фото сохраняется и отдаётся с nosniff в приватном и публичном роутах
  const photoForm = new FormData()
  photoForm.set("file", new File([VALID_JPEG], "hall.jpg", { type: "image/jpeg" }))
  const photoRes = await adminPropertyHandlers.POST_PHOTO(
    authedReq(`/api/admin/properties/${premiseId}/photos`, { method: "POST", body: photoForm }),
    { params: Promise.resolve({ id: premiseId }) },
  )
  assert.equal(photoRes.status, 201)
  const photo = ((await photoRes.json()) as { photo: { id: string; storageKey: string } }).photo

  const privateGet = await adminPropertyHandlers.GET_PHOTO(
    authedReq(`/api/admin/properties/${premiseId}/photos/${photo.id}`),
    { params: Promise.resolve({ id: premiseId, photoId: photo.id }) },
  )
  assert.equal(privateGet.status, 200)
  assert.equal(privateGet.headers.get("X-Content-Type-Options"), "nosniff")
  assert.equal(privateGet.headers.get("Content-Type"), "image/jpeg")

  const publicGet = await publicCatalogPhotoGet(
    new Request(`${ORIGIN}/api/public/catalog-photos/${publicCatalogPhotoHash(photo.storageKey)}`),
    { params: Promise.resolve({ hash: publicCatalogPhotoHash(photo.storageKey) }) },
  )
  assert.equal(publicGet.status, 200)
  assert.equal(publicGet.headers.get("X-Content-Type-Options"), "nosniff")
  assert.equal(publicGet.headers.get("Content-Type"), "image/jpeg")

  // 3. Смена арендатора помещения фиксирует реальные actorId, entityId и before/after
  const patchRes = await adminPropertyHandlers.PATCH(
    authedReq(`/api/admin/properties/${premiseId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ tenantId }),
    }),
    { params: Promise.resolve({ id: premiseId }) },
  )
  assert.equal(patchRes.status, 200)

  const secEvent = await prisma.securityAuditEvent.findFirst({
    where: { type: "PREMISE_TENANT_CHANGED", userId: officerId },
    orderBy: { createdAt: "desc" },
  })
  assert.ok(secEvent, "SecurityAuditEvent PREMISE_TENANT_CHANGED должен содержать реальный userId актора")
  const parsedMeta = JSON.parse(secEvent.metadata ?? "{}") as {
    entityId?: string
    before?: { tenantId: string | null }
    after?: { tenantId: string | null }
  }
  assert.equal(parsedMeta.entityId, premiseId)
  assert.deepEqual(parsedMeta.before, { tenantId: null })
  assert.deepEqual(parsedMeta.after, { tenantId })

  const bizAudit = await prisma.auditLog.findFirst({
    where: { entity: "Premise", entityId: premiseId, action: "premise.tenantChange" },
  })
  assert.ok(bizAudit)
  assert.equal(bizAudit.actorId, officerId)
})
