import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { ApiError } from "../lib/api/errors"
import type { SaveFileInput, StoredFileRecord } from "../lib/files"
import { completionGuard } from "../lib/employee/guards"
import { acceptanceText, buildHistory, lastResult, lastReturnReason, type HistoryEvent } from "../lib/employee/history"
import { canChangePhotos, MAX_PHOTOS_PER_STAGE } from "../lib/employee/photos"
import { createPhotoHandlers, type PhotoStore } from "../lib/employee/photos-route"
import { attachmentKind } from "../lib/employee/queries"
import { createReturnHandler, type ReturnDeps } from "../lib/employee/return-route"

const KEY = "7d3f1c2e-4b5a-4c6d-8e9f-0a1b2c3d4e5f"
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13])

// ===== Фото «до», «после» и подпись: маршрут (ТЗ 3.2.4, 3.2.5) =====

type Row = Awaited<ReturnType<PhotoStore["create"]>>

function photoHarness(options: { status?: string; assignee?: string; role?: string; enabled?: boolean } = {}) {
  const rows: Row[] = []
  const files = new Map<string, StoredFileRecord>()
  const saved: SaveFileInput[] = []
  const deleted: string[] = []
  let seq = 0
  const store: PhotoStore = {
    findTask: async (id) => (id === "r1" ? { id, status: options.status ?? "IN_PROGRESS", assignedToId: options.assignee ?? "emp" } : null),
    countStage: async (requestId, stage) => rows.filter((row) => row.requestId === requestId && row.stage === stage).length,
    findByFile: async (fileId) => rows.find((row) => row.fileId === fileId) ?? null,
    create: async (data) => {
      const row = { id: `p${++seq}`, completionKey: null, createdAt: new Date("2026-11-06T03:00:00Z"), ...data }
      rows.push(row)
      return row
    },
    find: async (id) => rows.find((row) => row.id === id) ?? null,
    remove: async (id) => {
      rows.splice(
        rows.findIndex((row) => row.id === id),
        1,
      )
    },
  }
  const handlers = createPhotoHandlers({
    isEnabled: () => options.enabled ?? true,
    requireCurrentUser: async () => ({ id: "emp", role: options.role ?? "EMPLOYEE" }),
    store,
    // Повтор с тем же ключом возвращает тот же файл, как saveFile платформы.
    saveFile: async (input) => {
      saved.push(input)
      const existing = [...files.values()].find((file) => (file as StoredFileRecord & { key?: string }).key === input.idempotencyKey)
      if (existing) return existing
      const id = `f${files.size + 1}`
      const record = {
        id,
        ownerKind: input.ownerKind,
        ownerId: input.ownerId ?? null,
        purpose: input.purpose ?? null,
        originalName: input.originalName,
        mime: "image/png",
        size: 12,
        sha256: "x",
        storageKey: `${id}.png`,
        visibility: "PRIVATE",
        status: "READY",
        uploadedById: input.uploadedById,
        createdAt: new Date(),
        key: input.idempotencyKey,
      } as StoredFileRecord & { key?: string }
      files.set(id, record)
      return record
    },
    deleteFile: async (id) => void deleted.push(id),
  })
  return { ...handlers, rows, files, saved, deleted }
}

function upload(fields: { stage?: string; key?: string; file?: boolean } = {}) {
  const form = new FormData()
  if (fields.stage !== undefined) form.set("stage", fields.stage)
  if (fields.key !== undefined) form.set("idempotencyKey", fields.key)
  if (fields.file !== false) form.set("file", new Blob([PNG], { type: "image/png" }), "photo.png")
  return new Request("http://localhost/api/employee/tasks/r1/photos", { method: "POST", body: form })
}
const ctx = (id = "r1") => ({ params: Promise.resolve({ id }) })
const del = (photoId: string) => ({ params: Promise.resolve({ id: "r1", photoId }) })
const deleteRequest = () => new Request("http://localhost/api/employee/tasks/r1/photos/x", { method: "DELETE" })

