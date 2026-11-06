import assert from "node:assert/strict"
import { after, before, test } from "node:test"
import { PrismaClient } from "@prisma/client"
import type { Actor } from "../../lib/api/with-auth"
import type { MetersContext } from "../../lib/billing/meters-service"
import type { DomainEvent } from "../../lib/notifications"

// Напоминание о передаче показаний (ТЗ 3.5.5) на PostgreSQL: получатели — ответственные за
// приборы и арендаторы своих приборов, по которым за прошедший месяц ещё нет показания;
// окно с 1-го по 10-е число; одно напоминание на период.
const prisma = new PrismaClient()
const tag = `reminder-${Date.now()}`
const ids: Record<string, string> = {}
const actors: Record<string, Actor> = {}
// Год далеко впереди: ключ события периода (одно на всю систему) не совпадёт с данными
// других тестов и стендов на общей базе, before() удаляет только остатки этого теста.
const PERIOD = "2091-11"
const KEY = `meters.readingPeriodStarted:${PERIOD}:0`
/** 3 декабря 2091, полдень по Новосибирску. */
const NOW = new Date("2091-12-03T05:00:00Z")

let jobs: typeof import("../../lib/billing/jobs")
let adminCtx: MetersContext

before(async () => {
  jobs = await import("../../lib/billing/jobs")
  const meters = await import("../../lib/billing/meters-service")
  const { createPrismaMeterStore } = await import("../../lib/billing/meters-store-prisma")
  for (const [key, role] of [
    ["admin", "ADMIN"],
    ["emp", "EMPLOYEE"],
    ["emp2", "EMPLOYEE"],
    ["emp3", "EMPLOYEE"],
    ["t1", "TENANT"],
    ["t2", "TENANT"],
    ["t3", "TENANT"],
  ] as const) {
    const user = await prisma.user.create({
      data: { email: `${key}-${tag}@itest.local`, password: "x", firstName: key, lastName: "Т", phone: "+70000000000", role },
    })
    ids[key] = user.id
    actors[key] = { id: user.id, role, email: user.email, firstName: key, lastName: "Т", departmentId: null, sessionId: "s" }
  }
  adminCtx = { store: createPrismaMeterStore(prisma), actor: actors.admin, today: "2091-12-03" }
  ids.building = (await prisma.building.create({ data: { name: `Здание ${tag}`, address: "—", totalArea: 1, floors: 1 } })).id
  const premise = async (number: string, data: Record<string, unknown> = {}) =>
    (await prisma.premise.create({ data: { buildingId: ids.building, number, floor: 1, area: 1, monthlyRent: 0, status: "OCCUPIED", ...data } })).id
  ids.q1 = await premise("1", { tenantId: ids.t1 })
  ids.q2 = await premise("2")
  ids.q3 = await premise("3", { tenantId: ids.t3 })
  await prisma.contract.create({
    data: { contractNumber: `${tag}-2`, premiseId: ids.q2, tenantId: ids.t2, startDate: new Date("2091-01-01T00:00:00Z"), monthlyRent: 1, status: "ACTIVE" },
  })
  const meter = async (serial: string, input: Record<string, unknown>) =>
    (
      await meters.createMeter(adminCtx, {
        serialNumber: `${serial}-${tag}`,
        buildingId: ids.building,
        resource: "COLD_WATER",
        initialValue: "0",
        installedAt: "2091-01-15",
        ...input,
      } as never)
    ).id
  // M1 (q1, t1, ответственный emp) — показание за ноябрь подтверждено: напоминать не нужно.
  ids.M1 = await meter("M1", { premiseId: ids.q1, responsibleId: ids.emp })
  const reading = await meters.submitReading(adminCtx, ids.M1, { period: PERIOD, readAt: "2091-11-30", value: "10" })
  await meters.reviewReading(adminCtx, ids.M1, reading.id, { action: "CONFIRM" })
  // M2 (q2, арендатор по договору t2) — показание возвращено на исправление: напомнить.
  ids.M2 = await meter("M2", { premiseId: ids.q2 })
  const returned = await meters.submitReading(adminCtx, ids.M2, { period: PERIOD, readAt: "2091-11-30", value: "5" })
  await meters.reviewReading(adminCtx, ids.M2, returned.id, { action: "RETURN", reason: "Нечитаемое фото" })
  // M3 — общий прибор, снимает ответственный emp2; арендаторы общих приборов не получают.
  ids.M3 = await meter("M3", { isShared: true, responsibleId: ids.emp2 })
  // M4 (q3, t3, ответственный emp3) — выведен из учёта; M5 установлен после периода.
  ids.M4 = await meter("M4", { premiseId: ids.q3, responsibleId: ids.emp3 })
  await prisma.meter.update({ where: { id: ids.M4 }, data: { isArchived: true } })
  ids.M5 = await meter("M5", { premiseId: ids.q3, installedAt: "2091-12-01" })
  await prisma.notificationEvent.deleteMany({ where: { idempotencyKey: KEY } })
})

