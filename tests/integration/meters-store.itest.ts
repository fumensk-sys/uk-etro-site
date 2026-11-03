import assert from "node:assert/strict"
import { after, before, test } from "node:test"
import { PrismaClient } from "@prisma/client"
import type { Actor } from "../../lib/api/with-auth"
import type { MetersContext } from "../../lib/billing/meters-service"

// Хранилище приборов на PostgreSQL: транзакции с журналом, блокировка прибора,
// уникальность действующего показания, Decimal без потерь, привязка фото.
const prisma = new PrismaClient()
const tag = `meters-${Date.now()}`
const ids: Record<string, string> = {}

let service: typeof import("../../lib/billing/meters-service")
let ctx: (actorId: string, role: Actor["role"]) => MetersContext

before(async () => {
  service = await import("../../lib/billing/meters-service")
  const { createPrismaMeterStore } = await import("../../lib/billing/meters-store-prisma")
  const store = createPrismaMeterStore(prisma)
  for (const [key, role] of [["admin", "ADMIN"], ["emp", "EMPLOYEE"], ["tenant", "TENANT"]] as const) {
    ids[key] = (
      await prisma.user.create({
        data: { email: `${key}-${tag}@itest.local`, password: "x", firstName: key, lastName: "Т", phone: "+70000000000", role },
      })
    ).id
  }
  ids.building = (await prisma.building.create({ data: { name: `Здание ${tag}`, address: "—", totalArea: 1, floors: 1 } })).id
  ids.premise = (
    await prisma.premise.create({
      data: { buildingId: ids.building, number: "1", floor: 1, area: 1, monthlyRent: 0, status: "OCCUPIED", tenantId: ids.tenant },
    })
  ).id
  ctx = (actorId, role) => ({
    store,
    actor: { id: actorId, role, email: "", firstName: "", lastName: "", departmentId: null, sessionId: "s" },
    today: "2026-10-06",
  })
})

after(async () => {
  const meters = await prisma.meter.findMany({ where: { buildingId: ids.building }, select: { id: true } })
  const meterIds = meters.map((meter) => meter.id)
  const readingIds = (await prisma.meterReading.findMany({ where: { meterId: { in: meterIds } }, select: { id: true } })).map((row) => row.id)
  const eventIds = (await prisma.meterEvent.findMany({ where: { meterId: { in: meterIds } }, select: { id: true } })).map((row) => row.id)
  await prisma.auditLog.deleteMany({ where: { entityId: { in: [...meterIds, ...readingIds, ...eventIds] } } })
  await prisma.storedFile.deleteMany({ where: { uploadedById: ids.emp } })
  // Версии показаний ссылаются друг на друга (Restrict): сначала новые.
  await prisma.meterReading.deleteMany({ where: { meterId: { in: meterIds }, previousId: { not: null } } })
  await prisma.meterReading.deleteMany({ where: { meterId: { in: meterIds } } })
  await prisma.meterEvent.deleteMany({ where: { meterId: { in: meterIds } } })
  await prisma.meter.deleteMany({ where: { id: { in: meterIds } } })
  await prisma.premise.deleteMany({ where: { buildingId: ids.building } })
  await prisma.building.deleteMany({ where: { id: ids.building } })
  await prisma.user.deleteMany({ where: { id: { in: [ids.admin, ids.emp, ids.tenant] } } })
  await prisma.$disconnect()
})

test("meter, readings, correction and replacement persist with audit in the same transaction", async () => {
  const admin = ctx(ids.admin, "ADMIN")
  const meter = await service.createMeter(admin, {
    serialNumber: `E-${tag}`,
    resource: "ELECTRICITY",
    buildingId: ids.building,
    premiseId: ids.premise,
    installedAt: "2026-01-15",
    initialValue: "1200.1234",
    coefficient: "40",
  })
  assert.equal(meter.initialValue, "1200.1234")
  assert.equal(meter.coefficient, "40")
  assert.equal(meter.installedAt, "2026-01-15")

  const photo = await prisma.storedFile.create({
    data: {
      ownerKind: "MeterReading", originalName: "m.jpg", mime: "image/jpeg", size: 3, sha256: tag,
      storageKey: `stored/${tag}.jpg`, uploadedById: ids.emp,
    },
  })
  const august = await service.submitReading(ctx(ids.emp, "EMPLOYEE"), meter.id, {
    period: "2026-08", readAt: "2026-08-31", value: "1250.5", photoFileId: photo.id,
  })
  assert.equal((await prisma.storedFile.findUniqueOrThrow({ where: { id: photo.id } })).ownerId, august.id)
  await service.reviewReading(admin, meter.id, august.id, { action: "CONFIRM" })

  // Два одновременных показания за один период: блокировка прибора пропускает одно.
  const attempts = await Promise.allSettled(
    ["1263.25", "1263.30"].map((value) =>
      service.submitReading(admin, meter.id, { period: "2026-09", readAt: "2026-09-30", value }),
    ),
  )
  assert.deepEqual(attempts.map((attempt) => attempt.status).sort(), ["fulfilled", "rejected"])
  const refused = attempts.find((attempt) => attempt.status === "rejected") as PromiseRejectedResult
  assert.equal(refused.reason.code, "DUPLICATE_PERIOD")
  const september = (attempts.find((attempt) => attempt.status === "fulfilled") as PromiseFulfilledResult<{ id: string }>).value

  const corrected = await service.reviewReading(admin, meter.id, september.id, {
    action: "CORRECT", value: "1263.2575", reason: "Уточнено по фото",
  })
  assert.equal(corrected.version, 2)
  const versions = await prisma.meterReading.findMany({ where: { meterId: meter.id, period: "2026-09" }, orderBy: { version: "asc" } })
  assert.deepEqual(versions.map((row) => [row.version, row.activeKey !== null]), [[1, false], [2, true]])
  await service.reviewReading(admin, meter.id, corrected.id, { action: "CONFIRM" })

  const consumption = await service.meterConsumption(admin, meter.id, "2026-09")
  assert.ok(consumption.result.ok)
  if (consumption.result.ok) assert.equal(consumption.result.consumption, "510.3")

  const event = await service.createMeterEvent(admin, meter.id, {
    kind: "REPLACEMENT", occurredAt: "2026-10-02", finalValue: "1270", initialValue: "0", newSerial: `E2-${tag}`, coefficientAfter: "60",
  })
  assert.equal(event.meter.coefficient, "60")
  assert.equal(event.event.coefficientBefore, "40")

  const actions = (await prisma.auditLog.findMany({ where: { entityId: { in: [meter.id, august.id, september.id, corrected.id, event.event.id] } }, orderBy: { createdAt: "asc" } })).map((row) => row.action)
  assert.deepEqual(actions, [
    "meter.create",
    "meterReading.submit",
    "meterReading.confirm",
    "meterReading.submit",
    "meterReading.correct",
    "meterReading.confirm",
    "meterEvent.create",
  ])
})

test("tenant access goes through the premise binding", async () => {
  const tenant = ctx(ids.tenant, "TENANT")
  const list = await service.listMeters(tenant, {}, { skip: 0, take: 20 })
  assert.equal(list.total, 1)
  const premise = await service.premiseMeters(tenant, ids.premise)
  assert.equal(premise.meters.length, 1)
})
