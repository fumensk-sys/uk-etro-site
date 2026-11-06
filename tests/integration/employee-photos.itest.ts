import assert from "node:assert/strict"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, before, test } from "node:test"
import { PrismaClient } from "@prisma/client"

// Сценарий приёмки 3 на PostgreSQL (ТЗ 3.2.2–3.2.5): фото «до» и «после» в общем хранилище, проверка
// перехода complete в транзакции, подпись, привязанная к завершению и к имени принимающего, возврат на
// доработку и гонка «Убрать фото» с «Завершить» (ревью чата 7).

process.env.UPLOAD_DIR = mkdtempSync(join(tmpdir(), "uketro-itest-photos-"))
process.env.UKETRO_FEATURE_DEPARTMENTS = "true"
process.env.UKETRO_FEATURE_HELPDESK = "true"
process.env.APP_BASE_URL = "http://127.0.0.1:3000"

const prisma = new PrismaClient()
const tag = `photos-${Date.now()}`
const ids: Record<string, string> = {}
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 1)])
const KEY = `k-${Date.now()}-complete`

let photosRoute: typeof import("../../lib/employee/photos-route")
let actionsRoute: typeof import("../../lib/employee/actions-route")
let returnRoute: typeof import("../../lib/employee/return-route")
let machine: typeof import("../../lib/requests/state-machine")
let photoStore: typeof import("../../lib/employee/photos-store")

const noPublish = { publish: async () => undefined }
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

before(async () => {
  photosRoute = await import("../../lib/employee/photos-route")
  actionsRoute = await import("../../lib/employee/actions-route")
  returnRoute = await import("../../lib/employee/return-route")
  machine = await import("../../lib/requests/state-machine")
  photoStore = await import("../../lib/employee/photos-store")
  ids.dept = (await prisma.department.create({ data: { name: `Отдел ${tag}`, kind: "MAINTENANCE" } })).id
  for (const [key, role] of [["head", "DEPT_HEAD"], ["master", "EMPLOYEE"], ["tenant", "TENANT"]] as const) {
    ids[key] = (
      await prisma.user.create({
        data: { email: `${key}-${tag}@itest.local`, password: "x", firstName: key, lastName: "Т", phone: "+70000000000", role, departmentId: role === "TENANT" ? null : ids.dept },
      })
    ).id
  }
  await prisma.department.update({ where: { id: ids.dept }, data: { headId: ids.head } })
  ids.workType = (await prisma.workType.create({ data: { name: `Сантехника ${tag}`, category: "PLUMBING", photosBeforeRequired: true, photosAfterRequired: true } })).id
  ids.building = (await prisma.building.create({ data: { name: `Здание ${tag}`, address: "—", totalArea: 1, floors: 1 } })).id
  ids.premise = (await prisma.premise.create({ data: { buildingId: ids.building, number: "1", floor: 1, area: 1, monthlyRent: 0, status: "OCCUPIED", tenantId: ids.tenant } })).id
  ids.request = (
    await prisma.request.create({
      data: {
        premiseId: ids.premise,
        authorId: ids.tenant,
        assignedToId: ids.master,
        type: "PLUMBING",
        priority: "MEDIUM",
        status: "IN_PROGRESS",
        subject: "Фото до и после",
        description: "—",
        slaDeadline: new Date(Date.now() + 86_400_000),
        departmentId: ids.dept,
        workTypeId: ids.workType,
      },
    })
  ).id
})

after(async () => {
  const userIds = ["head", "master", "tenant"].map((key) => ids[key])
  await prisma.storedFile.deleteMany({ where: { ownerKind: "request", ownerId: { in: [ids.request, ids.race].filter(Boolean) } } })
  await prisma.request.deleteMany({ where: { premise: { buildingId: ids.building } } })
  await prisma.auditLog.deleteMany({ where: { actorId: { in: userIds } } })
  await prisma.premise.deleteMany({ where: { buildingId: ids.building } })
  await prisma.building.deleteMany({ where: { id: ids.building } })
  await prisma.workType.deleteMany({ where: { id: ids.workType } })
  await prisma.department.update({ where: { id: ids.dept }, data: { headId: null } })
  await prisma.user.deleteMany({ where: { id: { in: userIds } } })
  await prisma.department.delete({ where: { id: ids.dept } })
  await prisma.$disconnect()
  rmSync(process.env.UPLOAD_DIR!, { recursive: true, force: true })
})

const actor = (key: string, role: string) => ({ id: ids[key], role, departmentId: ids.dept })

function photos(key: string, role = "EMPLOYEE") {
  return photosRoute.createPhotoHandlers({
    isEnabled: () => true,
    requireCurrentUser: async () => actor(key, role),
    store: photosRoute.prismaPhotoStore,
    saveFile: async (input) => (await import("../../lib/files")).saveFile(input),
    deleteFile: async (id) => (await import("../../lib/files")).deleteFile(id),
  })
}

