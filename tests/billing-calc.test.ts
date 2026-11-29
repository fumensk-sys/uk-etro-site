import assert from "node:assert/strict"
import test from "node:test"
import {
  calculateMeterCharge,
  calculateMeterConsumption,
  distributeToPremises,
  validateShares,
  type CalcEvent,
  type CalcMeter,
  type CalcReading,
  type CalcTariff,
  type ChargeIssue,
  type MeterChargeInput,
  type MeterChargeResult,
  type MeterChargeSuccess,
} from "../lib/billing/calc"
import { Rational } from "../lib/billing/decimal"

function meter(overrides: Partial<CalcMeter> = {}): CalcMeter {
  return { id: "m1", unit: "м³", coefficient: "1", installedAt: "2026-01-15", initialValue: "0", ...overrides }
}

function reading(
  id: string,
  period: string,
  readAt: string,
  value: string,
  overrides: Partial<CalcReading> = {},
): CalcReading {
  return { id, kind: "REGULAR", period, readAt, value, status: "CONFIRMED", ...overrides }
}

function boundary(id: string, readAt: string, value: string, overrides: Partial<CalcReading> = {}): CalcReading {
  return { id, kind: "BOUNDARY", period: readAt.slice(0, 7), readAt, value, status: "CONFIRMED", ...overrides }
}

function tariff(
  id: string,
  price: string,
  validFrom: string,
  validTo: string | null = null,
  overrides: Partial<CalcTariff> = {},
): CalcTariff {
  return { id, version: 1, unit: "м³", price, validFrom, validTo, ...overrides }
}

function replacement(id: string, occurredAt: string, finalValue: string, initialValue: string, overrides: Partial<CalcEvent> = {}): CalcEvent {
  return { id, kind: "REPLACEMENT", occurredAt, finalValue, initialValue, ...overrides }
}

const WATER = [tariff("water", "45.67", "2026-01-01")]

function calc(input: Partial<MeterChargeInput>): MeterChargeResult {
  return calculateMeterCharge({
    meter: meter(),
    period: "2026-09",
    readings: [],
    events: [],
    tariffs: WATER,
    ...input,
  })
}

function ok(result: MeterChargeResult): MeterChargeSuccess {
  if (!result.ok) assert.fail(`ожидался расчёт, получена причина ${result.issue.code}: ${result.issue.message}`)
  return result
}

function issue(result: MeterChargeResult): ChargeIssue {
  if (result.ok) assert.fail(`ожидалась причина, получен расчёт ${result.amount}`)
  return result.issue
}

const AUG = reading("aug", "2026-08", "2026-08-31", "100")
/** Альтернатива из протокола настройки: без показания на границе — пропорционально дням. */
const BY_DAYS = { tariffSplit: "PROPORTIONAL_DAYS" } as const

test("default rule: tariff change needs a boundary reading (ТЗ 3.5.3, main method)", () => {
  const result = issue(
    calc({
      tariffs: [tariff("old", "45.67", "2026-01-01", "2026-09-10"), tariff("new", "48.10", "2026-09-11")],
      readings: [AUG, reading("sep", "2026-09", "2026-09-30", "150")],
    }),
  )
  assert.equal(result.code, "NO_BOUNDARY_READING")
})

test("consumption is the difference between confirmed readings, money is rounded to kopecks", () => {
  const result = ok(calc({ readings: [AUG, reading("sep", "2026-09", "2026-09-30", "150")] }))
  assert.equal(result.consumption, "50")
  assert.equal(result.amount, "2283.50")
  assert.deepEqual(result.readingIds, ["aug", "sep"])
  assert.deepEqual(result.carriedOverPeriods, [])
  assert.equal(result.splitByDays, false)
  assert.deepEqual(result.lines, [
    { tariffId: "water", tariffVersion: 1, unit: "м³", price: "45.67", days: 30, consumption: "50", amount: "2283.50" },
  ])
  assert.equal(result.opening.type, "READING")
  assert.equal(result.closing.type, "READING")
})

test("meter coefficient multiplies the difference", () => {
  const result = ok(
    calc({
      meter: meter({ unit: "кВт·ч", coefficient: "40" }),
      tariffs: [tariff("power", "6.12", "2026-01-01", null, { unit: "кВт·ч" })],
      readings: [
        reading("aug", "2026-08", "2026-08-31", "1250.5"),
        reading("sep", "2026-09", "2026-09-30", "1263.25"),
      ],
    }),
  )
  assert.equal(result.segments[0].difference, "12.75")
  assert.equal(result.segments[0].coefficient, "40")
  assert.equal(result.consumption, "510")
  assert.equal(result.amount, "3121.20")
})

