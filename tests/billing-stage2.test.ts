import assert from "node:assert/strict"
import test from "node:test"
import { calculateMeterCharge, DEFAULT_BILLING_RULES, type CalcReading, type MeterChargeResult, type MeterChargeSuccess } from "../lib/billing/calc"
import { buildChargeLines, type RunMeter } from "../lib/billing/charge-run"
import { cycleEnd, cyclePeriodOf, cycleStart, defaultPeriodStartDay, formatCycleRu } from "../lib/billing/period"
import { checkReading } from "../lib/billing/readings"
import { parseBillingRules } from "../lib/billing/settings"
import { TARIFF_SEEDS_2026 } from "../lib/billing/tariff-seeds"
import { checkTariff, effectivePrice, grossUnitPrice, selectTariffGroups, type CurrentTariff } from "../lib/billing/tariffs"

function regular(id: string, period: string, readAt: string, value: string): CalcReading {
  return { id, kind: "REGULAR", period, readAt, value, status: "CONFIRMED" }
}

function ok(result: MeterChargeResult): MeterChargeSuccess {
  if (!result.ok) assert.fail(`ожидался расчёт, получена причина ${result.issue.code}: ${result.issue.message}`)
  return result
}

// ---------- Периоды 26–25 и 22–21 ----------

test("billing cycles: heat 26–25, water 22–21, electricity calendar month", () => {
  assert.equal(cycleStart("2026-10", 26), "2026-09-26")
  assert.equal(cycleEnd("2026-10", 26), "2026-10-26")
  assert.equal(cycleStart("2026-01", 22), "2025-12-22")
  assert.equal(cycleEnd("2026-01", 22), "2026-01-22")
  assert.equal(cycleStart("2026-10", 1), "2026-10-01")
  assert.equal(cycleEnd("2026-10", 1), "2026-11-01")
  assert.equal(cyclePeriodOf("2026-10-25", 26), "2026-10")
  assert.equal(cyclePeriodOf("2026-10-26", 26), "2026-11")
  assert.equal(cyclePeriodOf("2026-12-22", 22), "2027-01")
  assert.equal(cyclePeriodOf("2026-10-31", 1), "2026-10")
  assert.equal(formatCycleRu("2026-10", 26), "26.09.2026 – 25.10.2026")
  assert.equal(formatCycleRu("2026-10", 22), "22.09.2026 – 21.10.2026")
  assert.throws(() => cycleStart("2026-10", 29), RangeError)
  assert.equal(defaultPeriodStartDay("HEATING"), 26)
  assert.equal(defaultPeriodStartDay("COLD_WATER"), 22)
  assert.equal(defaultPeriodStartDay("ELECTRICITY"), 1)
})

test("regular reading must fall into the meter's cycle (water 22–21)", () => {
  const base = {
    meter: { installedAt: "2025-01-01", initialValue: "0", isArchived: false, periodStartDay: 22 },
    readings: [],
    events: [],
    today: "2026-11-20",
    requirePhoto: false,
  }
  const inside = checkReading({ ...base, draft: { kind: "REGULAR", period: "2026-10", readAt: "2026-10-21", value: "10" } })
  assert.equal(inside.ok, true)
  const early = checkReading({ ...base, draft: { kind: "REGULAR", period: "2026-10", readAt: "2026-09-21", value: "10" } })
  assert.equal(early.ok ? "ok" : early.code, "DATE_OUTSIDE_PERIOD")
  const boundary = checkReading({ ...base, draft: { kind: "BOUNDARY", readAt: "2026-10-01", value: "10" } })
  assert.equal(boundary.ok && boundary.period, "2026-10")
})

// ---------- Электроэнергия: только «разность × коэффициент» ----------

test("electricity control example: difference 128 × transformation coefficient 30 = 3840 kWh", () => {
  const result = ok(
    calculateMeterCharge({
      meter: { id: "E", unit: "кВт·ч", coefficient: "30", installedAt: "2024-01-01", initialValue: "0" },
      period: "2026-10",
      readings: [regular("sep", "2026-09", "2026-09-30", "5872"), regular("oct", "2026-10", "2026-10-31", "6000")],
      events: [],
      tariffs: [{ id: "power", version: 1, unit: "кВт·ч", price: "7.50", validFrom: "2026-01-01", validTo: null }],
    }),
  )
  assert.equal(result.consumption, "3840")
  assert.equal(result.amount, "28800.00")
})