test("a photo is stored in the platform file store and recorded only after it is saved", async () => {
  const h = photoHarness()
  const response = await h.POST(upload({ stage: "after", key: KEY }), ctx())
  assert.equal(response.status, 201)
  const body = await response.json()
  assert.equal(body.photo.stage, "after")
  assert.equal(body.photo.url, "/api/files/f1")
  assert.equal(body.replayed, false)
  assert.deepEqual(
    { ownerKind: h.saved[0].ownerKind, ownerId: h.saved[0].ownerId, policy: h.saved[0].policy.name, key: h.saved[0].idempotencyKey, by: h.saved[0].uploadedById },
    { ownerKind: "request", ownerId: "r1", policy: "images", key: `employee-photo:${KEY}`, by: "emp" },
  )
  assert.equal(h.rows.length, 1)
  assert.equal(h.rows[0].stage, "AFTER")
})

test("a repeated upload with the same key returns the same photo, not a duplicate (ТЗ 3.2.3)", async () => {
  const h = photoHarness()
  await h.POST(upload({ stage: "before", key: KEY }), ctx())
  const again = await h.POST(upload({ stage: "before", key: KEY }), ctx())
  assert.equal(again.status, 200)
  assert.equal((await again.json()).replayed, true)
  assert.equal(h.rows.length, 1)
  // Тот же ключ для другого этапа — конфликт, а не подмена этапа.
  const other = await h.POST(upload({ stage: "after", key: KEY }), ctx())
  assert.equal(other.status, 409)
  assert.equal((await other.json()).code, "IDEMPOTENCY_CONFLICT")
})

test("photos are only for the assignee, after acceptance and before completion", async () => {
  assert.equal((await photoHarness({ assignee: "other" }).POST(upload({ stage: "after", key: KEY }), ctx())).status, 404)
  assert.equal((await photoHarness().POST(upload({ stage: "after", key: KEY }), ctx("nope"))).status, 404)
  assert.equal((await photoHarness({ role: "TENANT" }).POST(upload({ stage: "after", key: KEY }), ctx())).status, 403)
  assert.equal((await photoHarness({ enabled: false }).POST(upload({ stage: "after", key: KEY }), ctx())).status, 404)
  for (const status of ["ASSIGNED", "DONE", "CANCELLED"]) {
    const response = await photoHarness({ status }).POST(upload({ stage: "after", key: KEY }), ctx())
    assert.equal(response.status, 409, status)
    assert.equal((await response.json()).code, "PHOTOS_LOCKED")
  }
  assert.equal((await photoHarness({ status: "RETURNED" }).POST(upload({ stage: "after", key: KEY }), ctx())).status, 201)
  // Подпись — только к заданию в работе, при завершении.
  assert.equal((await photoHarness({ status: "PAUSED" }).POST(upload({ stage: "signature", key: KEY }), ctx())).status, 409)
  assert.equal((await photoHarness({ status: "IN_PROGRESS" }).POST(upload({ stage: "signature", key: KEY }), ctx())).status, 201)
  assert.equal(canChangePhotos("accepted"), true)
  assert.equal(canChangePhotos("NEW"), false)
})

test("bad stage, key or a missing file is a validation error", async () => {
  const h = photoHarness()
  for (const request of [upload({ stage: "during", key: KEY }), upload({ stage: "after", key: "x" }), upload({ stage: "after", key: KEY, file: false })]) {
    const response = await h.POST(request, ctx())
    assert.equal(response.status, 400)
    assert.equal((await response.json()).code, "VALIDATION_ERROR")
  }
  assert.equal(h.saved.length, 0)
})

test("no more than the stage limit; the extra file is removed from storage", async () => {
  const h = photoHarness()
  for (let index = 0; index < MAX_PHOTOS_PER_STAGE; index += 1) {
    assert.equal((await h.POST(upload({ stage: "after", key: `${KEY}-${index}` }), ctx())).status, 201)
  }
  const extra = await h.POST(upload({ stage: "after", key: `${KEY}-extra` }), ctx())
  assert.equal(extra.status, 409)
  assert.equal((await extra.json()).code, "PHOTO_LIMIT")
  assert.equal(h.deleted.length, 1)
  // На другой этап лимит свой.
  assert.equal((await h.POST(upload({ stage: "before", key: `${KEY}-before` }), ctx())).status, 201)
})

