import assert from "node:assert/strict"
import test from "node:test"
import type { Actor } from "../lib/api/with-auth"
import { canTenantSeeReading, meterAccess } from "../lib/billing/access"
import { createMeterRoutes } from "../lib/billing/meters-routes"
import { createMemoryMeterStore } from "./support/billing-memory-store"

const ENV = { UKETRO_FEATURE_METERS: "true" }
// 06.10.2026 12:00 по Новосибирску: показания за сентябрь ещё принимаются (до 10.10).
const NOW = () => new Date("2026-10-06T05:00:00Z")

const ACTORS: Record<string, Actor> = Object.fromEntries(
  [
    ["admin", "ADMIN"],
    ["emp", "EMPLOYEE"],
    ["officer", "CONTRACT_OFFICER"],
    ["tenantA", "TENANT"],
    ["tenantB", "TENANT"],
  ].map(([id, role]) => [
    id,
    { id, role, email: `${id}@example.test`, firstName: id, lastName: "", departmentId: null, sessionId: `s-${id}` } as Actor,
  ]),
)

function setup(env: Record<string, string> = ENV) {
  const memory = createMemoryMeterStore({
    users: Object.values(ACTORS).map((actor) => ({ id: actor.id, name: actor.id, role: actor.role, isActive: true })),
    buildings: [{ id: "b1", name: "БЦ Сибирь", address: "Новосибирск" }],
    premises: [
      { id: "p101", buildingId: "b1", number: "101", isArchived: false, tenantId: "tenantA" },
      { id: "p102", buildingId: "b1", number: "102", isArchived: false, tenantId: null },
      { id: "p201", buildingId: "b1", number: "201", isArchived: false, tenantId: "tenantB" },
    ],
    files: ["f1", "f2", "f3"].map((id) => ({ id, ownerKind: "MeterReading", ownerId: null, uploadedById: "emp" })),
  })
  const routes = createMeterRoutes({
    env,
    store: memory.store,
    now: NOW,
    loadActor: async (request) => ACTORS[request.headers.get("x-test-actor") ?? ""] ?? null,
    savePhoto: async ({ file }) => ({ id: "f-new", originalName: file.name, size: file.size }),
  })
  return { routes, memory }
}

type Handler = (request: Request, context: { params: Promise<Record<string, string>> }) => Promise<Response>

async function call(
  handler: unknown,
  actor: string,
  options: { method?: string; body?: unknown; params?: Record<string, string>; query?: string } = {},
) {
  const request = new Request(`https://uketro.test/api/meters${options.query ?? ""}`, {
    method: options.method ?? (options.body === undefined ? "GET" : "POST"),
    headers: { "x-test-actor": actor, "content-type": "application/json" },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  })
  const response = await (handler as Handler)(request, { params: Promise.resolve(options.params ?? {}) })
  return { status: response.status, body: (await response.json()) as Record<string, any> }
}

async function createMeter(routes: ReturnType<typeof setup>["routes"], overrides: Record<string, unknown> = {}) {
  const result = await call(routes.createMeter, "admin", {
    body: { serialNumber: "W-1", resource: "COLD_WATER", buildingId: "b1", premiseId: "p101", installedAt: "2026-01-15", initialValue: "0", ...overrides },
  })
  assert.equal(result.status, 201, JSON.stringify(result.body))
  return result.body.meter.id as string
}

async function reading(
  routes: ReturnType<typeof setup>["routes"],
  actor: string,
  meterId: string,
  body: Record<string, unknown>,
) {
  return call(routes.submitReading, actor, { params: { id: meterId }, body })
}

async function review(routes: ReturnType<typeof setup>["routes"], actor: string, meterId: string, readingId: string, body: Record<string, unknown>) {
  return call(routes.reviewReading, actor, { method: "PATCH", params: { id: meterId, readingId }, body })
}

test("meters API is hidden while the METERS flag is off", async () => {
  const { routes } = setup({})
  const result = await call(routes.listMeters, "admin")
  assert.equal(result.status, 404)
  assert.equal(result.body.code, "FEATURE_DISABLED")
})