test("transformation coefficient up to 900 is accepted", () => {
  const result = ok(
    calculateMeterCharge({
      meter: { id: "E", unit: "кВт·ч", coefficient: "900", installedAt: "2024-01-01", initialValue: "0" },
      period: "2026-10",
      readings: [regular("sep", "2026-09", "2026-09-30", "10.5"), regular("oct", "2026-10", "2026-10-31", "12")],
      events: [],
      tariffs: [{ id: "power", version: 1, unit: "кВт·ч", price: "1", validFrom: "2026-01-01", validTo: null }],
    }),
  )
  assert.equal(result.consumption, "1350")
})

// ---------- Тарифы 2026: НДС 22 %, цена с НДС до копеек ----------

test("2026 tariff seeds: gross price per unit matches the price notice", () => {
  const expected: Record<string, [string, string]> = {
    "COLD_WATER/water": ["28.61", "31.66"],
    "COLD_WATER/wastewater": ["24.14", "28.96"],
    "HEATING/": ["2341.58", "2809.90"],
    "MAKEUP_WATER/": ["37.82", "41.86"],
  }
  for (const [key, [before, after]] of Object.entries(expected)) {
    const [resource, component] = key.split("/")
    const seeds = TARIFF_SEEDS_2026.filter((seed) => seed.resource === resource && seed.component === component)
    assert.equal(seeds.length, 2, key)
    assert.equal(grossUnitPrice(seeds[0].price, seeds[0].vatRate).toFixed(2), before, key)
    assert.equal(seeds[0].validTo, "2026-09-30")
    assert.equal(grossUnitPrice(seeds[1].price, seeds[1].vatRate).toFixed(2), after, key)
    assert.equal(seeds[1].validFrom, "2026-10-01")
  }
})

test("seeded periods of one component do not overlap", () => {
  const current: CurrentTariff[] = []
  for (const [index, seed] of TARIFF_SEEDS_2026.entries()) {
    const check = checkTariff(
      { price: seed.price, vatRate: seed.vatRate, component: seed.component, validFrom: seed.validFrom, validTo: seed.validTo },
      { resource: seed.resource, buildingId: null },
      current,
    )
    assert.equal(check.ok, true, `${seed.name} ${seed.validFrom}`)
    current.push({ id: `t${index}`, version: 1, buildingId: null, ...seed, priceWithVat: null })
  }
})

test("tariff VAT validation and price basis", () => {
  const scope = { resource: "COLD_WATER", buildingId: null }
  const bad = checkTariff({ price: "1", vatRate: "120", validFrom: "2026-01-01", validTo: null }, scope, [])
  assert.equal(bad.ok ? "ok" : bad.code, "INVALID_VAT")
  const badComponent = checkTariff({ price: "1", component: "Вода", validFrom: "2026-01-01", validTo: null }, scope, [])
  assert.equal(badComponent.ok ? "ok" : badComponent.code, "INVALID_COMPONENT")
  const tariff = { price: "23.45", vatRate: "22", priceWithVat: null }
  assert.equal(effectivePrice(tariff, "GROSS"), "28.61")
  assert.equal(effectivePrice(tariff, "NET"), "23.45")
  assert.equal(effectivePrice({ price: "45.6789" }, "GROSS"), "45.6789")
  assert.equal(DEFAULT_BILLING_RULES.priceBasis, "GROSS")
  assert.equal(DEFAULT_BILLING_RULES.tariffSplit, "BOUNDARY_ONLY")
})

test("billing rules from the settings protocol: invalid fields fall back to defaults", () => {
  assert.deepEqual(parseBillingRules(undefined), DEFAULT_BILLING_RULES)
  assert.deepEqual(parseBillingRules({ tariffSplit: "PROPORTIONAL_DAYS", priceBasis: "bogus" }), {
    ...DEFAULT_BILLING_RULES,
    tariffSplit: "PROPORTIONAL_DAYS",
  })
})

