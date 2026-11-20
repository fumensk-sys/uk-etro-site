import assert from "node:assert/strict"
import { after, before, test } from "node:test"
import { PrismaClient } from "@prisma/client"
import * as XLSX from "xlsx"
import type { Actor } from "../../lib/api/with-auth"
import type { MetersContext } from "../../lib/billing/meters-service"

// Сценарий 7 на PostgreSQL через HTTP-обработчики: тарифы с версиями, расчёт здания по
// контрольному примеру, подтверждение, новая версия после исправления тарифа, причины
// вместо нуля, параллельные расчёты и выгрузки XLSX/CSV.
const prisma = new PrismaClient()
const tag = `charges-${Date.now()}`
const ids: Record<string, string> = {}
const ENV = { UKETRO_FEATURE_METERS: "true" }

let routes: ReturnType<typeof import("../../lib/billing/charges-routes").createChargeRoutes>
let meters: typeof import("../../lib/billing/meters-service")
let adminCtx: MetersContext
const actors: Record<string, Actor> = {}

type Handler = (request: Request, context: { params: Promise<Record<string, string>> }) => Promise<Response>

async function raw(handler: unknown, actor: string, options: { method?: string; body?: unknown; params?: Record<string, string>; query?: string } = {}) {
  const request = new Request(`https://uketro.test/api${options.query ?? ""}`, {
    method: options.method ?? (options.body === undefined ? "GET" : "POST"),
    headers: { "x-test-actor": actor, "content-type": "application/json" },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  })
  return (handler as Handler)(request, { params: Promise.resolve(options.params ?? {}) })
}

async function call(handler: unknown, actor: string, options: Parameters<typeof raw>[2] = {}) {
  const response = await raw(handler, actor, options)
  return { status: response.status, body: (await response.json()) as Record<string, any> }
}

async function confirmed(meterId: string, input: { period?: string | null; readAt: string; value: string; kind?: "REGULAR" | "BOUNDARY" }) {
  const reading = await meters.submitReading(adminCtx, meterId, input)
  await meters.reviewReading(adminCtx, meterId, reading.id, { action: "CONFIRM" })
  return reading.id
}

before(async () => {
  const { createChargeRoutes } = await import("../../lib/billing/charges-routes")
  meters = await import("../../lib/billing/meters-service")
  const { createPrismaMeterStore } = await import("../../lib/billing/meters-store-prisma")
  for (const [key, role] of [["admin", "ADMIN"], ["officer", "CONTRACT_OFFICER"], ["emp", "EMPLOYEE"]] as const) {
    const user = await prisma.user.create({
      data: { email: `${key}-${tag}@itest.local`, password: "x", firstName: key, lastName: "Т", phone: "+70000000000", role },
    })
    ids[key] = user.id
    actors[key] = { id: user.id, role, email: user.email, firstName: key, lastName: "Т", departmentId: null, sessionId: "s" }
  }
  routes = createChargeRoutes({ env: ENV, client: prisma, loadActor: async (request) => actors[request.headers.get("x-test-actor") ?? ""] ?? null })
  adminCtx = { store: createPrismaMeterStore(prisma), actor: actors.admin, today: "2026-10-06" }

  ids.building = (await prisma.building.create({ data: { name: `Здание ${tag}`, address: "—", totalArea: 1, floors: 1 } })).id
  for (const number of ["101", "102"]) {
    ids[`p${number}`] = (
      await prisma.premise.create({ data: { buildingId: ids.building, number, floor: 1, area: 1, monthlyRent: 0, status: "OCCUPIED" } })
    ).id
  }
  const meter = (serial: string, input: Record<string, unknown>) =>
    meters.createMeter(adminCtx, { serialNumber: `${serial}-${tag}`, buildingId: ids.building, initialValue: "0", ...input } as never)

  ids.A = (await meter("A", { resource: "ELECTRICITY", premiseId: ids.p101, installedAt: "2025-03-01", coefficient: "40" })).id
  ids.B = (await meter("B", { resource: "COLD_WATER", premiseId: ids.p102, installedAt: "2024-05-20" })).id
  ids.C = (await meter("C", { resource: "HEATING", isShared: true, installedAt: "2023-10-01" })).id
  await meters.setMeterShares(adminCtx, ids.C, {
    shares: [
      { premiseId: ids.p101, percent: "60" },
      { premiseId: ids.p102, percent: "40" },
    ],
  })

  await confirmed(ids.A, { period: "2026-08", readAt: "2026-08-31", value: "1250.50" })
  await confirmed(ids.A, { kind: "BOUNDARY", readAt: "2026-09-15", value: "1257.00" })
  await confirmed(ids.A, { period: "2026-09", readAt: "2026-09-30", value: "1263.25" })
  await confirmed(ids.B, { period: "2026-08", readAt: "2026-08-31", value: "980.000" })
  await meters.createMeterEvent(adminCtx, ids.B, { kind: "REPLACEMENT", occurredAt: "2026-09-12", finalValue: "1003.5", initialValue: "0" })
  await confirmed(ids.B, { period: "2026-09", readAt: "2026-09-30", value: "21.25" })
  await confirmed(ids.C, { period: "2026-08", readAt: "2026-08-31", value: "120.125" })
  await confirmed(ids.C, { period: "2026-09", readAt: "2026-09-30", value: "128.457" })
})

