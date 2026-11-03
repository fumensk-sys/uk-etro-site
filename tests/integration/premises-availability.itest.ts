import assert from "node:assert/strict"
import { after, before, test } from "node:test"
import { PrismaClient } from "@prisma/client"
import type { Actor } from "../../lib/api/with-auth"
import { addDays, CUSTOMER_TIME_ZONE, isoDateToDate, todayIn, type IsoDate } from "../../lib/billing/period"
import type { DomainEvent } from "../../lib/notifications"
import type { PremiseJobDeps } from "../../lib/premises/jobs"

// Сценарий 10 (ТЗ 3.7) на PostgreSQL: занятое помещение скрыто, но учтено внутри; видна плановая
// дата освобождения; подтверждённая готовность с разрешённой автопубликацией открывает объект,
// а отсутствие подтверждения, продление аренды или запрет публикации — нет, администратор
// получает одно напоминание; каждое изменение и автоматическое действие — в журнале.
const prisma = new PrismaClient()
const tag = `avail-${Date.now()}`
const ids: Record<string, string> = {}
const actors: Record<string, Actor> = {}
const ENV = { UKETRO_FEATURE_PREMISE_AVAILABILITY: "true" }
const FLAG_ENV = ["UKETRO_FEATURE_PREMISE_AVAILABILITY", "UKETRO_FEATURE_NOTIFICATIONS"] as const
const savedEnv = Object.fromEntries(FLAG_ENV.map((name) => [name, process.env[name]]))

// Даты от сегодняшнего дня Заказчика: каталог берёт текущее время, задача и API — часы теста.
const D0 = todayIn(CUSTOMER_TIME_ZONE, new Date())
const day = (offset: number): IsoDate => addDays(D0, offset)
/** Полдень по Новосибирску в день D0 + offset. */
const at = (offset: number) => new Date(isoDateToDate(day(offset)).getTime() + 5 * 3_600_000)

let clock = at(0)
let routes: ReturnType<typeof import("../../lib/premises/availability-routes").createAvailabilityRoutes>
let jobs: typeof import("../../lib/premises/jobs")
let catalog: typeof import("../../lib/catalog")
const sent: DomainEvent[] = []

type Handler = (request: Request, context: { params: Promise<Record<string, string>> }) => Promise<Response>

async function call(
  handler: unknown,
  actor: string,
  options: { method?: string; body?: unknown; params?: Record<string, string>; query?: string } = {},
) {
  const request = new Request(`https://uketro.test/api${options.query ?? ""}`, {
    method: options.method ?? (options.body === undefined ? "GET" : "POST"),
    headers: { "x-test-actor": actor, "content-type": "application/json" },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  })
  const response = await (handler as Handler)(request, { params: Promise.resolve(options.params ?? {}) })
  return { status: response.status, body: (await response.json()) as Record<string, any> }
}

const runJob = (offset: number, notify?: PremiseJobDeps["notify"]) =>
  jobs.runPremiseAvailability(at(offset), {
    db: prisma,
    enabled: () => true,
    notify: notify ?? (async (event) => void sent.push(event)),
  })

const premise = (key: string) =>
  prisma.premise.findUniqueOrThrow({
    where: { id: ids[key] },
    select: { status: true, tenantId: true, visibility: true, plannedVacateAt: true, readyAt: true, autoPublish: true, availabilityNoticeKey: true },
  })

const auditActions = async (key: string) =>
  (await prisma.auditLog.findMany({ where: { entity: "Premise", entityId: ids[key] }, orderBy: { createdAt: "asc" }, select: { action: true } })).map(
    (row) => row.action,
  )

