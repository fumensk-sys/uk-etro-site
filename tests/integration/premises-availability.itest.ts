import assert from "node:assert/strict"
import { after, before, test } from "node:test"
import { PrismaClient, type Prisma, type SiteSetting } from "@prisma/client"
import type { Actor } from "../../lib/api/with-auth"
import { addDays, CUSTOMER_TIME_ZONE, isoDateToDate, toIsoDate, todayIn, type IsoDate } from "../../lib/billing/period"
import type { DomainEvent, NotifyResult } from "../../lib/notifications"
import type { PremiseJobDeps } from "../../lib/premises/jobs"

// Сценарий 10 (ТЗ 3.7) на PostgreSQL: занятое помещение скрыто, но учтено внутри; видна плановая
// дата освобождения; подтверждённая готовность с разрешённой автопубликацией открывает объект,
// а отсутствие подтверждения, продление аренды или запрет публикации — нет, администратор
// получает одно напоминание; каждое изменение и автоматическое действие — в журнале.
// Смена арендатора в «Объектах» и в карточке пользователя закрывает цикл готовности.
const prisma = new PrismaClient()
const tag = `avail-${Date.now()}`
const ids: Record<string, string> = {}
const actors: Record<string, Actor> = {}
const ENV = { UKETRO_FEATURE_PREMISE_AVAILABILITY: "true" }
const DISPLAY_RULE_KEY = "premises.displayRule"
/** Правило показа глобальное: тест начинает с правила по умолчанию и возвращает прежнее. */
let savedRule: SiteSetting | null = null
let revalidations = 0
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
const CREATED: NotifyResult = { status: "created", eventId: "test", recipients: 1 }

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
    notify:
      notify ??
      (async (event) => {
        sent.push(event)
        return CREATED
      }),
  })

/**
 * Настоящий сервис уведомлений и его хранилище, но получатели по ролям — только пользователи этого
 * файла. Интеграционные тесты идут параллельно на общей базе: администратор другого файла, удалённый
 * в его after(), иначе ломает вставку Notification (FK) и вместе с ней транзакцию задачи.
 */
const ownNotifier =
  (options: { ruleDisabled?: boolean } = {}): NonNullable<PremiseJobDeps["notify"]> =>
  async (event, { tx }) => {
    const [{ createNotifier }, { createPrismaNotificationStore }, { getCapability }] = await Promise.all([
      import("../../lib/notifications/service"),
      import("../../lib/notifications/prisma-store"),
      import("../../lib/capabilities"),
    ])
    const store = createPrismaNotificationStore(tx)
    const own = new Set(Object.values(ids))
    return createNotifier({
      store: {
        ...store,
        findUsersByRoles: async (roles) => (await store.findUsersByRoles(roles)).filter((user) => own.has(user.id)),
        // Выключенное правило — без записи в общую таблицу правил, её читают и другие файлы.
        ...(options.ruleDisabled
          ? { findRule: async () => ({ enabled: false, audiences: [], channels: [], titleTemplate: null, bodyTemplate: null }) }
          : {}),
      },
      enabled: () => getCapability("notifications").enabled,
    })(event)
  }
const ownNotify = ownNotifier()

/** Ключ напоминания, которое ждёт повторной отправки (pendingReminderKey). */
const isPending = (value: string | null, key: string) => Boolean(value?.startsWith(`pending:${key}@`))

const createPremise = async (key: string, number: string, data: Record<string, unknown>) => {
  ids[key] = (
    await prisma.premise.create({ data: { buildingId: ids.building, number, floor: 1, area: 10, monthlyRent: 1000, status: "OCCUPIED", ...data } })
  ).id
}