after(async () => {
  const meterRows = await prisma.meter.findMany({ where: { buildingId: ids.building }, select: { id: true } })
  const meterIds = meterRows.map((row) => row.id)
  const readingIds = (await prisma.meterReading.findMany({ where: { meterId: { in: meterIds } }, select: { id: true } })).map((row) => row.id)
  const eventIds = (await prisma.meterEvent.findMany({ where: { meterId: { in: meterIds } }, select: { id: true } })).map((row) => row.id)
  const runIds = (await prisma.chargeRun.findMany({ where: { buildingId: ids.building }, select: { id: true } })).map((row) => row.id)
  const tariffIds = (await prisma.tariff.findMany({ where: { buildingId: ids.building }, select: { id: true } })).map((row) => row.id)
  await prisma.auditLog.deleteMany({ where: { entityId: { in: [...meterIds, ...readingIds, ...eventIds, ...runIds, ...tariffIds] } } })
  await prisma.chargeRun.deleteMany({ where: { id: { in: runIds } } })
  // Версии ссылаются друг на друга (Restrict): сначала новые.
  await prisma.tariff.deleteMany({ where: { id: { in: tariffIds }, previousId: { not: null } } })
  await prisma.tariff.deleteMany({ where: { id: { in: tariffIds } } })
  await prisma.meterReading.deleteMany({ where: { meterId: { in: meterIds }, previousId: { not: null } } })
  await prisma.meterReading.deleteMany({ where: { meterId: { in: meterIds } } })
  await prisma.meterEvent.deleteMany({ where: { meterId: { in: meterIds } } })
  await prisma.meterShare.deleteMany({ where: { meterId: { in: meterIds } } })
  await prisma.meter.deleteMany({ where: { id: { in: meterIds } } })
  await prisma.premise.deleteMany({ where: { buildingId: ids.building } })
  await prisma.building.deleteMany({ where: { id: ids.building } })
  await prisma.user.deleteMany({ where: { id: { in: [ids.admin, ids.officer, ids.emp] } } })
  await prisma.$disconnect()
})