test("the uploader removes their photo until the task is done; nobody else can", async () => {
  const h = photoHarness()
  await h.POST(upload({ stage: "after", key: KEY }), ctx())
  const [photo] = h.rows
  photo.uploadedById = "someone-else"
  assert.equal((await h.DELETE(deleteRequest(), del(photo.id))).status, 404)
  photo.uploadedById = "emp"
  assert.equal((await h.DELETE(deleteRequest(), del("missing"))).status, 404)
  assert.equal((await h.DELETE(deleteRequest(), del(photo.id))).status, 204)
  assert.equal(h.rows.length, 0)
  assert.deepEqual(h.deleted, ["f1"])

  const done = photoHarness({ status: "DONE" })
  done.rows.push({ id: "p9", requestId: "r1", stage: "AFTER", fileId: "f9", uploadedById: "emp", completionKey: null, createdAt: new Date() })
  const locked = await done.DELETE(deleteRequest(), del("p9"))
  assert.equal(locked.status, 409)
  assert.equal(done.rows.length, 1)
})

// ===== Проверка перехода complete в транзакции =====

type FakePhoto = { id: string; requestId: string; stage: string; fileId: string; uploadedById: string; completionKey: string | null }

function fakeTx(options: { rule?: { photosBeforeRequired: boolean; photosAfterRequired: boolean } | null; photos?: FakePhoto[]; notReady?: string[] }) {
  const photos = options.photos ?? []
  const tx = {
    request: { findUnique: async () => ({ workType: options.rule ?? null }) },
    requestPhoto: {
      findMany: async ({ where }: { where: { requestId: { in: string[] } } }) => photos.filter((photo) => where.requestId.in.includes(photo.requestId)),
      findFirst: async ({ where }: { where: Partial<FakePhoto> }) =>
        photos.find((photo) => (Object.keys(where) as Array<keyof FakePhoto>).every((key) => photo[key] === where[key])) ?? null,
      update: async ({ where, data }: { where: { id: string }; data: { completionKey: string } }) => {
        const photo = photos.find((item) => item.id === where.id)
        if (photo) photo.completionKey = data.completionKey
        return photo
      },
    },
    storedFile: {
      findMany: async ({ where }: { where: { id: { in: string[] } } }) =>
        where.id.in.filter((id) => !(options.notReady ?? []).includes(id)).map((id) => ({ id })),
      findFirst: async ({ where }: { where: { id: string } }) => ((options.notReady ?? []).includes(where.id) ? null : { id: where.id }),
    },
  }
  return { tx, photos }
}

function guardContext(tx: unknown, payload: Record<string, unknown>) {
  return {
    requestId: "r1",
    action: "complete" as const,
    actor: { id: "emp", role: "EMPLOYEE", departmentId: null },
    request: { status: "IN_PROGRESS" as const, assignedToId: "emp", authorId: "t", departmentId: null },
    plan: { toStatus: "DONE" as const, assignedToId: "emp", eventType: "request.completed" as const, eventPayload: {} },
    payload,
    tx: tx as never,
  }
}

const photo = (id: string, stage: string, extra: Partial<FakePhoto> = {}): FakePhoto => ({
  id,
  requestId: "r1",
  stage,
  fileId: `file-${id}`,
  uploadedById: "emp",
  completionKey: null,
  ...extra,
})

test("the complete guard blocks without saved required photos; a file not ready does not count", async () => {
  const rule = { photosBeforeRequired: true, photosAfterRequired: true }
  const { tx } = fakeTx({ rule, photos: [photo("b1", "BEFORE"), photo("a1", "AFTER")], notReady: ["file-a1"] })
  await assert.rejects(completionGuard(guardContext(tx, { acceptance: "ABSENT" })), (error: unknown) => {
    assert.ok(error instanceof ApiError)
    assert.equal(error.status, 422)
    assert.equal(error.code, "COMPLETION_BLOCKED")
    assert.equal(error.message, "Чтобы завершить, нужно: фото после выполнения.")
    return true
  })
  const ok = fakeTx({ rule, photos: [photo("b1", "BEFORE"), photo("a1", "AFTER")] })
  await completionGuard(guardContext(ok.tx, { acceptance: "ABSENT" }))
  // Вид работ без обязательных фото завершается без них.
  await completionGuard(guardContext(fakeTx({ rule: null }).tx, { acceptance: "ABSENT" }))
})