/** Подтверждённая наступившая готовность с разрешённой автопубликацией: задача открыла бы помещение. */
const readyCycle = () => ({
  readyAt: isoDateToDate(day(-1)),
  readyConfirmedAt: new Date(),
  readyConfirmedById: ids.officer,
  autoPublish: true,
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
    ["head", "DEPT_HEAD"],
    ["deputy", "EMPLOYEE"],
    ["mhead", "DEPT_HEAD"],
    ["t1", "TENANT"],
    ["t2", "TENANT"],
    ["t3", "TENANT"],
    ["t4", "TENANT"],
  ] as const) {
    const user = await prisma.user.create({
      data: { email: `${key}-${tag}@itest.local`, password: "x", firstName: key, lastName: "Т", phone: "+70000000000", role },
    })
    ids[key] = user.id
    actors[key] = { id: user.id, role, email: user.email, firstName: key, lastName: "Т", departmentId: null, sessionId: "s" }
  }
  // Договорное подразделение: руководитель (DEPT_HEAD) и замещающий (EMPLOYEE); руководитель
  // эксплуатации раздел не ведёт.
  ids.contracts = (
    await prisma.department.create({ data: { name: `Договорной ${tag}`, kind: "CONTRACTS", headId: ids.head, deputyId: ids.deputy } })
  ).id
  ids.maintenance = (await prisma.department.create({ data: { name: `Эксплуатация ${tag}`, kind: "MAINTENANCE", headId: ids.mhead } })).id
  routes = createAvailabilityRoutes({
    env: ENV,
    client: prisma,
    now: () => clock,
    loadActor: async (request) => actors[request.headers.get("x-test-actor") ?? ""] ?? null,
    revalidate: () => void (revalidations += 1),
  })
  savedRule = await prisma.siteSetting.findUnique({ where: { key: DISPLAY_RULE_KEY } })
  if (savedRule) await prisma.siteSetting.update({ where: { key: DISPLAY_RULE_KEY }, data: { value: "ALL" } })

  ids.building = (await prisma.building.create({ data: { name: `Здание ${tag}`, address: `ул. Испытательная, ${tag}`, totalArea: 1, floors: 1 } })).id
  // p1 — договор заканчивается D+10; p2 — бессрочная аренда; p3 — свободно; p4 — занято и скрыто;
  // p5 — готовность подтверждена, автопубликация не разрешена.
  await createPremise("p1", "101", { tenantId: ids.t1 })
  await createPremise("p2", "102", { tenantId: ids.t2 })
  await createPremise("p3", "103", { status: "FREE" })
  await createPremise("p4", "104", { visibility: "HIDDEN" })
  await createPremise("p5", "105", { readyAt: isoDateToDate(day(1)), readyConfirmedAt: new Date(), readyConfirmedById: ids.officer })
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
  const premiseIds = Object.keys(ids)
    .filter((key) => /^p\d+$/.test(key))
    .map((key) => ids[key])
  const userIds = Object.keys(actors).map((key) => ids[key])
  const events = await prisma.notificationEvent.findMany({ where: { entityId: { in: premiseIds } }, select: { id: true } })
  await prisma.notification.deleteMany({ where: { eventId: { in: events.map((event) => event.id) } } })
  await prisma.notificationEvent.deleteMany({ where: { id: { in: events.map((event) => event.id) } } })
  await prisma.auditLog.deleteMany({
    where: { OR: [{ entityId: { in: premiseIds } }, { entityId: DISPLAY_RULE_KEY, actorId: { in: userIds } }] },
  })
  if (savedRule) {
    await prisma.siteSetting.update({
      where: { key: DISPLAY_RULE_KEY },
      data: { value: savedRule.value as Prisma.InputJsonValue, updatedById: savedRule.updatedById },
    })
  } else {
    await prisma.siteSetting.deleteMany({ where: { key: DISPLAY_RULE_KEY, updatedById: { in: userIds } } })
  }
  await prisma.contract.deleteMany({ where: { premiseId: { in: premiseIds } } })
  await prisma.premise.deleteMany({ where: { buildingId: ids.building } })
  await prisma.building.deleteMany({ where: { id: ids.building } })
  await prisma.department.deleteMany({ where: { id: { in: [ids.contracts, ids.maintenance] } } })
  await prisma.user.deleteMany({ where: { id: { in: userIds } } })
  await prisma.$disconnect()
})