before(async () => {
  const { createAvailabilityRoutes } = await import("../../lib/premises/availability-routes")
  jobs = await import("../../lib/premises/jobs")
  catalog = await import("../../lib/catalog")
  for (const [key, role] of [
    ["admin", "ADMIN"],
    ["officer", "CONTRACT_OFFICER"],
    ["emp", "EMPLOYEE"],
    ["t1", "TENANT"],
    ["t2", "TENANT"],
  ] as const) {
    const user = await prisma.user.create({
      data: { email: `${key}-${tag}@itest.local`, password: "x", firstName: key, lastName: "Т", phone: "+70000000000", role },
    })
    ids[key] = user.id
    actors[key] = { id: user.id, role, email: user.email, firstName: key, lastName: "Т", departmentId: null, sessionId: "s" }
  }
  routes = createAvailabilityRoutes({
    env: ENV,
    client: prisma,
    now: () => clock,
    loadActor: async (request) => actors[request.headers.get("x-test-actor") ?? ""] ?? null,
  })

  ids.building = (await prisma.building.create({ data: { name: `Здание ${tag}`, address: `ул. Испытательная, ${tag}`, totalArea: 1, floors: 1 } })).id
  const create = async (key: string, number: string, data: Record<string, unknown>) => {
    ids[key] = (
      await prisma.premise.create({ data: { buildingId: ids.building, number, floor: 1, area: 10, monthlyRent: 1000, status: "OCCUPIED", ...data } })
    ).id
  }
  // p1 — договор заканчивается D+10; p2 — бессрочная аренда; p3 — свободно; p4 — занято и скрыто;
  // p5 — готовность подтверждена, автопубликация не разрешена.
  await create("p1", "101", { tenantId: ids.t1 })
  await create("p2", "102", { tenantId: ids.t2 })
  await create("p3", "103", { status: "FREE" })
  await create("p4", "104", { visibility: "HIDDEN" })
  await create("p5", "105", { readyAt: isoDateToDate(day(1)), readyConfirmedAt: new Date(), readyConfirmedById: ids.officer })
  await prisma.contract.create({
    data: {
      contractNumber: `${tag}-1`,
      premiseId: ids.p1,
      tenantId: ids.t1,
      startDate: new Date("2025-01-01T00:00:00Z"),
      endDate: isoDateToDate(day(10)),
      monthlyRent: 1000,
      status: "ACTIVE",
    },
  })
  await prisma.contract.create({
    data: { contractNumber: `${tag}-2`, premiseId: ids.p2, tenantId: ids.t2, startDate: new Date("2025-01-01T00:00:00Z"), monthlyRent: 1000, status: "ACTIVE" },
  })
})

after(async () => {
  for (const name of FLAG_ENV) {
    if (savedEnv[name] === undefined) delete process.env[name]
    else process.env[name] = savedEnv[name]
  }
  const premiseIds = ["p1", "p2", "p3", "p4", "p5"].map((key) => ids[key])
  const events = await prisma.notificationEvent.findMany({ where: { entityId: { in: premiseIds } }, select: { id: true } })
  await prisma.notification.deleteMany({ where: { eventId: { in: events.map((event) => event.id) } } })
  await prisma.notificationEvent.deleteMany({ where: { id: { in: events.map((event) => event.id) } } })
  await prisma.auditLog.deleteMany({ where: { entityId: { in: [...premiseIds, "premises.displayRule"] } } })
  await prisma.siteSetting.deleteMany({ where: { key: "premises.displayRule" } })
  await prisma.contract.deleteMany({ where: { premiseId: { in: premiseIds } } })
  await prisma.premise.deleteMany({ where: { buildingId: ids.building } })
  await prisma.building.deleteMany({ where: { id: ids.building } })
  await prisma.user.deleteMany({ where: { id: { in: ["admin", "officer", "emp", "t1", "t2"].map((key) => ids[key]) } } })
  await prisma.$disconnect()
})