test("documented replacement joins the old meter's tail and the new meter's start", () => {
  const result = ok(
    calc({
      readings: [reading("aug", "2026-08", "2026-08-31", "980"), reading("sep", "2026-09", "2026-09-30", "21.25")],
      events: [replacement("swap", "2026-09-12", "1003.5", "0")],
    }),
  )
  assert.equal(result.consumption, "44.75")
  assert.equal(result.amount, "2043.73")
  assert.deepEqual(result.eventIds, ["swap"])
  assert.deepEqual(
    result.segments.map((segment) => segment.difference),
    ["23.5", "21.25"],
  )
})

test("reset of the counter is handled like a replacement", () => {
  const result = ok(
    calc({
      readings: [reading("aug", "2026-08", "2026-08-31", "99990"), reading("sep", "2026-09", "2026-09-30", "12.1")],
      events: [{ id: "reset", kind: "RESET", occurredAt: "2026-09-20", finalValue: "99999.9", initialValue: "0" }],
    }),
  )
  assert.equal(result.consumption, "22")
  assert.equal(result.amount, "1004.74")
})

test("a replacement on the closing date counts before that day's reading", () => {
  const result = ok(
    calc({
      readings: [AUG, reading("sep", "2026-09", "2026-09-30", "3")],
      events: [replacement("swap", "2026-09-30", "160", "0")],
    }),
  )
  assert.equal(result.consumption, "63")
})

test("a replacement on the opening date belongs to the previous period", () => {
  // Замена 31.08 раньше показания того же дня: показание 2 снято уже с нового прибора.
  const readings = [
    reading("jul", "2026-07", "2026-07-31", "90"),
    reading("aug", "2026-08", "2026-08-31", "2"),
    reading("sep", "2026-09", "2026-09-30", "20"),
  ]
  const events = [replacement("swap", "2026-08-31", "100", "0")]
  const august = ok(calc({ period: "2026-08", readings, events }))
  assert.equal(august.consumption, "12")
  assert.deepEqual(august.eventIds, ["swap"])
  const september = ok(calc({ readings, events }))
  assert.equal(september.consumption, "18")
  assert.deepEqual(september.eventIds, [])
})

test("coefficient changes at the replacement and stays historical for earlier periods", () => {
  const power = [tariff("power", "6.12", "2026-01-01", null, { unit: "кВт·ч" })]
  const events = [replacement("ct", "2026-09-15", "1500", "0", { coefficientBefore: "40", coefficientAfter: "60" })]
  const readings = [
    reading("jul", "2026-07", "2026-07-31", "1480"),
    reading("aug", "2026-08", "2026-08-31", "1490"),
    reading("sep", "2026-09", "2026-09-30", "2"),
  ]
  const powerMeter = meter({ unit: "кВт·ч", coefficient: "60" })

  const september = ok(calc({ meter: powerMeter, tariffs: power, readings, events }))
  assert.deepEqual(
    september.segments.map((segment) => [segment.difference, segment.coefficient, segment.consumption]),
    [
      ["10", "40", "400"],
      ["2", "60", "120"],
    ],
  )
  assert.equal(september.amount, "3182.40")

  const august = ok(calc({ meter: powerMeter, tariffs: power, readings, events, period: "2026-08" }))
  assert.equal(august.segments[0].coefficient, "40")
  assert.equal(august.consumption, "400")
  assert.equal(august.amount, "2448.00")
})

test("a reading lower than the previous one without a replacement stops the calculation", () => {
  const result = issue(calc({ readings: [AUG, reading("sep", "2026-09", "2026-09-30", "90")] }))
  assert.equal(result.code, "NEGATIVE_CONSUMPTION")
  assert.match(result.message, /меньше предыдущего/)
})

const SPLIT_TARIFFS = [tariff("old", "45.67", "2026-01-01", "2026-09-10"), tariff("new", "48.10", "2026-09-11")]