test("administrator keeps the registry: unique serial per resource, no premise on a shared meter", async () => {
  const { routes, memory } = setup()
  const meterId = await createMeter(routes)
  const meter = memory.state().meters.find((row) => row.id === meterId)!
  assert.equal(meter.unit, "м³")
  assert.equal(meter.coefficient, "1")

  const duplicate = await call(routes.createMeter, "admin", {
    body: { serialNumber: "W-1", resource: "COLD_WATER", buildingId: "b1", installedAt: "2026-01-15", initialValue: "0" },
  })
  assert.equal(duplicate.status, 409)
  assert.equal(duplicate.body.code, "SERIAL_TAKEN")

  const shared = await call(routes.createMeter, "admin", {
    body: { serialNumber: "H-1", resource: "HEATING", buildingId: "b1", premiseId: "p101", isShared: true, installedAt: "2026-01-15", initialValue: "0" },
  })
  assert.equal(shared.body.code, "SHARED_WITH_PREMISE")

  const byEmployee = await call(routes.createMeter, "emp", {
    body: { serialNumber: "W-9", resource: "COLD_WATER", buildingId: "b1", installedAt: "2026-01-15", initialValue: "0" },
  })
  assert.equal(byEmployee.status, 404)
  assert.equal(memory.state().audits.filter((entry) => entry.action === "meter.create").length, 1)
})

test("readings: photo from the employee, duplicates and decreases refused, confirmation by the administrator", async () => {
  const { routes, memory } = setup()
  const meterId = await createMeter(routes)
  const august = { period: "2026-08", readAt: "2026-08-31", value: "100" }

  const noPhoto = await reading(routes, "emp", meterId, august)
  assert.equal(noPhoto.status, 400)
  assert.equal(noPhoto.body.code, "PHOTO_REQUIRED")

  const submitted = await reading(routes, "emp", meterId, { ...august, photoFileId: "f1" })
  assert.equal(submitted.status, 201)
  assert.equal(submitted.body.reading.status, "SUBMITTED")
  assert.equal(submitted.body.reading.photoUrl, "/api/files/f1")
  const augustId = submitted.body.reading.id
  assert.equal(memory.state().files.find((file) => file.id === "f1")?.ownerId, augustId)

  const duplicate = await reading(routes, "emp", meterId, { ...august, readAt: "2026-08-30", photoFileId: "f2" })
  assert.equal(duplicate.status, 409)
  assert.equal(duplicate.body.code, "DUPLICATE_PERIOD")
  assert.equal(memory.state().files.find((file) => file.id === "f2")?.ownerId, null)

  const foreignPhoto = await reading(routes, "admin", meterId, { period: "2026-09", readAt: "2026-09-30", value: "150", photoFileId: "f3" })
  assert.equal(foreignPhoto.body.code, "PHOTO_NOT_FOUND")
  assert.equal(memory.state().readings.length, 1, "rolled back with the photo error")

  assert.equal((await review(routes, "emp", meterId, augustId, { action: "CONFIRM" })).status, 403)
  const confirmed = await review(routes, "admin", meterId, augustId, { action: "CONFIRM" })
  assert.equal(confirmed.body.reading.status, "CONFIRMED")
  assert.equal((await review(routes, "admin", meterId, augustId, { action: "CONFIRM" })).body.code, "INVALID_STATUS")

  const lower = await reading(routes, "emp", meterId, { period: "2026-09", readAt: "2026-09-30", value: "90", photoFileId: "f2" })
  assert.equal(lower.body.code, "LESS_THAN_PREVIOUS")

  const september = await reading(routes, "admin", meterId, { period: "2026-09", readAt: "2026-09-30", value: "150" })
  assert.equal(september.status, 201)
  const queue = await call(routes.readingQueue, "officer", { query: "/readings?status=SUBMITTED" })
  assert.deepEqual(queue.body.items.map((item: { id: string }) => item.id), [september.body.reading.id])
  assert.equal(queue.body.items[0].meter.serialNumber, "W-1")

  const pending = await call(routes.consumption, "admin", { params: { id: meterId }, query: "?period=2026-09" })
  assert.equal(pending.body.result.issue.code, "READING_NOT_CONFIRMED")
  await review(routes, "admin", meterId, september.body.reading.id, { action: "CONFIRM" })
  const consumption = await call(routes.consumption, "admin", { params: { id: meterId }, query: "?period=2026-09" })
  assert.equal(consumption.body.result.consumption, "50")

  const returned = await reading(routes, "emp", meterId, { period: "2026-07", readAt: "2026-07-31", value: "60", photoFileId: "f2" })
  const back = await review(routes, "admin", meterId, returned.body.reading.id, { action: "RETURN", reason: "Фото нечитаемо" })
  assert.equal(back.body.reading.status, "RETURNED")
  assert.equal(back.body.reading.returnReason, "Фото нечитаемо")
  assert.deepEqual(
    memory.state().audits.map((entry) => entry.action).filter((action) => action.startsWith("meterReading.")),
    ["meterReading.submit", "meterReading.confirm", "meterReading.submit", "meterReading.confirm", "meterReading.submit", "meterReading.return"],
  )
})