test("access: flag off is 404, executor and guests are refused, the officer cannot change visibility", async () => {
  const { createAvailabilityRoutes } = await import("../../lib/premises/availability-routes")
  const off = createAvailabilityRoutes({ env: {}, client: prisma, loadActor: async () => actors.admin })
  assert.deepEqual((await call(off.list, "admin")).body.code, "FEATURE_DISABLED")
  assert.equal((await call(routes.list, "emp")).status, 404)
  assert.equal((await call(routes.list, "t1")).status, 404)
  assert.equal((await call(routes.list, "nobody")).status, 401)
  const officerPatch = await call(routes.update, "officer", { method: "PATCH", params: { id: ids.p4 }, body: { visibility: "SHOWN" } })
  assert.equal(officerPatch.status, 404)
  assert.equal((await call(routes.putDisplayRule, "officer", { method: "PUT", body: { rule: "MANUAL" } })).status, 404)
})

test("hidden premise stays in the internal summary and out of the public catalog", async () => {
  process.env.UKETRO_FEATURE_PREMISE_AVAILABILITY = "true"
  const listed = await call(routes.list, "officer", { query: `?buildingId=${ids.building}` })
  assert.equal(listed.status, 200)
  assert.equal(listed.body.rule, "ALL")
  assert.deepEqual(listed.body.summary, { total: 5, free: 1, soon: 1, occupied: 3, maintenance: 0, hidden: 1, listed: 4, area: 50 })
  const p4 = listed.body.items.find((item: { id: string }) => item.id === ids.p4)
  assert.equal(p4.listed, false)
  assert.equal(p4.visibilityLabel, "Скрыто с сайта")
  const hiddenOnly = await call(routes.list, "officer", { query: `?buildingId=${ids.building}&hidden=true` })
  assert.deepEqual(hiddenOnly.body.items.map((item: { id: string }) => item.id), [ids.p4])
  assert.equal(hiddenOnly.body.summary.total, 5, "фильтр не меняет внутренние количества")

  const publicIds = (await catalog.getCatalog()).map((property) => property.id)
  assert.equal(publicIds.includes(ids.p4), false)
  assert.equal(publicIds.includes(ids.p1), true)
  assert.equal(await catalog.getCatalogPremise(ids.p4), null)
  assert.equal((await catalog.listCatalogPremiseIds()).includes(ids.p4), false)
  // Публичные сведения не раскрывают арендатора и договор.
  const p1 = await catalog.getCatalogPremise(ids.p1)
  assert.ok(p1)
  assert.equal(JSON.stringify(p1).includes(ids.t1), false)
  assert.equal(JSON.stringify(p1).includes(`${tag}-1`), false)

  delete process.env.UKETRO_FEATURE_PREMISE_AVAILABILITY
  assert.equal((await catalog.getCatalogPremise(ids.p4))?.status, "occupied", "без флага каталог как в Этапе 1")
})

test("planned vacate date is shown as «Скоро освободится»; without confirmation the premise does not open", async () => {
  const patched = await call(routes.update, "admin", {
    method: "PATCH",
    params: { id: ids.p1 },
    body: { plannedVacateAt: day(10), reason: "Арендатор уведомил о выезде" },
  })
  assert.equal(patched.status, 200)
  assert.equal(patched.body.premise.state, "SOON")
  assert.equal(patched.body.premise.availableFrom, day(10))
  assert.equal(patched.body.premise.autoOpen.reason, "not_confirmed")

  process.env.UKETRO_FEATURE_PREMISE_AVAILABILITY = "true"
  const property = await catalog.getCatalogPremise(ids.p1)
  assert.equal(property?.status, "soon")
  assert.equal(property?.availableFrom, day(10))
  delete process.env.UKETRO_FEATURE_PREMISE_AVAILABILITY

  // До даты задача ничего не делает; после — напоминание, помещение остаётся занятым.
  assert.equal((await runJob(9)).reminded, 1, "p5: готовность наступила, автопубликация не разрешена")
  sent.length = 0
  const first = await runJob(11)
  assert.equal(first.opened, 0)
  assert.deepEqual(
    sent.map((event) => [event.type, "premiseId" in event ? event.premiseId : null, "reason" in event ? event.reason : null]),
    [["premise.availabilityReminder", ids.p1, "not_confirmed"]],
  )
  assert.equal((await premise("p1")).status, "OCCUPIED")
  // Повторный запуск в тот же или следующий день не дублирует напоминание.
  sent.length = 0
  await runJob(11)
  await runJob(12)
  assert.deepEqual(sent, [])
})