test("the guard binds the signature to this completion; someone else's or a used one is refused", async () => {
  const { tx, photos } = fakeTx({ photos: [photo("s1", "SIGNATURE")] })
  await completionGuard(guardContext(tx, { acceptance: "ACCEPTED", signatureId: "s1", completionKey: "employee:k1" }))
  assert.equal(photos[0].completionKey, "employee:k1")
  // Уже привязанная подпись второй раз не годится.
  await assert.rejects(completionGuard(guardContext(tx, { acceptance: "ACCEPTED", signatureId: "s1", completionKey: "employee:k2" })), /подпись принимающего/)
  const foreign = fakeTx({ photos: [photo("s2", "SIGNATURE", { uploadedById: "other" })] })
  await assert.rejects(completionGuard(guardContext(foreign.tx, { acceptance: "ACCEPTED", signatureId: "s2" })), /подпись принимающего/)
  const notSignature = fakeTx({ photos: [photo("a2", "AFTER")] })
  await assert.rejects(completionGuard(guardContext(notSignature.tx, { acceptance: "ACCEPTED", signatureId: "a2" })), /подпись принимающего/)
})

test("the module guard file is connected through lib/requests/transition-guards.ts", () => {
  const guards = readFileSync("lib/requests/transition-guards.ts", "utf8")
  assert.match(guards, /^import "@\/lib\/employee\/guards"$/m)
})

// ===== История и итог (ТЗ 3.2.2, 3.2.5) =====

const at = (minute: number) => new Date(Date.UTC(2026, 10, 6, 3, minute))
const event = (id: string, action: string, minute: number, payload: Record<string, unknown> = {}, extra: Partial<HistoryEvent> = {}): HistoryEvent => ({
  id,
  actorId: "emp",
  action,
  toStatus: null,
  payload,
  idempotencyKey: null,
  createdAt: at(minute),
  actorName: "Пётр Мастеров",
  ...extra,
})

test("history shows the view separately from the acceptance and never names the executor to himself", () => {
  const items = buildHistory({
    createdAt: at(0),
    selfId: "emp",
    names: { other: "Сидоров Иван" },
    events: [
      event("e1", "assign", 1, { assigneeId: "emp" }, { actorId: "head", actorName: "Анна Руководитель" }),
      event("e2", "view", 2),
      event("e3", "accept", 3),
      event("e4", "pause", 4, { reason: "Нужны материалы или запчасти: смеситель" }),
      event("e5", "paid_work.approve", 5, { paidWorkStatusTo: "AWAITING_PAYMENT" }, { actorId: "officer", actorName: "Ольга Договорная" }),
      event("e6", "complete", 6, { acceptance: "ABSENT", acceptanceReason: "Офис закрыт" }),
      event("e7", "unknown_module_event", 7),
    ],
    comments: [{ id: "c1", author: "Вы", text: "Заказал смеситель", at: at(4) }],
  })
  assert.deepEqual(
    items.map((item) => [item.kind, item.title, item.actor]),
    [
      ["created", "Заявка создана", null],
      ["event", "Назначено вам", "Анна Руководитель"],
      ["view", "Просмотрено исполнителем", "Вы"],
      ["event", "Принято исполнителем", "Вы"],
      ["event", "Приостановлено", "Вы"],
      ["comment", "Комментарий", "Вы"],
      ["event", "Платные работы: согласовано, ждём оплату", "Ольга Договорная"],
      ["event", "Выполнено", "Вы"],
    ],
  )
  assert.equal(items[4].detail, "Нужны материалы или запчасти: смеситель")
  assert.equal(items[7].detail, "Принимающего не было на месте: Офис закрыт")
  assert.ok(!JSON.stringify(items).includes("Пётр Мастеров"))
})