test("access: flag off is 404; the desk is the admin, the contract officer and the contracts department head or deputy", async () => {
  const { createAvailabilityRoutes } = await import("../../lib/premises/availability-routes")
  const off = createAvailabilityRoutes({ env: {}, client: prisma, loadActor: async () => actors.admin })
  assert.deepEqual((await call(off.list, "admin")).body.code, "FEATURE_DISABLED")
  assert.equal((await call(routes.list, "t1")).status, 404)
  assert.equal((await call(routes.list, "nobody")).status, 401)
  for (const who of ["admin", "officer", "head", "deputy"]) {
    assert.equal((await call(routes.list, who, { query: `?buildingId=${ids.building}` })).status, 200, who)
  }
  // Руководитель другого подразделения и исполнитель раздел не видят: 404, как страница и proxy
  // (контракт платформы, раздел 3), в том числе на подтверждение готовности.
  for (const who of ["mhead", "emp"]) {
    const listed = await call(routes.list, who)
    assert.deepEqual([listed.status, listed.body.code], [404, "NOT_FOUND"], who)
    assert.equal((await call(routes.getDisplayRule, who)).status, 404, who)
    const confirm = await call(routes.readiness, who, { method: "POST", params: { id: ids.p4 }, body: { action: "CONFIRM", readyAt: day(30) } })
    assert.deepEqual([confirm.status, confirm.body.code], [404, "NOT_FOUND"], who)
  }
  assert.equal((await premise("p4")).readyAt, null)
  const officerPatch = await call(routes.update, "officer", { method: "PATCH", params: { id: ids.p4 }, body: { visibility: "SHOWN" } })
  assert.equal(officerPatch.status, 404)
  assert.equal((await call(routes.update, "head", { method: "PATCH", params: { id: ids.p4 }, body: { visibility: "SHOWN" } })).status, 404)
  assert.equal((await call(routes.putDisplayRule, "officer", { method: "PUT", body: { rule: "MANUAL" } })).status, 404)
  assert.equal(revalidations, 0, "отказ не сбрасывает кеш сайта")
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
  assert.equal(revalidations, 1, "каталог и карточки сбрасываются сразу после изменения")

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
  const confirmedReady = await call(routes.readiness, "head", {
    method: "POST",
    params: { id: ids.p1 },
    body: { action: "CONFIRM", readyAt: day(13), note: "Акт возврата подписан" },
  })
  assert.equal(confirmedReady.status, 200)
  assert.equal(confirmedReady.body.premise.readyConfirmedBy.id, ids.head, "руководитель договорного подразделения")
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
  const result = await runJob(11, ownNotify)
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
  assert.equal(await prisma.auditLog.count({ where: { entityId: DISPLAY_RULE_KEY, action: "siteSetting.update", actorId: ids.admin } }), 1)

  await call(routes.update, "admin", { method: "PATCH", params: { id: ids.p3 }, body: { visibility: "SHOWN" } })
  process.env.UKETRO_FEATURE_PREMISE_AVAILABILITY = "true"
  const mine = new Set(["p1", "p2", "p3", "p4", "p5"].map((key) => ids[key]))
  const publicIds = (await catalog.getCatalog()).map((property) => property.id).filter((id) => mine.has(id))
  assert.deepEqual(publicIds, [ids.p3])
  // При правиле «только выбранные» в выдаче одно свободное помещение — p3 (выбирать для показа
  // умеет только этот тест). Публичные цифры совпадают с каталогом: скрытые и невыбранные в них не входят.
  const stats = await catalog.getCatalogStats()
  assert.equal(stats.freeCount, 1)
  assert.equal(stats.premises, (await catalog.getCatalog()).length, "число помещений на сайте равно числу в каталоге")
  delete process.env.UKETRO_FEATURE_PREMISE_AVAILABILITY

  await call(routes.putDisplayRule, "admin", { method: "PUT", body: { rule: "ALL" } })
})