function upload(stage: string, key: string, signer = "Анна Смирнова") {
  const form = new FormData()
  form.set("stage", stage)
  form.set("idempotencyKey", key)
  if (stage === "signature") form.set("signerName", signer)
  form.set("file", new Blob([png], { type: "image/png" }), `${stage}.png`)
  return new Request("http://localhost/api/employee/tasks/x/photos", { method: "POST", body: form })
}

const ctx = () => ({ params: Promise.resolve({ id: ids.request }) })

const actions = () =>
  actionsRoute.createActionHandler({
    isEnabled: () => true,
    requireCurrentUser: async () => actor("master", "EMPLOYEE"),
    findTask: async (id) =>
      prisma.request.findUnique({
        where: { id },
        select: { id: true, status: true, assignedToId: true, workType: { select: { photosBeforeRequired: true, photosAfterRequired: true } } },
      }),
    countPhotos: async (id) => ({ ...(await photoStore.countSavedPhotos(id, prisma)), uploading: 0 }),
    transition: (id, action, who, payload, options) => machine.transition(id, action, who, payload, options, { db: prisma, ...noPublish }),
    now: () => new Date(),
    clientIp: () => null,
  })

const completeBody = (payload: Record<string, unknown>) =>
  new Request("http://localhost/api/employee/tasks/x/actions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "complete", idempotencyKey: KEY, payload }),
  })

test("without the required photos the platform transition itself refuses completion", async () => {
  await assert.rejects(
    machine.transition(ids.request, "complete", actor("master", "EMPLOYEE"), { acceptance: "ABSENT", acceptanceReason: "Офис закрыт" }, {}, { db: prisma, ...noPublish }),
    /Чтобы завершить, нужно: фото до начала работ, фото после выполнения\./,
  )
  assert.equal((await prisma.request.findUniqueOrThrow({ where: { id: ids.request } })).status, "IN_PROGRESS")
  assert.equal(await prisma.requestEvent.count({ where: { requestId: ids.request } }), 0)
})

test("photos are saved once per key and counted only when the file is ready", async () => {
  const handler = photos("master")
  const first = await handler.POST(upload("before", `${tag}-before`), ctx())
  assert.equal(first.status, 201)
  const again = await handler.POST(upload("before", `${tag}-before`), ctx())
  assert.equal((await again.json()).replayed, true)
  assert.equal(await prisma.requestPhoto.count({ where: { requestId: ids.request, stage: "BEFORE" } }), 1)

  const after = await handler.POST(upload("after", `${tag}-after`), ctx())
  assert.equal(after.status, 201)
  const afterId = (await after.json()).photo.id as string
  const row = await prisma.requestPhoto.findUniqueOrThrow({ where: { id: afterId } })
  const file = await prisma.storedFile.findUniqueOrThrow({ where: { id: row.fileId } })
  assert.deepEqual({ ownerKind: file.ownerKind, ownerId: file.ownerId, uploadedById: file.uploadedById }, { ownerKind: "request", ownerId: ids.request, uploadedById: ids.master })

  // Файл в карантине не входит в фотоотчёт.
  await prisma.storedFile.update({ where: { id: row.fileId }, data: { status: "QUARANTINED" } })
  assert.deepEqual(await photoStore.countSavedPhotos(ids.request, prisma), { before: 1, after: 0 })
  await prisma.storedFile.update({ where: { id: row.fileId }, data: { status: "READY" } })
  assert.deepEqual(await photoStore.countSavedPhotos(ids.request, prisma), { before: 1, after: 1 })
})

test("acceptance on site needs the signature; it is bound to the completion in the same transaction", async () => {
  const accepted = { acceptance: "ACCEPTED", acceptedByName: "Анна Смирнова" }
  const unsigned = await actions()(completeBody(accepted), ctx())
  assert.equal(unsigned.status, 422)
  assert.match((await unsigned.json()).error, /подпись принимающего/)

  // Подпись к заданию загружает только его исполнитель.
  const head = await photos("head", "DEPT_HEAD").POST(upload("signature", `${tag}-head-signature`), ctx())
  assert.equal(head.status, 404)

  // Подпись, поставленная за другого человека, к завершению не привязывается (ревью чата 7).
  const wrong = await photos("master").POST(upload("signature", `${tag}-wrong-signature`, "Иван Первый"), ctx())
  assert.equal(wrong.status, 201)
  const wrongId = (await wrong.json()).photo.id as string
  const mismatch = await actions()(
    new Request("http://localhost/api/employee/tasks/x/actions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "complete", idempotencyKey: `${KEY}-wrong`, payload: { ...accepted, signatureId: wrongId } }),
    }),
    ctx(),
  )
  assert.equal(mismatch.status, 422)
  assert.equal((await mismatch.json()).code, "SIGNATURE_MISMATCH")
  assert.equal((await prisma.request.findUniqueOrThrow({ where: { id: ids.request } })).status, "IN_PROGRESS")
  assert.equal((await prisma.requestPhoto.findUniqueOrThrow({ where: { id: wrongId } })).completionKey, null)

  const signature = await photos("master").POST(upload("signature", `${tag}-signature`), ctx())
  assert.equal(signature.status, 201)
  const signatureId = (await signature.json()).photo.id as string

  const done = await actions()(completeBody({ ...accepted, signatureId }), ctx())
  assert.equal(done.status, 200)
  assert.equal((await done.json()).request.status, "DONE")
  const bound = await prisma.requestPhoto.findUniqueOrThrow({ where: { id: signatureId } })
  assert.equal(bound.completionKey, `employee:${KEY}`)
  const event = await prisma.requestEvent.findFirstOrThrow({ where: { requestId: ids.request, action: "complete" } })
  assert.equal(event.idempotencyKey, `employee:${KEY}`)
  assert.equal((event.payload as { acceptance?: string }).acceptance, "ACCEPTED")

  // Повтор того же завершения возвращает прежний результат и не трогает подпись.
  const replay = await actions()(completeBody({ ...accepted, signatureId }), ctx())
  assert.equal((await replay.json()).replayed, true)

  // Завершённое задание — отчёт: фото больше не добавляются и не убираются.
  const locked = await photos("master").POST(upload("after", `${tag}-late`), ctx())
  assert.equal(locked.status, 409)
})