test("confirmed readiness with auto-publication opens the premise on the ready date and logs it", async () => {
  clock = at(11)
  const confirmedReady = await call(routes.readiness, "officer", {
    method: "POST",
    params: { id: ids.p1 },
    body: { action: "CONFIRM", readyAt: day(13), note: "Акт возврата подписан" },
  })
  assert.equal(confirmedReady.status, 200)
  assert.equal(confirmedReady.body.premise.readyConfirmedBy.id, ids.officer)
  assert.equal(confirmedReady.body.premise.autoOpen.reason, "publication_forbidden")

  const allowed = await call(routes.update, "admin", { method: "PATCH", params: { id: ids.p1 }, body: { autoPublish: true } })
  assert.equal(allowed.body.premise.autoOpen.action, "open")
  assert.equal(allowed.body.premise.autoOpen.date, day(13))

  sent.length = 0
  assert.equal((await runJob(12)).opened, 0, "дата готовности ещё не наступила")
  const opened = await runJob(13)
  assert.equal(opened.opened, 1)
  assert.deepEqual(sent, [])
  assert.deepEqual(await premise("p1"), {
    status: "FREE",
    tenantId: null,
    visibility: "AUTO",
    plannedVacateAt: null,
    readyAt: null,
    autoPublish: false,
    availabilityNoticeKey: null,
  })
  assert.equal((await runJob(13)).opened, 0, "повторный запуск ничего не меняет")

  const log = await prisma.auditLog.findFirstOrThrow({ where: { entityId: ids.p1, action: "premise.autoOpen" } })
  assert.equal(log.actorId, null)
  assert.match(log.reason ?? "", /Наступила подтверждённая дата готовности/)
  assert.deepEqual(await auditActions("p1"), [
    "premise.availabilityChange",
    "premise.autoOpenBlocked",
    "premise.readinessConfirm",
    "premise.availabilityChange",
    "premise.autoOpen",
  ])

  process.env.UKETRO_FEATURE_PREMISE_AVAILABILITY = "true"
  assert.equal((await catalog.getCatalogPremise(ids.p1))?.status, "free")
  delete process.env.UKETRO_FEATURE_PREMISE_AVAILABILITY
})

test("extended lease blocks the opening even with confirmed readiness; the admin gets a feed notification", async () => {
  clock = at(11)
  await call(routes.update, "admin", { method: "PATCH", params: { id: ids.p2 }, body: { plannedVacateAt: day(11), autoPublish: true } })
  await call(routes.readiness, "officer", { method: "POST", params: { id: ids.p2 }, body: { action: "CONFIRM", readyAt: day(11) } })

  process.env.UKETRO_FEATURE_NOTIFICATIONS = "true"
  const { notify } = await import("../../lib/notifications")
  const result = await runJob(11, (event, options) => notify(event, options))
  delete process.env.UKETRO_FEATURE_NOTIFICATIONS
  assert.equal(result.opened, 0)
  assert.equal((await premise("p2")).status, "OCCUPIED")
  assert.equal((await premise("p2")).availabilityNoticeKey, `lease_extended:${day(11)}`)

  const event = await prisma.notificationEvent.findFirstOrThrow({ where: { entityId: ids.p2, type: "premise.availabilityReminder" } })
  const feed = await prisma.notification.findFirst({ where: { eventId: event.id, userId: ids.admin } })
  assert.ok(feed, "напоминание в ленте администратора")
  assert.equal(await prisma.notification.count({ where: { eventId: event.id, userId: { in: [ids.officer, ids.t2] } } }), 0)

  // Отмена подтверждения (продление аренды) с причиной — в журнале.
  const revoked = await call(routes.readiness, "officer", { method: "POST", params: { id: ids.p2 }, body: { action: "REVOKE", reason: "Аренда продлена до марта" } })
  assert.equal(revoked.status, 200)
  assert.equal(revoked.body.premise.readyAt, null)
  assert.deepEqual((await auditActions("p2")).slice(-1), ["premise.readinessRevoke"])
})