after(async () => {
  const meterIds = ["M1", "M2", "M3", "M4", "M5"].map((key) => ids[key])
  const event = await prisma.notificationEvent.findUnique({ where: { idempotencyKey: KEY }, select: { id: true } })
  if (event) {
    await prisma.notification.deleteMany({ where: { eventId: event.id } })
    await prisma.notificationEvent.delete({ where: { id: event.id } })
  }
  const readings = await prisma.meterReading.findMany({ where: { meterId: { in: meterIds } }, select: { id: true } })
  await prisma.auditLog.deleteMany({ where: { entityId: { in: [...meterIds, ...readings.map((row) => row.id)] } } })
  await prisma.meterReading.deleteMany({ where: { meterId: { in: meterIds }, previousId: { not: null } } })
  await prisma.meterReading.deleteMany({ where: { meterId: { in: meterIds } } })
  await prisma.meter.deleteMany({ where: { id: { in: meterIds } } })
  await prisma.contract.deleteMany({ where: { contractNumber: `${tag}-2` } })
  await prisma.premise.deleteMany({ where: { buildingId: ids.building } })
  await prisma.building.deleteMany({ where: { id: ids.building } })
  await prisma.user.deleteMany({ where: { id: { in: Object.keys(actors).map((key) => ids[key]) } } })
  await prisma.$disconnect()
})

test("recipients: who still has to submit last month's readings", async () => {
  const recipients = new Set(await jobs.readingRecipients(PERIOD, prisma))
  for (const key of ["t2", "emp2"]) assert.ok(recipients.has(ids[key]), `${key} получает напоминание`)
  for (const key of ["t1", "emp", "emp3", "t3", "admin"]) assert.equal(recipients.has(ids[key]), false, `${key} не получает`)
})

test("reminder: once per period inside the 1st–10th window, nothing when the flag is off", async () => {
  const sent: DomainEvent[] = []
  const deps = { db: prisma, enabled: () => true, notify: async (event: DomainEvent) => void sent.push(event) }
  assert.deepEqual(await jobs.runReadingPeriodReminder(NOW, { ...deps, enabled: () => false }), {
    skipped: true,
    period: null,
    recipients: 0,
    events: 0,
  })
  assert.equal((await jobs.runReadingPeriodReminder(new Date("2091-12-11T05:00:00Z"), deps)).events, 0, "после 10-го окна нет")
  assert.equal(sent.length, 0)

  const result = await jobs.runReadingPeriodReminder(NOW, deps)
  assert.equal(result.period, PERIOD)
  assert.equal(result.events, 1)
  const [event] = sent
  assert.equal(event.type, "meters.readingPeriodStarted")
  assert.ok(event.type === "meters.readingPeriodStarted" && event.recipientIds.includes(ids.t2))
  assert.equal(event.idempotencyKey, KEY)
  assert.equal(event.type === "meters.readingPeriodStarted" && event.endsAt instanceof Date ? event.endsAt.toISOString() : null, "2091-12-10T00:00:00.000Z")

  // Настоящая отправка: повторный запуск в окне не создаёт второе событие.
  process.env.UKETRO_FEATURE_NOTIFICATIONS = "true"
  try {
    await jobs.runReadingPeriodReminder(NOW, { db: prisma, enabled: () => true })
    await jobs.runReadingPeriodReminder(new Date("2091-12-04T05:00:00Z"), { db: prisma, enabled: () => true })
  } finally {
    delete process.env.UKETRO_FEATURE_NOTIFICATIONS
  }
  const stored = await prisma.notificationEvent.findMany({ where: { idempotencyKey: KEY }, select: { id: true } })
  assert.equal(stored.length, 1)
  assert.ok(await prisma.notification.findFirst({ where: { eventId: stored[0].id, userId: ids.t2 } }), "в ленте арендатора")
  assert.equal(await prisma.notification.count({ where: { eventId: stored[0].id, userId: ids.t1 } }), 0)
})
