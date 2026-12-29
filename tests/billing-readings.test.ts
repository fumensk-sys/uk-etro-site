import assert from "node:assert/strict"
import test from "node:test"
import {
  canReviewReading,
  checkMeterEvent,
  checkReading,
  parseCoefficient,
  parseMeasurement,
  readingSlotKey,
  type CheckFailure,
  type ExistingEvent,
  type ExistingReading,
  type MeterEventDraft,
  type ReadingDraft,
} from "../lib/billing/readings"

const METER = { installedAt: "2026-01-15", initialValue: "0", isArchived: false }
const TODAY = "2026-10-06"

function existing(id: string, period: string, readAt: string, value: string, overrides: Partial<ExistingReading> = {}): ExistingReading {
  return { id, kind: "REGULAR", period, readAt, value, status: "CONFIRMED", ...overrides }
}

const AUG = existing("aug", "2026-08", "2026-08-31", "100")

function check(
  draft: Partial<ReadingDraft>,
  options: {
    readings?: ExistingReading[]
    events?: ExistingEvent[]
    today?: string
    requirePhoto?: boolean
    replacingId?: string
    meter?: Partial<typeof METER>
  } = {},
) {
  return checkReading({
    draft: { kind: "REGULAR", period: "2026-09", readAt: "2026-09-30", value: "150", photoFileId: "f1", ...draft },
    meter: { ...METER, ...options.meter },
    readings: options.readings ?? [AUG],
    events: options.events ?? [],
    today: options.today ?? TODAY,
    requirePhoto: options.requirePhoto ?? true,
    replacingId: options.replacingId,
  })
}

function code(result: ReturnType<typeof checkReading> | ReturnType<typeof checkMeterEvent>) {
  return result.ok ? "OK" : (result as CheckFailure).code
}

test("a correct reading for the period passes and is normalised", () => {
  const result = check({ value: "150.5000" })
  assert.ok(result.ok)
  if (!result.ok) return
  assert.equal(result.period, "2026-09")
  assert.equal(result.value.toString(), "150.5")
})

test("required fields and value format are checked", () => {
  for (const value of ["-1", "abc", "", "1.23456", "123456789012345"]) {
    assert.equal(code(check({ value })), "INVALID_VALUE", value)
  }
  assert.equal(code(check({ readAt: "2026-02-30" })), "INVALID_DATE")
  assert.equal(code(check({ period: "2026-13" })), "INVALID_PERIOD")
  assert.equal(code(check({ period: null })), "INVALID_PERIOD")
  assert.equal(code(check({ photoFileId: null })), "PHOTO_REQUIRED")
  assert.equal(code(check({ photoFileId: null }, { requirePhoto: false })), "OK")
})

test("dates must be real, not in the future and after installation", () => {
  assert.equal(code(check({}, { meter: { isArchived: true } })), "METER_ARCHIVED")
  assert.equal(code(check({ period: "2026-10", readAt: "2026-10-07" })), "FUTURE_DATE")
  assert.equal(
    code(check({ period: "2026-01", readAt: "2026-01-10" }, { readings: [] })),
    "BEFORE_INSTALLATION",
  )
})

test("reading date must fall into the period or the first ten days after it", () => {
  const options = { today: "2026-10-20" }
  assert.equal(code(check({ readAt: "2026-08-30" }, options)), "DATE_OUTSIDE_PERIOD")
  assert.equal(code(check({ readAt: "2026-09-01" }, options)), "OK")
  assert.equal(code(check({ readAt: "2026-10-10" }, options)), "OK")
  const late = check({ readAt: "2026-10-11" }, options)
  assert.equal(code(late), "DATE_OUTSIDE_PERIOD")
  assert.match((late as CheckFailure).message, /с 01\.09\.2026 по 10\.10\.2026/)
})

test("a second reading for the same period is refused, a correction of it is not", () => {
  const pending = existing("sep", "2026-09", "2026-09-29", "140", { status: "SUBMITTED" })
  const duplicate = check({}, { readings: [AUG, pending] })
  assert.equal(code(duplicate), "DUPLICATE_PERIOD")
  assert.deepEqual((duplicate as CheckFailure).details, { readingId: "sep", status: "SUBMITTED" })
  assert.match((duplicate as CheckFailure).message, /на проверке/)
  assert.equal(code(check({}, { readings: [AUG, pending], replacingId: "sep" })), "OK")
})

test("one reading per date (excluding RETURNED) and no reading on the day of a replacement", () => {
  const edge = existing("edge", "2026-09", "2026-09-15", "120", { kind: "BOUNDARY" })
  assert.equal(code(check({ readAt: "2026-09-15" }, { readings: [AUG, edge] })), "DUPLICATE_DATE")
  const returnedSameDate = existing("ret-edge", "2026-09", "2026-09-15", "999", {
    kind: "BOUNDARY",
    status: "RETURNED",
  })
  assert.equal(code(check({ readAt: "2026-09-15" }, { readings: [AUG, returnedSameDate] })), "OK")
  const swap = { id: "swap", occurredAt: "2026-09-30", finalValue: "130", initialValue: "0" }
  assert.equal(code(check({ value: "5" }, { events: [swap] })), "SAME_DAY_AS_EVENT")
})

test("period order must match date order", () => {
  const october = existing("oct", "2026-10", "2026-10-05", "180")
  const conflict = check({ readAt: "2026-10-06" }, { readings: [AUG, october], today: "2026-11-05" })
  assert.equal(code(conflict), "ORDER_CONFLICT")
})

