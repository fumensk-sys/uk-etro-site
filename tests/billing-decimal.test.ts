import assert from "node:assert/strict"
import test from "node:test"
import { DecimalFormatError, Rational, allocate } from "../lib/billing/decimal"
import {
  addDays,
  daysBetween,
  formatDateRu,
  formatPeriodRu,
  isIsoDate,
  isPeriod,
  nextPeriod,
  periodEnd,
  periodOf,
  periodsBetween,
  previousPeriod,
  todayIn,
  toIsoDate,
  isoDateToDate,
} from "../lib/billing/period"

test("decimal strings parse exactly, including exponent and Prisma-like objects", () => {
  assert.equal(Rational.parse("123.4500").toString(), "123.45")
  assert.equal(Rational.parse("-0.5").toString(), "-0.5")
  assert.equal(Rational.parse(".25").toString(), "0.25")
  assert.equal(Rational.parse("7.").toString(), "7")
  assert.equal(Rational.parse("1.5e3").toString(), "1500")
  assert.equal(Rational.parse("1e-7").toString(), "0.0000001")
  assert.equal(Rational.parse(0.1).toString(), "0.1")
  assert.equal(Rational.parse(BigInt(42)).toString(), "42")
  assert.equal(Rational.parse({ toFixed: () => "99.9900" }).toString(), "99.99")
})

test("malformed numbers are rejected instead of becoming zero", () => {
  for (const raw of ["", " ", "-", ".", "1,5", "1.2.3", "abc", "NaN", "Infinity", "1e9999", "--1"]) {
    assert.throws(() => Rational.parse(raw), DecimalFormatError, raw)
    assert.equal(Rational.tryParse(raw), null, raw)
  }
  assert.throws(() => Rational.parse(Number.NaN), DecimalFormatError)
  assert.equal(Rational.tryParse(undefined), null)
  assert.equal(Rational.tryParse(null), null)
})

test("arithmetic is exact where binary floating point is not", () => {
  assert.equal(Rational.parse("0.1").add("0.2").toString(), "0.3")
  assert.equal(Rational.parse("1.1").mul("1.1").toString(), "1.21")
  assert.equal(Rational.parse("10").div("4").toString(), "2.5")
  assert.equal(Rational.parse("1").div("3").toString(), "1/3")
  assert.equal(Rational.parse("1").div("3").mul("3").toString(), "1")
  assert.equal(Rational.parse("5").sub("7.25").toString(), "-2.25")
  assert.throws(() => Rational.parse("1").div("0"), RangeError)
})

test("rounding to kopecks is half away from zero", () => {
  assert.equal(Rational.parse("2.675").toFixed(2), "2.68")
  assert.equal(Rational.parse("1.005").toFixed(2), "1.01")
  assert.equal(Rational.parse("0.125").toFixed(2), "0.13")
  assert.equal(Rational.parse("0.124999").toFixed(2), "0.12")
  assert.equal(Rational.parse("-0.125").toFixed(2), "-0.13")
  assert.equal(Rational.parse("-0.004").toFixed(2), "0.00")
  assert.equal(Rational.parse("1").div("3").toFixed(2), "0.33")
  assert.equal(Rational.parse("2").div("3").toFixed(2), "0.67")
  assert.equal(Rational.parse("12").toFixed(2), "12.00")
  assert.equal(Rational.parse("12.5").toFixed(0), "13")
  assert.equal(Rational.parse("0.05").toFixed(1), "0.1")
})