test("a new tenant from «Объекты» closes the readiness cycle: the job keeps the new tenant and the premise hidden", async () => {
  const { updateAdminProperty } = await import("../../lib/admin-properties-production")
  const { TENANT_CHANGE_REASON } = await import("../../lib/premises/tenancy")
  clock = at(0)
  // Проба из ревью: помещение скрыто, у арендатора t3 подтверждена наступившая готовность,
  // автопубликация разрешена; в «Объектах» вместо t3 привязали t4 без договора.
  await createPremise("p6", "106", { tenantId: ids.t3, visibility: "HIDDEN", ...readyCycle() })
  const updated = await updateAdminProperty(ids.p6, { tenantId: ids.t4 }, { actorId: ids.admin }, prisma)
  assert.equal(updated?.tenantId, ids.t4)
  const expected = {
    status: "OCCUPIED",
    tenantId: ids.t4,
    visibility: "HIDDEN",
    plannedVacateAt: null,
    readyAt: null,
    autoPublish: false,
    availabilityNoticeKey: null,
  }
  assert.deepEqual(await premise("p6"), expected)
  sent.length = 0
  await runJob(0)
  await runJob(1)
  assert.deepEqual(await premise("p6"), expected, "задача не отвязала нового арендатора и не открыла помещение")
  assert.deepEqual(sent, [])
  assert.deepEqual(await auditActions("p6"), ["premise.availabilityChange"])
  const log = await prisma.auditLog.findFirstOrThrow({ where: { entityId: ids.p6, action: "premise.availabilityChange" } })
  assert.deepEqual([log.actorId, log.reason], [ids.admin, TENANT_CHANGE_REASON])

  // Перепривязка до плановой даты прежнего арендатора: у нового нет «Освободится с …».
  await createPremise("p7", "107", { tenantId: ids.t3, plannedVacateAt: isoDateToDate(day(15)) })
  await updateAdminProperty(ids.p7, { tenantId: ids.t4 }, { actorId: ids.admin }, prisma)
  const listed = await call(routes.list, "admin", { query: `?buildingId=${ids.building}` })
  const p7 = listed.body.items.find((item: { id: string }) => item.id === ids.p7)
  assert.deepEqual([p7.state, p7.publicStatus, p7.availableFrom, p7.plannedVacateAt], ["OCCUPIED", "occupied", null, null])

  // Сохранение карточки с тем же арендатором цикл не трогает.
  await prisma.premise.update({ where: { id: ids.p7 }, data: { plannedVacateAt: isoDateToDate(day(15)) } })
  await updateAdminProperty(ids.p7, { tenantId: ids.t4, description: "Обновлено" }, { actorId: ids.admin }, prisma)
  const kept = await premise("p7")
  assert.deepEqual([kept.tenantId, kept.plannedVacateAt && toIsoDate(kept.plannedVacateAt)], [ids.t4, day(15)])
})

test("a new tenant from the user card closes the readiness cycle; re-saving the same premise keeps it", async () => {
  const { updateUserInTransaction } = await import("../../lib/users/user-item-route")
  await createPremise("p8", "108", { tenantId: ids.t3, ...readyCycle() })
  const user = await updateUserInTransaction(prisma, ids.t4, { premiseId: ids.p8 }, undefined, ids.admin)
  assert.equal(user?.premiseId, ids.p8)
  assert.deepEqual(await premise("p8"), {
    status: "OCCUPIED",
    tenantId: ids.t4,
    visibility: "AUTO",
    plannedVacateAt: null,
    readyAt: null,
    autoPublish: false,
    availabilityNoticeKey: null,
  })
  // Прежние помещения t4 освобождены, как в Этапе 1; цикл p7 закрыт вместе с привязкой.
  for (const key of ["p6", "p7"]) {
    const row = await premise(key)
    assert.deepEqual([row.status, row.tenantId, row.plannedVacateAt], ["FREE", null, null], key)
  }
  const log = await prisma.auditLog.findFirstOrThrow({ where: { entityId: ids.p8, action: "premise.availabilityChange" } })
  assert.equal(log.actorId, ids.admin)

  await prisma.premise.update({ where: { id: ids.p8 }, data: { plannedVacateAt: isoDateToDate(day(20)) } })
  await updateUserInTransaction(prisma, ids.t4, { premiseId: ids.p8 }, undefined, ids.admin)
  const kept = await premise("p8")
  assert.deepEqual([kept.status, kept.tenantId, kept.plannedVacateAt && toIsoDate(kept.plannedVacateAt)], ["OCCUPIED", ids.t4, day(20)])
})