test("a correction creates a new version, keeps the old one in history and needs a new confirmation", async () => {
  const { routes, memory } = setup()
  const meterId = await createMeter(routes)
  const first = await reading(routes, "admin", meterId, { period: "2026-08", readAt: "2026-08-31", value: "100" })
  await review(routes, "admin", meterId, first.body.reading.id, { action: "CONFIRM" })

  const corrected = await review(routes, "admin", meterId, first.body.reading.id, {
    action: "CORRECT",
    value: "101.5",
    reason: "Опечатка в акте",
  })
  assert.equal(corrected.status, 201)
  assert.equal(corrected.body.reading.version, 2)
  assert.equal(corrected.body.reading.status, "SUBMITTED")
  assert.equal(corrected.body.reading.previousId, first.body.reading.id)

  const current = await call(routes.listReadings, "admin", { params: { id: meterId } })
  assert.deepEqual(current.body.items.map((item: { value: string }) => item.value), ["101.5"])
  const history = await call(routes.listReadings, "admin", { params: { id: meterId }, query: "?history=true" })
  assert.deepEqual(
    history.body.items.map((item: { value: string; isCurrent: boolean; status: string }) => [item.value, item.isCurrent, item.status]),
    [["101.5", true, "SUBMITTED"], ["100", false, "CONFIRMED"]],
  )

  const stale = await review(routes, "admin", meterId, first.body.reading.id, { action: "CORRECT", value: "102", reason: "Ещё раз" })
  assert.equal(stale.body.code, "READING_SUPERSEDED")
  const same = await review(routes, "admin", meterId, corrected.body.reading.id, { action: "CORRECT", reason: "Без изменений" })
  assert.equal(same.body.code, "NO_CHANGES")

  const entry = memory.state().audits.find((item) => item.action === "meterReading.correct")!
  assert.equal(entry.reason, "Опечатка в акте")
  assert.equal(entry.before?.value, "100")
  assert.equal(entry.after?.value, "101.5")
})