test("a reading lower than the previous one is refused unless a replacement is documented", () => {
  const lower = check({ value: "90" })
  assert.equal(code(lower), "LESS_THAN_PREVIOUS")
  assert.match((lower as CheckFailure).message, /меньше предыдущего 100 от 31\.08\.2026/)

  const swapped = check(
    { value: "21.25" },
    {
      readings: [existing("aug", "2026-08", "2026-08-31", "980")],
      events: [{ id: "swap", occurredAt: "2026-09-12", finalValue: "1003.5", initialValue: "0" }],
    },
  )
  assert.equal(code(swapped), "OK")

  assert.equal(
    code(check({ value: "40", period: "2026-02", readAt: "2026-02-28" }, { readings: [], meter: { initialValue: "50" } })),
    "LESS_THAN_PREVIOUS",
  )
})

test("a late entry must not exceed the next reading", () => {
  const readings = [AUG, existing("oct", "2026-10", "2026-10-31", "200")]
  const options = { readings, today: "2026-11-05" }
  assert.equal(code(check({ value: "250" }, options)), "GREATER_THAN_NEXT")
  assert.equal(code(check({ value: "150" }, options)), "OK")
})

test("returned readings do not take part in the comparison", () => {
  const wrong = existing("aug", "2026-08", "2026-08-31", "500", { status: "RETURNED" })
  assert.equal(code(check({ value: "150" }, { readings: [wrong] })), "OK")
})

test("boundary readings take the period from their date and follow the same order checks", () => {
  const result = check({ kind: "BOUNDARY", period: "2026-01", readAt: "2026-09-11", value: "120" })
  assert.ok(result.ok)
  if (result.ok) assert.equal(result.period, "2026-09")
  assert.equal(code(check({ kind: "BOUNDARY", readAt: "2026-09-11", value: "99" })), "LESS_THAN_PREVIOUS")
})

function event(draft: Partial<MeterEventDraft>, readings: ExistingReading[] = [existing("aug", "2026-08", "2026-08-31", "980")], events: ExistingEvent[] = []) {
  return checkMeterEvent({
    draft: { kind: "REPLACEMENT", occurredAt: "2026-09-12", finalValue: "1003.5", initialValue: "0", ...draft },
    meter: METER,
    readings,
    events,
    today: TODAY,
  })
}

test("replacement event is consistent with neighbouring readings", () => {
  const result = event({ coefficientAfter: "60" })
  assert.ok(result.ok)
  if (result.ok) {
    assert.equal(result.finalValue.toString(), "1003.5")
    assert.equal(result.coefficientAfter?.toString(), "60")
  }
  assert.equal(code(event({ finalValue: "970" })), "FINAL_LESS_THAN_PREVIOUS")

  const after = [existing("aug", "2026-08", "2026-08-31", "980"), existing("sep", "2026-09", "2026-09-30", "21.25")]
  assert.equal(code(event({ initialValue: "30" }, after)), "INITIAL_GREATER_THAN_NEXT")
  assert.equal(code(event({ initialValue: "0" }, after)), "OK")
})

test("replacement event refuses duplicates, same-day readings and bad input", () => {
  const swap = { id: "swap", occurredAt: "2026-09-12", finalValue: "1000", initialValue: "0" }
  assert.equal(code(event({}, undefined, [swap])), "DUPLICATE_EVENT")
  assert.equal(code(event({ occurredAt: "2026-08-31" })), "SAME_DAY_AS_EVENT")
  assert.equal(code(event({ occurredAt: "2026-10-07" })), "FUTURE_DATE")
  assert.equal(code(event({ occurredAt: "2026-01-01" })), "BEFORE_INSTALLATION")
  assert.equal(code(event({ occurredAt: "2026-02-30" })), "INVALID_DATE")
  assert.equal(code(event({ finalValue: "x" })), "INVALID_VALUE")
  for (const coefficientAfter of ["0", "-1", "1.23456", "abc"]) {
    assert.equal(code(event({ coefficientAfter })), "INVALID_COEFFICIENT", coefficientAfter)
  }
  assert.equal(code(event({ kind: "RESET", initialValue: "0" })), "OK")
  assert.equal(code(event({ kind: "RESET", initialValue: "0", coefficientAfter: "40" })), "COEFFICIENT_ON_RESET")
})

test("measurement and coefficient limits follow the database columns", () => {
  assert.equal(parseMeasurement("12345678901234.1234")?.toString(), "12345678901234.1234")
  assert.equal(parseMeasurement("123456789012345"), null)
  assert.equal(parseCoefficient("40")?.toString(), "40")
  assert.equal(parseCoefficient("123456789"), null)
  assert.equal(parseCoefficient("0"), null)
})

test("review actions and slot keys", () => {
  assert.ok(canReviewReading("SUBMITTED", "CONFIRM"))
  assert.ok(canReviewReading("SUBMITTED", "RETURN"))
  assert.ok(!canReviewReading("CONFIRMED", "CONFIRM"))
  assert.ok(!canReviewReading("RETURNED", "RETURN"))
  assert.ok(canReviewReading("CONFIRMED", "CORRECT"))
  assert.ok(canReviewReading("RETURNED", "CORRECT"))
  assert.equal(readingSlotKey("m1", "REGULAR", "2026-09", "2026-09-30"), "m1:2026-09")
  assert.equal(readingSlotKey("m1", "BOUNDARY", "2026-09", "2026-09-15"), "m1:B:2026-09-15")
})