test("scenario 7: tariffs, control example, confirmation, new version after a tariff correction, exports", async () => {
  const tariff = (body: Record<string, unknown>) => call(routes.createTariff, "admin", { body: { buildingId: ids.building, ...body } })

  // Исполнитель денежных данных не видит; создаёт тарифы только администратор.
  assert.equal((await call(routes.listTariffs, "emp")).status, 404)
  assert.equal((await call(routes.createTariff, "officer", { body: { name: "x", resource: "GAS", price: "1", validFrom: "2026-01-01" } })).status, 404)

  const power1 = await tariff({ name: "Электроэнергия", resource: "ELECTRICITY", price: "6.12", validFrom: "2026-07-01", validTo: "2026-09-14" })
  assert.equal(power1.status, 201, JSON.stringify(power1.body))
  assert.equal(power1.body.tariff.unit, "кВт·ч")
  assert.equal(power1.body.tariff.price, "6.12")
  const overlap = await tariff({ name: "Электроэнергия", resource: "ELECTRICITY", price: "6.48", validFrom: "2026-09-01" })
  assert.equal(overlap.status, 409)
  assert.equal(overlap.body.code, "TARIFF_OVERLAP")
  assert.equal((await tariff({ name: "Электроэнергия", resource: "ELECTRICITY", price: "6.48", validFrom: "2026-09-15" })).status, 201)
  const water = await tariff({ name: "ХВС", resource: "COLD_WATER", price: "45.67", validFrom: "2026-01-01" })
  assert.equal(water.status, 201)
  assert.equal((await tariff({ name: "Отопление", resource: "HEATING", price: "2345.67", validFrom: "2026-01-01" })).status, 201)
  const listed = await call(routes.listTariffs, "officer", { query: `?buildingId=${ids.building}` })
  assert.equal(listed.status, 200)
  assert.equal(listed.body.items.filter((item: { building: { id: string } | null }) => item.building?.id === ids.building).length, 4)

  // Расчёт v1 по контрольному примеру.
  const first = await call(routes.createRun, "admin", { body: { period: "2026-09", buildingId: ids.building } })
  assert.equal(first.status, 201, JSON.stringify(first.body))
  assert.equal(first.body.run.version, 1)
  assert.equal(first.body.run.status, "DRAFT")
  assert.equal(first.body.run.totalAmount, "24799.05")
  assert.equal(first.body.run.issuesCount, 0)
  assert.deepEqual(first.body.run.rules, { tariffSplit: "BOUNDARY_ONLY", missingPeriod: "CARRY_OVER", priceBasis: "GROSS" })
  const v1 = first.body.run.id as string

  const card = await call(routes.getRun, "officer", { params: { id: v1 } })
  assert.equal(card.status, 200)
  const byPremise = new Map<string, number>()
  for (const line of card.body.lines as { premise: { number: string } | null; amount: string }[]) {
    const key = line.premise?.number ?? "—"
    byPremise.set(key, Math.round((byPremise.get(key) ?? 0) + Number(line.amount) * 100))
  }
  assert.equal(byPremise.get("101"), 1493767)
  assert.equal(byPremise.get("102"), 986138)
  const waterLine = card.body.lines.find((line: { meter: { id: string } }) => line.meter.id === ids.B)
  assert.equal(waterLine.details.tariffs[0].tariffId, water.body.tariff.id)

  // Подтверждает уполномоченный (администратор); повторно подтвердить нельзя.
  assert.equal((await call(routes.runAction, "officer", { method: "PATCH", params: { id: v1 }, body: { action: "CONFIRM" } })).status, 404)
  const confirm1 = await call(routes.runAction, "admin", { method: "PATCH", params: { id: v1 }, body: { action: "CONFIRM" } })
  assert.equal(confirm1.status, 200)
  assert.equal(confirm1.body.run.status, "CONFIRMED")

  // Исправление тарифа — новая версия тарифа и новый расчёт; v1 хранит прежнюю версию.
  const corrected = await call(routes.correctTariff, "admin", {
    method: "PATCH",
    params: { id: water.body.tariff.id },
    body: { reason: "Тариф с 01.01 по постановлению", price: "50" },
  })
  assert.equal(corrected.status, 201, JSON.stringify(corrected.body))
  assert.equal(corrected.body.tariff.version, 2)
  assert.equal(corrected.body.tariff.previousId, water.body.tariff.id)
  const stale = await call(routes.correctTariff, "admin", { method: "PATCH", params: { id: water.body.tariff.id }, body: { reason: "Ещё раз", price: "51" } })
  assert.equal(stale.body.code, "TARIFF_SUPERSEDED")

  const second = await call(routes.createRun, "admin", { body: { period: "2026-09", buildingId: ids.building, note: "После исправления тарифа ХВС" } })
  assert.equal(second.body.run.version, 2)
  assert.equal(second.body.run.totalAmount, "24992.82")
  const v2 = second.body.run.id as string
  const v2Card = await call(routes.getRun, "admin", { params: { id: v2 } })
  const v2Water = v2Card.body.lines.find((line: { meter: { id: string } }) => line.meter.id === ids.B)
  assert.equal(v2Water.amount, "2237.50")
  assert.equal(v2Water.details.tariffs[0].tariffId, corrected.body.tariff.id)
  const v1Again = await call(routes.getRun, "admin", { params: { id: v1 } })
  assert.equal(v1Again.body.run.status, "CONFIRMED")
  assert.equal(v1Again.body.lines.find((line: { meter: { id: string } }) => line.meter.id === ids.B).amount, "2043.73")

  assert.equal((await call(routes.runAction, "admin", { method: "PATCH", params: { id: v2 }, body: { action: "CONFIRM" } })).body.run.status, "CONFIRMED")
  assert.equal((await call(routes.getRun, "admin", { params: { id: v1 } })).body.run.status, "SUPERSEDED")
  const again = await call(routes.runAction, "admin", { method: "PATCH", params: { id: v1 }, body: { action: "CONFIRM" } })
  assert.equal(again.status, 409)
  assert.equal(again.body.code, "INVALID_STATUS")

  // Выгрузка начислений: CSV для Excel и XLSX с итогом.
  const csv = await raw(routes.exportRun, "officer", { params: { id: v2 }, query: "?format=csv" })
  assert.equal(csv.status, 200)
  assert.match(csv.headers.get("Content-Disposition") ?? "", /nachisleniya-2026-09-v2\.csv/)
  const text = await csv.text()
  assert.match(text, /Итого(;)+24992,82/)
  assert.match(text, /2237,5/)
  const xlsx = await raw(routes.exportRun, "admin", { params: { id: v2 } })
  assert.equal(xlsx.status, 200)
  const book = XLSX.read(new Uint8Array(await xlsx.arrayBuffer()), { type: "array" })
  const rows = XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[book.SheetNames[0]], { header: 1, defval: null })
  assert.equal(rows.length, 1 + 4 + 1)
  assert.equal(rows.at(-1)?.[0], "Итого")
  assert.equal(rows.at(-1)?.[15], 24992.82)
  assert.equal((await raw(routes.exportRun, "emp", { params: { id: v2 } })).status, 404)

  // Выгрузка показаний за период: все версии с основаниями.
  const readings = await raw(routes.exportReadings, "admin", { query: `?period=2026-09&buildingId=${ids.building}&format=csv` })
  assert.equal(readings.status, 200)
  const readingsText = await readings.text()
  assert.match(readingsText, new RegExp(`A-${tag}`))
  assert.match(readingsText, /на смену тарифа/)

  const actions = (
    await prisma.auditLog.findMany({ where: { entityId: { in: [v1, v2, water.body.tariff.id, corrected.body.tariff.id] } }, orderBy: { createdAt: "asc" } })
  ).map((row) => row.action)
  assert.deepEqual(actions, ["tariff.create", "chargeRun.create", "chargeRun.confirm", "tariff.correct", "chargeRun.create", "chargeRun.confirm"])
})