// ---------- Смена тарифа 01.10 внутри периода воды 22.09–21.10 ----------

function waterTariffs(): CurrentTariff[] {
  return TARIFF_SEEDS_2026.filter((seed) => seed.resource === "COLD_WATER").map((seed, index) => ({
    id: `${seed.component}-${seed.validFrom}`,
    version: 1 + (index % 2),
    buildingId: null,
    priceWithVat: grossUnitPrice(seed.price, seed.vatRate).toFixed(2),
    ...seed,
  }))
}

function waterMeter(readings: CalcReading[]): RunMeter {
  return {
    id: "W",
    serialNumber: "W-22",
    resource: "COLD_WATER",
    unit: "м³",
    coefficient: "1",
    installedAt: "2025-01-01",
    initialValue: "0",
    periodStartDay: 22,
    premiseId: "p1",
    isShared: false,
    shares: [],
    readings,
    events: [],
  }
}

const SEP = regular("sep", "2026-09", "2026-09-21", "100")
const OCT = regular("oct", "2026-10", "2026-10-21", "130")

test("tariff change 01.10 with a boundary reading: water and wastewater lines split at the reading", () => {
  const edge: CalcReading = { id: "edge", kind: "BOUNDARY", period: "2026-10", readAt: "2026-10-01", value: "110", status: "CONFIRMED" }
  const lines = buildChargeLines({
    period: "2026-10",
    buildingId: "b1",
    meters: [waterMeter([SEP, edge, OCT])],
    tariffs: waterTariffs(),
    rules: DEFAULT_BILLING_RULES,
  })
  assert.deepEqual(
    lines.map((line) => [line.component, line.status, line.consumption, line.amount]),
    [
      // водоотведение 10 × 24,14 + 20 × 28,96 = 241,40 + 579,20; вода 10 × 28,61 + 20 × 31,66 = 286,10 + 633,20
      ["wastewater", "OK", "30", "820.60"],
      ["water", "OK", "30", "919.30"],
    ],
  )
  const water = lines.find((line) => line.component === "water")
  assert.deepEqual(
    water?.details.tariffs?.map((tariff) => [tariff.price, tariff.consumption, tariff.amount]),
    [
      ["28.61", "10", "286.10"],
      ["31.66", "20", "633.20"],
    ],
  )
})

test("tariff change 01.10 without a boundary reading: default stops with a reason, setting splits by days", () => {
  const strict = buildChargeLines({
    period: "2026-10",
    buildingId: "b1",
    meters: [waterMeter([SEP, OCT])],
    tariffs: waterTariffs(),
    rules: DEFAULT_BILLING_RULES,
  })
  assert.deepEqual(
    strict.map((line) => [line.component, line.issueCode]),
    [
      ["wastewater", "NO_BOUNDARY_READING"],
      ["water", "NO_BOUNDARY_READING"],
    ],
  )
  const byDays = buildChargeLines({
    period: "2026-10",
    buildingId: "b1",
    meters: [waterMeter([SEP, OCT])],
    tariffs: waterTariffs(),
    rules: { ...DEFAULT_BILLING_RULES, tariffSplit: "PROPORTIONAL_DAYS" },
  })
  const water = byDays.find((line) => line.component === "water")
  assert.equal(water?.status, "OK")
  // Показания на 21.09 и 21.10 — 30 дней [21.09, 21.10): 10 дней по 28,61 и 20 дней по 31,66; 30 м³ → 10 и 20 м³.
  assert.deepEqual(
    water?.details.tariffs?.map((tariff) => [tariff.price, tariff.days, tariff.consumption, tariff.amount]),
    [
      ["28.61", 10, "10", "286.10"],
      ["31.66", 20, "20", "633.20"],
    ],
  )
})

test("tariff groups: building tariffs replace common ones per resource, grouped by component", () => {
  const groups = selectTariffGroups(waterTariffs(), "COLD_WATER", "b1")
  assert.deepEqual([...groups.keys()].sort(), ["wastewater", "water"])
  assert.deepEqual(groups.get("water")?.map((tariff) => tariff.price), ["28.61", "31.66"])
})
