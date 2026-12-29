import assert from "node:assert/strict"
import test from "node:test"
import { Prisma, type PrismaClient } from "@prisma/client"
import * as XLSX from "xlsx"
import { ApiError } from "../lib/api/errors"
import type { Actor } from "../lib/api/with-auth"
import type { CalcEvent, CalcReading } from "../lib/billing/calc"
import { buildChargeLines, summarizeLines, type RunMeter } from "../lib/billing/charge-run"
import { confirmChargeRun, createChargeRun } from "../lib/billing/charges-service"
import { numberCell, toCsv, toXlsx, exportResponse, type ExportTable } from "../lib/billing/export"
import { checkTariff, selectTariffs, type CurrentTariff } from "../lib/billing/tariffs"
import { DEFAULT_BILLING_RULES } from "../lib/billing/calc"

function current(id: string, overrides: Partial<CurrentTariff> = {}): CurrentTariff {
  return {
    id,
    version: 1,
    name: `Тариф ${id}`,
    resource: "COLD_WATER",
    buildingId: null,
    unit: "м³",
    price: "45.67",
    validFrom: "2026-01-01",
    validTo: null,
    ...overrides,
  }
}

const SCOPE = { resource: "COLD_WATER", buildingId: null }

test("tariff price: non-negative, at most 4 decimals, sane size", () => {
  assert.equal(checkTariff({ price: "45.6789", validFrom: "2026-01-01", validTo: null }, SCOPE, []).ok, true)
  for (const price of ["-1", "1.23456", "abc", "", "12345678901"]) {
    const result = checkTariff({ price, validFrom: "2026-01-01", validTo: null }, SCOPE, [])
    assert.equal(result.ok ? "ok" : result.code, "INVALID_PRICE", price)
  }
})

test("tariff dates: ISO format and end not before start", () => {
  const check = (validFrom: string, validTo: string | null) => {
    const result = checkTariff({ price: "1", validFrom, validTo }, SCOPE, [])
    return result.ok ? "ok" : result.code
  }
  assert.equal(check("01.09.2026", null), "INVALID_DATE")
  assert.equal(check("2026-09-01", "2026-13-01"), "INVALID_DATE")
  assert.equal(check("2026-09-15", "2026-09-14"), "INVALID_DATE")
  assert.equal(check("2026-09-15", "2026-09-15"), "ok")
})

test("tariff ranges of one scope must not overlap; other scopes and the replaced version do not count", () => {
  const open = current("t1", { validFrom: "2026-01-01", validTo: null })
  const clash = checkTariff({ price: "50", validFrom: "2026-09-15", validTo: null }, SCOPE, [open])
  assert.equal(clash.ok, false)
  if (!clash.ok) {
    assert.equal(clash.code, "TARIFF_OVERLAP")
    assert.match(clash.message, /Тариф t1/)
    assert.deepEqual(clash.details, { tariffId: "t1" })
  }
  const closed = current("t1", { validFrom: "2026-01-01", validTo: "2026-09-14" })
  assert.equal(checkTariff({ price: "50", validFrom: "2026-09-15", validTo: null }, SCOPE, [closed]).ok, true)
  assert.equal(checkTariff({ price: "50", validFrom: "2026-09-14", validTo: null }, SCOPE, [closed]).ok, false)
  // Тот же ресурс в другом здании и другой ресурс — другие области.
  assert.equal(checkTariff({ price: "50", validFrom: "2026-09-15", validTo: null }, { resource: "COLD_WATER", buildingId: "b1" }, [open]).ok, true)
  assert.equal(checkTariff({ price: "50", validFrom: "2026-09-15", validTo: null }, { resource: "HOT_WATER", buildingId: null }, [open]).ok, true)
  // Исправление версии не конфликтует с самой собой.
  assert.equal(checkTariff({ price: "50", validFrom: "2026-01-01", validTo: null }, SCOPE, [open], "t1").ok, true)
})