test("tariff change inside the period uses the confirmed reading at the boundary", () => {
  const result = ok(
    calc({
      tariffs: SPLIT_TARIFFS,
      readings: [AUG, boundary("edge", "2026-09-11", "120"), reading("sep", "2026-09", "2026-09-30", "150")],
    }),
  )
  assert.equal(result.splitByDays, false)
  assert.deepEqual(result.readingIds, ["aug", "edge", "sep"])
  assert.deepEqual(
    result.lines.map((line) => [line.tariffId, line.days, line.consumption, line.amount]),
    [
      ["old", 11, "20", "913.40"],
      ["new", 19, "30", "1443.00"],
    ],
  )
  assert.equal(result.amount, "2356.40")
})

test("without a boundary reading the PROPORTIONAL_DAYS rule splits consumption by days", () => {
  const result = ok(
    calc({ tariffs: SPLIT_TARIFFS, rules: BY_DAYS, readings: [AUG, reading("sep", "2026-09", "2026-09-30", "150")] }),
  )
  assert.equal(result.splitByDays, true)
  // 50 м³ × (11 × 45,67 + 19 × 48,10) / 30 = 2360,45 ровно; строки — наибольшими остатками
  assert.equal(result.amount, "2360.45")
  assert.deepEqual(
    result.lines.map((line) => [line.tariffId, line.days, line.consumption, line.amount]),
    [
      ["old", 11, "18.333333", "837.28"],
      ["new", 19, "31.666667", "1523.17"],
    ],
  )
  assert.equal(Rational.sum(result.lines.map((line) => line.amount)).toFixed(2), result.amount)
  assert.equal(Rational.sum(result.lines.map((line) => line.consumption)).toString(), result.consumption)
})

test("an unconfirmed boundary reading is ignored", () => {
  const result = ok(
    calc({
      tariffs: SPLIT_TARIFFS,
      rules: BY_DAYS,
      readings: [
        AUG,
        boundary("edge", "2026-09-11", "120", { status: "SUBMITTED" }),
        reading("sep", "2026-09", "2026-09-30", "150"),
      ],
    }),
  )
  assert.equal(result.splitByDays, true)
  assert.deepEqual(result.readingIds, ["aug", "sep"])
})

test("BOUNDARY_ONLY rule requires the reading at the tariff change", () => {
  const result = issue(
    calc({
      tariffs: SPLIT_TARIFFS,
      rules: { tariffSplit: "BOUNDARY_ONLY" },
      readings: [AUG, reading("sep", "2026-09", "2026-09-30", "150")],
    }),
  )
  assert.equal(result.code, "NO_BOUNDARY_READING")
  assert.deepEqual(result.details, { date: "2026-09-11" })
  assert.match(result.message, /11\.09\.2026/)
})

test("tariff gaps, overlaps and unit mismatches are reported, not priced at zero", () => {
  const readings = [AUG, reading("sep", "2026-09", "2026-09-30", "150")]

  const gap = issue(
    calc({ readings, tariffs: [tariff("a", "40", "2026-01-01", "2026-09-10"), tariff("b", "41", "2026-09-20")] }),
  )
  assert.equal(gap.code, "NO_TARIFF")
  assert.deepEqual(gap.details, { date: "2026-09-11" })

  const none = issue(calc({ readings, tariffs: [] }))
  assert.equal(none.code, "NO_TARIFF")
  assert.deepEqual(none.details, { date: "2026-08-31" })

  const overlap = issue(
    calc({ readings, tariffs: [tariff("a", "40", "2026-01-01", "2026-09-20"), tariff("b", "41", "2026-09-15")] }),
  )
  assert.equal(overlap.code, "TARIFF_OVERLAP")

  const unit = issue(calc({ readings, tariffs: [tariff("kwh", "6.12", "2026-01-01", null, { unit: "кВт·ч" })] }))
  assert.equal(unit.code, "TARIFF_UNIT_MISMATCH")
})

test("rounding happens once on the total, half away from zero", () => {
  const halfKopeck = ok(
    calc({
      tariffs: [tariff("t", "1.785", "2026-01-01")],
      readings: [AUG, reading("sep", "2026-09", "2026-09-30", "101.5")],
    }),
  )
  assert.equal(halfKopeck.amount, "2.68")

  const tiny = ok(
    calc({
      tariffs: [tariff("t", "0.01", "2026-01-01")],
      readings: [AUG, reading("sep", "2026-09", "2026-09-30", "100.5")],
    }),
  )
  assert.equal(tiny.amount, "0.01")
})