test("the department head returns the done task with a reason; the master can add photos again", async () => {
  const handler = returnRoute.createReturnHandler({
    isEnabled: () => true,
    requireCurrentUser: async () => actor("head", "DEPT_HEAD"),
    managedDepartments: async () => [ids.dept],
    findTask: (id) => prisma.request.findUnique({ where: { id }, select: { id: true, status: true, departmentId: true } }),
    transition: (id, action, who, payload, options) => machine.transition(id, action, who, payload, options, { db: prisma, ...noPublish }),
    clientIp: () => null,
  })
  const response = await handler(
    new Request("http://localhost/api/employee/team/tasks/x/return", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: "Переделать герметизацию", idempotencyKey: `${tag}-return` }),
    }),
    ctx(),
  )
  assert.equal(response.status, 200)
  assert.equal((await prisma.request.findUniqueOrThrow({ where: { id: ids.request } })).status, "RETURNED")
  const event = await prisma.requestEvent.findFirstOrThrow({ where: { requestId: ids.request, action: "return_for_rework" } })
  assert.equal((event.payload as { reason?: string }).reason, "Переделать герметизацию")
  assert.equal((await photos("master").POST(upload("after", `${tag}-rework`), ctx())).status, 201)
})

test("photo changes and the completion take the same request lock: no DONE without a required photo", async () => {
  ids.race = (
    await prisma.request.create({
      data: {
        premiseId: ids.premise,
        authorId: ids.tenant,
        assignedToId: ids.master,
        type: "PLUMBING",
        priority: "MEDIUM",
        status: "IN_PROGRESS",
        subject: "Гонка фото и завершения",
        description: "—",
        slaDeadline: new Date(Date.now() + 86_400_000),
        departmentId: ids.dept,
        workTypeId: ids.workType,
      },
    })
  ).id
  const raceCtx = () => ({ params: Promise.resolve({ id: ids.race }) })
  const handler = photos("master")
  assert.equal((await handler.POST(upload("before", `${tag}-race-before`), raceCtx())).status, 201)
  const firstAfter = (await (await handler.POST(upload("after", `${tag}-race-after`), raceCtx())).json()).photo.id as string

  // 1) Фото убирают, пока завершение ждёт ту же блокировку: охранник считает уже без него.
  let completion: Promise<unknown> = Promise.resolve()
  await prisma.$transaction(async (tx) => {
    await photoStore.lockRequestForPhotos(tx, ids.race)
    await tx.requestPhoto.delete({ where: { id: firstAfter } })
    completion = machine.transition(ids.race, "complete", actor("master", "EMPLOYEE"), { acceptance: "ABSENT", acceptanceReason: "Офис закрыт" }, {}, { db: prisma, ...noPublish })
    completion.catch(() => undefined)
    await sleep(300)
  })
  await assert.rejects(completion, /фото после выполнения/)
  assert.equal((await prisma.request.findUniqueOrThrow({ where: { id: ids.race } })).status, "IN_PROGRESS")

  // 2) Завершение держит блокировку, «Убрать фото» приходит следом: после DONE фото уже не убрать.
  const secondAfter = (await (await handler.POST(upload("after", `${tag}-race-after-2`), raceCtx())).json()).photo.id as string
  let removal: Promise<Response> = Promise.resolve(new Response(null, { status: 500 }))
  await prisma.$transaction(async (tx) => {
    await photoStore.lockRequestForPhotos(tx, ids.race)
    removal = handler.DELETE(new Request("http://localhost/api/employee/tasks/x/photos/y", { method: "DELETE" }), {
      params: Promise.resolve({ id: ids.race, photoId: secondAfter }),
    })
    await sleep(300)
    await tx.request.update({ where: { id: ids.race }, data: { status: "DONE" } })
  })
  const removed = await removal
  assert.equal(removed.status, 409)
  assert.equal((await removed.json()).code, "PHOTOS_LOCKED")
  assert.ok(await prisma.requestPhoto.findUnique({ where: { id: secondAfter } }))
})