test("building tariffs of a resource replace the common ones", () => {
  const tariffs = [
    current("common-water"),
    current("common-heat", { resource: "HEATING", unit: "Гкал", price: "9999" }),
    current("b1-heat", { resource: "HEATING", unit: "Гкал", buildingId: "b1", price: "2345.67" }),
    current("b2-heat", { resource: "HEATING", unit: "Гкал", buildingId: "b2", price: "1" }),
  ]
  assert.deepEqual(selectTariffs(tariffs, "HEATING", "b1").map((tariff) => tariff.id), ["b1-heat"])
  assert.deepEqual(selectTariffs(tariffs, "HEATING", "b3").map((tariff) => tariff.id), ["common-heat"])
  assert.deepEqual(selectTariffs(tariffs, "COLD_WATER", "b1").map((tariff) => tariff.id), ["common-water"])
  assert.deepEqual(selectTariffs(tariffs, "GAS", "b1"), [])
})

function reading(id: string, period: string, readAt: string, value: string, overrides: Partial<CalcReading> = {}): CalcReading {
  return { id, kind: "REGULAR", period, readAt, value, status: "CONFIRMED", ...overrides }
}

function runMeter(id: string, overrides: Partial<RunMeter> = {}): RunMeter {
  return {
    id,
    serialNumber: `SN-${id}`,
    resource: "COLD_WATER",
    unit: "м³",
    coefficient: "1",
    installedAt: "2024-01-01",
    initialValue: "0",
    premiseId: null,
    isShared: false,
    shares: [],
    readings: [],
    events: [],
    ...overrides,
  }
}

const replacement: CalcEvent = { id: "B-swap", kind: "REPLACEMENT", occurredAt: "2026-09-12", finalValue: "1003.5", initialValue: "0" }

/** Контрольный пример сценария 7 (docs/BILLING.md) — через расчёт здания с тарифами областей. */
const CONTROL_METERS: RunMeter[] = [
  runMeter("A", {
    resource: "ELECTRICITY",
    unit: "кВт·ч",
    coefficient: "40",
    installedAt: "2025-03-01",
    premiseId: "P-101",
    readings: [
      reading("A-aug", "2026-08", "2026-08-31", "1250.50"),
      reading("A-edge", "2026-09", "2026-09-15", "1257.00", { kind: "BOUNDARY" }),
      reading("A-sep", "2026-09", "2026-09-30", "1263.25"),
    ],
  }),
  runMeter("B", {
    installedAt: "2024-05-20",
    premiseId: "P-102",
    readings: [reading("B-aug", "2026-08", "2026-08-31", "980.000"), reading("B-sep", "2026-09", "2026-09-30", "21.25")],
    events: [replacement],
  }),
  runMeter("C", {
    resource: "HEATING",
    unit: "Гкал",
    installedAt: "2023-10-01",
    isShared: true,
    shares: [
      { premiseId: "P-101", percent: "60" },
      { premiseId: "P-102", percent: "40" },
    ],
    readings: [reading("C-aug", "2026-08", "2026-08-31", "120.125"), reading("C-sep", "2026-09", "2026-09-30", "128.457")],
  }),
]

const CONTROL_TARIFFS: CurrentTariff[] = [
  current("power-1", { resource: "ELECTRICITY", unit: "кВт·ч", price: "6.12", validFrom: "2026-07-01", validTo: "2026-09-14" }),
  current("power-2", { resource: "ELECTRICITY", unit: "кВт·ч", price: "6.48", validFrom: "2026-09-15", version: 2 }),
  current("water"),
  current("heat-common", { resource: "HEATING", unit: "Гкал", price: "9999" }),
  current("heat-b1", { resource: "HEATING", unit: "Гкал", price: "2345.67", buildingId: "b1" }),
]