test("zero consumption is a valid zero charge", () => {
  const result = ok(calc({ readings: [AUG, reading("sep", "2026-09", "2026-09-30", "100")] }))
  assert.equal(result.consumption, "0")
  assert.equal(result.amount, "0.00")
  assert.equal(result.lines[0].amount, "0.00")
})

test("missing or unconfirmed readings give a reason instead of a zero charge", () => {
  assert.equal(issue(calc({ readings: [AUG] })).code, "NO_READING")

  const pending = issue(calc({ readings: [AUG, reading("sep", "2026-09", "2026-09-30", "150", { status: "SUBMITTED" })] }))
  assert.equal(pending.code, "READING_NOT_CONFIRMED")
  assert.deepEqual(pending.details, { readingId: "sep" })

  const returned = issue(calc({ readings: [AUG, reading("sep", "2026-09", "2026-09-30", "150", { status: "RETURNED" })] }))
  assert.equal(returned.code, "READING_RETURNED")

  const duplicate = issue(
    calc({
      readings: [AUG, reading("sep1", "2026-09", "2026-09-29", "140"), reading("sep2", "2026-09", "2026-09-30", "150")],
    }),
  )
  assert.equal(duplicate.code, "DUPLICATE_READING")
})

test("a skipped period is carried over by default and blocked under REQUIRE_PREVIOUS", () => {
  const readings = [
    reading("jul", "2026-07", "2026-07-31", "100"),
    reading("aug", "2026-08", "2026-08-31", "130", { status: "SUBMITTED" }),
    reading("sep", "2026-09", "2026-09-30", "160"),
  ]
  const carried = ok(calc({ readings }))
  assert.equal(carried.consumption, "60")
  assert.equal(carried.amount, "2740.20")
  assert.deepEqual(carried.carriedOverPeriods, ["2026-08"])
  assert.deepEqual(carried.readingIds, ["jul", "sep"])

  const strict = issue(calc({ readings, rules: { missingPeriod: "REQUIRE_PREVIOUS" } }))
  assert.equal(strict.code, "NO_PREVIOUS_READING")
  assert.deepEqual(strict.details, { missingPeriods: ["2026-08"] })
})

test("installation inside the period starts from the initial value", () => {
  const result = ok(
    calc({
      meter: meter({ installedAt: "2026-09-10", initialValue: "5" }),
      readings: [reading("sep", "2026-09", "2026-09-30", "25")],
    }),
  )
  assert.equal(result.consumption, "20")
  assert.equal(result.opening.type, "INSTALLATION")
  assert.deepEqual(result.carriedOverPeriods, [])
  assert.deepEqual(result.readingIds, ["sep"])
})

test("first reading months after installation is carried over or blocked by rule", () => {
  const input = {
    meter: meter({ installedAt: "2026-07-15", initialValue: "0" }),
    readings: [reading("sep", "2026-09", "2026-09-30", "75")],
  }
  const carried = ok(calc(input))
  assert.equal(carried.consumption, "75")
  assert.deepEqual(carried.carriedOverPeriods, ["2026-07", "2026-08"])

  const strict = issue(calc({ ...input, rules: { missingPeriod: "REQUIRE_PREVIOUS" } }))
  assert.equal(strict.code, "NO_PREVIOUS_READING")
})

test("meter installed after the period is not calculated", () => {
  const result = issue(calc({ meter: meter({ installedAt: "2026-10-02" }), readings: [] }))
  assert.equal(result.code, "METER_NOT_INSTALLED")
})

test("contradictory dates and malformed values are reported", () => {
  const order = issue(calc({ readings: [AUG, reading("sep", "2026-09", "2026-08-30", "150")] }))
  assert.equal(order.code, "INVALID_ORDER")

  const malformed = issue(calc({ readings: [AUG, reading("sep", "2026-09", "2026-09-30", "abc")] }))
  assert.equal(malformed.code, "INVALID_INPUT")

  const badPeriod = issue(calc({ period: "2026-13", readings: [] }))
  assert.equal(badPeriod.code, "INVALID_INPUT")

  const halfCoefficient = issue(
    calc({
      readings: [AUG, reading("sep", "2026-09", "2026-09-30", "150")],
      events: [replacement("ct", "2026-09-10", "120", "0", { coefficientAfter: "2" })],
    }),
  )
  assert.equal(halfCoefficient.code, "INVALID_INPUT")
})