test("missing data blocks confirmation unless accepted; parallel runs get distinct versions", async () => {
  // Новый прибор без показания за сентябрь: причина вместо нуля.
  const gap = await meters.createMeter(adminCtx, {
    serialNumber: `D-${tag}`,
    resource: "COLD_WATER",
    buildingId: ids.building,
    premiseId: ids.p101,
    installedAt: "2026-08-01",
    initialValue: "0",
  })
  const run = await call(routes.createRun, "admin", { body: { period: "2026-09", buildingId: ids.building } })
  assert.equal(run.status, 201)
  assert.equal(run.body.run.issuesCount, 1)
  const card = await call(routes.getRun, "admin", { params: { id: run.body.run.id } })
  const issue = card.body.lines.find((line: { meter: { id: string } }) => line.meter.id === gap.id)
  assert.equal(issue.status, "ISSUE")
  assert.equal(issue.issueCode, "NO_READING")
  assert.equal(issue.amount, null)

  const blocked = await call(routes.runAction, "admin", { method: "PATCH", params: { id: run.body.run.id }, body: { action: "CONFIRM" } })
  assert.equal(blocked.status, 409)
  assert.equal(blocked.body.code, "RUN_HAS_ISSUES")

  // Два расчёта одновременно: блокировка здания и периода даёт разные версии, черновик — один.
  const [left, right] = await Promise.all([
    call(routes.createRun, "admin", { body: { period: "2026-09", buildingId: ids.building } }),
    call(routes.createRun, "admin", { body: { period: "2026-09", buildingId: ids.building } }),
  ])
  assert.deepEqual([left.status, right.status], [201, 201])
  assert.notEqual(left.body.run.version, right.body.run.version)
  const drafts = await prisma.chargeRun.findMany({ where: { buildingId: ids.building, period: "2026-09", status: "DRAFT" } })
  assert.equal(drafts.length, 1)
  assert.equal(drafts[0].version, Math.max(left.body.run.version, right.body.run.version))

  const accepted = await call(routes.runAction, "admin", { method: "PATCH", params: { id: drafts[0].id }, body: { action: "CONFIRM", acceptIssues: true } })
  assert.equal(accepted.status, 200)
  const statuses = await prisma.chargeRun.groupBy({ by: ["status"], where: { buildingId: ids.building, period: "2026-09" }, _count: true })
  assert.deepEqual(Object.fromEntries(statuses.map((row) => [row.status, row._count])), { CONFIRMED: 1, SUPERSEDED: 4 })

  const list = await call(routes.listRuns, "officer", { query: `?buildingId=${ids.building}&period=2026-09` })
  assert.equal(list.body.total, 5)
})