test("the result takes the last completion and the signature bound to its key; the return reason is shown", () => {
  const events = [
    event("e1", "complete", 1, { acceptance: "REFUSED", acceptanceReason: "Не согласен с объёмом" }, { idempotencyKey: "employee:k1" }),
    event("e2", "return_for_rework", 2, { reason: "Переделать герметизацию" }, { actorId: "head" }),
    event("e3", "complete", 3, { acceptance: "ACCEPTED", acceptedByName: "Анна Смирнова", acceptedAt: "2026-11-06T03:03:00.000Z", comment: "Заменил прокладку" }, { idempotencyKey: "employee:k2" }),
  ]
  const result = lastResult(events, [
    { url: "/api/files/old", completionKey: "employee:k1" },
    { url: "/api/files/new", completionKey: "employee:k2" },
  ])
  assert.equal(result?.acceptance, "ACCEPTED")
  assert.equal(result?.signatureUrl, "/api/files/new")
  assert.equal(result?.comment, "Заменил прокладку")
  assert.match(result?.text ?? "", /^Принял\(а\): Анна Смирнова, 6 ноября.*10:03$/)
  assert.equal(lastReturnReason(events), "Переделать герметизацию")
  assert.equal(lastResult([], []), null)
  assert.equal(acceptanceText({ acceptance: "REFUSED", acceptanceReason: "Не согласен" }), "Отказ от приёмки: Не согласен")
})

test("request attachments get a preview only for image files", () => {
  assert.equal(attachmentKind("/uploads/requests/abc.jpg"), "image")
  assert.equal(attachmentKind("/uploads/requests/abc.WEBP"), "image")
  assert.equal(attachmentKind("/uploads/requests/abc.pdf"), "document")
  assert.equal(attachmentKind("/uploads/requests/abc.docx"), "document")
  assert.equal(attachmentKind("/uploads/requests/abc"), "document")
})

// ===== Возврат на доработку (ТЗ 3.2.2) =====

function returnHarness(options: { department?: string | null; managed?: string[]; fail?: ApiError } = {}) {
  const calls: Array<{ id: string; action: string; payload?: Record<string, unknown>; key?: string }> = []
  const deps: ReturnDeps = {
    isEnabled: () => true,
    requireCurrentUser: async () => ({ id: "head", role: "DEPT_HEAD", departmentId: "d1" }),
    managedDepartments: async () => options.managed ?? ["d1"],
    findTask: async (id) => (id === "r1" ? { id, status: "DONE", departmentId: options.department === undefined ? "d1" : options.department } : null),
    transition: async (id, action, _actor, payload, opts) => {
      if (options.fail) throw options.fail
      calls.push({ id, action, payload, key: opts?.idempotencyKey })
      return { request: { id, status: "RETURNED", assignedToId: "emp" }, event: { id: "e1", action }, replayed: false }
    },
    clientIp: () => "127.0.0.1",
  }
  return { POST: createReturnHandler(deps), calls }
}

const returnRequest = (body: unknown) =>
  new Request("http://localhost/api/employee/team/tasks/r1/return", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })

test("the head returns a done task with a reason through the platform transition", async () => {
  const h = returnHarness()
  const response = await h.POST(returnRequest({ reason: "Переделать герметизацию", idempotencyKey: KEY }), ctx())
  assert.equal(response.status, 200)
  assert.deepEqual(h.calls, [{ id: "r1", action: "return_for_rework", payload: { reason: "Переделать герметизацию" }, key: `employee-return:${KEY}` }])
  const short = await h.POST(returnRequest({ reason: "нет", idempotencyKey: KEY }), ctx())
  assert.equal(short.status, 400)
  // Чужое подразделение и заявка без подразделения не раскрываются.
  assert.equal((await returnHarness({ managed: ["d2"] }).POST(returnRequest({ reason: "Переделать герметизацию", idempotencyKey: KEY }), ctx())).status, 404)
  assert.equal((await returnHarness({ department: null }).POST(returnRequest({ reason: "Переделать герметизацию", idempotencyKey: KEY }), ctx())).status, 404)
  const notDone = await returnHarness({ fail: new ApiError(409, "INVALID_TRANSITION", "Нельзя") }).POST(
    returnRequest({ reason: "Переделать герметизацию", idempotencyKey: KEY }),
    ctx(),
  )
  assert.equal(notDone.status, 409)
})