test("events outside the calculation range do not change the period", () => {
  const result = ok(
    calc({
      readings: [AUG, reading("sep", "2026-09", "2026-09-30", "150")],
      events: [replacement("later", "2026-10-05", "155", "0"), replacement("earlier", "2026-07-01", "90", "50")],
    }),
  )
  assert.equal(result.consumption, "50")
  assert.deepEqual(result.eventIds, [])
})

test("consumption is available without tariffs and matches the charge", () => {
  const readings = [AUG, boundary("edge", "2026-09-15", "120"), reading("sep", "2026-09", "2026-09-30", "150")]
  const events = [replacement("swap", "2026-09-20", "130", "0")]
  const consumption = calculateMeterConsumption({ meter: meter(), period: "2026-09", readings, events })
  assert.ok(consumption.ok)
  if (!consumption.ok) return
  assert.equal(consumption.consumption, "180")
  assert.deepEqual(consumption.readingIds, ["aug", "edge", "sep"])
  assert.deepEqual(consumption.eventIds, ["swap"])
  assert.equal("amount" in consumption, false)

  const charge = ok(calc({ readings, events }))
  assert.equal(charge.consumption, consumption.consumption)
  assert.deepEqual(charge.segments, consumption.segments)

  const noTariff = calculateMeterConsumption({ meter: meter(), period: "2026-09", readings: [AUG], events: [] })
  assert.equal(noTariff.ok, false)
  if (!noTariff.ok) assert.equal(noTariff.issue.code, "NO_READING")
})

test("individual meters go to their premise in full", () => {
  const charge = ok(calc({ readings: [AUG, reading("sep", "2026-09", "2026-09-30", "150")] }))
  const lines = distributeToPremises(charge, { premiseId: "p1", isShared: false })
  assert.deepEqual(lines, { ok: true, lines: [{ premiseId: "p1", percent: "100", consumption: "50", amount: "2283.50" }] })

  const unassigned = distributeToPremises(charge, { premiseId: null, isShared: false })
  assert.equal(unassigned.ok, false)
  if (!unassigned.ok) assert.equal(unassigned.issue.code, "METER_NOT_ASSIGNED")
})

test("shared meters are split by shares that add up exactly", () => {
  const charge = ok(calc({ readings: [AUG, reading("sep", "2026-09", "2026-09-30", "150")] }))
  const result = distributeToPremises(charge, {
    premiseId: null,
    isShared: true,
    shares: [
      { premiseId: "p1", percent: "50" },
      { premiseId: "p2", percent: "30" },
      { premiseId: "p3", percent: "20" },
    ],
  })
  assert.ok(result.ok)
  if (!result.ok) return
  assert.deepEqual(
    result.lines.map((line) => [line.premiseId, line.consumption, line.amount]),
    [
      ["p1", "25", "1141.75"],
      ["p2", "15", "685.05"],
      ["p3", "10", "456.70"],
    ],
  )
  assert.equal(Rational.sum(result.lines.map((line) => line.amount)).toFixed(2), charge.amount)
})

test("share validation requires distinct premises and exactly 100%", () => {
  assert.equal(validateShares([])?.code, "SHARES_MISSING")
  assert.equal(
    validateShares([
      { premiseId: "p1", percent: "60" },
      { premiseId: "p2", percent: "39.99" },
    ])?.code,
    "SHARES_INVALID",
  )
  assert.equal(
    validateShares([
      { premiseId: "p1", percent: "50" },
      { premiseId: "p1", percent: "50" },
    ])?.code,
    "SHARES_INVALID",
  )
  assert.equal(
    validateShares([
      { premiseId: "p1", percent: "33.33333" },
      { premiseId: "p2", percent: "66.66667" },
    ])?.code,
    "SHARES_INVALID",
  )
  assert.equal(
    validateShares([
      { premiseId: "p1", percent: "0" },
      { premiseId: "p2", percent: "100" },
    ])?.code,
    "SHARES_INVALID",
  )
  assert.equal(
    validateShares([
      { premiseId: "p1", percent: "33.3333" },
      { premiseId: "p2", percent: "33.3333" },
      { premiseId: "p3", percent: "33.3334" },
    ]),
    null,
  )
  const message = validateShares([
    { premiseId: "p1", percent: "60" },
    { premiseId: "p2", percent: "30" },
  ])
  assert.match(message?.message ?? "", /90%/)
})

/**
 * Контрольный пример сценария 7 (собственный, подлежит замене примером Заказчика по п. 3.5.4).
 * Расписан по шагам в docs/BILLING.md, раздел «Контрольный пример».
 */