test("domain errors carry a subject code", async () => {
  const freeWithTenant = await call(routes.update, "admin", { method: "PATCH", params: { id: ids.p2 }, body: { status: "FREE" } })
  assert.deepEqual([freeWithTenant.status, freeWithTenant.body.code], [409, "TENANT_BOUND"])
  const plannedOnFree = await call(routes.update, "admin", { method: "PATCH", params: { id: ids.p3 }, body: { plannedVacateAt: day(5) } })
  assert.deepEqual([plannedOnFree.status, plannedOnFree.body.code], [409, "ALREADY_FREE"])
  const confirmFree = await call(routes.readiness, "officer", { method: "POST", params: { id: ids.p3 }, body: { action: "CONFIRM", readyAt: day(5) } })
  assert.deepEqual([confirmFree.status, confirmFree.body.code], [409, "ALREADY_FREE"])
  const revokeNone = await call(routes.readiness, "officer", { method: "POST", params: { id: ids.p4 }, body: { action: "REVOKE", reason: "ошибка" } })
  assert.deepEqual([revokeNone.status, revokeNone.body.code], [409, "NOT_CONFIRMED"])
  const missing = await call(routes.update, "admin", { method: "PATCH", params: { id: `${tag}-missing` }, body: { visibility: "SHOWN" } })
  assert.deepEqual([missing.status, missing.body.code], [404, "PREMISE_NOT_FOUND"])
  const empty = await call(routes.update, "admin", { method: "PATCH", params: { id: ids.p4 }, body: {} })
  assert.equal(empty.status, 400)
  await prisma.premise.update({ where: { id: ids.p4 }, data: { isArchived: true } })
  const archived = await call(routes.update, "admin", { method: "PATCH", params: { id: ids.p4 }, body: { visibility: "SHOWN" } })
  assert.deepEqual([archived.status, archived.body.code], [409, "PREMISE_ARCHIVED"])
  await prisma.premise.update({ where: { id: ids.p4 }, data: { isArchived: false } })
})

test("site display rule: manual selection, change is logged once", async () => {
  const before = await call(routes.getDisplayRule, "officer")
  assert.equal(before.body.rule, "ALL")
  assert.deepEqual(before.body.options.map((option: { value: string }) => option.value), ["ALL", "FREE_ONLY", "MANUAL"])
  const manual = await call(routes.putDisplayRule, "admin", { method: "PUT", body: { rule: "MANUAL" } })
  assert.equal(manual.body.rule, "MANUAL")
  await call(routes.putDisplayRule, "admin", { method: "PUT", body: { rule: "MANUAL" } })
  assert.equal(await prisma.auditLog.count({ where: { entityId: "premises.displayRule", action: "siteSetting.update" } }), 1)

  await call(routes.update, "admin", { method: "PATCH", params: { id: ids.p3 }, body: { visibility: "SHOWN" } })
  process.env.UKETRO_FEATURE_PREMISE_AVAILABILITY = "true"
  const mine = new Set(["p1", "p2", "p3", "p4", "p5"].map((key) => ids[key]))
  const publicIds = (await catalog.getCatalog()).map((property) => property.id).filter((id) => mine.has(id))
  assert.deepEqual(publicIds, [ids.p3])
  const stats = await catalog.getCatalogStats()
  assert.ok(stats.premises >= 5, "скрытые помещения входят в портфель")
  delete process.env.UKETRO_FEATURE_PREMISE_AVAILABILITY

  await call(routes.putDisplayRule, "admin", { method: "PUT", body: { rule: "ALL" } })
})
