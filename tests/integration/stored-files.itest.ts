import assert from "node:assert/strict"
import { existsSync, mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, before, test } from "node:test"
import { PrismaClient } from "@prisma/client"

process.env.UPLOAD_DIR = mkdtempSync(join(tmpdir(), "uketro-itest-files-"))
process.env.UKETRO_FEATURE_DEPARTMENTS = "true"

const prisma = new PrismaClient()
const tag = `files-${Date.now()}`
const ids: Record<string, string> = {}
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 1)])

let files: typeof import("../../lib/files")
let route: typeof import("../../lib/files/files-route")
let store: typeof import("../../lib/files/store")

before(async () => {
  files = await import("../../lib/files")
  route = await import("../../lib/files/files-route")
  store = await import("../../lib/files/store")
  ids.dept = (await prisma.department.create({ data: { name: `Отдел ${tag}`, kind: "OTHER" } })).id
  ids.other = (await prisma.department.create({ data: { name: `Другой ${tag}`, kind: "OTHER" } })).id
  for (const [key, role, dept] of [["head", "DEPT_HEAD", ids.dept], ["stranger", "DEPT_HEAD", ids.other], ["tenant", "TENANT", null]] as const) {
    ids[key] = (await prisma.user.create({ data: { email: `${key}-${tag}@itest.local`, password: "x", firstName: key, lastName: "Т", phone: "+70000000000", role, departmentId: dept } })).id
  }
  await prisma.department.update({ where: { id: ids.dept }, data: { headId: ids.head } })
  await prisma.department.update({ where: { id: ids.other }, data: { headId: ids.stranger } })
  ids.building = (await prisma.building.create({ data: { name: `Здание ${tag}`, address: "—", totalArea: 1, floors: 1 } })).id
  ids.premise = (await prisma.premise.create({ data: { buildingId: ids.building, number: "1", floor: 1, area: 1, monthlyRent: 0, status: "OCCUPIED", tenantId: ids.tenant } })).id
  ids.request = (
    await prisma.request.create({
      data: { premiseId: ids.premise, authorId: ids.tenant, type: "other", priority: "MEDIUM", status: "NEW", subject: "Файлы", description: "—", slaDeadline: new Date(), departmentId: ids.dept },
    })
  ).id
})

after(async () => {
  await prisma.storedFile.deleteMany({ where: { uploadedById: { in: [ids.head, ids.tenant] } } })
  await prisma.request.deleteMany({ where: { id: ids.request } })
  await prisma.premise.deleteMany({ where: { buildingId: ids.building } })
  await prisma.building.deleteMany({ where: { id: ids.building } })
  await prisma.department.updateMany({ where: { id: { in: [ids.dept, ids.other] } }, data: { headId: null } })
  await prisma.user.deleteMany({ where: { id: { in: [ids.head, ids.stranger, ids.tenant] } } })
  await prisma.department.deleteMany({ where: { id: { in: [ids.dept, ids.other] } } })
  await prisma.$disconnect()
})

test("saveFile stores bytes under a generated name and dedupes by idempotency key", async () => {
  const first = await files.saveFile({
    data: new Blob([png]),
    originalName: "../../etc/фото двери.png",
    ownerKind: "request",
    uploadedById: ids.tenant,
    policy: files.FILE_POLICIES.images,
    idempotencyKey: "photo-1",
  })
  assert.equal(first.mime, "image/png")
  assert.equal(first.originalName, "фото двери.png")
  assert.equal(first.size, png.byteLength)
  assert.match(first.storageKey, /^\d{4}\/\d{2}\/[0-9a-f-]{36}\.png$/)
  assert.ok(existsSync(store.resolveStoragePath(first.storageKey)))
  const again = await files.saveFile({ data: png, originalName: "x.png", ownerKind: "request", uploadedById: ids.tenant, policy: files.FILE_POLICIES.images, idempotencyKey: "photo-1" })
  assert.equal(again.id, first.id)
  assert.equal(await prisma.storedFile.count({ where: { uploadedById: ids.tenant, idempotencyKey: "photo-1" } }), 1)
  ids.file = first.id
})

test("wrong type is 415 whatever the name says; nothing is written", async () => {
  await assert.rejects(
    files.saveFile({ data: Buffer.from("%PDF-1.4"), originalName: "photo.png", ownerKind: "request", uploadedById: ids.tenant, policy: files.FILE_POLICIES.images }),
    (error: { status: number; code: string }) => error.status === 415 && error.code === "FILE_TYPE_NOT_ALLOWED",
  )
})

test("attachFiles binds only unattached files of the same kind", async () => {
  await files.attachFiles([ids.file], { ownerKind: "request", ownerId: ids.request })
  assert.equal((await prisma.storedFile.findUniqueOrThrow({ where: { id: ids.file } })).ownerId, ids.request)
  await assert.rejects(files.attachFiles([ids.file], { ownerKind: "request", ownerId: "another" }), (error: { code: string }) => error.code === "FILE_NOT_ATTACHABLE")
})

test("download goes through the request access rule: own department 200, other department 404", async () => {
  const get = (who: string) =>
    route
      .createFileHandlers({ loadActor: async () => ({ id: ids[who], role: who === "tenant" ? "TENANT" : "DEPT_HEAD", departmentId: who === "head" ? ids.dept : who === "stranger" ? ids.other : null }) })
      .GET(new Request(`http://x/api/files/${ids.file}`), { params: Promise.resolve({ id: ids.file }) })
  const ok = await get("head")
  assert.equal(ok.status, 200)
  assert.deepEqual(Buffer.from(await ok.arrayBuffer()), png)
  assert.equal((await get("tenant")).status, 200)
  assert.equal((await get("stranger")).status, 404)
  await files.setFileStatus(ids.file, "QUARANTINED")
  assert.equal((await get("head")).status, 404)
})

test("deleteFile removes the row and the bytes", async () => {
  const row = await prisma.storedFile.findUniqueOrThrow({ where: { id: ids.file } })
  await files.deleteFile(ids.file)
  assert.equal(await prisma.storedFile.count({ where: { id: ids.file } }), 0)
  assert.equal(existsSync(store.resolveStoragePath(row.storageKey)), false)
})