test("charge run reproduces the control example per premise and keeps the inputs used", () => {
  const lines = buildChargeLines({
    period: "2026-09",
    buildingId: "b1",
    meters: CONTROL_METERS,
    tariffs: CONTROL_TARIFFS,
    rules: DEFAULT_BILLING_RULES,
  })
  assert.deepEqual(
    lines.map((line) => [line.meterId, line.premiseId, line.status, line.sharePercent, line.consumption, line.amount]),
    [
      ["A", "P-101", "OK", null, "510", "3211.20"],
      ["B", "P-102", "OK", null, "44.75", "2043.73"],
      ["C", "P-101", "OK", "60", "4.9992", "11726.47"],
      ["C", "P-102", "OK", "40", "3.3328", "7817.65"],
    ],
  )
  const byPremise = new Map<string, number>()
  for (const line of lines) byPremise.set(line.premiseId as string, (byPremise.get(line.premiseId as string) ?? 0) + Number(line.amount) * 100)
  assert.equal(byPremise.get("P-101"), 1493767)
  assert.equal(byPremise.get("P-102"), 986138)
  assert.deepEqual(summarizeLines(lines), { totalAmount: "24799.05", linesCount: 4, issuesCount: 0 })

  const [a, b, c] = [lines[0].details, lines[1].details, lines[2].details]
  assert.deepEqual(a.readingIds, ["A-aug", "A-edge", "A-sep"])
  assert.deepEqual(
    a.tariffs?.map((line) => [line.tariffId, line.tariffVersion, line.consumption, line.amount]),
    [
      ["power-1", 1, "260", "1591.20"],
      ["power-2", 2, "250", "1620.00"],
    ],
  )
  assert.deepEqual(b.eventIds, ["B-swap"])
  // Общий прибор: строка помещения хранит расход и сумму прибора целиком и тариф здания.
  assert.equal(c.meterConsumption, "8.332")
  assert.equal(c.meterAmount, "19544.12")
  assert.deepEqual(c.tariffs?.map((line) => line.tariffId), ["heat-b1"])
})

test("charge run shows reasons instead of zero and skips meters installed after the period", () => {
  const lines = buildChargeLines({
    period: "2026-09",
    buildingId: "b1",
    meters: [
      runMeter("no-reading", { premiseId: "P-1", readings: [reading("x-aug", "2026-08", "2026-08-31", "10")] }),
      runMeter("pending", {
        premiseId: "P-2",
        readings: [reading("p-aug", "2026-08", "2026-08-31", "10"), reading("p-sep", "2026-09", "2026-09-30", "12", { status: "SUBMITTED" })],
      }),
      runMeter("bad-shares", {
        isShared: true,
        shares: [
          { premiseId: "P-1", percent: "60" },
          { premiseId: "P-2", percent: "30" },
        ],
        readings: [reading("s-aug", "2026-08", "2026-08-31", "10"), reading("s-sep", "2026-09", "2026-09-30", "20")],
      }),
      runMeter("building", { readings: [reading("m-aug", "2026-08", "2026-08-31", "100"), reading("m-sep", "2026-09", "2026-09-30", "150")] }),
      runMeter("future", { premiseId: "P-1", installedAt: "2026-10-01" }),
      runMeter("no-tariff", {
        resource: "GAS",
        premiseId: "P-1",
        readings: [reading("g-aug", "2026-08", "2026-08-31", "1"), reading("g-sep", "2026-09", "2026-09-30", "2")],
      }),
    ],
    tariffs: [current("water")],
    rules: DEFAULT_BILLING_RULES,
  })
  assert.deepEqual(
    lines.map((line) => [line.meterId, line.premiseId, line.status, line.issueCode, line.amount]),
    [
      ["no-reading", "P-1", "ISSUE", "NO_READING", null],
      ["pending", "P-2", "ISSUE", "READING_NOT_CONFIRMED", null],
      ["bad-shares", null, "ISSUE", "SHARES_INVALID", null],
      ["building", null, "UNASSIGNED", null, "2283.50"],
      ["no-tariff", "P-1", "ISSUE", "NO_TARIFF", null],
    ],
  )
  // Прибор здания показан с суммой, но в итог по помещениям не входит.
  assert.deepEqual(summarizeLines(lines), { totalAmount: "0.00", linesCount: 5, issuesCount: 4 })
})