test("replacement makes a lower reading valid; only the latest replacement can be cancelled", async () => {
  const { routes, memory } = setup()
  const meterId = await createMeter(routes)
  const august = await reading(routes, "admin", meterId, { period: "2026-08", readAt: "2026-08-31", value: "980" })
  await review(routes, "admin", meterId, august.body.reading.id, { action: "CONFIRM" })

  const september = { period: "2026-09", readAt: "2026-09-30", value: "21.25" }
  assert.equal((await reading(routes, "admin", meterId, september)).body.code, "LESS_THAN_PREVIOUS")

  const replaced = await call(routes.createEvent, "admin", {
    params: { id: meterId },
    body: { kind: "REPLACEMENT", occurredAt: "2026-09-12", finalValue: "1003.5", initialValue: "0", newSerial: "W-2", reason: "Поверка" },
  })
  assert.equal(replaced.status, 201)
  assert.equal(replaced.body.meter.serialNumber, "W-2")
  assert.equal(replaced.body.event.previousSerial, "W-1")

  const accepted = await reading(routes, "admin", meterId, september)
  assert.equal(accepted.status, 201)
  await review(routes, "admin", meterId, accepted.body.reading.id, { action: "CONFIRM" })
  const consumption = await call(routes.consumption, "admin", { params: { id: meterId }, query: "?period=2026-09" })
  assert.equal(consumption.body.result.consumption, "44.75")
  assert.deepEqual(consumption.body.result.eventIds, [replaced.body.event.id])

  const earlier = await call(routes.createEvent, "admin", {
    params: { id: meterId },
    body: { kind: "RESET", occurredAt: "2026-09-05", finalValue: "1000", initialValue: "0" },
  })
  assert.equal(earlier.body.code, "EVENT_NOT_LATEST")

  const cancelled = await call(routes.cancelEvent, "admin", {
    method: "PATCH",
    params: { id: meterId, eventId: replaced.body.event.id },
    body: { action: "CANCEL", reason: "Внесено по ошибке" },
  })
  assert.equal(cancelled.status, 200)
  assert.equal(cancelled.body.event.isCancelled, true)
  assert.equal(cancelled.body.meter.serialNumber, "W-1")
  assert.equal(memory.state().audits.at(-1)?.action, "meterEvent.cancel")
})

test("registry filter by premise: its own meters and shared ones with its share (ТЗ 3.5.5)", async () => {
  const { routes } = setup()
  const own = await createMeter(routes)
  await createMeter(routes, { serialNumber: "W-201", premiseId: "p201" })
  const shared = await createMeter(routes, { serialNumber: "H-1", resource: "HEATING", premiseId: null, isShared: true })
  const shares = await call(routes.setShares, "admin", { method: "PUT", params: { id: shared }, body: { shares: [{ premiseId: "p102", percent: "100" }] } })
  assert.equal(shares.status, 200)

  const ids = async (premiseId: string) =>
    (await call(routes.listMeters, "admin", { query: `?premiseId=${premiseId}` })).body.items.map((item: { id: string }) => item.id).sort()
  assert.deepEqual(await ids("p101"), [own])
  assert.deepEqual(await ids("p102"), [shared])
})

test("tenant sees meters of own premises, submits only to individual ones, never sees staff details", async () => {
  const { routes } = setup()
  const own = await createMeter(routes, { note: "Шкаф 3", responsibleId: "emp" })
  const other = await createMeter(routes, { serialNumber: "W-201", premiseId: "p201" })
  const shared = await createMeter(routes, { serialNumber: "H-1", resource: "HEATING", premiseId: null, isShared: true })
  const shares = await call(routes.setShares, "admin", {
    method: "PUT",
    params: { id: shared },
    body: { shares: [{ premiseId: "p101", percent: "60" }, { premiseId: "p102", percent: "40" }] },
  })
  assert.equal(shares.status, 200)

  const list = await call(routes.listMeters, "tenantA")
  assert.deepEqual(list.body.items.map((item: { id: string }) => item.id).sort(), [own, shared].sort())
  const card = await call(routes.getMeter, "tenantA", { params: { id: own } })
  assert.equal(card.body.meter.responsible, null)
  assert.equal(card.body.meter.note, "")
  const sharedCard = await call(routes.getMeter, "tenantA", { params: { id: shared } })
  assert.deepEqual(sharedCard.body.meter.shares.map((share: { premiseId: string }) => share.premiseId), ["p101"])

  assert.equal((await call(routes.getMeter, "tenantA", { params: { id: other } })).status, 404)
  assert.equal((await reading(routes, "tenantA", other, { period: "2026-09", readAt: "2026-09-30", value: "5" })).status, 404)
  assert.equal((await reading(routes, "tenantA", shared, { period: "2026-09", readAt: "2026-09-30", value: "5" })).status, 403)

  const submitted = await reading(routes, "tenantA", own, { period: "2026-09", readAt: "2026-09-30", value: "5" })
  assert.equal(submitted.status, 201)
  assert.equal(submitted.body.reading.source, "TENANT")
  assert.equal((await call(routes.readingQueue, "tenantA")).status, 404)

  const premise = await call(routes.premiseMeters, "tenantA", { params: { id: "p101" } })
  assert.equal(premise.body.meters.length, 2)
  assert.equal(premise.body.meters.find((meter: { id: string }) => meter.id === own).lastReading.value, "5")
  assert.equal((await call(routes.premiseMeters, "tenantB", { params: { id: "p101" } })).status, 404)
})