test("comparisons, signs, floor and decimal places", () => {
  const value = Rational.parse("3.50")
  assert.ok(value.eq("3.5"))
  assert.ok(value.gt("3.49"))
  assert.ok(value.lt(4))
  assert.ok(value.gte("3.5") && value.lte("3.5"))
  assert.ok(Rational.parse("-1").isNegative())
  assert.ok(Rational.ZERO.isZero())
  assert.equal(Rational.parse("-3.5").floor(), BigInt(-4))
  assert.equal(Rational.parse("3.5").floor(), BigInt(3))
  assert.equal(Rational.parse("12.3400").decimalPlaces(), 2)
  assert.equal(Rational.parse("1").div("3").decimalPlaces(), null)
  assert.equal(JSON.stringify({ v: Rational.parse("1.50") }), '{"v":"1.5"}')
})

test("allocation keeps the exact total with the largest remainder method", () => {
  const thirds = allocate("100.00", ["1", "1", "1"], 2).map((part) => part.toFixed(2))
  assert.deepEqual(thirds, ["33.34", "33.33", "33.33"])

  const shares = allocate("1000.01", ["33.3333", "33.3333", "33.3334"], 2).map((part) => part.toFixed(2))
  // 100001 коп. × 0,333333 = 33333,63…; × 0,333334 = 33333,73… → две лишние копейки
  // получают наибольшие остатки: третья доля, затем первая (при равенстве — меньший индекс).
  assert.deepEqual(shares, ["333.34", "333.33", "333.34"])
  assert.equal(Rational.sum(shares).toFixed(2), "1000.01")

  const skewed = allocate("0.05", ["70", "20", "10"], 2).map((part) => part.toFixed(2))
  assert.deepEqual(skewed, ["0.04", "0.01", "0.00"])

  const withZero = allocate("10", ["0", "1"], 2).map((part) => part.toFixed(2))
  assert.deepEqual(withZero, ["0.00", "10.00"])

  const negative = allocate("-1.00", ["1", "1", "1"], 2).map((part) => part.toFixed(2))
  assert.deepEqual(negative, ["-0.34", "-0.33", "-0.33"])

  assert.throws(() => allocate("1", [], 2), RangeError)
  assert.throws(() => allocate("1", ["0", "0"], 2), RangeError)
  assert.throws(() => allocate("1", ["-1", "2"], 2), RangeError)
})

test("calendar dates and periods are strict and month-aware", () => {
  assert.ok(isIsoDate("2028-02-29"))
  assert.ok(!isIsoDate("2026-02-29"))
  assert.ok(!isIsoDate("2026-04-31"))
  assert.ok(!isIsoDate("2026-4-01"))
  assert.ok(!isIsoDate("2026-10-06T00:00:00Z"))
  assert.ok(isPeriod("2026-12"))
  assert.ok(!isPeriod("2026-13"))
  assert.ok(!isPeriod("2026-1"))

  assert.equal(nextPeriod("2026-12"), "2027-01")
  assert.equal(previousPeriod("2027-01"), "2026-12")
  assert.equal(periodEnd("2026-09"), "2026-10-01")
  assert.equal(periodOf("2026-09-30"), "2026-09")
  assert.deepEqual(periodsBetween("2026-10", "2027-02"), ["2026-11", "2026-12", "2027-01"])
  assert.deepEqual(periodsBetween("2026-10", "2026-11"), [])

  assert.equal(addDays("2026-02-28", 1), "2026-03-01")
  assert.equal(addDays("2028-02-28", 1), "2028-02-29")
  assert.equal(daysBetween("2026-09-01", "2026-10-01"), 30)
  assert.equal(daysBetween("2026-03-29", "2026-03-30"), 1)

  assert.equal(toIsoDate(isoDateToDate("2026-09-15")), "2026-09-15")
  assert.equal(formatDateRu("2026-09-15"), "15.09.2026")
  assert.equal(formatPeriodRu("2026-09"), "сентябрь 2026")
})

test("today is taken in the customer's time zone", () => {
  const lateEveningUtc = new Date("2026-10-06T18:30:00Z")
  assert.equal(todayIn("Asia/Novosibirsk", lateEveningUtc), "2026-10-07")
  assert.equal(todayIn("UTC", lateEveningUtc), "2026-10-06")
})