test("missing previous period follows the rule fixed in the run", () => {
  const meters = [
    runMeter("gap", {
      premiseId: "P-1",
      readings: [reading("jul", "2026-07", "2026-07-31", "100"), reading("sep", "2026-09", "2026-09-30", "130")],
    }),
  ]
  const carry = buildChargeLines({ period: "2026-09", buildingId: "b1", meters, tariffs: [current("water")], rules: DEFAULT_BILLING_RULES })
  assert.equal(carry[0].status, "OK")
  assert.equal(carry[0].consumption, "30")
  assert.deepEqual(carry[0].details.carriedOverPeriods, ["2026-08"])
  const strict = buildChargeLines({
    period: "2026-09",
    buildingId: "b1",
    meters,
    tariffs: [current("water")],
    rules: { ...DEFAULT_BILLING_RULES, missingPeriod: "REQUIRE_PREVIOUS" },
  })
  assert.equal(strict[0].issueCode, "NO_PREVIOUS_READING")
})

const TABLE: ExportTable = {
  sheet: "Начисления",
  columns: ["Помещение", "Расход", "Сумма, ₽", "Причина"],
  rows: [
    ["P-101", numberCell("4.9992"), numberCell("11726.47"), null],
    ["=HYPERLINK(\"x\")", null, numberCell(null), "Нет показания; проверьте \"фото\""],
  ],
}

test("CSV opens in Excel with Russian locale and does not run formulas", () => {
  const csv = toCsv(TABLE)
  assert.ok(csv.startsWith("﻿"))
  const lines = csv.slice(1).split("\r\n")
  assert.equal(lines[0], "Помещение;Расход;Сумма, ₽;Причина")
  assert.equal(lines[1], "P-101;4,9992;11726,47;")
  assert.equal(lines[2], `"'=HYPERLINK(""x"")";;;"Нет показания; проверьте ""фото"""`)
  assert.equal(lines[3], "")
})

test("XLSX keeps numbers as numbers and names the sheet", () => {
  const book = XLSX.read(toXlsx(TABLE), { type: "buffer" })
  assert.deepEqual(book.SheetNames, ["Начисления"])
  const rows = XLSX.utils.sheet_to_json<unknown[]>(book.Sheets["Начисления"], { header: 1, defval: null })
  assert.deepEqual(rows[0], TABLE.columns)
  assert.deepEqual(rows[1], ["P-101", 4.9992, 11726.47, null])
})