test("SEC-04 & BUG-03: archived meters return 404 for EMPLOYEE and TENANT, RESET forbids coefficientAfter, and TENANT history/photos are scoped to contract dates or own submissions", async () => {
  const { routes, memory } = setup()
  const meterId = await createMeter(routes, { coefficient: "20" })

  // 1. Показания старого арендатора tenantA и обхода мастера за август/сентябрь (до въезда tenantB)
  memory.state().contracts.push({
    tenantId: "tenantA",
    premiseId: "p101",
    startDate: "2026-01-01",
    endDate: "2026-09-30",
    status: "ARCHIVED",
  })
  const oldTenantReading = await reading(routes, "tenantA", meterId, {
    period: "2026-08",
    readAt: "2026-08-31",
    value: "100",
  })
  assert.equal(oldTenantReading.status, 201)
  await review(routes, "admin", meterId, oldTenantReading.body.reading.id, { action: "CONFIRM" })

  const oldEmpReading = await reading(routes, "emp", meterId, {
    period: "2026-09",
    readAt: "2026-09-30",
    value: "120",
    photoFileId: "f1",
  })
  assert.equal(oldEmpReading.status, 201)
  await review(routes, "admin", meterId, oldEmpReading.body.reading.id, { action: "CONFIRM" })

  // 2. Смена арендатора помещения p101: с 01.10.2026 помещение занимает tenantB
  const p101 = memory.state().premises.find((p) => p.id === "p101")!
  p101.tenantId = "tenantB"
  memory.state().contracts.push({
    tenantId: "tenantB",
    premiseId: "p101",
    startDate: "2026-10-01",
    endDate: null,
    status: "ACTIVE",
  })

  // Новый арендатор НЕ видит показания и фото предыдущего арендатора (до 01.10.2026)
  const beforeOctReadings = await call(routes.listReadings, "tenantB", { params: { id: meterId } })
  assert.equal(beforeOctReadings.status, 200)
  assert.deepEqual(beforeOctReadings.body.items, [])
  const beforeOctList = await call(routes.listMeters, "tenantB")
  assert.equal(beforeOctList.body.items.find((m: { id: string }) => m.id === meterId).lastReading, null)
  const beforeOctPremise = await call(routes.premiseMeters, "tenantB", { params: { id: "p101" } })
  assert.equal(beforeOctPremise.body.meters[0].lastReading, null)
  assert.equal(
    canTenantSeeReading(
      "tenantB",
      { readAt: "2026-09-30", submittedById: "emp" },
      ["p101"],
      [{ premiseId: "p101", startDate: "2026-10-01", endDate: null }],
    ),
    false,
  )

  // Показание, снятое в период договора tenantB (05.10.2026), видно новому арендатору
  const octEmpReading = await reading(routes, "emp", meterId, {
    period: "2026-10",
    readAt: "2026-10-05",
    value: "135",
    photoFileId: "f2",
  })
  assert.equal(octEmpReading.status, 201)
  const octReadings = await call(routes.listReadings, "tenantB", { params: { id: meterId } })
  assert.deepEqual(
    octReadings.body.items.map((r: { id: string; photoUrl: string | null }) => [r.id, r.photoUrl]),
    [[octEmpReading.body.reading.id, "/api/files/f2"]],
  )

  // 3. Событие RESET запрещает передавать coefficientAfter (400 COEFFICIENT_ON_RESET)
  const resetWithCoeff = await call(routes.createEvent, "admin", {
    params: { id: meterId },
    body: { kind: "RESET", occurredAt: "2026-10-06", finalValue: "140", initialValue: "0", coefficientAfter: "30" },
  })
  assert.equal(resetWithCoeff.status, 400)
  assert.equal(resetWithCoeff.body.code, "COEFFICIENT_ON_RESET")

  // 4. Архивный прибор закрыт (404 not_found) для EMPLOYEE и TENANT по прямому ID, но виден ADMIN и CONTRACT_OFFICER
  const archived = await call(routes.updateMeter, "admin", {
    method: "PATCH",
    params: { id: meterId },
    body: { isArchived: true },
  })
  assert.equal(archived.status, 200)
  assert.equal(
    meterAccess({ role: "EMPLOYEE" }, { premiseId: "p101", isShared: false, isArchived: true, sharePremiseIds: [] }, "view"),
    "not_found",
  )
  assert.equal(
    meterAccess({ role: "TENANT" }, { premiseId: "p101", isShared: false, isArchived: true, sharePremiseIds: [] }, "view", ["p101"]),
    "not_found",
  )
  for (const roleActor of ["emp", "tenantB"]) {
    assert.equal((await call(routes.getMeter, roleActor, { params: { id: meterId } })).status, 404, roleActor)
    assert.equal((await call(routes.listReadings, roleActor, { params: { id: meterId } })).status, 404, roleActor)
    assert.equal((await call(routes.listEvents, roleActor, { params: { id: meterId } })).status, 404, roleActor)
    assert.equal((await call(routes.consumption, roleActor, { params: { id: meterId }, query: "?period=2026-10" })).status, 404, roleActor)
  }
  assert.equal((await call(routes.getMeter, "admin", { params: { id: meterId } })).status, 200)
  assert.equal((await call(routes.getMeter, "officer", { params: { id: meterId } })).status, 200)
})