test("control example: three meters, tariff change, replacement and a shared meter", () => {
  const power = [
    tariff("power-1", "6.12", "2026-07-01", "2026-09-14", { unit: "кВт·ч" }),
    tariff("power-2", "6.48", "2026-09-15", null, { unit: "кВт·ч", version: 2 }),
  ]
  const meterA = ok(
    calculateMeterCharge({
      meter: meter({ id: "A", unit: "кВт·ч", coefficient: "40", installedAt: "2025-03-01", initialValue: "0" }),
      period: "2026-09",
      readings: [
        reading("A-aug", "2026-08", "2026-08-31", "1250.50"),
        boundary("A-edge", "2026-09-15", "1257.00"),
        reading("A-sep", "2026-09", "2026-09-30", "1263.25"),
      ],
      events: [],
      tariffs: power,
    }),
  )
  assert.equal(meterA.consumption, "510")
  assert.deepEqual(
    meterA.lines.map((line) => [line.tariffId, line.consumption, line.amount]),
    [
      ["power-1", "260", "1591.20"],
      ["power-2", "250", "1620.00"],
    ],
  )
  assert.equal(meterA.amount, "3211.20")

  const meterB = ok(
    calculateMeterCharge({
      meter: meter({ id: "B", installedAt: "2024-05-20", initialValue: "0" }),
      period: "2026-09",
      readings: [reading("B-aug", "2026-08", "2026-08-31", "980.000"), reading("B-sep", "2026-09", "2026-09-30", "21.25")],
      events: [replacement("B-swap", "2026-09-12", "1003.5", "0")],
      tariffs: WATER,
    }),
  )
  assert.equal(meterB.consumption, "44.75")
  assert.equal(meterB.amount, "2043.73")

  const meterC = ok(
    calculateMeterCharge({
      meter: meter({ id: "C", unit: "Гкал", installedAt: "2023-10-01", initialValue: "0" }),
      period: "2026-09",
      readings: [reading("C-aug", "2026-08", "2026-08-31", "120.125"), reading("C-sep", "2026-09", "2026-09-30", "128.457")],
      events: [],
      tariffs: [tariff("heat", "2345.67", "2026-01-01", null, { unit: "Гкал" })],
    }),
  )
  assert.equal(meterC.consumption, "8.332")
  assert.equal(meterC.amount, "19544.12")
  const shared = distributeToPremises(meterC, {
    premiseId: null,
    isShared: true,
    shares: [
      { premiseId: "P-101", percent: "60" },
      { premiseId: "P-102", percent: "40" },
    ],
  })
  assert.ok(shared.ok)
  if (!shared.ok) return
  assert.deepEqual(
    shared.lines.map((line) => [line.premiseId, line.consumption, line.amount]),
    [
      ["P-101", "4.9992", "11726.47"],
      ["P-102", "3.3328", "7817.65"],
    ],
  )

  const byPremise = new Map<string, Rational>()
  const add = (premiseId: string, amount: string) =>
    byPremise.set(premiseId, (byPremise.get(premiseId) ?? Rational.ZERO).add(amount))
  add("P-101", meterA.amount)
  add("P-102", meterB.amount)
  for (const line of shared.lines) add(line.premiseId, line.amount)
  assert.equal(byPremise.get("P-101")?.toFixed(2), "14937.67")
  assert.equal(byPremise.get("P-102")?.toFixed(2), "9861.38")

  // Без показания на границе тарифов то же потребление делится по дням: 255 + 255 кВт·ч.
  const meterAByDays = ok(
    calculateMeterCharge({
      meter: meter({ id: "A", unit: "кВт·ч", coefficient: "40", installedAt: "2025-03-01", initialValue: "0" }),
      period: "2026-09",
      readings: [reading("A-aug", "2026-08", "2026-08-31", "1250.50"), reading("A-sep", "2026-09", "2026-09-30", "1263.25")],
      events: [],
      tariffs: power,
      rules: BY_DAYS,
    }),
  )
  assert.deepEqual(
    meterAByDays.lines.map((line) => [line.tariffId, line.days, line.consumption, line.amount]),
    [
      ["power-1", 15, "255", "1560.60"],
      ["power-2", 15, "255", "1652.40"],
    ],
  )
  assert.equal(meterAByDays.amount, "3213.00")
})
