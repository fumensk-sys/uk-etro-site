import assert from "node:assert/strict"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, before, test } from "node:test"
import { PrismaClient } from "@prisma/client"

// Сценарий приёмки 3 на PostgreSQL (ТЗ 3.2.2–3.2.5): фото «до» и «после» в общем хранилище, проверка
// перехода complete в транзакции, подпись, привязанная к завершению и к имени принимающего, возврат на
// доработку, гонки «Убрать фото» с «Завершить», загрузок с лимитом и с переназначением, вкладка
// «Выполненные» и цикл «возврат → начать → завершить → возврат» с новым фото «после» (ревью чата 7, решение PM 06.11).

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
  for (const [key, role] of [["head", "DEPT_HEAD"], ["master", "EMPLOYEE"], ["other", "EMPLOYEE"], ["tenant", "TENANT"]] as const) {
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
  const userIds = ["head", "master", "other", "tenant"].map((key) => ids[key])
  const requests = await prisma.request.findMany({ where: { premise: { buildingId: ids.building } }, select: { id: true } })
  await prisma.storedFile.deleteMany({ where: { ownerKind: { in: ["request", "requestPhoto"] }, ownerId: { in: requests.map((row) => row.id) } } })
  await prisma.request.deleteMany({ where: { premise: { buildingId: ids.building } } })
  await prisma.auditLog.deleteMany({ where: { actorId: { in: userIds } } })
  await prisma.premise.deleteMany({ where: { buildingId: ids.building } })
  await prisma.building.deleteMany({ where: { id: ids.building } })
  await prisma.workType.deleteMany({ where: { id: ids.workType } })
  await prisma.department.update({ where: { id: ids.dept }, data: { headId: null, deputyId: null } })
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

async function newTask(over: Record<string, unknown> = {}) {
  return (
    await prisma.request.create({
      data: {
        premiseId: ids.premise,
        authorId: ids.tenant,
        assignedToId: ids.master,
        type: "PLUMBING",
        priority: "MEDIUM",
        status: "IN_PROGRESS",
        subject: `Задание ${tag}`,
        description: "—",
        slaDeadline: new Date(Date.now() + 86_400_000),
        departmentId: ids.dept,
        ...over,
      },
    })
  ).id
}

const actions = (who = "master") =>
  actionsRoute.createActionHandler({
    isEnabled: () => true,
    requireCurrentUser: async () => actor(who, "EMPLOYEE"),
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
  assert.deepEqual({ ownerKind: file.ownerKind, ownerId: file.ownerId, uploadedById: file.uploadedById }, { ownerKind: "requestPhoto", ownerId: ids.request, uploadedById: ids.master })

  // Файл в карантине не входит в фотоотчёт.
  await prisma.storedFile.update({ where: { id: row.fileId }, data: { status: "QUARANTINED" } })
  assert.deepEqual(await photoStore.countSavedPhotos(ids.request, prisma), { before: 1, after: 0, freshAfter: null })
  await prisma.storedFile.update({ where: { id: row.fileId }, data: { status: "READY" } })
  assert.deepEqual(await photoStore.countSavedPhotos(ids.request, prisma), { before: 1, after: 1, freshAfter: null })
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

test("parallel uploads at the stage limit stop at the limit; the extra file is removed", async () => {
  const id = await newTask({ workTypeId: ids.workType })
  const limit = (await import("../../lib/employee/photos")).MAX_PHOTOS_PER_STAGE
  await prisma.requestPhoto.createMany({
    data: Array.from({ length: limit - 1 }, (_, index) => ({ requestId: id, stage: "AFTER" as const, fileId: `seed-${tag}-${index}`, uploadedById: ids.master })),
  })
  const handler = photos("master")
  const taskCtx = () => ({ params: Promise.resolve({ id }) })
  let pending: Promise<Response[]> = Promise.resolve([])
  await prisma.$transaction(async (tx) => {
    await photoStore.lockRequestForPhotos(tx, id)
    pending = Promise.all([handler.POST(upload("after", `${tag}-limit-1`), taskCtx()), handler.POST(upload("after", `${tag}-limit-2`), taskCtx())])
    pending.catch(() => undefined)
    await sleep(400)
    // Пока строка заявки заблокирована, обе загрузки ждут: подсчёт и запись идут по очереди под блокировкой.
    assert.equal(await prisma.requestPhoto.count({ where: { requestId: id, stage: "AFTER" } }), limit - 1)
  })
  const responses = await pending
  assert.deepEqual(responses.map((response) => response.status).sort(), [201, 409])
  const refused = responses.find((response) => response.status === 409)!
  assert.equal((await refused.json()).code, "PHOTO_LIMIT")
  assert.equal(await prisma.requestPhoto.count({ where: { requestId: id, stage: "AFTER" } }), limit)
  // Файл отказанной загрузки удалён, остался только файл той, что прошла.
  assert.equal(await prisma.storedFile.count({ where: { ownerKind: "requestPhoto", ownerId: id } }), 1)
})

test("a new signature replaces the previous unbound one; the completion takes only the new one", async () => {
  ids.signed = await newTask()
  const taskCtx = () => ({ params: Promise.resolve({ id: ids.signed }) })
  const handler = photos("master")
  const first = (await (await handler.POST(upload("signature", `${tag}-sign-1`), taskCtx())).json()).photo.id as string
  const firstFile = (await prisma.requestPhoto.findUniqueOrThrow({ where: { id: first } })).fileId
  const second = (await (await handler.POST(upload("signature", `${tag}-sign-2`), taskCtx())).json()).photo.id as string
  assert.equal(await prisma.requestPhoto.findUnique({ where: { id: first } }), null)
  assert.equal(await prisma.storedFile.findUnique({ where: { id: firstFile } }), null)
  assert.equal(await prisma.requestPhoto.count({ where: { requestId: ids.signed, stage: "SIGNATURE" } }), 1)

  const accepted = { acceptance: "ACCEPTED", acceptedByName: "Анна Смирнова" }
  const complete = (signatureId: string, key: string) =>
    actions()(
      new Request("http://localhost/api/employee/tasks/x/actions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "complete", idempotencyKey: key, payload: { ...accepted, signatureId } }),
      }),
      taskCtx(),
    )
  const stale = await complete(first, `${tag}-sign-complete-1`)
  assert.equal(stale.status, 422)
  assert.match((await stale.json()).error, /подпись принимающего/)
  const done = await complete(second, `${tag}-sign-complete-2`)
  assert.equal(done.status, 200)
  assert.equal((await prisma.requestPhoto.findUniqueOrThrow({ where: { id: second } })).completionKey, `employee:${tag}-sign-complete-2`)
})

test("a reassignment that wins the request lock: the late upload gets 404 and its file is removed", async () => {
  const id = await newTask()
  let late: Promise<Response> = Promise.resolve(new Response(null, { status: 500 }))
  await prisma.$transaction(async (tx) => {
    await photoStore.lockRequestForPhotos(tx, id)
    late = photos("master").POST(upload("after", `${tag}-reassign`), { params: Promise.resolve({ id }) })
    await sleep(300)
    await tx.request.update({ where: { id }, data: { assignedToId: ids.other } })
  })
  const response = await late
  assert.equal(response.status, 404)
  assert.equal(await prisma.requestPhoto.count({ where: { requestId: id } }), 0)
  assert.equal(await prisma.storedFile.count({ where: { ownerKind: "requestPhoto", ownerId: id } }), 0)
})

test("«Выполненные»: acceptance not held is marked, a task closed without the cabinet has no report", async () => {
  const absent = await newTask()
  const done = await actions()(
    new Request("http://localhost/api/employee/tasks/x/actions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "complete", idempotencyKey: `${tag}-absent`, payload: { acceptance: "ABSENT", acceptanceReason: "Офис закрыт" } }),
    }),
    { params: Promise.resolve({ id: absent }) },
  )
  assert.equal(done.status, 200)
  const legacy = await newTask({ status: "DONE", completedAt: new Date() })
  const { listTeamDone } = await import("../../lib/employee/team")
  const rows = new Map((await listTeamDone([ids.dept])).map((row) => [row.id, row]))
  assert.deepEqual(
    [rows.get(absent)?.needsDecision, rows.get(absent)?.withoutReport, rows.get(absent)?.acceptance],
    [true, false, "Принимающего не было на месте: Офис закрыт"],
  )
  assert.deepEqual([rows.get(legacy)?.needsDecision, rows.get(legacy)?.withoutReport, rows.get(legacy)?.acceptance], [false, true, null])
  assert.equal(rows.get(ids.signed)?.hasSignature, true)
  assert.equal(rows.get(ids.signed)?.needsDecision, false)
})

test("return → start → complete → return again: re-completion needs a new photo «после»; a substitute EMPLOYEE can return", async () => {
  const id = await newTask()
  const { managedDepartmentsFor } = await import("../../lib/employee/team")
  const { getAssignedTask } = await import("../../lib/employee/queries")
  await prisma.department.update({ where: { id: ids.dept }, data: { deputyId: ids.other } })
  const returner = (who: string, role: string) =>
    returnRoute.createReturnHandler({
      isEnabled: () => true,
      requireCurrentUser: async () => actor(who, role),
      managedDepartments: managedDepartmentsFor,
      findTask: (taskId) => prisma.request.findUnique({ where: { id: taskId }, select: { id: true, status: true, departmentId: true } }),
      transition: (taskId, action, by, payload, options) => machine.transition(taskId, action, by, payload, options, { db: prisma, ...noPublish }),
      clientIp: () => null,
    })
  const send = (handler: ReturnType<typeof returner>, reason: string, key: string) =>
    handler(
      new Request("http://localhost/api/employee/team/tasks/x/return", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason, idempotencyKey: key }),
      }),
      { params: Promise.resolve({ id }) },
    )
  const act = (action: string, key: string, payload: Record<string, unknown> = {}) =>
    actions()(
      new Request("http://localhost/api/employee/tasks/x/actions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, idempotencyKey: key, payload }),
      }),
      { params: Promise.resolve({ id }) },
    )
  const absent = { acceptance: "ABSENT", acceptanceReason: "Офис закрыт" }
  const shot = (key: string) => photos("master").POST(upload("after", key), { params: Promise.resolve({ id }) })

  assert.equal((await shot(`${tag}-cycle-old`)).status, 201)
  assert.equal((await act("complete", `${tag}-cycle-1`, absent)).status, 200)
  // Исполнитель свою работу не возвращает: задание не его подразделения как руководителя — 404.
  assert.equal((await send(returner("master", "EMPLOYEE"), "Сам себе верну", `${tag}-cycle-self`)).status, 404)
  assert.equal((await send(returner("other", "EMPLOYEE"), "Переделать герметизацию", `${tag}-cycle-return-1`)).status, 200)
  assert.equal((await getAssignedTask(ids.master, id))?.returnReason, "Переделать герметизацию")
  assert.equal((await act("start", `${tag}-cycle-start`)).status, 200)
  assert.equal((await getAssignedTask(ids.master, id))?.returnReason, "Переделать герметизацию")
  // Решение PM 06.11: прежнее фото «после» остаётся в отчёте, но новое завершение требует нового фото,
  // и в маршруте кабинета, и при прямом вызове перехода (охранник под блокировкой).
  const blocked = await act("complete", `${tag}-cycle-2`, absent)
  assert.equal(blocked.status, 422)
  assert.equal((await blocked.json()).error, "Чтобы завершить, нужно: новое фото после доработки.")
  await assert.rejects(
    machine.transition(id, "complete", actor("master", "EMPLOYEE"), absent, { idempotencyKey: `${tag}-cycle-direct` }, { db: prisma, ...noPublish }),
    /новое фото после доработки/,
  )
  assert.equal((await getAssignedTask(ids.master, id))?.photos.after.length, 1)
  assert.equal((await shot(`${tag}-cycle-new`)).status, 201)
  // Повтор с тем же ключом, что получил 422: ключ не израсходован.
  assert.equal((await act("complete", `${tag}-cycle-2`, absent)).status, 200)
  assert.equal((await getAssignedTask(ids.master, id))?.returnReason, null)
  assert.equal((await send(returner("head", "DEPT_HEAD"), "Нет фото узла", `${tag}-cycle-return-2`)).status, 200)
  const card = await getAssignedTask(ids.master, id)
  assert.equal(card?.status, "RETURNED")
  assert.equal(card?.returnReason, "Нет фото узла")
  assert.deepEqual(
    card?.history.filter((item) => item.kind === "event").map((item) => item.action),
    ["complete", "return_for_rework", "start", "complete", "return_for_rework"],
  )
  await prisma.department.update({ where: { id: ids.dept }, data: { deputyId: null } })
})