test("shares add up to exactly 100% and belong to the meter's building; measurements lock after history", async () => {
  const { routes } = setup()
  const shared = await createMeter(routes, { serialNumber: "H-1", resource: "HEATING", premiseId: null, isShared: true })
  const wrongSum = await call(routes.setShares, "admin", {
    method: "PUT",
    params: { id: shared },
    body: { shares: [{ premiseId: "p101", percent: "60" }, { premiseId: "p102", percent: "30" }] },
  })
  assert.equal(wrongSum.status, 400)
  assert.equal(wrongSum.body.code, "SHARES_INVALID")

  const individual = await createMeter(routes)
  const notShared = await call(routes.setShares, "admin", {
    method: "PUT",
    params: { id: individual },
    body: { shares: [{ premiseId: "p101", percent: "100" }] },
  })
  assert.equal(notShared.body.code, "METER_NOT_SHARED")

  await reading(routes, "admin", individual, { period: "2026-08", readAt: "2026-08-31", value: "10" })
  const locked = await call(routes.updateMeter, "admin", { method: "PATCH", params: { id: individual }, body: { coefficient: "2" } })
  assert.equal(locked.status, 409)
  assert.equal(locked.body.code, "METER_HAS_HISTORY")
  const note = await call(routes.updateMeter, "admin", { method: "PATCH", params: { id: individual }, body: { note: "Подвал" } })
  assert.equal(note.body.meter.note, "Подвал")
})

test("photo upload returns a file id for the reading", async () => {
  const { routes } = setup()
  const form = new FormData()
  form.set("file", new File([new Uint8Array([0xff, 0xd8, 0xff])], "meter.jpg", { type: "image/jpeg" }))
  const upload = (body: FormData) =>
    (routes.uploadPhoto as unknown as Handler)(
      new Request("https://uketro.test/api/meters/photos", { method: "POST", headers: { "x-test-actor": "emp" }, body }),
      { params: Promise.resolve({}) },
    )
  const saved = await upload(form)
  assert.equal(saved.status, 201)
  assert.deepEqual((await saved.json()).file, { id: "f-new", url: "/api/files/f-new", originalName: "meter.jpg", size: 3 })
  const empty = await upload(new FormData())
  assert.equal((await empty.json()).code, "FILE_REQUIRED")
})