test("saving «Объекты» or the user card keeps the occupancy set in «Доступность»", async () => {
  const { updateAdminProperty } = await import("../../lib/admin-properties-production")
  const { updateUserInTransaction } = await import("../../lib/users/user-item-route")
  process.env.UKETRO_FEATURE_PREMISE_AVAILABILITY = "true"
  try {
    // Проба из повторного ревью: без арендатора «На ремонте» с плановой датой, в «Объектах» правят
    // описание, форма отправляет tenantId: null. Помещение не становится свободным.
    await createPremise("p12", "112", { status: "FREE" })
    const repair = await call(routes.update, "admin", { method: "PATCH", params: { id: ids.p12 }, body: { status: "MAINTENANCE", plannedVacateAt: day(30) } })
    assert.equal(repair.status, 200)
    await updateAdminProperty(ids.p12, { description: "Новое описание", tenantId: null }, { actorId: ids.admin }, prisma)
    const p12 = await premise("p12")
    assert.deepEqual([p12.status, p12.tenantId, p12.plannedVacateAt && toIsoDate(p12.plannedVacateAt)], ["MAINTENANCE", null, day(30)])
    assert.notEqual((await catalog.getCatalogPremise(ids.p12))?.status, "free", "в каталоге не «Свободно»")

    // С арендатором «На ремонте»: сохранение карточки арендатора и «Объектов» не делает его «Занято».
    await createPremise("p13", "113", { tenantId: ids.t3 })
    const maintenance = await call(routes.update, "admin", { method: "PATCH", params: { id: ids.p13 }, body: { status: "MAINTENANCE" } })
    assert.equal(maintenance.status, 200)
    await updateUserInTransaction(prisma, ids.t3, { premiseId: ids.p13 }, undefined, ids.admin)
    await updateAdminProperty(ids.p13, { tenantId: ids.t3, title: "Офис 113" }, { actorId: ids.admin }, prisma)
    const p13 = await premise("p13")
    assert.deepEqual([p13.status, p13.tenantId], ["MAINTENANCE", ids.t3])
  } finally {
    delete process.env.UKETRO_FEATURE_PREMISE_AVAILABILITY
  }
  // Без модуля — как в Этапе 1: занятость выводится из арендатора.
  await updateAdminProperty(ids.p12, { description: "Этап 1", tenantId: null }, { actorId: ids.admin }, prisma)
  assert.equal((await premise("p12")).status, "FREE")
})

test("with notifications off the reminder stays pending and is sent once they are on", async () => {
  delete process.env.UKETRO_FEATURE_NOTIFICATIONS
  const real = ownNotify
  await createPremise("p9", "109", { plannedVacateAt: isoDateToDate(day(-2)) })
  const key = `not_confirmed:${day(-2)}`

  const off = await runJob(0, real)
  assert.ok(off.pending >= 1)
  assert.ok(isPending((await premise("p9")).availabilityNoticeKey, key))
  await runJob(1, real)
  assert.equal(await prisma.notificationEvent.count({ where: { entityId: ids.p9 } }), 0)
  assert.deepEqual(await auditActions("p9"), ["premise.autoOpenBlocked"], "решение в журнале один раз")
  const blocked = await prisma.auditLog.findFirstOrThrow({ where: { entityId: ids.p9, action: "premise.autoOpenBlocked" } })
  assert.equal((blocked.after as Record<string, unknown>).notification, "FEATURE_DISABLED")

  process.env.UKETRO_FEATURE_NOTIFICATIONS = "true"
  try {
    await runJob(1, real)
    assert.equal((await premise("p9")).availabilityNoticeKey, key)
    await runJob(2, real)
  } finally {
    delete process.env.UKETRO_FEATURE_NOTIFICATIONS
  }
  const events = await prisma.notificationEvent.findMany({ where: { entityId: ids.p9, type: "premise.availabilityReminder" }, select: { id: true } })
  assert.equal(events.length, 1, "одно напоминание на причину и дату")
  assert.ok(await prisma.notification.findFirst({ where: { eventId: events[0].id, userId: ids.admin } }))
  assert.deepEqual(await auditActions("p9"), ["premise.autoOpenBlocked"])
})

test("parallel runs open a premise once and send one reminder", async () => {
  await createPremise("p10", "110", readyCycle())
  await createPremise("p11", "111", { plannedVacateAt: isoDateToDate(day(-1)) })
  sent.length = 0
  await Promise.all([runJob(0), runJob(0), runJob(0)])
  assert.equal((await premise("p10")).status, "FREE")
  assert.deepEqual(await auditActions("p10"), ["premise.autoOpen"])
  assert.equal(sent.filter((event) => "premiseId" in event && event.premiseId === ids.p11).length, 1)
  assert.deepEqual(await auditActions("p11"), ["premise.autoOpenBlocked"])
  assert.equal((await premise("p11")).availabilityNoticeKey, `not_confirmed:${day(-1)}`)
})

