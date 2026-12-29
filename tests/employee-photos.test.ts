import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { ApiError } from "../lib/api/errors"
import type { SaveFileInput, StoredFileRecord } from "../lib/files"
import { completionGuard } from "../lib/employee/guards"
import { acceptanceText, buildHistory, lastResult, lastReturnReason, type HistoryEvent } from "../lib/employee/history"
import { canChangePhotos, MAX_PHOTOS_PER_STAGE, sameSigner } from "../lib/employee/photos"
import { createPhotoHandlers, type PhotoStore } from "../lib/employee/photos-route"
import { attachmentKind } from "../lib/employee/queries"
import { createReturnHandler, type ReturnDeps } from "../lib/employee/return-route"

const KEY = "7d3f1c2e-4b5a-4c6d-8e9f-0a1b2c3d4e5f"
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13])

// ===== Фото «до», «после» и подпись: маршрут (ТЗ 3.2.4, 3.2.5) =====

type Row = NonNullable<Awaited<ReturnType<PhotoStore["find"]>>>

function photoHarness(options: { status?: string; assignee?: string; role?: string; enabled?: boolean } = {}) {
  // Сколько раз findByFile ещё «не видит» запись: параллельный повтор прочитал до фиксации первого запроса.
  const unseen = { count: 0 }
  const rows: Row[] = []
  const files = new Map<string, StoredFileRecord>()
  const saved: SaveFileInput[] = []
  const deleted: string[] = []
  // Статус и исполнитель, которые видно под блокировкой заявки: тест меняет их, как параллельное
  // завершение или переназначение.
  const locked = { status: options.status ?? "IN_PROGRESS", assignee: options.assignee ?? "emp" }
  let seq = 0
  const store: PhotoStore = {
    findTask: async (id) => (id === "r1" ? { id, status: options.status ?? "IN_PROGRESS", assignedToId: options.assignee ?? "emp" } : null),
    findByFile: async (fileId) => {
      if (unseen.count > 0) {
        unseen.count -= 1
        return null
      }
      return rows.find((row) => row.fileId === fileId) ?? null
    },
    findByKey: async (uploadedById, fileKey) => {
      const file = [...files.values()].find((item) => item.uploadedById === uploadedById && (item as StoredFileRecord & { key?: string }).key === fileKey)
      return file ? (rows.find((row) => row.fileId === file.id) ?? null) : null
    },
    find: async (id) => rows.find((row) => row.id === id) ?? null,
    createLocked: async (data, allowed) => {
      const same = rows.find((row) => row.fileId === data.fileId)
      if (same) return { photo: same, replacedFileIds: [], replayed: true }
      if (locked.assignee !== data.uploadedById) return "gone"
      if (!allowed(locked.status)) return "locked"
      let replacedFileIds: string[] = []
      if (data.stage === "SIGNATURE") {
        const previous = rows.filter(
          (row) => row.requestId === data.requestId && row.stage === "SIGNATURE" && row.uploadedById === data.uploadedById && !row.completionKey && row.fileId !== data.fileId,
        )
        replacedFileIds = previous.map((row) => row.fileId)
        for (const row of previous) rows.splice(rows.indexOf(row), 1)
      } else if (rows.filter((row) => row.requestId === data.requestId && row.stage === data.stage).length >= MAX_PHOTOS_PER_STAGE) {
        return "limit"
      }
      const row = { id: `p${++seq}`, completionKey: null, createdAt: new Date("2026-11-06T03:00:00Z"), ...data }
      rows.push(row)
      return { photo: row, replacedFileIds }
    },
    removeLocked: async ({ id, requestId, uploadedById }) => {
      if (locked.assignee !== uploadedById) return "missing"
      if (!canChangePhotos(locked.status)) return "locked"
      const index = rows.findIndex((row) => row.id === id && row.requestId === requestId && row.uploadedById === uploadedById && !row.completionKey)
      if (index < 0) return "missing"
      rows.splice(index, 1)
      return "removed"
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
  return { ...handlers, rows, files, saved, deleted, locked, unseen }
}

function upload(fields: { stage?: string; key?: string; file?: boolean; signer?: string } = {}) {
  const form = new FormData()
  if (fields.stage !== undefined) form.set("stage", fields.stage)
  if (fields.key !== undefined) form.set("idempotencyKey", fields.key)
  if (fields.signer !== undefined) form.set("signerName", fields.signer)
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
    { ownerKind: "requestPhoto", ownerId: "r1", policy: "images", key: `employee-photo:${KEY}`, by: "emp" },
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
  assert.equal((await photoHarness({ role: "TENANT" }).POST(upload({ stage: "after", key: KEY }), ctx())).status, 404)
  assert.equal((await photoHarness({ enabled: false }).POST(upload({ stage: "after", key: KEY }), ctx())).status, 404)
  for (const status of ["ASSIGNED", "DONE", "CANCELLED"]) {
    const response = await photoHarness({ status }).POST(upload({ stage: "after", key: KEY }), ctx())
    assert.equal(response.status, 409, status)
    assert.equal((await response.json()).code, "PHOTOS_LOCKED")
  }
  assert.equal((await photoHarness({ status: "RETURNED" }).POST(upload({ stage: "after", key: KEY }), ctx())).status, 201)
  // Подпись — только к заданию в работе, при завершении.
  assert.equal((await photoHarness({ status: "PAUSED" }).POST(upload({ stage: "signature", key: KEY, signer: "Анна Смирнова" }), ctx())).status, 409)
  assert.equal((await photoHarness({ status: "IN_PROGRESS" }).POST(upload({ stage: "signature", key: KEY, signer: "Анна Смирнова" }), ctx())).status, 201)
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
  done.rows.push({ id: "p9", requestId: "r1", stage: "AFTER", fileId: "f9", uploadedById: "emp", completionKey: null, signerName: null, createdAt: new Date() })
  const locked = await done.DELETE(deleteRequest(), del("p9"))
  assert.equal(locked.status, 409)
  assert.equal(done.rows.length, 1)
})

test("the status is re-read under the request lock: a completion that won the race keeps its photos", async () => {
  // Задание завершили между чтением статуса и удалением (ревью чата 7: «Убрать фото» через 9–15 мс после «Завершить»).
  const h = photoHarness()
  await h.POST(upload({ stage: "after", key: KEY }), ctx())
  h.locked.status = "DONE"
  const removed = await h.DELETE(deleteRequest(), del(h.rows[0].id))
  assert.equal(removed.status, 409)
  assert.equal((await removed.json()).code, "PHOTOS_LOCKED")
  assert.equal(h.rows.length, 1)
  assert.deepEqual(h.deleted, [])
  // Загрузка, которая закончилась после завершения, не попадает в отчёт, а файл убирается.
  const late = await h.POST(upload({ stage: "after", key: `${KEY}-late` }), ctx())
  assert.equal(late.status, 409)
  assert.equal(h.rows.length, 1)
  assert.deepEqual(h.deleted, ["f2"])
})

test("a saved upload repeated after the task was completed gets the previous answer (ревью чата 7, п. 3)", async () => {
  const h = photoHarness()
  const first = await h.POST(upload({ stage: "after", key: KEY }), ctx())
  assert.equal(first.status, 201)
  const done = photoHarness({ status: "DONE" })
  done.rows.push(...h.rows)
  for (const [id, file] of h.files) done.files.set(id, file)
  const again = await done.POST(upload({ stage: "after", key: KEY }), ctx())
  assert.equal(again.status, 200)
  assert.equal((await again.json()).replayed, true)
  // Новый ключ или другой этап с тем же ключом к завершённому заданию — по-прежнему 409.
  assert.equal((await done.POST(upload({ stage: "after", key: `${KEY}-new` }), ctx())).status, 409)
  assert.equal((await done.POST(upload({ stage: "before", key: KEY }), ctx())).status, 409)
  assert.equal(done.saved.length, 0)
})

test("a parallel retry of the same signature upload gets the same record and keeps its file", async () => {
  const h = photoHarness()
  assert.equal((await h.POST(upload({ stage: "signature", key: KEY, signer: "Анна Смирнова" }), ctx())).status, 201)
  // Повтор прочитал до фиксации первого запроса и дождался блокировки: замены подписи самой собой нет.
  h.unseen.count = 1
  const again = await h.POST(upload({ stage: "signature", key: KEY, signer: "Анна Смирнова" }), ctx())
  assert.equal(again.status, 200)
  assert.equal((await again.json()).replayed, true)
  assert.equal(h.rows.length, 1)
  assert.deepEqual(h.deleted, [])
  h.unseen.count = 1
  const other = await h.POST(upload({ stage: "signature", key: KEY, signer: "Пётр Второй" }), ctx())
  assert.equal(other.status, 409)
  assert.equal((await other.json()).code, "IDEMPOTENCY_CONFLICT")
  assert.deepEqual(h.deleted, [])
})

test("a task reassigned while the photo was uploading gets no photo; the file is removed", async () => {
  const h = photoHarness()
  h.locked.assignee = "other"
  const late = await h.POST(upload({ stage: "after", key: KEY }), ctx())
  assert.equal(late.status, 404)
  assert.equal(h.rows.length, 0)
  assert.deepEqual(h.deleted, ["f1"])
  // Убрать своё фото после переназначения тоже нельзя.
  h.locked.assignee = "emp"
  await h.POST(upload({ stage: "after", key: `${KEY}-2` }), ctx())
  h.locked.assignee = "other"
  assert.equal((await h.DELETE(deleteRequest(), del(h.rows[0].id))).status, 404)
  assert.equal(h.rows.length, 1)
})

test("a new signature replaces the previous unbound one and does not count toward the stage limit", async () => {
  const h = photoHarness()
  for (let index = 0; index < MAX_PHOTOS_PER_STAGE + 2; index += 1) {
    assert.equal((await h.POST(upload({ stage: "signature", key: `${KEY}-${index}`, signer: "Анна Смирнова" }), ctx())).status, 201)
  }
  const signatures = h.rows.filter((row) => row.stage === "SIGNATURE")
  assert.equal(signatures.length, 1)
  assert.equal(signatures[0].fileId, `f${MAX_PHOTOS_PER_STAGE + 2}`)
  assert.equal(h.deleted.length, MAX_PHOTOS_PER_STAGE + 1)
  // Подпись, уже привязанная к завершению, не заменяется: она — часть отчёта о том завершении.
  signatures[0].completionKey = "employee:k1"
  await h.POST(upload({ stage: "signature", key: `${KEY}-next`, signer: "Анна Смирнова" }), ctx())
  assert.equal(h.rows.filter((row) => row.stage === "SIGNATURE").length, 2)
})

test("a signature is uploaded with the acceptor's name; the same key for another name is a conflict", async () => {
  const h = photoHarness()
  const unnamed = await h.POST(upload({ stage: "signature", key: KEY }), ctx())
  assert.equal(unnamed.status, 400)
  assert.deepEqual((await unnamed.json()).details.map((item: { path: string }) => item.path), ["signerName"])
  assert.equal((await h.POST(upload({ stage: "signature", key: KEY, signer: "Иван" }), ctx())).status, 400)
  assert.equal((await h.POST(upload({ stage: "signature", key: KEY, signer: "  Иван   Первый " }), ctx())).status, 201)
  assert.equal(h.rows[0].signerName, "Иван Первый")
  assert.equal((await (await h.POST(upload({ stage: "signature", key: KEY, signer: "Иван Первый" }), ctx())).json()).replayed, true)
  const other = await h.POST(upload({ stage: "signature", key: KEY, signer: "Пётр Второй" }), ctx())
  assert.equal(other.status, 409)
  assert.equal((await other.json()).code, "IDEMPOTENCY_CONFLICT")
  assert.equal(h.rows.length, 1)
  assert.equal(sameSigner("Иван Первый", " иван  первый"), true)
  assert.equal(sameSigner("Алёна Пётрова", "Алена Петрова"), true)
  assert.equal(sameSigner("Иван Первый", "Пётр Второй"), false)
  assert.equal(sameSigner(null, "Иван Первый"), false)
})

// ===== Проверка перехода complete в транзакции =====

type FakePhoto = {
  id: string
  requestId: string
  stage: string
  fileId: string
  uploadedById: string
  completionKey: string | null
  signerName: string | null
  createdAt: Date
}
type FakeEvent = { action: string; createdAt: Date }

function fakeTx(options: {
  rule?: { photosBeforeRequired: boolean; photosAfterRequired: boolean } | null
  photos?: FakePhoto[]
  notReady?: string[]
  // Что видно под блокировкой: по умолчанию то же, что прочитала transition().
  locked?: { status: string; assignedToId: string | null }
  // События заявки: по последнему из complete и return_for_rework охранник видит доработку.
  events?: FakeEvent[]
}) {
  const photos = options.photos ?? []
  const events = options.events ?? []
  const locks: string[] = []
  const tx = {
    // Блокировка строки заявки (SELECT … FOR UPDATE) — первым запросом охранника.
    $queryRaw: async (sql: TemplateStringsArray, ...values: unknown[]) => {
      if (/FOR UPDATE/.test(sql.join("?"))) locks.push(String(values[0]))
      return [options.locked ?? { status: "IN_PROGRESS", assignedToId: "emp" }]
    },
    request: {
      findUnique: async () => {
        assert.equal(locks.at(-1), "r1", "заявка блокируется до чтения фотоотчёта")
        return { workType: options.rule ?? null }
      },
    },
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
    requestEvent: {
      findFirst: async ({ where }: { where: { requestId: string; action: { in: string[] } } }) =>
        events
          .filter((event) => where.requestId === "r1" && where.action.in.includes(event.action))
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0] ?? null,
    },
    storedFile: {
      findMany: async ({ where }: { where: { id: { in: string[] } } }) =>
        where.id.in.filter((id) => !(options.notReady ?? []).includes(id)).map((id) => ({ id })),
      findFirst: async ({ where }: { where: { id: string } }) => ((options.notReady ?? []).includes(where.id) ? null : { id: where.id }),
    },
  }
  return { tx, photos, locks }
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
  signerName: stage === "SIGNATURE" ? "Анна Смирнова" : null,
  createdAt: new Date(Date.UTC(2026, 10, 6, 3, 0)),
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

test("after a return for rework the guard needs a new photo «после»; earlier ones stay but do not count", async () => {
  const minute = (value: number) => new Date(Date.UTC(2026, 10, 6, 3, value))
  const events = [
    { action: "complete", createdAt: minute(10) },
    { action: "return_for_rework", createdAt: minute(20) },
  ]
  const old = photo("a1", "AFTER", { createdAt: minute(5) })
  const { tx } = fakeTx({ rule: null, photos: [old], events })
  await assert.rejects(completionGuard(guardContext(tx, { acceptance: "ABSENT" })), (error: unknown) => {
    assert.ok(error instanceof ApiError)
    assert.equal(error.status, 422)
    assert.equal(error.code, "COMPLETION_BLOCKED")
    assert.equal(error.message, "Чтобы завершить, нужно: новое фото после доработки.")
    return true
  })
  // Фото «до», снятое после возврата, нового «после» не заменяет.
  const before = fakeTx({ rule: null, photos: [old, photo("b2", "BEFORE", { createdAt: minute(25) })], events })
  await assert.rejects(completionGuard(guardContext(before.tx, { acceptance: "ABSENT" })), /новое фото после доработки/)
  const fresh = fakeTx({ rule: { photosBeforeRequired: false, photosAfterRequired: true }, photos: [old, photo("a2", "AFTER", { createdAt: minute(25) })], events })
  await completionGuard(guardContext(fresh.tx, { acceptance: "ABSENT" }))
  // Новое фото ещё в карантине — не считается.
  const quarantined = fakeTx({ rule: null, photos: [old, photo("a3", "AFTER", { createdAt: minute(25) })], events, notReady: ["file-a3"] })
  await assert.rejects(completionGuard(guardContext(quarantined.tx, { acceptance: "ABSENT" })), /новое фото после доработки/)
  // Первое завершение без возврата — только правило вида работ.
  await completionGuard(guardContext(fakeTx({ rule: null, events: [] }).tx, { acceptance: "ABSENT" }))
})

test("the guard binds the signature to this completion; someone else's or a used one is refused", async () => {
  const accepted = { acceptance: "ACCEPTED", acceptedByName: "Анна Смирнова" }
  const { tx, photos } = fakeTx({ photos: [photo("s1", "SIGNATURE")] })
  await completionGuard(guardContext(tx, { ...accepted, signatureId: "s1", completionKey: "employee:k1" }))
  assert.equal(photos[0].completionKey, "employee:k1")
  // Уже привязанная подпись второй раз не годится.
  await assert.rejects(completionGuard(guardContext(tx, { ...accepted, signatureId: "s1", completionKey: "employee:k2" })), /подпись принимающего/)
  const foreign = fakeTx({ photos: [photo("s2", "SIGNATURE", { uploadedById: "other" })] })
  await assert.rejects(completionGuard(guardContext(foreign.tx, { ...accepted, signatureId: "s2" })), /подпись принимающего/)
  const notSignature = fakeTx({ photos: [photo("a2", "AFTER")] })
  await assert.rejects(completionGuard(guardContext(notSignature.tx, { ...accepted, signatureId: "a2" })), /подпись принимающего/)
})

test("under the lock the guard sees a parallel change: 409 STATE_CONFLICT, nothing is bound", async () => {
  // Повтор «Завершить» с тем же ключом ждал блокировку, пока первый запрос завершал задание: подпись уже
  // привязана, но ответ — конфликт статуса, по которому transition() отдаёт прежний результат.
  for (const locked of [{ status: "DONE", assignedToId: "emp" }, { status: "IN_PROGRESS", assignedToId: "other" }]) {
    const { tx, photos } = fakeTx({ photos: [photo("s1", "SIGNATURE")], locked })
    await assert.rejects(
      completionGuard(guardContext(tx, { acceptance: "ACCEPTED", acceptedByName: "Анна Смирнова", signatureId: "s1", completionKey: "employee:k1" })),
      (error: unknown) => error instanceof ApiError && error.status === 409 && error.code === "STATE_CONFLICT",
    )
    assert.equal(photos[0].completionKey, null)
  }
})

test("a signature given for another acceptor is not bound to the completion (ревью чата 7)", async () => {
  const { tx, photos } = fakeTx({ photos: [photo("s1", "SIGNATURE", { signerName: "Иван Первый" })] })
  await assert.rejects(completionGuard(guardContext(tx, { acceptance: "ACCEPTED", acceptedByName: "Пётр Второй", signatureId: "s1" })), (error: unknown) => {
    assert.ok(error instanceof ApiError)
    assert.equal(error.status, 422)
    assert.equal(error.code, "SIGNATURE_MISMATCH")
    assert.match(error.message, /за «Иван Первый».*расписаться заново/)
    return true
  })
  assert.equal(photos[0].completionKey, null)
  const unnamed = fakeTx({ photos: [photo("s2", "SIGNATURE", { signerName: null })] })
  await assert.rejects(completionGuard(guardContext(unnamed.tx, { acceptance: "ACCEPTED", acceptedByName: "Пётр Второй", signatureId: "s2" })), /без имени/)
  // То же имя с другими пробелами и регистром — та же подпись.
  const same = fakeTx({ photos: [photo("s3", "SIGNATURE", { signerName: "Иван Первый" })] })
  await completionGuard(guardContext(same.tx, { acceptance: "ACCEPTED", acceptedByName: "иван  первый", signatureId: "s3", completionKey: "employee:k3" }))
  assert.equal(same.photos[0].completionKey, "employee:k3")
  assert.deepEqual(same.locks, ["r1"])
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
