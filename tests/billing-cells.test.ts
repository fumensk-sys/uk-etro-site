import assert from "node:assert/strict"
import test from "node:test"
import {
  NBSP,
  formatCoefficientRu,
  formatMoneyRu,
  formatPercentRu,
  formatPeriodLabelRu,
  formatReadingRu,
  isMissingBillingValue,
  isNonUnitCoefficient,
} from "../lib/billing/format-cells"

// Форматирование ячеек биллинга без float (ТЗ 3.5.3): пропуск ≠ 0, точный BigInt Rational.

test("missing billing values never become 0 or 0,00 ₽", () => {
  for (const empty of [null, undefined, "", "   "]) {
    assert.equal(isMissingBillingValue(empty), true)
    assert.equal(formatMoneyRu(empty), null)
    assert.equal(formatReadingRu(empty), null)
    assert.equal(formatPercentRu(empty), null)
    assert.equal(formatCoefficientRu(empty), null)
  }
})

test("genuine zero consumption formats explicitly as 0,00 ₽ and 0", () => {
  assert.equal(isMissingBillingValue("0"), false)
  assert.equal(formatMoneyRu("0"), `0,00${NBSP}₽`)
  assert.equal(formatMoneyRu("0.00"), `0,00${NBSP}₽`)
  assert.equal(formatMoneyRu("0", { currency: false }), "0,00")
  assert.equal(formatReadingRu("0"), "0")
  assert.equal(formatReadingRu("0.000", { unit: "кВт·ч" }), `0${NBSP}кВт·ч`)
})

test("money formatting uses BigInt Rational ROUND_HALF_UP and non-breaking spaces", () => {
  // В float 2.675.toFixed(2) даёт 2.67, в Rational ROUND_HALF_UP — 2,68.
  assert.equal(formatMoneyRu("2.675"), `2,68${NBSP}₽`)
  assert.equal(formatMoneyRu("1234567.89"), `1${NBSP}234${NBSP}567,89${NBSP}₽`)
  assert.equal(formatMoneyRu("-1500.5"), `-1${NBSP}500,50${NBSP}₽`)
  // Огромные суммы, выходящие за Number.MAX_SAFE_INTEGER, не теряют точность.
  assert.equal(
    formatMoneyRu("9007199254740993.12"),
    `9${NBSP}007${NBSP}199${NBSP}254${NBSP}740${NBSP}993,12${NBSP}₽`,
  )
  assert.equal(formatMoneyRu("not-a-number"), null)
})

test("readings, percentages, high transformation coefficients and periods format accurately", () => {
  assert.equal(formatReadingRu("12406.5000", { unit: "кВт·ч" }), `12${NBSP}406,5${NBSP}кВт·ч`)
  assert.equal(formatReadingRu("3.8868", { unit: "Гкал" }), `3,8868${NBSP}Гкал`)
  assert.equal(formatReadingRu("2345.6700", { minFractionDigits: 2, maxFractionDigits: 4 }), `2${NBSP}345,67`)
  assert.equal(formatPercentRu("22"), `22${NBSP}%`)
  assert.equal(formatPercentRu("33.3333"), `33,3333${NBSP}%`)
  assert.equal(formatCoefficientRu("900"), "900")
  assert.equal(formatCoefficientRu("1.0000"), "1")
  assert.equal(isNonUnitCoefficient("1"), false)
  assert.equal(isNonUnitCoefficient("1.0000"), false)
  assert.equal(isNonUnitCoefficient("900"), true)
  assert.equal(formatPeriodLabelRu("2026-11"), "Ноябрь 2026")
  assert.equal(formatPeriodLabelRu(null), "—")
})