test("a data change brings the reminder back for the same reason and date; the same values do not", async () => {
  // Проба из повторного ревью: аренда продлена, подтверждение отозвали и снова подтвердили ту же дату.
  process.env.UKETRO_FEATURE_NOTIFICATIONS = "true"
  try {
    await createPremise("p14", "114", readyCycle())
    await prisma.contract.create({
      data: { contractNumber: `${tag}-14`, premiseId: ids.p14, tenantId: ids.t2, startDate: new Date("2025-01-01T00:00:00Z"), monthlyRent: 1000, status: "ACTIVE" },
    })
    const reminders = () => prisma.notificationEvent.count({ where: { entityId: ids.p14, type: "premise.availabilityReminder" } })
    await runJob(0, ownNotify)
    assert.equal(await reminders(), 1)
    assert.equal((await premise("p14")).availabilityNoticeKey, `lease_extended:${day(-1)}`)

    // Те же значения ещё раз: вводные не изменились, повтора нет.
    const same = await call(routes.update, "admin", { method: "PATCH", params: { id: ids.p14 }, body: { autoPublish: true } })
    assert.equal(same.status, 200)
    await runJob(1, ownNotify)
    assert.equal(await reminders(), 1)

    const revoke = await call(routes.readiness, "officer", { method: "POST", params: { id: ids.p14 }, body: { action: "REVOKE", reason: "Проверка продления" } })
    assert.equal(revoke.status, 200)
    const confirm = await call(routes.readiness, "officer", { method: "POST", params: { id: ids.p14 }, body: { action: "CONFIRM", readyAt: day(-1) } })
    assert.equal(confirm.status, 200)
    await runJob(2, ownNotify)
    assert.equal(await reminders(), 2, "после изменения данных та же причина и дата — новое напоминание")
    await runJob(3, ownNotify)
    assert.equal(await reminders(), 2)
  } finally {
    delete process.env.UKETRO_FEATURE_NOTIFICATIONS
  }
})

test("a disabled rule keeps the reminder pending; a new date while pending is a new decision", async () => {
  process.env.UKETRO_FEATURE_NOTIFICATIONS = "true"
  try {
    await createPremise("p15", "115", { plannedVacateAt: isoDateToDate(day(-3)) })
    const ruleOff = ownNotifier({ ruleDisabled: true })
    const off = await runJob(0, ruleOff)
    assert.ok(off.pending >= 1)
    assert.ok(isPending((await premise("p15")).availabilityNoticeKey, `not_confirmed:${day(-3)}`))
    const blocked = await prisma.auditLog.findFirstOrThrow({ where: { entityId: ids.p15, action: "premise.autoOpenBlocked" } })
    assert.equal((blocked.after as Record<string, unknown>).notification, "RULE_DISABLED")
    await runJob(1, ruleOff)
    assert.deepEqual(await auditActions("p15"), ["premise.autoOpenBlocked"], "повтор отправки журнал не дублирует")

    // Пока напоминание ждёт отправки, плановую дату перенесли: решение новое, снова в журнал.
    const moved = await call(routes.update, "admin", { method: "PATCH", params: { id: ids.p15 }, body: { plannedVacateAt: day(-1) } })
    assert.equal(moved.status, 200)
    await runJob(2, ruleOff)
    assert.ok(isPending((await premise("p15")).availabilityNoticeKey, `not_confirmed:${day(-1)}`))
    assert.deepEqual(await auditActions("p15"), ["premise.autoOpenBlocked", "premise.availabilityChange", "premise.autoOpenBlocked"])

    // Правило включили: одно напоминание, по новой дате.
    await runJob(3, ownNotify)
    await runJob(4, ownNotify)
    assert.equal(await prisma.notificationEvent.count({ where: { entityId: ids.p15, type: "premise.availabilityReminder" } }), 1)
    assert.equal((await premise("p15")).availabilityNoticeKey, `not_confirmed:${day(-1)}`)
  } finally {
    delete process.env.UKETRO_FEATURE_NOTIFICATIONS
  }
})