test("export response is a private attachment with the right type", async () => {
  const csv = exportResponse(TABLE, "csv", "nachisleniya-2026-09-v1")
  assert.equal(csv.headers.get("Content-Type"), "text/csv; charset=utf-8")
  assert.match(csv.headers.get("Content-Disposition") ?? "", /attachment; .*nachisleniya-2026-09-v1\.csv/)
  assert.equal(csv.headers.get("Cache-Control"), "private, no-store")
  assert.ok((await csv.text()).includes("P-101"))
  const xlsx = exportResponse(TABLE, "xlsx", "nachisleniya-2026-09-v1")
  assert.equal(xlsx.headers.get("Content-Type"), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
  const bytes = new Uint8Array(await xlsx.arrayBuffer())
  assert.deepEqual([...bytes.slice(0, 2)], [0x50, 0x4b])
})

test("BUG-03: archived premise in MeterShare yields SHARES_INVALID instead of charging an archived premise", () => {
  const lines = buildChargeLines({
    period: "2026-09",
    buildingId: "b1",
    meters: [
      runMeter("shared-archived", {
        isShared: true,
        shares: [
          { premiseId: "P-1", percent: "60", isArchived: false },
          { premiseId: "P-2", percent: "40", isArchived: true },
        ],
        readings: [reading("s-aug", "2026-08", "2026-08-31", "10"), reading("s-sep", "2026-09", "2026-09-30", "20")],
      }),
    ],
    tariffs: [current("water")],
    rules: DEFAULT_BILLING_RULES,
  })
  assert.equal(lines.length, 1)
  assert.equal(lines[0].status, "ISSUE")
  assert.equal(lines[0].issueCode, "SHARES_INVALID")
  assert.match(lines[0].issueMessage ?? "", /архивное помещение/)
})

test("BUG-03: createChargeRun uses batch chargeLine.createMany with Prisma.Decimal and confirmChargeRun rejects stale readingIds with 409 STALE_CHARGE_RUN", async () => {
  const admin: Actor = {
    id: "admin-1",
    role: "ADMIN",
    email: "admin@uketro.test",
    firstName: "Админ",
    lastName: "УК",
    departmentId: null,
    sessionId: "s-1",
  }

  let createdRunData: Record<string, unknown> | null = null
  let createdManyLines: Array<Record<string, unknown>> = []
  const readingStates = new Map<string, { id: string; activeKey: string | null; status: "CONFIRMED" | "SUBMITTED" | "RETURNED" }>([
    ["r-aug", { id: "r-aug", activeKey: "m-1:2026-08", status: "CONFIRMED" }],
    ["r-sep", { id: "r-sep", activeKey: "m-1:2026-09", status: "CONFIRMED" }],
  ])

  const fakeTx = {
    $queryRaw: async () => [{ pg_advisory_xact_lock: "" }],
    meter: {
      findMany: async () => [
        {
          id: "m-1",
          serialNumber: "E-101",
          resource: "ELECTRICITY",
          unit: "кВт·ч",
          coefficient: new Prisma.Decimal("10"),
          installedAt: new Date("2025-01-01T00:00:00.000Z"),
          initialValue: new Prisma.Decimal("0"),
          periodStartDay: 1,
          premiseId: null,
          isShared: true,
          isArchived: false,
          shares: [
            { premiseId: "p-1", percent: new Prisma.Decimal("70"), premise: { isArchived: false } },
            { premiseId: "p-2", percent: new Prisma.Decimal("30"), premise: { isArchived: false } },
          ],
          readings: [
            {
              id: "r-aug",
              kind: "REGULAR",
              period: "2026-08",
              readAt: new Date("2026-08-31T00:00:00.000Z"),
              value: new Prisma.Decimal("100"),
              status: "CONFIRMED",
            },
            {
              id: "r-sep",
              kind: "REGULAR",
              period: "2026-09",
              readAt: new Date("2026-09-30T00:00:00.000Z"),
              value: new Prisma.Decimal("125"),
              status: "CONFIRMED",
            },
          ],
          events: [],
        },
      ],
    },
    tariff: {
      findMany: async () => [
        {
          id: "t-1",
          version: 1,
          name: "Электроэнергия",
          resource: "ELECTRICITY",
          buildingId: "b-1",
          unit: "кВт·ч",
          price: new Prisma.Decimal("6.40"),
          component: "",
          vatRate: new Prisma.Decimal("0"),
          priceWithVat: null,
          validFrom: new Date("2026-01-01T00:00:00.000Z"),
          validTo: null,
        },
      ],
    },
    chargeRun: {
      findFirst: async () => null,
      updateMany: async () => ({ count: 0 }),
      create: async ({ data }: { data: Record<string, unknown> }) => {
        createdRunData = data
        return {
          id: "run-1",
          period: "2026-09",
          buildingId: "b-1",
          version: 1,
          status: "DRAFT",
          rules: data.rules,
          totalAmount: data.totalAmount,
          linesCount: data.linesCount,
          issuesCount: data.issuesCount,
          note: "",
          createdAt: new Date("2026-10-05T10:00:00.000Z"),
          confirmedAt: null,
          building: { id: "b-1", name: "Корпус 1" },
          createdBy: { id: admin.id, firstName: "Админ", lastName: "УК" },
          confirmedBy: null,
        }
      },
      findUniqueOrThrow: async () => ({
        id: "run-1",
        period: "2026-09",
        buildingId: "b-1",
        version: 1,
        status: "DRAFT",
        issuesCount: 0,
      }),
      findMany: async () => [],
      update: async () => ({
        id: "run-1",
        period: "2026-09",
        buildingId: "b-1",
        version: 1,
        status: "CONFIRMED",
        rules: DEFAULT_BILLING_RULES,
        totalAmount: new Prisma.Decimal("1600.00"),
        linesCount: 2,
        issuesCount: 0,
        note: "",
        createdAt: new Date("2026-10-05T10:00:00.000Z"),
        confirmedAt: new Date("2026-10-05T10:05:00.000Z"),
        building: { id: "b-1", name: "Корпус 1" },
        createdBy: { id: admin.id, firstName: "Админ", lastName: "УК" },
        confirmedBy: { id: admin.id, firstName: "Админ", lastName: "УК" },
      }),
    },
    chargeLine: {
      createMany: async ({ data }: { data: Array<Record<string, unknown>> }) => {
        createdManyLines = data
        return { count: data.length }
      },
      findMany: async () => createdManyLines.map((line) => ({ details: line.details })),
    },
    meterReading: {
      findMany: async ({ where }: { where: { id: { in: string[] } } }) =>
        where.id.in
          .map((id) => readingStates.get(id))
          .filter((item): item is NonNullable<typeof item> => Boolean(item && item.activeKey !== null && item.status === "CONFIRMED"))
          .map((item) => ({ id: item.id })),
    },
    auditLog: {
      create: async () => ({}),
    },
  }

  const fakeClient = {
    building: { findUnique: async () => ({ id: "b-1" }) },
    siteSetting: { findUnique: async () => null },
    chargeRun: { findUnique: async () => ({ buildingId: "b-1", period: "2026-09" }) },
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>) => fn(fakeTx),
  } as unknown as PrismaClient

  const run = await createChargeRun(admin, { period: "2026-09", buildingId: "b-1" }, {}, fakeClient)
  assert.equal(run.totalAmount, "1600.00")
  assert.ok(createdRunData)
  assert.equal("lines" in (createdRunData as Record<string, unknown>), false, "вложенный lines.create заменён на chargeLine.createMany")
  assert.equal((createdRunData as Record<string, unknown>).totalAmount instanceof Prisma.Decimal, true)
  assert.equal(createdManyLines.length, 2)
  assert.equal(createdManyLines[0].amount instanceof Prisma.Decimal, true)
  assert.equal(createdManyLines[0].consumption instanceof Prisma.Decimal, true)
  assert.equal(createdManyLines[0].sharePercent instanceof Prisma.Decimal, true)

  // Если показание исправлено после расчёта (activeKey сброшен в null) → confirmChargeRun возвращает 409 STALE_CHARGE_RUN
  readingStates.set("r-sep", { id: "r-sep", activeKey: null, status: "CONFIRMED" })
  await assert.rejects(
    confirmChargeRun(admin, "run-1", {}, {}, fakeClient),
    (error: unknown) =>
      error instanceof ApiError &&
      error.status === 409 &&
      error.code === "STALE_CHARGE_RUN" &&
      Array.isArray((error.details as { readingIds?: string[] })?.readingIds) &&
      (error.details as { readingIds: string[] }).readingIds.includes("r-sep"),
  )

  // Когда все показания действующие и подтверждены → расчёт подтверждается
  readingStates.set("r-sep", { id: "r-sep", activeKey: "m-1:2026-09", status: "CONFIRMED" })
  const confirmed = await confirmChargeRun(admin, "run-1", {}, {}, fakeClient)
  assert.equal(confirmed.status, "CONFIRMED")
})