test("EMPLOYEE reads only active meters, searches by premise, submits readings with photo, and is blocked from management and review", async () => {
  const { routes } = setup()
  const activeId = await createMeter(routes, { serialNumber: "E-101", premiseId: "p101" })
  const archivedId = await createMeter(routes, { serialNumber: "E-201", premiseId: "p201" })
  const archiveRes = await call(routes.updateMeter, "admin", {
    method: "PATCH",
    params: { id: archivedId },
    body: { isArchived: true },
  })
  assert.equal(archiveRes.status, 200)

  // Подтверждённое показание за август + новое на проверке за сентябрь → в списке приходят оба.
  const aug = await reading(routes, "emp", activeId, { period: "2026-08", readAt: "2026-08-31", value: "100", photoFileId: "f1" })
  assert.equal(aug.status, 201)
  await review(routes, "admin", activeId, aug.body.reading.id, { action: "CONFIRM" })
  const sep = await reading(routes, "emp", activeId, { period: "2026-09", readAt: "2026-09-30", value: "145", photoFileId: "f2" })
  assert.equal(sep.status, 201)

  // Даже с archived=true мастер видит только активные приборы и ищет по номеру помещения.
  const archivedAttempt = await call(routes.listMeters, "emp", { query: "?archived=true" })
  assert.equal(archivedAttempt.status, 200)
  assert.deepEqual(archivedAttempt.body.items.map((item: { id: string }) => item.id), [activeId])
  assert.equal(archivedAttempt.body.items[0].lastReading.value, "145")
  assert.equal(archivedAttempt.body.items[0].lastReading.status, "SUBMITTED")
  assert.equal(archivedAttempt.body.items[0].lastConfirmedReading.value, "100")
  assert.equal(archivedAttempt.body.items[0].lastConfirmedReading.status, "CONFIRMED")

  const byPremise = await call(routes.listMeters, "emp", { query: "?q=101" })
  assert.equal(byPremise.status, 200)
  assert.deepEqual(byPremise.body.items.map((item: { id: string }) => item.id), [activeId])

  // Управление приборами, общая очередь проверки и подтверждение/возврат строго закрыты для EMPLOYEE.
  assert.equal((await call(routes.createMeter, "emp", { body: { serialNumber: "X-1", resource: "COLD_WATER", buildingId: "b1", installedAt: "2026-01-15", initialValue: "0" } })).status, 404)
  assert.equal((await call(routes.updateMeter, "emp", { method: "PATCH", params: { id: activeId }, body: { note: "x" } })).status, 404)
  assert.equal((await call(routes.setShares, "emp", { method: "PUT", params: { id: activeId }, body: { shares: [] } })).status, 404)
  assert.equal((await call(routes.createEvent, "emp", { params: { id: activeId }, body: { kind: "RESET", occurredAt: "2026-10-01", finalValue: "150", initialValue: "0" } })).status, 404)
  assert.equal((await call(routes.readingQueue, "emp", { query: "?status=SUBMITTED" })).status, 404)
  assert.equal((await review(routes, "emp", activeId, sep.body.reading.id, { action: "CONFIRM" })).status, 403)
  assert.equal((await review(routes, "emp", activeId, sep.body.reading.id, { action: "RETURN", reason: "нет" })).status, 403)

  // Чужое показание (от администратора) мастер исправить не может.
  const other = await reading(routes, "admin", activeId, { period: "2026-07", readAt: "2026-07-31", value: "50" })
  assert.equal(other.status, 201)
  assert.equal((await review(routes, "emp", activeId, other.body.reading.id, { action: "CORRECT", value: "55", reason: "чужое" })).status, 403)
})