test("tariff change: the previous tariff closes the day before in the same transaction as the new one", async () => {
  const gas = (body: Record<string, unknown>) =>
    call(routes.createTariff, "admin", { body: { buildingId: ids.building, resource: "GAS", name: "Газ", ...body } })
  const day = (value: Date | null) => (value ? value.toISOString().slice(0, 10) : null)
  const old = await gas({ price: "7.10", validFrom: "2026-01-01" })
  assert.equal(old.status, 201)

  // Ошибка в новом тарифе — откат всей смены: прежний тариф остаётся открытым.
  const broken = await gas({ price: "-1", validFrom: "2026-11-01", replaceTariffId: old.body.tariff.id })
  assert.deepEqual([broken.status, broken.body.code], [400, "INVALID_PRICE"])
  const untouched = await prisma.tariff.findUniqueOrThrow({ where: { id: old.body.tariff.id } })
  assert.deepEqual([untouched.isCurrent, untouched.validTo], [true, null])
  const early = await gas({ price: "7.50", validFrom: "2026-01-01", replaceTariffId: old.body.tariff.id })
  assert.deepEqual([early.status, early.body.code], [409, "TARIFF_REPLACE_DATE"])

  const next = await gas({ price: "7.50", validFrom: "2026-11-01", replaceTariffId: old.body.tariff.id })
  assert.equal(next.status, 201)
  const current = await prisma.tariff.findMany({
    where: { buildingId: ids.building, resource: "GAS", isCurrent: true },
    orderBy: { validFrom: "asc" },
  })
  assert.deepEqual(
    current.map((row) => [day(row.validFrom), day(row.validTo), row.version, row.previousId]),
    [
      ["2026-01-01", "2026-10-31", 2, old.body.tariff.id],
      ["2026-11-01", null, 1, null],
    ],
  )
  const log = await prisma.auditLog.findFirstOrThrow({ where: { entityId: current[0].id, action: "tariff.correct" } })
  assert.equal(log.reason, "Смена тарифа с 01.11.2026")

  // Заменить можно только действующую версию того же ресурса и здания, действующую на дату нового.
  const superseded = await gas({ price: "8.00", validFrom: "2027-01-01", replaceTariffId: old.body.tariff.id })
  assert.deepEqual([superseded.status, superseded.body.code], [409, "TARIFF_SUPERSEDED"])
  const closed = await gas({ price: "8.00", validFrom: "2027-03-01", replaceTariffId: current[0].id })
  assert.deepEqual([closed.status, closed.body.code], [409, "TARIFF_REPLACE_CLOSED"], "закрытый тариф замена не продлевает")
  const otherScope = await call(routes.createTariff, "admin", {
    body: { buildingId: null, resource: "GAS", name: "Газ", price: "8.00", validFrom: "2027-01-01", replaceTariffId: current[1].id },
  })
  assert.deepEqual([otherScope.status, otherScope.body.code], [409, "TARIFF_SCOPE_MISMATCH"])
  const after = await prisma.tariff.findMany({
    where: { buildingId: ids.building, resource: "GAS", isCurrent: true },
    orderBy: { validFrom: "asc" },
  })
  assert.deepEqual(
    after.map((row) => [row.id, day(row.validTo)]),
    current.map((row) => [row.id, day(row.validTo)]),
    "отказы не меняют тарифы",
  )
  assert.equal(await prisma.tariff.count({ where: { buildingId: null, resource: "GAS", name: "Газ", validFrom: new Date("2027-01-01") } }), 0)
})
